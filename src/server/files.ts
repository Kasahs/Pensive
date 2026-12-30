// Verifies file bytes and publishes complete blobs and portable library backups atomically.
import { backup, DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { blobPath, schemaVersion } from './storage.js';
import type { DocumentRow, Storage } from './storage.js';

export async function fileDigest(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function storeBuffer(root: string, data: Buffer): Promise<string> {
  const digest = createHash('sha256').update(data).digest('hex');
  const target = blobPath(root, digest);
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const temp = `${target}.${randomUUID()}.part`;
  const file = await open(temp, 'wx', 0o600);
  try {
    await file.writeFile(data);
    await file.sync();
    await file.close();
    await rename(temp, target);
  } finally {
    await file.close();
    await rm(temp, { force: true });
  }
  return digest;
}

export async function copyVerifiedFile(source: string, target: string, digest: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const temp = `${target}.${randomUUID()}.part`;
  try {
    await copyFile(source, temp);
    if (await fileDigest(temp) !== digest) throw new Error('The file contents changed. Relink an exact copy first.');
    const file = await open(temp, 'r+');
    try {
      await file.chmod(0o600);
      await file.sync();
    } finally { await file.close(); }
    await rename(temp, target);
  } finally { await rm(temp, { force: true }); }
}

interface BackupManifest { format: 'reader-library'; version: number; createdAt: string; database: string; files: string[] }

export async function exportLibrary(storage: Storage, destination: string): Promise<void> {
  const target = resolve(destination);
  await lstat(target).then(() => { throw new Error('Choose a new location for this backup.'); }, error => {
    if (error.code !== 'ENOENT') throw error;
  });
  const stage = `${target}.${randomUUID()}.part`;
  await mkdir(stage, { mode: 0o700 });
  try {
    const database = join(stage, 'reader.sqlite');
    await backup(storage.db, database);
    const snapshot = new DatabaseSync(database, { readOnly: true });
    let documents: DocumentRow[];
    let assets: { digest: string }[];
    try {
      documents = snapshot.prepare('SELECT * FROM documents').all() as unknown as DocumentRow[];
      assets = snapshot.prepare('SELECT DISTINCT digest FROM assets').all() as { digest: string }[];
    } finally { snapshot.close(); }
    const sources = new Map(assets.map(asset => [asset.digest, blobPath(storage.root, asset.digest)]));
    for (const document of documents) {
      if (document.kind === 'article' && !document.digest) continue;
      if (sources.has(document.digest)) continue;
      if (document.pinned) sources.set(document.digest, blobPath(storage.root, document.digest));
      else {
        if (!document.path || !await stat(document.path).then(s => s.isFile(), () => false)) throw new Error(`Relink “${document.title}” to complete the backup.`);
        sources.set(document.digest, document.path);
      }
    }
    for (const [digest, path] of sources) await copyVerifiedFile(path, blobPath(stage, digest), digest);
    const manifest: BackupManifest = { format: 'reader-library', version: schemaVersion, createdAt: new Date().toISOString(), database: await fileDigest(database), files: [...sources.keys()].sort() };
    await storeManifest(stage, manifest);
    await rename(stage, target);
  } finally { await rm(stage, { force: true, recursive: true }); }
}

async function storeManifest(root: string, manifest: BackupManifest): Promise<void> {
  const file = await open(join(root, 'manifest.json'), 'wx', 0o600);
  try {
    await file.writeFile(`${JSON.stringify(manifest, null, 2)}\n`);
    await file.sync();
  } finally { await file.close(); }
}

export async function restoreLibrary(source: string, destination: string): Promise<void> {
  const target = resolve(destination);
  await lstat(target).then(() => { throw new Error('Restore into a new profile directory.'); }, error => {
    if (error.code !== 'ENOENT') throw error;
  });
  const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8')) as BackupManifest;
  if (manifest.format !== 'reader-library' || !Number.isInteger(manifest.version) || manifest.version < 1 || manifest.version > schemaVersion || !Array.isArray(manifest.files) || !/^[a-f0-9]{64}$/.test(manifest.database)) {
    throw new Error('This folder is not a compatible Pensive backup.');
  }
  const stage = `${target}.${randomUUID()}.part`;
  await mkdir(dirname(stage), { recursive: true, mode: 0o700 });
  await mkdir(stage, { mode: 0o700 });
  try {
    const database = join(stage, 'reader.sqlite');
    await copyVerifiedFile(join(source, 'reader.sqlite'), database, manifest.database);
    for (const digest of new Set(manifest.files)) await copyVerifiedFile(blobPath(source, digest), blobPath(stage, digest), digest);
    const db = new DatabaseSync(database);
    try {
      const records = db.prepare("SELECT digest FROM documents WHERE digest!='' UNION SELECT digest FROM assets").all();
      const provided = new Set(manifest.files);
      if (records.some(row => !provided.has(String(row.digest)))) throw new Error('The backup is missing library files.');
      db.exec("BEGIN; UPDATE documents SET pinned=1 WHERE digest!=''; UPDATE threads SET session_id=NULL,session_host=NULL; COMMIT;");
    } finally { db.close(); }
    await rename(stage, target);
  } finally { await rm(stage, { force: true, recursive: true }); }
}
