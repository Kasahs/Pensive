// Owns the versioned SQLite profile, record queries, and content-addressed file paths.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { articleReaderFormatVersion, articleReaderVersion, defaultTint } from '../shared/model.js';
import type { AgentId, ArticleSnapshot, DocumentDetail, DocumentKind, DocumentRecord, Highlight, Note, Passage, Position, Settings, Thread, Turn } from '../shared/model.js';

export interface Storage { root: string; db: DatabaseSync }
export interface DocumentRow {
  id: string; kind: DocumentKind; title: string; byline: string | null;
  url: string | null; final_url: string | null; excerpt: string | null;
  path: string | null; digest: string; mime: string; size: number; mtime: number;
  pinned: number; position: string; created_at: string; opened_at: string;
  article_snapshot: string | null;
  reader_format: number;
}

export const schemaVersion = 5;
export const defaultSettings: Settings = { agent: 'codex', theme: 'system', tint: defaultTint, motion: 'system', executables: {} };

export function openStorage(root: string): Storage {
  mkdirSync(join(root, 'blobs'), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(root, 'reader.sqlite'));
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
  if (version > schemaVersion) {
    db.close();
    throw new Error('This library was created by a newer version of Pensive.');
  }
  if (version === 0) db.exec(`
    BEGIN;
    CREATE TABLE documents (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, byline TEXT,
      url TEXT, final_url TEXT UNIQUE, excerpt TEXT, path TEXT, digest TEXT NOT NULL,
      mime TEXT NOT NULL, size INTEGER NOT NULL, mtime REAL NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0, position TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL, opened_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX document_file ON documents(kind, digest) WHERE kind != 'article';
    CREATE INDEX document_recents ON documents(opened_at DESC);
    CREATE INDEX document_url ON documents(url);
    CREATE TABLE assets (
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      digest TEXT NOT NULL, mime TEXT NOT NULL, PRIMARY KEY (document_id, digest)
    );
    CREATE TABLE highlights (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      location_key TEXT NOT NULL, passage TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE (document_id, location_key)
    );
    CREATE TABLE notes (
      id TEXT PRIMARY KEY, highlight_id TEXT NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
      body TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL
    );
    CREATE INDEX notes_highlight ON notes(highlight_id);
    CREATE TABLE threads (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      highlight_id TEXT REFERENCES highlights(id) ON DELETE SET NULL,
      agent TEXT NOT NULL, title TEXT NOT NULL, session_id TEXT, session_host TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX threads_document ON threads(document_id, created_at);
    CREATE INDEX threads_highlight ON threads(highlight_id);
    CREATE TABLE turns (
      id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      record TEXT NOT NULL
    );
    CREATE INDEX turns_thread ON turns(thread_id);
    CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    PRAGMA user_version=1;
    COMMIT;
  `);
  if (version < 2) db.exec(`
    BEGIN;
    ALTER TABLE documents ADD COLUMN article_snapshot TEXT;
    PRAGMA user_version=2;
    COMMIT;
  `);
  if (version < 3) db.exec(`
    BEGIN;
    CREATE TABLE thread_highlights (
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      highlight_id TEXT NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
      PRIMARY KEY (thread_id, highlight_id)
    );
    CREATE INDEX thread_highlights_highlight ON thread_highlights(highlight_id);
    INSERT INTO thread_highlights SELECT id, highlight_id FROM threads WHERE highlight_id IS NOT NULL;
    PRAGMA user_version=3;
    COMMIT;
  `);
  if (version < 4) db.exec(`
    BEGIN;
    ALTER TABLE documents ADD COLUMN reader_format INTEGER NOT NULL DEFAULT 0;
    PRAGMA user_version=4;
    COMMIT;
  `);
  if (version < 5) db.exec(`
    BEGIN;
    ALTER TABLE thread_highlights ADD COLUMN added_at TEXT;
    UPDATE thread_highlights SET added_at=(SELECT t.created_at FROM threads t WHERE t.id=thread_id AND t.highlight_id=thread_highlights.highlight_id);
    PRAGMA user_version=5;
    COMMIT;
  `);
  return { root, db };
}

export function transaction<T>(storage: Storage, write: () => T): T {
  storage.db.exec('BEGIN IMMEDIATE');
  try {
    const result = write();
    storage.db.exec('COMMIT');
    return result;
  } catch (error) {
    storage.db.exec('ROLLBACK');
    throw error;
  }
}

export function blobPath(root: string, digest: string): string {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid content checksum.');
  return join(root, 'blobs', digest.slice(0, 2), digest);
}

export function documentRow(storage: Storage, id: string): DocumentRow | undefined {
  return storage.db.prepare('SELECT * FROM documents WHERE id=?').get(id) as unknown as DocumentRow | undefined;
}

export function documentView(storage: Storage, row: DocumentRow): DocumentRecord {
  const libraryCopy = Boolean(row.pinned && existsSync(blobPath(storage.root, row.digest)));
  const readerGraphics = row.article_snapshot ? (JSON.parse(row.article_snapshot) as ArticleSnapshot).reader?.version === articleReaderVersion : false;
  const readerCopy = libraryCopy && (!row.article_snapshot || row.reader_format === articleReaderFormatVersion);
  return {
    id: row.id, kind: row.kind, title: row.title, byline: row.byline ?? undefined,
    url: row.url ?? undefined, excerpt: row.excerpt ?? undefined,
    position: JSON.parse(row.position) as Position, retained: Boolean(row.pinned),
    available: Boolean(row.url) || (row.pinned ? libraryCopy : Boolean(row.path && existsSync(row.path))),
    ...(row.kind === 'article' ? { offlineCopy: Boolean(row.article_snapshot), readerCopy, readerGraphics } : {}),
    createdAt: row.created_at, openedAt: row.opened_at,
  };
}

