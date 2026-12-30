// Exercises the real packaged updater using ephemeral Ed25519 keys, a loopback release and a disposable profile.
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, realpath, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { _electron } from 'playwright';
import { localJson, profileSocket } from '../dist/node/server/local.js';

test('packaged updates authenticate releases, defer installation, and install after explicit consent', { skip: process.env.PENSIVE_TEST_UPDATES !== '1', timeout: 600000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pensive-release-e2e-')));
  const profile = join(root, 'profile');
  await mkdir(profile);
  const marker = join(profile, 'preserve.txt');
  await writeFile(marker, 'original profile');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const publicRaw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  let metadata = '';
  let archive;
  let requests = 0;
  let corrupt = false;
  const server = createServer(async (request, response) => {
    if (request.url === '/latest/download/update.json') { response.setHeader('Content-Type', 'application/json'); response.end(metadata); return; }
    if (archive && request.url === `/download/v0.1.1/Pensive-0.1.1-mac-${process.arch}.zip`) {
      requests++;
      if (corrupt) { response.end('tampered archive'); return; }
      response.setHeader('Content-Length', (await stat(archive)).size);
      createReadStream(archive).pipe(response);
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const config = join(root, 'config.json');
  await writeFile(config, JSON.stringify({ repository: 'Kasahs/Pensive', publicKey: publicRaw, fixtureBase: `http://127.0.0.1:${server.address().port}/` }));
  let app;
  let bundle;
  t.after(async () => {
    if (app) await app.close().catch(() => {});
    if (bundle) {
      // Only processes running the exact disposable fixture bundle may be terminated.
      const lines = execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n');
      for (const line of lines) {
        const match = line.trim().match(/^(\d+)\s+(.*)$/);
        if (match && [join(bundle, 'Contents/MacOS/Pensive'), join(profile, 'updates/installer/PensiveInstaller.app/Contents/MacOS/PensiveInstaller')]
          .some(executable => match[2].startsWith(executable + ' '))) {
          try { process.kill(Number(match[1]), 'SIGTERM'); } catch {}
        }
      }
    }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await delay(500);
    await rm(root, { recursive: true, force: true });
  });
  const packageVersion = version => new Promise((resolve, reject) => {
    const output = join(root, version);
    const child = spawn(process.execPath, ['scripts/package-mac.mjs'], { stdio: 'inherit', env: { ...process.env,
      PENSIVE_RELEASE_VERSION: version, PENSIVE_RELEASE_CONFIG: config, PENSIVE_PACKAGE_OUT: output, PENSIVE_ARCH: process.arch } });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve(join(output, `Pensive-darwin-${process.arch}`, 'Pensive.app')) : reject(new Error(`Packaging failed: ${code}`)));
  });
  bundle = await packageVersion('0.1.0');
  const next = await packageVersion('0.1.1');
  archive = join(root, 'update.zip');
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', next, archive]);
  const bytes = await readFile(archive);
  const asset = { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), signature: sign(null, bytes, privateKey).toString('base64') };
  function envelope(required = false) {
    const payload = Buffer.from(JSON.stringify({ version: '0.1.1', minimumVersion: required ? '0.1.1' : '0.0.0', changes: [{ version: '0.1.1', notes: 'Verified release notes' }], assets: { arm64: asset, x64: asset } }));
    return JSON.stringify({ payload: payload.toString('base64'), signature: sign(null, payload, privateKey).toString('base64') });
  }
  const launch = async () => {
    app = await _electron.launch({ executablePath: join(bundle, 'Contents/MacOS/Pensive'), args: ['--data-dir', profile] });
    return app.firstWindow();
  };
  const status = async (page, phase) => {
    for (let i = 0; i < 120; i++) {
      const state = await page.evaluate(() => window.desktop.updateState());
      if (state.phase === phase) return state;
      await delay(500);
    }
    assert.fail('Updater never reached ' + phase);
  };
  const installedVersion = () => execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleVersion', 'raw', join(bundle, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
  metadata = JSON.stringify({ ...JSON.parse(envelope()), signature: Buffer.alloc(64).toString('base64') });
  let page = await launch();
  assert.match((await status(page, 'error')).message, /signature/i);
  assert.equal(requests, 0);
  await page.getByRole('button', { name: /Open sample/ }).click();
  await page.waitForFunction(async () => {
    const response = await fetch('/v1/library');
    return (await response.json()).length > 0;
  });
  const documents = await localJson(profileSocket(profile), '/v1/library');
  assert.equal(documents.length, 1);
  corrupt = true;
  metadata = envelope();
  await page.evaluate(() => window.desktop.checkForUpdates());
  assert.match((await status(page, 'error')).message, /integrity/i);
  corrupt = false;
  await page.evaluate(() => window.desktop.checkForUpdates());
  await status(page, 'ready');
  await page.getByRole('dialog', { name: 'Pensive 0.1.1' }).getByText('Verified release notes').waitFor();
  await page.getByRole('button', { name: 'Later', exact: true }).click();
  await app.close();
  app = undefined;
  assert.equal(installedVersion(), '0.1.0');
  metadata = envelope(true);
  page = await launch();
  const critical = page.getByRole('dialog', { name: 'Critical update required' });
  await critical.getByText('Verified release notes').waitFor({ timeout: 60000 });
  await page.keyboard.press('Escape');
  assert.equal(await critical.isVisible(), true);
  await critical.getByRole('button', { name: 'Update & Relaunch' }).click();
  // Sparkle closes the original process and the installer relaunches the same bundle/profile.
  for (let attempt = 0; attempt < 180 && installedVersion() !== '0.1.1'; attempt++) await delay(1000);
  assert.equal(installedVersion(), '0.1.1');
  for (let attempt = 0; attempt < 60; attempt++) {
    const output = execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8' });
    if (output.split('\n').some(line => line.startsWith(join(bundle, 'Contents/MacOS/Pensive') + ' ') && line.includes(profile))) break;
    if (attempt === 59) assert.fail('Updated application did not relaunch with its profile.');
    await delay(500);
  }
  assert.equal(await readFile(marker, 'utf8'), 'original profile');
  let reopened;
  for (let attempt = 0; attempt < 30; attempt++) {
    try { reopened = await localJson(profileSocket(profile), '/v1/library'); break; }
    catch { await delay(500); }
  }
  assert.deepEqual(reopened?.map(document => document.id), documents.map(document => document.id));
});
