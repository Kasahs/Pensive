// Signs the release's update policy and exact archives, then publishes the completed GitHub draft.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, writeFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const { repository, publicKey } = JSON.parse(await readFile('config/release.json', 'utf8'));
const tag = process.env.GITHUB_REF_NAME;
const assets = resolve(process.argv[2] ?? 'release/assets');
const seed = process.env.PENSIVE_UPDATE_SIGNING_KEY;
const versionPattern = /^v(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
if (!versionPattern.test(tag ?? '') || !seed || Buffer.from(seed, 'base64').length !== 32) throw new Error('Missing valid release tag or signing key.');
const version = tag.slice(1);
const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seed, 'base64')]), format: 'der', type: 'pkcs8' });
if (createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') !== publicKey) throw new Error('Release signing secret does not match the packaged update key.');
const gh = (args, options = {}) => execFileSync('gh', args, { encoding: 'utf8', ...options });
const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim();
const compare = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

if (git(['rev-parse', tag + '^{commit}']) !== git(['rev-parse', 'HEAD'])) throw new Error('The checked-out commit differs from the release tag.');
git(['merge-base', '--is-ancestor', 'HEAD', 'origin/main']);
let previous;
try { previous = JSON.parse(gh(['api', `repos/${repository}/releases/latest`], { stdio: ['ignore', 'pipe', 'pipe'] })); }
catch (error) { if (!String(error.stderr).includes('HTTP 404')) throw error; }
let minimumVersion = '0.0.0';
let changes = [];
if (previous) {
  if (!versionPattern.test(previous.tag_name) || compare(version, previous.tag_name.slice(1)) <= 0) throw new Error('Release version must increase.');
  git(['merge-base', '--is-ancestor', previous.tag_name + '^{commit}', 'HEAD']);
  const previousMetadata = JSON.parse(gh(['release', 'download', previous.tag_name, '--repo', repository, '--pattern', 'update.json', '--output', '-']));
  const payload = Buffer.from(previousMetadata.payload, 'base64');
  if (!verify(null, payload, createPublicKey(privateKey), Buffer.from(previousMetadata.signature, 'base64'))) throw new Error('Previous release metadata signature is invalid.');
  const manifest = JSON.parse(payload.toString('utf8'));
  if (manifest.version !== previous.tag_name.slice(1)) throw new Error('Previous metadata version mismatch.');
  minimumVersion = manifest.minimumVersion;
  changes = manifest.changes;
}
const tagMessage = git(['for-each-ref', '--format=%(contents)', 'refs/tags/' + tag]);
if (git(['cat-file', '-t', tag]) === 'tag' && /^update: required\s*$/mi.test(tagMessage)) minimumVersion = version;
const range = previous ? previous.tag_name + '..HEAD' : 'HEAD';
const notes = git(['log', '--no-merges', '--format=- %s (%h)', range]).slice(0, 90_000) || '- Maintenance release.';
changes = [{ version, notes }, ...changes].slice(0, 100);
while (Buffer.byteLength(JSON.stringify(changes)) > 800_000 && changes.length > 1) changes.pop();
const expected = ['Pensive-mac-arm64.dmg', 'Pensive-mac-x64.dmg', 'Pensive-mac-universal.dmg', `Pensive-${version}-mac-arm64.zip`, `Pensive-${version}-mac-x64.zip`];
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
    const arch = name.endsWith('-arm64.zip') ? 'arm64' : 'x64';
    archives[arch] = { size: length, sha256, signature: sign(null, bytes, privateKey).toString('base64') };
  }
}
const payload = Buffer.from(JSON.stringify({ version, minimumVersion, changes, assets: archives }));
const metadata = JSON.stringify({ payload: payload.toString('base64'), signature: sign(null, payload, privateKey).toString('base64') });
await writeFile(join(assets, 'update.json'), metadata + '\n');
checksums.push(`${createHash('sha256').update(metadata + '\n').digest('hex')}  update.json`);
await writeFile(join(assets, 'SHA256SUMS.txt'), checksums.join('\n') + '\n');
const releaseNotes = `## Changes in ${version}\n\n${notes}\n\n${minimumVersion === version ? '**Critical update required.**\n\n' : ''}Mac downloads are ad-hoc signed. First launch may require explicit approval in System Settings. See the installation guide on the Pensive website.\n`;
await writeFile(join(assets, 'notes.md'), releaseNotes);
const uploads = [...expected, 'update.json', 'SHA256SUMS.txt'];
const present = await readdir(assets);
if (uploads.some(name => !present.includes(name))) throw new Error('Missing release artifact.');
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
