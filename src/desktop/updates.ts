// Checks signed GitHub releases, downloads verified archives, and invokes the native installer after consent.
import { app } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createServer } from 'node:http';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { compareVersions, readManifest } from './update-manifest.js';
import type { ReleaseManifest } from './update-manifest.js';
import type { UpdateState } from '../shared/updates.js';

const execute = promisify(execFile);
const metadataLimit = 2_000_000;
type Configuration = { repository: string; publicKey: string; fixtureBase?: string };
type Arch = keyof ReleaseManifest['assets'];

async function hash(path: string): Promise<string> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
}

export function createUpdates(profile: string, notify: (state: UpdateState) => void) {
  const currentVersion = app.getVersion();
  const cache = join(profile, 'updates');
  let state: UpdateState = { phase: 'disabled', currentVersion };
  let config: Configuration | undefined;
  let manifest: ReleaseManifest | undefined;
  let pending: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  const arch = (app.runningUnderARM64Translation ? 'arm64' : process.arch) as Arch;
  const set = (next: UpdateState) => { state = next; notify(state); };
  const releasePath = (path: string) => config!.fixtureBase
    ? new URL(path, config!.fixtureBase).href
    : `https://github.com/${config!.repository}/releases/${path}`;
  const archiveName = (value: ReleaseManifest) => `Pensive-${value.version}-mac-${arch}.zip`;
  const archivePath = (value: ReleaseManifest) => join(cache, archiveName(value));

  async function fetchAsset(url: string, signal: AbortSignal): Promise<Response> {
    // GitHub redirects release downloads to its object storage. Bound redirects and never
    // forward credentials, cookies, renderer headers, or requests to arbitrary origins.
    for (let redirects = 0; redirects < 5; redirects++) {
      const target = new URL(url);
      const allowed = config!.fixtureBase
        ? target.origin === new URL(config!.fixtureBase).origin
        : target.protocol === 'https:' && ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(target.hostname) && !target.port;
      if (!allowed || target.username || target.password) throw new Error('Unexpected release download origin.');
      const response = await fetch(target, { redirect: 'manual', signal, headers: { 'Accept-Encoding': 'identity' } });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) throw new Error('Missing release redirect.');
        url = new URL(location, target).href;
        continue;
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error(`Release download failed (HTTP ${response.status}).`);
      }
      return response;
    }
    throw new Error('Too many release redirects.');
  }

  function releaseState(value: ReleaseManifest): Omit<UpdateState, 'phase'> {
    return { currentVersion, version: value.version, required: compareVersions(currentVersion, value.minimumVersion) < 0,
      changes: value.changes.filter(change => compareVersions(change.version, currentVersion) > 0) };
  }

  async function getManifest() {
    const response = await fetchAsset(releasePath('latest/download/update.json'), AbortSignal.timeout(20_000));
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of Readable.fromWeb(response.body! as import('node:stream/web').ReadableStream)) {
      length += chunk.length;
      if (length > metadataLimit) throw new Error('Release metadata exceeds its size limit.');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks).toString('utf8');
    const next = readManifest(bytes, config!.publicKey);
    if (manifest && (compareVersions(next.version, manifest.version) < 0 ||
        compareVersions(next.minimumVersion, manifest.minimumVersion) < 0)) throw new Error('Release metadata attempted a rollback.');
    const temporary = join(cache, `manifest-${randomBytes(8).toString('hex')}.part`);
    try {
      await writeFile(temporary, bytes, { mode: 0o600 });
      await rename(temporary, join(cache, 'manifest.json'));
    } finally { await rm(temporary, { force: true }); }
    manifest = next;
  }

  async function validArchive(value: ReleaseManifest) {
    const asset = value.assets[arch];
    try { return (await stat(archivePath(value))).size === asset.size && await hash(archivePath(value)) === asset.sha256; }
    catch { return false; }
  }

  async function download(value: ReleaseManifest) {
    const info = releaseState(value);
    if (await validArchive(value)) { set({ ...info, phase: 'ready', progress: 100 }); return; }
    const asset = value.assets[arch];
    const filename = archivePath(value);
    const temporary = filename + '.' + randomBytes(8).toString('hex') + '.part';
    set({ ...info, phase: 'downloading', progress: 0 });
    let received = 0;
    let lastNotification = 0;
    const digest = createHash('sha256');
    const progress = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > asset.size) { callback(new Error('Update archive exceeded its signed size.')); return; }
        digest.update(chunk);
        if (Date.now() - lastNotification > 200) {
          lastNotification = Date.now();
          set({ ...info, phase: 'downloading', progress: Math.floor(received * 100 / asset.size) });
        }
        callback(null, chunk);
      },
    });
    try {
      const signal = AbortSignal.timeout(30 * 60_000);
      const response = await fetchAsset(releasePath(`download/v${value.version}/${archiveName(value)}`), signal);
      await pipeline(Readable.fromWeb(response.body! as import('node:stream/web').ReadableStream), progress, createWriteStream(temporary, { mode: 0o600 }), { signal });
      if (received !== asset.size || digest.digest('hex') !== asset.sha256) throw new Error('Downloaded update failed its integrity check.');
      await rename(temporary, filename);
      set({ ...info, phase: 'ready', progress: 100 });
    } finally { await rm(temporary, { force: true }); }
  }

  function check(): Promise<void> {
    if (!config || state.phase === 'installing') return Promise.resolve();
    if (pending) return pending;
    pending = (async () => {
      if (state.phase !== 'ready') set({ phase: 'checking', currentVersion });
      try {
        await getManifest();
      } catch (error) {
        if (!manifest || compareVersions(manifest.version, currentVersion) <= 0 || !await validArchive(manifest)) throw error;
      }
      if (manifest && compareVersions(manifest.version, currentVersion) > 0) await download(manifest);
      else set({ phase: 'idle', currentVersion, message: 'Pensive is up to date.' });
    })().catch(error => set({ phase: 'error', currentVersion, message: error instanceof Error ? error.message : String(error) }))
      .finally(() => { pending = undefined; });
    return pending;
  }

  async function initialize() {
    if (!app.isPackaged || process.platform !== 'darwin' || !['arm64', 'x64'].includes(arch)) return;
    try {
      config = JSON.parse(await readFile(join(process.resourcesPath, 'pensive-release.json'), 'utf8')) as Configuration;
      if (!/^[\w.-]+\/[\w.-]+$/.test(config.repository) || !/^[A-Za-z0-9+/]{43}=$/.test(config.publicKey) ||
          (config.fixtureBase && !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(config.fixtureBase))) throw new Error('Invalid packaged release configuration.');
      await mkdir(cache, { recursive: true, mode: 0o700 });
      try { manifest = readManifest(await readFile(join(cache, 'manifest.json'), 'utf8'), config.publicKey); } catch { /* No usable cached metadata. */ }
      // Each profile retains signed release metadata and installation status.
      const status = JSON.parse(await readFile(join(cache, 'installer-status.json'), 'utf8').catch(() => '{}'));
      await rm(join(cache, 'installer-status.json'), { force: true });
      if (manifest && compareVersions(manifest.version, currentVersion) <= 0) await rm(archivePath(manifest), { force: true });
      timer = setInterval(() => { void check(); }, 4 * 60 * 60_000);
      timer.unref();
      if (status.phase === 'failed' && manifest && compareVersions(manifest.version, currentVersion) > 0) {
        set({ ...releaseState(manifest), phase: 'error', message: status.message || 'Installation failed. Retry or download Pensive manually.' });
        return;
      }
      set({ phase: 'idle', currentVersion });
      await check();
    } catch (error) {
      config = undefined;
      set({ phase: 'disabled', currentVersion, message: error instanceof Error ? error.message : String(error) });
    }
  }

  async function install() {
    if (pending) await pending;
    if (state.phase !== 'ready' || !config || !manifest) throw new Error('No verified update is ready to install.');
    const value = manifest;
    const info = releaseState(value);
    set({ ...info, phase: 'installing' });
    const token = randomBytes(24).toString('hex');
    const bundle = dirname(dirname(dirname(process.execPath)));
    const staged = join(cache, 'installer');
    const helper = join(staged, 'PensiveInstaller.app');
    const statusFile = join(cache, 'installer-status.json');
    const file = archivePath(value);
    const asset = value.assets[arch];
    const server = createServer((request, response) => {
      const url = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/${token}`;
      if (request.method !== 'GET') { response.writeHead(405).end(); return; }
      if (request.url === `/${token}/feed.xml`) {
        response.writeHead(200, { 'Content-Type': 'application/rss+xml' });
        response.end(`<?xml version="1.0"?><rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle"><channel><title>Pensive</title><item><title>${value.version}</title><sparkle:version>${value.version}</sparkle:version><sparkle:shortVersionString>${value.version}</sparkle:shortVersionString><enclosure url="${url}/update.zip" sparkle:edSignature="${asset.signature}" length="${asset.size}" type="application/octet-stream"/></item></channel></rss>`);
      } else if (request.url === `/${token}/update.zip`) {
        response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': asset.size });
        const stream = createReadStream(file);
        stream.on('error', () => response.destroy());
        response.on('close', () => stream.destroy());
        stream.pipe(response);
      } else response.writeHead(404).end();
    });
    try {
      if (!basename(bundle).endsWith('.app') || !await validArchive(value)) throw new Error('Update archive or installed application is invalid.');
      await rm(staged, { recursive: true, force: true });
      await mkdir(staged, { mode: 0o700 });
      await execute('/usr/bin/ditto', [join(process.resourcesPath, 'PensiveInstaller.app'), helper]);
      await execute('/usr/bin/codesign', ['--verify', '--deep', '--strict', helper]);
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve());
      });
      const port = (server.address() as import('node:net').AddressInfo).port;
      await rm(statusFile, { force: true });
      const installer = spawn(join(helper, 'Contents/MacOS/PensiveInstaller'),
        [bundle, `http://127.0.0.1:${port}/${token}/feed.xml`, value.version, profile, statusFile],
        { detached: true, stdio: 'ignore' });
      await new Promise<void>((resolve, reject) => { installer.once('spawn', resolve); installer.once('error', reject); });
      // Sparkle has extracted and validated the update before announcing readiness.
      // Explicitly quit the Electron host so the existing before-quit handler can
      // flush/stop its service. Sparkle then observes termination and replaces it.
      const watch = setInterval(async () => {
        try {
          const status = JSON.parse(await readFile(statusFile, 'utf8'));
          if (['ready', 'installing'].includes(status.phase)) {
            clearInterval(watch);
            app.quit();
          }
        } catch { /* Installer has not published a complete status yet. */ }
      }, 200);
      watch.unref();
      installer.on('exit', async () => {
        clearInterval(watch);
        server.close();
        const result = JSON.parse(await readFile(statusFile, 'utf8').catch(() => '{}'));
        if (result.phase !== 'installed') set({ ...info, phase: 'error', message: result.message || 'Installation failed. Retry or download Pensive manually.' });
        else set({ ...info, phase: 'idle', message: 'Update installed. Relaunch Pensive.' });
      });
      installer.unref();
      server.unref();
    } catch (error) {
      server.close();
      set({ ...info, phase: 'error', message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }
  return { initialize, check, install, state: () => state, stop: () => clearInterval(timer) };
}
