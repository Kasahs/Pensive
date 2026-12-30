---
title: "Backup and durable storage — internals and performance"
---

# Backup and durable storage — internals and performance

[User story](./index.md) · [Flows and states](./flows-and-states.md)

## Entities and participating C4 components

Storage, DocumentRow, BackupManifest, schemaVersion, exportLibrary, restoreLibrary, copyVerifiedFile; Metadata store, Blob store and CLI.

## I/O boundaries

SQLite backup and staged file copies, digest verification, flush, rename, migration SQL.

## Heavy compute operations

Crypto hash large files, snapshot projections, manifest serialization.

## Frame Rate & Snappiness Impact

SQLite backup, streaming copy/hash, fsync and staged rename run outside the renderer. Hash work and DB queries share service resources; measure bytes and event-loop wait with a populated library while interacting. Stage failure cleanup preserves the published destination.

See the [shared performance budget](/architecture/performance-budget.md).

## What belongs in SQLite and what belongs in files?

Direct SQLite was selected for keyed relationships, ordering, SQL transactions, portability via its backup API, and simple versioned migrations with little local infrastructure. Document IDs identify domain records, passage IDs survive relinks and many-to-many relationships, and revision checks protect note edits. Large book/media bytes belong in the filesystem so PDF range reads and asset streams do not allocate buffers inside the DB or require copying large objects into each row. JSON fields represent bounded structured positions, passages and turns without an ORM. The tradeoff is more explicit queries, growing serialized turn JSON and the need to coordinate file publication with DB writes. WAL and a single profile service support durable writes, but multi-client positions still use last-commit semantics. The storage schema is the durable contract.

## C4 level 4 · Code/data view — Metadata store schema v5 {#view-storage-er}

**Key** Metadata store code/data view: table boxes list key fields, PK = primary key, FK = foreign key. Crow’s-foot means many and circle means optional. JSON fields are serialized records; byte contents live in the filesystem blob container.

```mermaid
erDiagram
  DOCUMENTS ||--o{ ASSETS : owns
  DOCUMENTS ||--o{ HIGHLIGHTS : contains
  DOCUMENTS ||--o{ THREADS : groups
  HIGHLIGHTS ||--o{ NOTES : annotates
  HIGHLIGHTS ||--o{ THREAD_HIGHLIGHTS : linked
  THREADS ||--o{ THREAD_HIGHLIGHTS : references
  THREADS ||--o{ TURNS : contains
  DOCUMENTS {
    string id PK
    string kind
    string title
    string digest
    string path
    string position "JSON"
    string article_snapshot "JSON manifest"
    int pinned
    int reader_format
  }
  ASSETS {
    string document_id PK,FK
    string digest PK
    string mime
  }
  HIGHLIGHTS {
    string id PK
    string document_id FK
    string location_key
    string passage "JSON anchor + context"
  }
  NOTES {
    string id PK
    string highlight_id FK
    string body
    int revision
    string updated_at
  }
  THREADS {
    string id PK
    string document_id FK
    string highlight_id FK "initial optional link"
    string agent
    string title
    string session_id
    string session_host
  }
  THREAD_HIGHLIGHTS {
    string thread_id PK,FK
    string highlight_id PK,FK
    string added_at
  }
  TURNS {
    string id PK
    string thread_id FK
    string record "Turn JSON"
  }
  CONFIG {
    string key PK
    string value "Settings JSON"
  }
```

## Profile files, schema v5, migrations and future synchronization

## Profile layout

```text
~/Library/Application Support/Reader/  (or --data-dir)
  reader.sqlite                        schema + metadata + transcript JSON
  reader.sqlite-wal / reader.sqlite-shm  SQLite WAL sidecars when open
  blobs/
    ab/
      ab...                            SHA-256 digest of content bytes
  devices.json                         device ID/name, token digest, expiry
  service.lock                         PID + unique owner ID for the service
  agent-workspace/                     app-owned ACP working directory
  … Electron user-data/cache files when the desktop uses this directory

/tmp/reader-<uid>/<sha256(canonical profile path) prefix>.sock
```

New profile and blob directories are created with mode 0700; the socket directory is checked for current-UID ownership and no group/other permission bits. Socket file mode is 0600. Blobs and the pairing device file are written using private files. The database is opened with `node:sqlite DatabaseSync`, foreign keys on, WAL journaling and 5-second busy timeout. The profile is not encrypted by Pensive; filesystem and OS protections matter. Never commit the actual user profile, native agent state, tokens, API keys, or private reading content with the code.

