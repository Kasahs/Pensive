// Applies document, highlight, and note rules before committing library changes.
import { randomUUID } from 'node:crypto';
import { open, readFile, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute } from 'node:path';
import { articleReaderFormatVersion, articleResourceBytes } from '../shared/model.js';
import type { AgentId, ArticleResource, ArticleSnapshot, DocumentRecord, Passage, Position, Thread } from '../shared/model.js';
import { blobPath, documentRow, documentView, noteView, passageKey, threadRow, threadView, transaction } from './storage.js';
import type { DocumentRow, Storage } from './storage.js';
import { copyVerifiedFile, fileDigest, storeBuffer } from './files.js';
import { extractArticle, publicUrl } from './web.js';

export function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

export function requireDocument(storage: Storage, id: string): DocumentRow {
  return documentRow(storage, id) ?? fail(404, 'This document is no longer in the library.');
}

async function identifyFile(path: string) {
  if (!isAbsolute(path)) fail(400, 'Choose a file on this Mac.');
  const initial = await stat(path).catch(() => fail(404, 'The file is unavailable.'));
  if (!initial.isFile()) fail(400, 'Select a PDF or EPUB file.');
  const extension = extname(path).toLowerCase();
  const file = await open(path, 'r');
  const header = Buffer.alloc(1024);
  try { await file.read(header, 0, header.length, 0); } finally { await file.close(); }
  const kind = extension === '.pdf' && header.includes(Buffer.from('%PDF-')) ? 'pdf' : extension === '.epub' && header[0] === 0x50 && header[1] === 0x4b ? 'epub' : undefined;
  if (!kind) fail(400, 'Reader opens PDF and EPUB files.');
  const digest = await fileDigest(path);
  const final = await stat(path);
  if (initial.mtimeMs !== final.mtimeMs || initial.size !== final.size || initial.ino !== final.ino) {
    fail(409, 'The file changed while Reader was opening it. Try again.');
  }
  return { kind, digest, size: final.size, mtime: final.mtimeMs, mime: kind === 'pdf' ? 'application/pdf' : 'application/epub+zip' };
}

