// Builds and tests a clean main commit on Apple silicon, then signs locally and publishes a verified draft.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, stat, lstat, mkdtemp, mkdir, rm, rename } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';

const [version, ...flags] = process.argv.slice(2);
const tag = 'v' + version;
const versionPattern = /^v(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
if (!versionPattern.test(tag) || flags.some(flag => !['--prepare', '--required'].includes(flag))) {
  throw new Error('Usage: npm run release -- X.Y.Z [--prepare] [--required]');
}
if (process.platform !== 'darwin' || process.arch !== 'arm64' || process.versions.node !== '24.24.0') {
  throw new Error('Use native Node 24.24.0 on Apple silicon macOS.');
}
const prepare = flags.includes('--prepare');
const required = flags.includes('--required');
const { repository, publicKey } = JSON.parse(await readFile('config/release.json', 'utf8'));
const gh = (args, options = {}) => execFileSync(process.env.PENSIVE_GH || 'gh', args, { encoding: 'utf8', ...options });
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
if (git('branch', '--show-current') !== 'main' || git('status', '--porcelain')) throw new Error('Release from a clean main checkout.');
if (![`git@github.com:${repository}.git`, `https://github.com/${repository}.git`, `https://github.com/${repository}`].includes(git('remote', 'get-url', 'origin'))) throw new Error('Unexpected origin.');
if (!prepare && gh(['api', 'repos/' + repository, '--jq', '.permissions.push']).trim() !== 'true') throw new Error('Sign in with gh auth login for this repository.');
git('fetch', 'origin', '--tags', 'main');
const commit = git('rev-parse', 'HEAD');
if (commit !== git('rev-parse', 'origin/main')) throw new Error('Push main before releasing.');
const existingTag = git('tag', '--list', tag);
if (existingTag && (git('rev-parse', tag + '^{commit}') !== commit ||
    required !== /^update: required\s*$/mi.test(git('for-each-ref', '--format=%(contents)', 'refs/tags/' + tag)))) {
  throw new Error('Existing tag targets a different commit or update policy.');
}
const keyPath = '.release-keys/update.key';
const info = await lstat(keyPath);
if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077)) throw new Error('Use an owner-only local update.key file.');
const keyBytes = Buffer.from((await readFile(keyPath, 'utf8')).trim(), 'base64');
if (keyBytes.length !== 32) throw new Error('Invalid update key.');
const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), keyBytes]), format: 'der', type: 'pkcs8' });
if (createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') !== publicKey) throw new Error('Local key does not match the packaged update key.');

// Public history also works for maintainers who upload the files through GitHub's release UI.
async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Release lookup failed: ${response.status}`);
  return response.json();
}
const releases = await json(`https://api.github.com/repos/${repository}/releases?per_page=100`);
const previous = releases.find(item => !item.draft && !item.prerelease);
if (!previous && releases.length) throw new Error('Could not determine the previous stable release.');
let minimumVersion = '0.0.0';
let changes = [];
if (previous) {
  if (!versionPattern.test(previous.tag_name) || version.localeCompare(previous.tag_name.slice(1), 'en', { numeric: true }) <= 0) throw new Error('Release version must increase.');
  git('merge-base', '--is-ancestor', previous.tag_name + '^{commit}', 'HEAD');
  const previousMetadata = await json(`https://github.com/${repository}/releases/download/${previous.tag_name}/update.json`);
  const payload = Buffer.from(previousMetadata.payload, 'base64');
  if (!verify(null, payload, createPublicKey(privateKey), Buffer.from(previousMetadata.signature, 'base64'))) throw new Error('Previous release metadata signature is invalid.');
  const manifest = JSON.parse(payload.toString('utf8'));
  if (manifest.version !== previous.tag_name.slice(1)) throw new Error('Previous metadata version mismatch.');
  minimumVersion = manifest.minimumVersion;
  changes = manifest.changes;
}
if (required) minimumVersion = version;

// Export only tracked files. Keep build overrides, credentials and the signing key out of child environments.
const scratch = await mkdtemp(join(tmpdir(), 'pensive-build-'));
await mkdir('release', { recursive: true });
const assets = await mkdtemp(resolve('release', tag + '-'));
const expected = ['Pensive-mac-arm64.dmg', `Pensive-${version}-mac-arm64.zip`];
try {
  const env = { HOME: process.env.HOME, TMPDIR: tmpdir(), PATH: dirname(process.execPath) + ':/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin' };
  const run = (cmd, args, extra) => execFileSync(cmd, args, { cwd: scratch, env: { ...env, ...extra }, stdio: 'inherit' });
  git('archive', '--format=tar', '--output=' + join(scratch, 'source.tar'), commit);
  run('/usr/bin/tar', ['-xf', 'source.tar']);
  run(process.execPath, [process.env.npm_execpath, 'ci']);
  run(process.execPath, [process.env.npm_execpath, 'run', 'check']);
  run(process.execPath, [process.env.npm_execpath, 'run', 'build']);
  run(process.execPath, [process.env.npm_execpath, 'test']);
  run(process.execPath, ['--test', '--test-timeout=600000', 'test/updates.ui.e2e.mjs'], { PENSIVE_TEST_UPDATES: '1' });
  run(process.execPath, ['scripts/package-mac.mjs'], { PENSIVE_RELEASE_VERSION: version, PENSIVE_RELEASE_ASSETS: '1' });
  run(process.execPath, [process.env.npm_execpath, 'run', 'test:ui'], { PENSIVE_APP: join(scratch, 'release/Pensive-darwin-arm64/Pensive.app') });
  for (const name of expected) await rename(join(scratch, 'release/assets', name), join(assets, name));
} finally {
  await rm(scratch, { recursive: true, force: true });
}
if (git('rev-parse', 'HEAD') !== commit || git('status', '--porcelain') || git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0] !== commit) {
  throw new Error('Main changed during the build. Start again from a clean checkout.');
}
const range = previous ? previous.tag_name + '..HEAD' : 'HEAD';
const notes = previous
  ? git('log', '--no-merges', '--format=- %s (%h)', range).slice(0, 90_000) || '- Maintenance release.'
  : `- Read PDFs, EPUBs and saved web articles offline.
- Highlight passages, take notes and resume where you left off.
- Discuss selected text with your local Codex or Grok Build agent.
- Back up and restore your library, including notes and chats.`;
changes = [{ version, notes }, ...changes].slice(0, 100);
while (Buffer.byteLength(JSON.stringify(changes)) > 800_000 && changes.length > 1) changes.pop();
const archives = {};
const checksums = [];
for (const name of expected) {
  const path = join(assets, name);
  const length = (await stat(path)).size;
  if (length <= 0 || length > 2_000_000_000) throw new Error('Unexpected artifact size: ' + name);
  const bytes = await readFile(path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  checksums.push(`${sha256}  ${name}`);
  if (name.endsWith('.zip')) {
    archives.arm64 = { size: length, sha256, signature: sign(null, bytes, privateKey).toString('base64') };
  }
}
const payload = Buffer.from(JSON.stringify({ version, minimumVersion, changes, assets: archives }));
const metadata = JSON.stringify({ payload: payload.toString('base64'), signature: sign(null, payload, privateKey).toString('base64') });
await writeFile(join(assets, 'update.json'), metadata + '\n');
checksums.push(`${createHash('sha256').update(metadata + '\n').digest('hex')}  update.json`);
await writeFile(join(assets, 'SHA256SUMS.txt'), checksums.join('\n') + '\n');
const releaseNotes = `## Pensive ${version} for Apple silicon\n\n[Download Pensive for macOS 13 or later](https://github.com/${repository}/releases/download/${tag}/Pensive-mac-arm64.dmg) · [Installation guide](https://kasahs.github.io/Pensive/docs/getting-started/installation.html)\n\nOpen the DMG, drag Pensive into Applications, then launch it from there.\n\n## Changes in ${version}\n\n${notes}\n\n${minimumVersion === version ? '**Critical update required.**\n\n' : ''}Mac downloads are ad-hoc signed. First launch may require explicit approval in System Settings. See the installation guide on the Pensive website.\n`;
await writeFile(join(assets, 'notes.md'), releaseNotes);
const uploads = [...expected, 'update.json', 'SHA256SUMS.txt'];
if (!existingTag) git('tag', ...(required ? ['-a', '-m', 'update: required'] : []), tag, commit);
git('push', 'origin', 'refs/tags/' + tag);
console.log('Release files:', assets);
if (prepare) {
  console.log('Tag pushed. Attach', uploads.join(', '), 'to the GitHub release and use notes.md as the description.');
  process.exit(0);
}
let existing;
try { existing = JSON.parse(gh(['release', 'view', tag, '--repo', repository, '--json', 'isDraft,assets'], { stdio: ['ignore', 'pipe', 'pipe'] })); }
catch (error) { if (!/release not found/i.test(String(error.stderr))) throw error; }
if (existing) {
  if (!existing.isDraft || existing.assets.some(asset => !uploads.includes(asset.name))) throw new Error('Existing release is published or has unexpected assets.');
  gh(['release', 'upload', tag, ...uploads.map(name => join(assets, name)), '--clobber', '--repo', repository], { stdio: 'inherit' });
  gh(['release', 'edit', tag, '--notes-file', join(assets, 'notes.md'), '--repo', repository], { stdio: 'inherit' });
} else {
  gh(['release', 'create', tag, ...uploads.map(name => join(assets, name)), '--verify-tag', '--draft', '--title', `Pensive ${version}`, '--notes-file', join(assets, 'notes.md'), '--repo', repository], { stdio: 'inherit' });
}
const draft = JSON.parse(gh(['release', 'view', tag, '--repo', repository, '--json', 'isDraft,assets']));
if (!draft.isDraft || draft.assets.length !== uploads.length || uploads.some(name => !draft.assets.some(asset => asset.name === name && asset.state === 'uploaded'))) throw new Error('Incomplete release draft.');
gh(['release', 'edit', tag, '--draft=false', '--latest', '--repo', repository], { stdio: 'inherit' });