export function recentDocuments(storage: Storage): DocumentRecord[] {
  const rows = storage.db.prepare('SELECT * FROM documents ORDER BY opened_at DESC').all() as unknown as DocumentRow[];
  return rows.map(row => documentView(storage, row));
}

type ThreadRow = { id: string; document_id: string; highlight_id: string | null; agent: AgentId; title: string; created_at: string; session_id: string | null; session_host: string | null };

export function threadView(row: ThreadRow, highlightLinks: Thread['highlightLinks'] = row.highlight_id ? [{ highlightId: row.highlight_id, addedAt: row.created_at }] : []): Thread {
  return { id: row.id, documentId: row.document_id, highlightId: row.highlight_id ?? undefined, highlightIds: highlightLinks.map(link => link.highlightId), highlightLinks, agent: row.agent, title: row.title, createdAt: row.created_at };
}

export function threadRow(storage: Storage, id: string): ThreadRow | undefined {
  return storage.db.prepare('SELECT * FROM threads WHERE id=?').get(id) as unknown as ThreadRow | undefined;
}

type NoteRow = { id: string; highlight_id: string; body: string; revision: number; updated_at: string };

export function noteView(row: NoteRow): Note {
  return { id: row.id, highlightId: row.highlight_id, body: row.body, revision: row.revision, updatedAt: row.updated_at };
}

export function readDetail(storage: Storage, row: DocumentRow): DocumentDetail {
  const threadRows = storage.db.prepare('SELECT * FROM threads WHERE document_id=? ORDER BY created_at, rowid').all(row.id) as unknown as ThreadRow[];
  const links = storage.db.prepare(`SELECT th.thread_id, th.highlight_id, th.added_at FROM thread_highlights th
    JOIN threads t ON t.id=th.thread_id WHERE t.document_id=? ORDER BY th.rowid`).all(row.id) as { thread_id: string; highlight_id: string; added_at: string | null }[];
  const notes = (storage.db.prepare(`SELECT n.* FROM notes n JOIN highlights h ON h.id=n.highlight_id
    WHERE h.document_id=? ORDER BY n.rowid`).all(row.id) as unknown as NoteRow[]).map(noteView);
  const groupedNotes = new Map<string, Note[]>();
  const counts = new Map<string, number>();
  const linkedHighlights = new Map<string, Thread['highlightLinks']>();
  for (const link of links) {
    const group = linkedHighlights.get(link.thread_id);
    const attachment = { highlightId: link.highlight_id, addedAt: link.added_at ?? undefined };
    if (group) group.push(attachment);
    else linkedHighlights.set(link.thread_id, [attachment]);
    counts.set(link.highlight_id, (counts.get(link.highlight_id) ?? 0) + 1);
  }
  const threads = threadRows.map(thread => threadView(thread, linkedHighlights.get(thread.id) ?? []));
  for (const note of notes) {
    const group = groupedNotes.get(note.highlightId);
    if (group) group.push(note);
    else groupedNotes.set(note.highlightId, [note]);
  }
  const highlights = storage.db.prepare('SELECT id, passage, created_at FROM highlights WHERE document_id=?').all(row.id).map(saved => {
    const id = String(saved.id);
    return {
      ...JSON.parse(String(saved.passage)) as Passage, id, documentId: row.id, createdAt: String(saved.created_at),
      notes: groupedNotes.get(id) ?? [], threadCount: counts.get(id) ?? 0,
    } satisfies Highlight;
  });
  highlights.sort((a, b) => {
    const left = a.anchor;
    const right = b.anchor;
    if (left.kind === 'pdf' && right.kind === 'pdf') return left.pages[0].page - right.pages[0].page || left.pages[0].start - right.pages[0].start;
    if (left.kind === 'article' && right.kind === 'article') return left.start - right.start;
    if (left.kind === 'epub' && right.kind === 'epub') return left.cfi.localeCompare(right.cfi, 'en', { numeric: true });
    return a.createdAt.localeCompare(b.createdAt);
  });
  return { document: documentView(storage, row), highlights, threads };
}

export function readTurns(storage: Storage, threadId: string): Turn[] {
  return storage.db.prepare('SELECT record FROM turns WHERE thread_id=? ORDER BY rowid').all(threadId).map(row => JSON.parse(String(row.record)) as Turn);
}

export function writeTurn(storage: Storage, turn: Turn): void {
  storage.db.prepare('INSERT INTO turns(id,thread_id,record) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record').run(turn.id, turn.threadId, JSON.stringify(turn));
}

export function recoverTurns(storage: Storage): void {
  const rows = storage.db.prepare("SELECT record FROM turns WHERE json_extract(record, '$.status')='streaming'").all();
  transaction(storage, () => {
    for (const row of rows) {
      const turn = JSON.parse(String(row.record)) as Turn;
      writeTurn(storage, { ...turn, status: 'failed', error: 'Pensive stopped before this reply finished.' });
    }
  });
}

export function readSettings(storage: Storage): Settings {
  const row = storage.db.prepare("SELECT value FROM config WHERE key='settings'").get();
  return { ...defaultSettings, executables: {}, ...(row ? JSON.parse(String(row.value)) as Partial<Settings> : {}) };
}

export function saveSettings(storage: Storage, settings: Settings): void {
  storage.db.prepare("INSERT INTO config(key,value) VALUES('settings',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(settings));
}

export function passageKey(passage: Passage): string {
  const a = passage.anchor;
  const location = a.kind === 'pdf' ? a.pages.map(p => [p.page, p.start, p.end]) : a.kind === 'article' ? [a.start, a.end] : a.cfi;
  return createHash('sha256').update(JSON.stringify([location, passage.quote])).digest('hex');
}