## Schema v5

| Table | Content and invariants |
| --- | --- |
| `documents` | UUID primary key, kind, title/byline/URL/final_url/excerpt, original path, digest, MIME, size/mtime, pinned, position JSON, created/opened timestamps, article manifest and reader format. Unique (kind, digest) for non-articles and unique final_url. Recent list ordered by `opened_at DESC`. PDF/EPUB digest identifies the file; an article without a simplified body uses an empty digest with archive membership in assets. |
| `assets` | Primary key (document_id, digest) with MIME. Authorizes an asset only under the owning document ID. Multiple documents may share blob bytes by hash. Article resources and received agent attachments belong here. |
| `highlights` | UUID, owning document, unique location key per document, complete Passage JSON and created timestamp. `passageKey()` hashes format-specific stable anchor location + quote. Repeated identical selection is idempotent. Anchor type must match document kind. |
| `notes` | UUID, highlight FK, body, integer revision initially 1 and updated_at. PATCH with expected revision increments it. A stale revision returns 409. |
| `threads` | UUID, document FK, initial nullable highlight FK, selected agent, title, created_at and native ACP session ID/host. The original highlight column still supplies an initial association and compatibility for omitted-highlight API requests; the link table is the many-to-many relationship. |
| `thread_highlights` | Composite PK of thread and highlight IDs, each a FK, `added_at` timestamp. Same-document validation at application boundary. `ON CONFLICT DO NOTHING` preserves idempotency. Timestamp supports transcript placement of attached passages. A derived count is calculated per highlight. |
| `turns` | UUID, thread FK, serial JSON record containing question, context actually sent (quote/nearby/location/highlight ID), requested search, status, reply, sources, results, timestamps and available agent/model metadata. Ordered by rowid. Complete reply and rich block source are retained for offline replay. |
| `config` | Keyed JSON config; `settings` merges persisted values with defaults (agent Codex, theme System, motion System, no executable override). Settings PATCH keeps prior motion if the field is omitted. |

Foreign keys connect documents to assets/highlights/threads, highlights to notes and link rows, threads to links and turns. Cascading FKs preserve referential integrity if rows are removed; a document-deletion API is not currently exposed. Read models assemble domain records in `storage.readDetail()` from separate queries, group notes and highlight links, and sort highlights by PDF page/text offset, EPUB CFI numeric order or article text offset. The renderer gets metadata, IDs and logical URLs. It does not get arbitrary host paths from document details.

## Schema changes and persistent compatibility

| Version | Migration | Reason |
| --- | --- | --- |
| 1 | Core documents, assets, highlights, notes, threads, turns, config and indexes. | Local-first metadata, full Pensive conversation storage and stable IDs. |
| 2 | Add `documents.article_snapshot`. | Full original publisher page cache in addition to simplified article HTML. |
| 3 | Create `thread_highlights`, backfill existing initial thread/highlight links. | A highlight can link to many threads; a chat can attach several passages. |
| 4 | Add `documents.reader_format` default 0. | Re-extract older simplified HTML from preserved web archives after formatting updates. |
| 5 | Add nullable `thread_highlights.added_at`, backfill initial association from thread creation time. | Place attached passages at their chronological location in the transcript. Prior attachment dates may be unknown; preserve the links. |

`openStorage()` applies ordered SQL migrations using `PRAGMA user_version` in transactions and refuses a newer unsupported schema. Do not introduce new parallel data models or "legacy mode" paths as a quick fix for pre-launch data errors. The owner explicitly chose to repair bad EPUB locator data once, preserve IDs and associations, and keep one canonical CFI representation. Versioned on-disk schema upgrades above are intentional, exercised by end-to-end migration tests and necessary to open existing profiles.

## Future sync without losing local-first behavior

The design intention from the first spec is opt-in cloud synchronization seeded from a complete backup. UUIDs and immutable hash-addressed content provide identity and file deduplication; note revisions supply an existing conflict check. A future protocol must add revision/cursor tracking, idempotent mutation replication, tombstones, authenticated transport, missing-blob reconciliation and conflict copies of notes. These are future design tasks. Current code has no sync server, background uploader, deletion replication, record-level ACLs or cloud credential store. Blob garbage collection and a retention policy are also open work, since archived resource references may accumulate across Reload versions.
