// Publishes a complete web cache and expires the Reader copy derived from its previous revision.
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { z } from 'zod';
import { articleArchiveBytes, articleGraphicsBytes, articleReaderBytes, articleReaderVersion, articleResourceBytes, articleResourceCount } from '../shared/model.js';
import type { ArticleSnapshot } from '../shared/model.js';
import { storeBuffer } from './files.js';
import { fail, requireDocument } from './library.js';
import { blobPath, documentView, transaction } from './storage.js';
import type { DocumentRow, Storage } from './storage.js';

export const articleDigest = /^[a-f0-9]{64}$/;
const archiveUrl = z.httpUrl().max(4096).refine(value => {
  const url = new URL(value);
  return !url.hash && !url.username && !url.password;
});
const archiveHeader = z.string().regex(/^[a-z0-9-]+$/).max(80);
export const snapshotInput = z.object({
  url: archiveUrl,
  title: z.string().trim().min(1).max(400).optional(),
  renderedDigest: z.string().regex(articleDigest).optional(),
  resources: z.array(z.object({
    url: archiveUrl, digest: z.string().regex(articleDigest).optional(),
    status: z.union([z.literal(200), z.literal(204), z.literal(301), z.literal(302), z.literal(303), z.literal(307), z.literal(308)]),
    headers: z.record(archiveHeader, z.string().max(16_384).regex(/^[^\r\n\0]*$/)),
  })).min(1).max(articleResourceCount),
  reader: z.object({
    version: z.literal(articleReaderVersion),
    digest: z.string().regex(articleDigest),
    graphics: z.array(z.object({
      url: z.string().regex(/^https:\/\/reader-graphics\.invalid\/[a-f0-9]{64}\.png$/),
      digest: z.string().regex(articleDigest),
    })).max(articleResourceCount),
  }).optional(),
});

export function requireWebArticle(row: DocumentRow): void {
  if (row.kind !== 'article' || !row.url) fail(404, 'This document is not a web article.');
}

export async function saveSnapshotAsset(storage: Storage, digest: string, bytes: Buffer): Promise<void> {
  if (!articleDigest.test(digest)) fail(400, 'Invalid article asset checksum.');
  if (createHash('sha256').update(bytes).digest('hex') !== digest) fail(400, 'The article asset checksum did not match.');
  await storeBuffer(storage.root, bytes);
}

export async function saveSnapshot(storage: Storage, row: DocumentRow, snapshot: ArticleSnapshot, expected?: string) {
  const root = snapshot.resources.find(resource => resource.url === snapshot.url);
  if (root?.status !== 200 || !root.digest || !/^application\/xhtml\+xml\b|^text\/html\b/i.test(root.headers['content-type'] ?? '')) {
    fail(422, 'The web page was unavailable when Pensive saved it.');
  }
  const files = new Map<string, string>();
  const urls = new Set<string>();
  for (const resource of snapshot.resources) {
    if (urls.has(resource.url) || (resource.status === 200 && !resource.digest)) fail(400, 'Invalid archived resource.');
    urls.add(resource.url);
    if (resource.digest) files.set(resource.digest, resource.headers['content-type'] ?? 'application/octet-stream');
  }
  if (snapshot.renderedDigest) files.set(snapshot.renderedDigest, 'text/html; charset=utf-8');
  let bytes = 0;
  for (const digest of files.keys()) {
    const info = await stat(blobPath(storage.root, digest)).catch(() => fail(409, 'An article asset was not saved. Try saving the page again.'));
    const limit = digest === snapshot.renderedDigest ? articleReaderBytes : articleResourceBytes;
    if (!info.isFile() || info.size > limit) fail(400, 'Invalid article asset.');
    bytes += info.size;
  }
  if (bytes > articleArchiveBytes) fail(413, 'This article exceeds the offline save limit.');
  if (snapshot.reader) {
    const readerInfo = await stat(blobPath(storage.root, snapshot.reader.digest)).catch(() => fail(409, 'The Reader article was not saved.'));
    if (!readerInfo.isFile() || readerInfo.size > articleReaderBytes) fail(400, 'Invalid Reader article.');
    files.set(snapshot.reader.digest, 'text/html; charset=utf-8');
    let graphicsBytes = 0;
    for (const graphic of snapshot.reader.graphics) {
      if (graphic.url !== `https://reader-graphics.invalid/${graphic.digest}.png`) fail(400, 'Invalid article graphic.');
      const info = await stat(blobPath(storage.root, graphic.digest)).catch(() => fail(409, 'An article graphic was not saved.'));
      if (!info.isFile() || info.size > articleResourceBytes) fail(400, 'Invalid article graphic.');
      graphicsBytes += info.size;
      files.set(graphic.digest, 'image/png');
    }
    if (graphicsBytes > articleGraphicsBytes) fail(413, 'The article graphics exceed the local save limit.');
  }
  const revision = JSON.stringify(snapshot);
  transaction(storage, () => {
    if (expected && createHash('sha256').update(requireDocument(storage, row.id).article_snapshot ?? '').digest('hex') !== expected) {
      fail(409, 'The web page changed while its graphics were being prepared.');
    }
    const add = storage.db.prepare('INSERT OR IGNORE INTO assets(document_id,digest,mime) VALUES(?,?,?)');
    for (const [digest, mime] of files) add.run(row.id, digest, mime);
    storage.db.prepare(`UPDATE documents SET article_snapshot=?,title=COALESCE(?,title),
      digest='',size=0,pinned=0,reader_format=0,byline=NULL,excerpt=NULL WHERE id=? AND article_snapshot IS NOT ?`)
      .run(revision, snapshot.title ?? null, row.id, revision);
  });
  return documentView(storage, requireDocument(storage, row.id));
}