export async function addFile(storage: Storage, path: string): Promise<DocumentRecord> {
  const file = await identifyFile(path);
  const existing = storage.db.prepare('SELECT id FROM documents WHERE kind=? AND digest=?').get(file.kind, file.digest);
  const now = new Date().toISOString();
  const id = existing ? String(existing.id) : randomUUID();
  if (existing) storage.db.prepare('UPDATE documents SET path=?,size=?,mtime=?,opened_at=? WHERE id=?').run(path, file.size, file.mtime, now, id);
  else storage.db.prepare(`INSERT INTO documents(id,kind,title,path,digest,mime,size,mtime,created_at,opened_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id, file.kind, basename(path, extname(path)), path, file.digest, file.mime, file.size, file.mtime, now, now);
  return documentView(storage, requireDocument(storage, id));
}

export async function relinkFile(storage: Storage, id: string, path: string): Promise<DocumentRecord> {
  const row = requireDocument(storage, id);
  const file = await identifyFile(path);
  if (row.digest !== file.digest || row.kind !== file.kind) fail(409, 'This file differs from the original. Choose the same edition to recover its highlights.');
  storage.db.prepare('UPDATE documents SET path=?,size=?,mtime=?,opened_at=? WHERE id=?').run(path, file.size, file.mtime, new Date().toISOString(), id);
  return documentView(storage, requireDocument(storage, id));
}

export async function retainFile(storage: Storage, id: string): Promise<DocumentRecord> {
  const row = requireDocument(storage, id);
  if (!row.pinned) {
    if (!row.path) fail(404, 'Relink the original file first.');
    await copyVerifiedFile(row.path, blobPath(storage.root, row.digest), row.digest);
    storage.db.prepare('UPDATE documents SET pinned=1 WHERE id=?').run(id);
  }
  return documentView(storage, requireDocument(storage, id));
}

export async function sourceFile(storage: Storage, row: DocumentRow): Promise<string> {
  if (row.kind === 'article' && row.article_snapshot && row.pinned && row.reader_format !== articleReaderFormatVersion) {
    await prepareReaderCopy(storage, row);
    const current = requireDocument(storage, row.id);
    if (!current.pinned) fail(409, 'The article was refreshed. Open Reader mode again.');
    return blobPath(storage.root, current.digest);
  }
  if (row.pinned) return blobPath(storage.root, row.digest);
  if (row.kind === 'article') fail(404, 'This article has no Reader mode copy.');
  if (!row.path) fail(404, 'Relink the original file to open it.');
  const info = await stat(row.path).catch(() => fail(404, 'The original file moved. Relink it to continue.'));
  if (!info.isFile() || info.size !== row.size || info.mtimeMs !== row.mtime) {
    if (!info.isFile() || await fileDigest(row.path) !== row.digest) fail(409, 'The original file changed. Relink an exact copy to keep its highlights.');
    storage.db.prepare('UPDATE documents SET size=?,mtime=? WHERE id=?').run(info.size, info.mtimeMs, row.id);
  }
  return row.path;
}

export function addArticle(storage: Storage, input: string): DocumentRecord {
  let requested: URL;
  try { requested = publicUrl(input); } catch { return fail(400, 'Enter a public HTTP or HTTPS article link.'); }
  const existing = storage.db.prepare('SELECT * FROM documents WHERE url=? OR final_url=?').get(requested.href, requested.href) as unknown as DocumentRow | undefined;
  if (existing) return touch(storage, existing);
  const id = randomUUID();
  const now = new Date().toISOString();
  storage.db.prepare(`INSERT INTO documents(id,kind,title,url,final_url,digest,mime,size,created_at,opened_at)
    VALUES(?,'article',?,?,?,'','text/html; charset=utf-8',0,?,?)`).run(id, requested.hostname, input, requested.href, now, now);
  return documentView(storage, requireDocument(storage, id));
}

export function updateArticleTitle(storage: Storage, row: DocumentRow, title: string): DocumentRecord {
  if (row.kind !== 'article' || !row.url) fail(404, 'This document is not a web article.');
  storage.db.prepare('UPDATE documents SET title=? WHERE id=?').run(title, row.id);
  return documentView(storage, { ...row, title });
}

export async function prepareReaderCopy(storage: Storage, row: DocumentRow): Promise<DocumentRecord> {
  if (row.kind !== 'article') fail(404, 'This document is not a web article.');
  const previous = documentView(storage, row);
  if (previous.readerCopy) return previous;
  if (!row.article_snapshot) fail(409, 'Open the web page before using Reader mode.');
  try {
    const snapshot = JSON.parse(row.article_snapshot) as ArticleSnapshot;
    const resources = new Map(snapshot.resources.map(resource => [resource.url, resource]));
    for (const graphic of snapshot.reader?.graphics ?? []) {
      resources.set(graphic.url, { ...graphic, status: 200, headers: { 'content-type': 'image/png' } } satisfies ArticleResource);
    }
    const root = resources.get(snapshot.url);
    const digest = snapshot.reader?.digest ?? snapshot.renderedDigest ?? root?.digest;
    if (!digest) fail(404, 'The saved web page is unavailable.');
    const content = await readFile(blobPath(storage.root, digest));
    const mime = snapshot.reader || snapshot.renderedDigest ? 'text/html; charset=utf-8' : root?.headers['content-type'];
    const article = await extractArticle({ url: new URL(snapshot.url), content, mime });
    const imageType = /^image\/(jpeg|png|apng|gif|webp|avif|svg\+xml)(;|$)/i;
    const inline = new Map<string, string>();
    const images = await Promise.all(article.images.map(async sources => {
      // Use the responsive variant Chromium actually saved, including redirected and lazy image URLs.
      for (let source of sources) {
        if (source.startsWith('data:')) continue;
        for (let hop = 0; hop < 5; hop++) {
          const url = new URL(source);
          url.hash = '';
          const resource = resources.get(url.href);
          if (resource?.digest && imageType.test(resource.headers['content-type'] ?? '')) return resource.digest;
          if (!resource?.headers.location) break;
          source = new URL(resource.headers.location, url).href;
        }
      }
      for (const source of sources) {
        if (!source.startsWith('data:')) continue;
        try {
          const response = await fetch(source);
          const mime = response.headers.get('content-type') ?? '';
          if (!imageType.test(mime)) continue;
          const bytes = Buffer.from(await response.arrayBuffer());
          if (!bytes.length || bytes.length > articleResourceBytes) continue;
          const digest = await storeBuffer(storage.root, bytes);
          inline.set(digest, mime);
          return digest;
        } catch { /* An unparseable inline image has no usable bytes. */ }
      }
    }));
    // Only rewrite attributes on actual image elements. A source-code example can contain this literal text.
    const html = article.html.replace(/<img\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/g, tag =>
      tag.replace(/ data-reader-image="(\d+)"/, (_, index: string) => {
        const image = images[Number(index)];
        return image ? ` data-reader-asset="${image}"` : ' data-reader-missing="true"';
      }));
    const bytes = Buffer.from(html);
    const readerDigest = await storeBuffer(storage.root, bytes);
    // A refresh can finish while Readability is still working on the previous version.
    transaction(storage, () => {
      const saved = storage.db.prepare(`UPDATE documents SET byline=?,excerpt=?,digest=?,size=?,pinned=1,reader_format=?
        WHERE id=? AND article_snapshot=?`).run(article.byline ?? '', article.excerpt?.slice(0, 400) ?? '', readerDigest, bytes.length, articleReaderFormatVersion, row.id, row.article_snapshot);
      if (!saved.changes) fail(409, 'The page refreshed while Reader mode was being prepared. Try again.');
      const add = storage.db.prepare('INSERT OR IGNORE INTO assets(document_id,digest,mime) VALUES(?,?,?)');
      for (const [digest, mime] of inline) add.run(row.id, digest, mime);
    });
    return documentView(storage, requireDocument(storage, row.id));
  } catch (error) {
    if (error && typeof error === 'object' && 'status' in error) throw error;
    return fail(422, error instanceof Error ? error.message : 'Reader mode could not prepare this article.');
  }
}

async function saveArticle(storage: Storage, article: { title: string; byline: string; excerpt: string; html: string; url: string | null; finalUrl: string; images: { digest: string; mime: string }[] }): Promise<string> {
  const bytes = Buffer.from(article.html, 'utf8');
  const digest = await storeBuffer(storage.root, bytes);
  const now = new Date().toISOString();
  return transaction(storage, () => {
    // Another client may have imported the same redirected URL during the download.
    const saved = storage.db.prepare('SELECT id FROM documents WHERE final_url=?').get(article.finalUrl);
    if (saved) return String(saved.id);
    const id = randomUUID();
    storage.db.prepare(`INSERT INTO documents(id,kind,title,byline,url,final_url,excerpt,digest,mime,size,pinned,created_at,opened_at)
      VALUES(?,'article',?,?,?,?,?,?,?, ?,1,?,?)`).run(id, article.title, article.byline, article.url, article.finalUrl, article.excerpt.slice(0, 400), digest, 'text/html; charset=utf-8', bytes.length, now, now);
    const add = storage.db.prepare('INSERT OR IGNORE INTO assets(document_id,digest,mime) VALUES(?,?,?)');
    for (const image of article.images) add.run(id, image.digest, image.mime);
    return id;
  });
}

export async function openSample(storage: Storage): Promise<DocumentRecord> {
  const id = await saveArticle(storage, {
    title: 'The art of paying attention', byline: 'Reader · Sample', excerpt: 'A short essay for trying highlights, notes, and conversations.',
    url: null, finalUrl: 'reader:sample-attention', images: [],
    html: `<p>There is a small pause just before a good question. The sentence is still in front of you, but you have stopped moving through it. Something did not quite fit, or something fit more neatly than you expected. That pause is often where the reading begins.</p>
<p>A margin gives the pause somewhere to live. A mark is a promise to return. A note explains what felt worth keeping, even when the explanation is as small as “I disagree” or “This reminds me of the first chapter.”</p>
<h2>Read at two speeds</h2><p>Move quickly enough to hear the author’s argument as a whole. Then return slowly to the places where it changes direction. Read those sentences out loud. Notice the examples that are doing more work than their size suggests.</p>
<blockquote><p>A useful note records the moment your understanding changed.</p></blockquote>
<p>You can test an idea by asking what would make it false, or by writing a new example that the author did not supply. The question belongs beside the passage, where you can find it again.</p>
<h2>Leave a way back</h2><p>Some questions can wait. What matters is being able to return to the exact words, see what you first thought about them, and decide whether you still think the same thing.</p>`,
  });
  return touch(storage, requireDocument(storage, id));
}

export function touch(storage: Storage, row: DocumentRow): DocumentRecord {
  const opened_at = new Date().toISOString();
  storage.db.prepare('UPDATE documents SET opened_at=? WHERE id=?').run(opened_at, row.id);
  return documentView(storage, { ...row, opened_at });
}

export function savePosition(storage: Storage, id: string, position: Position): void {
  // A write from an older client replaces the CFI and clears its parser version together.
  const patch = position.cfi === undefined ? position : { ...position, cfiVersion: position.cfiVersion ?? null };
  storage.db.prepare('UPDATE documents SET position=json_patch(position, ?) WHERE id=?').run(JSON.stringify(patch), id);
}

export function addHighlight(storage: Storage, id: string, passage: Passage): string {
  const doc = requireDocument(storage, id);
  if (doc.kind !== passage.anchor.kind) fail(400, 'The passage belongs to another document format.');
  const key = passageKey(passage);
  const existing = storage.db.prepare('SELECT id FROM highlights WHERE document_id=? AND location_key=?').get(id, key);
  if (existing) return String(existing.id);
  const highlightId = randomUUID();
  storage.db.prepare('INSERT INTO highlights(id,document_id,location_key,passage,created_at) VALUES(?,?,?,?,?)')
    .run(highlightId, id, key, JSON.stringify(passage), new Date().toISOString());
  return highlightId;
}

export function addNote(storage: Storage, highlightId: string, body: string) {
  if (!storage.db.prepare('SELECT id FROM highlights WHERE id=?').get(highlightId)) fail(404, 'The highlight is unavailable.');
  const note = { id: randomUUID(), highlight_id: highlightId, body, revision: 1, updated_at: new Date().toISOString() };
  storage.db.prepare('INSERT INTO notes(id,highlight_id,body,revision,updated_at) VALUES(?,?,?,?,?)').run(note.id, highlightId, body, 1, note.updated_at);
  return noteView(note);
}

export function updateNote(storage: Storage, id: string, revision: number, body: string) {
  const updated_at = new Date().toISOString();
  const row = storage.db.prepare('UPDATE notes SET body=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? RETURNING highlight_id')
    .get(body, updated_at, id, revision);
  if (!row) fail(409, 'This note changed in another window. Reopen it before saving.');
  return noteView({ id, highlight_id: String(row.highlight_id), body, revision: revision + 1, updated_at });
}

export function addThread(storage: Storage, documentId: string, highlightId: string | undefined, agent: AgentId): Thread {
  const doc = requireDocument(storage, documentId);
  let title = 'Document chat';
  if (highlightId) {
    const row = storage.db.prepare('SELECT passage FROM highlights WHERE id=? AND document_id=?').get(highlightId, documentId);
    if (!row) fail(404, 'The highlight is unavailable in this document.');
    title = (JSON.parse(String(row.passage)) as Passage).quote.replace(/\s+/g, ' ').slice(0, 78) || doc.title;
  }
  const id = randomUUID();
  return transaction(storage, () => {
    storage.db.prepare('INSERT INTO threads(id,document_id,highlight_id,agent,title,created_at) VALUES(?,?,?,?,?,?)')
      .run(id, documentId, highlightId ?? null, agent, title, new Date().toISOString());
    if (highlightId) linkHighlight(storage, id, highlightId);
    return threadView(threadRow(storage, id)!);
  });
}

export function linkHighlight(storage: Storage, threadId: string, highlightId: string): void {
  const linked = storage.db.prepare(`SELECT h.id FROM highlights h JOIN threads t ON t.document_id=h.document_id
    WHERE t.id=? AND h.id=?`).get(threadId, highlightId);
  if (!linked) fail(404, 'The highlight is unavailable in this conversation’s document.');
  storage.db.prepare('INSERT INTO thread_highlights(thread_id,highlight_id) VALUES(?,?) ON CONFLICT DO NOTHING').run(threadId, highlightId);
}
