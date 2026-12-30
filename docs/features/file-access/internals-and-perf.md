---
title: "File identity and recovery — internals and performance"
---

# File identity and recovery — internals and performance

[User story](./index.md) · [Flows and states](./flows-and-states.md)

## Entities and participating C4 components

DocumentRecord, documents.kind/digest/path/pinned, addFile, relinkFile, retainFile, sourceFile, fileDigest; Library rules and File access.

## I/O boundaries

Stat/header/digest stream on import; byte ranges on open; verified copy and fsync for retain.

## Heavy compute operations

Streaming SHA-256 in Node, record projection and format parsing only after open.

## Frame Rate & Snappiness Impact

Hashing, copy verification and fsync run in the service, not UI. Async streams bound allocations; synchronous hash updates and SQLite work can still delay concurrent requests. Measure import acknowledgement separately from complete import.

See the [shared performance budget](/architecture/performance-budget.md).

## C4 level 3 · Component diagram — Library service file and metadata responsibilities {#view-library-components}

**Key** Dashed frame scopes Library service components. Green = components, blue = interacting container, tan = Pensive-owned data stores, grey = external data store. Arrows show typed use cases and I/O dependencies; FS = filesystem.

```mermaid
flowchart LR
  Host["Desktop host<br/>[Container: Electron]<br/>Forwards local document requests"] -->|"Unix HTTP /v1"| API["HTTP API router<br/>[Component: api.ts, Node/Zod]<br/>Validate request, read and stream bytes"]
  subgraph Service["Library service: file and metadata subset [Container boundary]"]
    API
    Rules["Library rules<br/>[Component: library.ts, TypeScript]<br/>Validate kind/digest, resolve source, relink and retain"]
    Query["Storage queries<br/>[Component: storage.ts, node:sqlite]<br/>Read documents and detail; metadata projection"]
    File["File access<br/>[Component: files.ts, Node FS/crypto]<br/>Read hash, copy verified bytes, atomic publication"]
  end
  DB[("Metadata store<br/>[Container: SQLite]<br/>Paths, digests and UUID relationships")]
  Blob[("Blob store<br/>[Container: filesystem]<br/>Retained document bytes")]
  Original[("User originals<br/>[External Data Store: filesystem]<br/>PDF/EPUB in original location")]
  API -->|"addFile/open/relink/retain/sourceFile"| Rules
  API -->|"Get detail and asset association"| Query
  Rules -->|"DB read/update original row and pin"| Query
  Rules -->|"Hash and copy verified file"| File
  Query -->|"SQL read/write domain records"| DB
  File -->|"Read/hash raw original"| Original
  File -->|"Copy + verify + sync/rename"| Blob
  API -->|"Stream resolved original range/full via FS"| Original
  API -->|"Stream authorized blob bytes via FS"| Blob
  style Service fill:#f7fafc,stroke:#62819a,stroke-dasharray:5 4
  classDef container fill:#dcecf9,stroke:#507ca2,color:#183852
  classDef component fill:#e2f1ee,stroke:#567e75,color:#1c3e35
  classDef data fill:#f8ecd5,stroke:#a5843e,color:#493a16
  classDef external fill:#edf0f3,stroke:#687989,color:#263747
  class Host container
  class API,Rules,Query,File component
  class DB,Blob data
  class Original external
```

## Why SHA-256 identity and a content-addressed blob store?

### A digest answers which edition

`documents.id` identifies a Pensive record and its relationships. `digest` is a 64-hex-character SHA-256 of the exact bytes. File paths, names, sizes and modification times can change or collide. A content hash allows a byte-identical file at another path to reconnect to the old ID; it prevents applying page ranges and EPUB CFIs to a different edition. It also lets the unique index on `(kind,digest)` recognize the same book on re-import. It does not identify semantically similar editions.

### A blob answers where Pensive owns bytes

A stored digest is just metadata. A blob is an actual file at `blobs/<first 2 hex>/<digest>`. One digest names one immutable payload. Pensive uses it for optional retained books, cached web bodies, derived HTML/graphics and agent attachments. Identical bytes resolve to the same storage path even when different document-scoped asset associations refer to them. The SHA is verification and addressing, not encryption or permission to access an arbitrary blob.

### Why keep the original in place?

Books may be hundreds of megabytes and users already organize files. A default copy duplicates disk usage, import I/O and management. A reference and verified identity allow immediate reuse of their file. The tradeoff is that deleting or editing an unretained original makes reading unavailable until a matching file is found. Annotation data is stored independently and survives.

### Why publish blobs before metadata?

[files.ts](https://github.com/Kasahs/Pensive/blob/main/src/server/files.ts) writes or copies to a random `.part`, verifies content, fsyncs the temp file and renames to the final digest path. Only then does the relevant DB operation reference it. A failed copy leaves the existing document row intact instead of advertising incomplete bytes. Retained files and cached assets also make complete offline backups possible. The tradeoff is full-byte work, extra temporary disk usage and orphan/old blobs when DB publication fails or a cache changes. Repeated `storeBuffer` calls may rewrite an already-addressed blob. There is no GC yet.

## Review for large files and file-system failures

Import takes work proportional to the original's size. `fileDigest()` streams the bytes so the book need not fit in service memory, but synchronous hash updates still consume CPU on the service event loop. The next content GET reads bytes again to render. A large EPUB therefore pays for hashing and then transferring the entire archive; PDF range reads can reduce the second cost. On unpinned sources `sourceFile` checks file metadata on each GET/HEAD and `sendBytes` stats again before streaming. Measure how many range calls and metadata/hash operations a real open and page turn makes. Retain/backup copies, rehashes and flushes all bytes, so check elapsed time, storage bandwidth, temporary disk headroom and failure cleanup. Test files on slow or disconnected volumes, concurrent replacement, byte-identical rename, content change with altered and identical file stats, and corrupted/missing retained blobs. The implementation does not promise integrity checks on each pinned byte read.

Code path: [App.importFile/openDocument/relink/retain](https://github.com/Kasahs/Pensive/blob/main/src/ui/App.tsx) → [API commands and sendBytes](https://github.com/Kasahs/Pensive/blob/main/src/server/api.ts) → [identifyFile, addFile, relinkFile, retainFile, sourceFile](https://github.com/Kasahs/Pensive/blob/main/src/server/library.ts) → [fileDigest / copyVerifiedFile / storeBuffer](https://github.com/Kasahs/Pensive/blob/main/src/server/files.ts) → [documentView and blobPath](https://github.com/Kasahs/Pensive/blob/main/src/server/storage.ts). E2E library scenario verifies relink, range reads, retain/backup/restore and saved relationships.
