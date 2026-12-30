---
title: "File identity and recovery — flows and states"
---

# File identity and recovery — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## C4 dynamic · Choose a file — validate and calculate exact content identity before writing {#view-file-registration}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport. SHA-256 is a full-content digest; FS META avoids reading full bytes.

```mermaid
sequenceDiagram
  autonumber
  actor R as Reader [Person]
  participant App as App handlers [Component, React]
  participant Host as Native actions [Component, Electron]
  participant Rules as Library rules [Component, Node]
  participant FS as Original files [External Data Store, FS]
  participant DB as Metadata store [Container, SQLite]
  R->>App: Open file / drag-and-drop / Finder open
  App->>Host: LOCAL picker or file path from native event
  Host-->>App: Absolute path (or cancelled)
  alt Cancelled
    App-->>R: No record or byte reads
  else Path supplied
    App->>Rules: LOCAL POST /v1/documents/file through bridge and router
    Rules->>FS: FS META stat regular file, FS READ first 1 KiB, validate extension and signature
    alt Missing or wrong format
      Rules-->>App: 400/404 or file error. No write
    else Valid input
      Rules->>FS: FS READ stream ALL bytes, CPU SHA-256 (service). No copy
      Rules->>FS: FS META restat inode, size, mtime for changes
      alt Changed during read
        Rules-->>App: 409. No insert/update
      else Stable source
        Rules->>DB: DB READ SELECT id WHERE kind + digest match
        alt Byte-identical to existing edition
          Rules->>DB: DB WRITE update path, stats, opened_at. Keep ID/annotations
        else New digest or kind
          Rules->>DB: DB WRITE insert UUID, basename title, path, digest, size/mtime, unpinned
        end
        Rules-->>App: Registered DocumentRecord
        App->>App: openDocument(id). Metadata then format-specific bytes
      end
    end
  end
  Note over Rules,DB: SHA identifies edition across path changes. Avoid default file duplication, relink only exact content
```

## Open a stored document and serve its bytes

## Data and computation flow · Reopen a book — source selection and actual file I/O {#view-file-access-branches}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order.

```mermaid
flowchart TB
  Read["Renderer sends GET/HEAD /v1/documents/id/file. PDF can request ranges"] --> Row[("DB READ row by stable ID. Validate document")]
  Row --> Pin{"Pinned library copy?"}
  Pin -->|"Yes"| Stored["Derive digest blob path. No original path needed, no rehash at read"]
  Pin -->|"No"| Stat["FS META stat stored original path"]
  Stat -->|"Missing / no path"| Missing["404 Relink exact copy. Keep notes and chat"]
  Stat -->|"Exists"| Changed{"Regular file and saved size+mtime match?"}
  Changed -->|"Yes"| Original["Use original path. Cheap metadata fast path"]
  Changed -->|"No, regular file"| Hash["FS READ all bytes + CPU SHA-256"]
  Changed -->|"Not a file"| Wrong["409 original changed"]
  Hash -->|"Digest differs"| Wrong
  Hash -->|"Digest matches"| Meta[("DB WRITE update size and mtime")]
  Meta --> Original
  Stored --> Send["FS META stat selected path, validate Range"]
  Original --> Send
  Send -->|"Missing / invalid range"| Range["404 or 416. No content stream"]
  Send -->|"Valid"| Stream["FS READ createReadStream (range or whole), pipeline over local HTTP. HEAD sends headers only"]
  Stream --> Format["Renderer decodes PDF, EPUB or HTML"]
  class Row,Meta db
  class Stat,Stored,Original,Send,Stream fs
  class Hash,Format cpu
  class Missing,Wrong,Range fail
  class Read,Pin,Changed memory
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

## C4 dynamic · Recover an original or choose to retain a copy {#view-file-relink-retain}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant UI as App handlers [Component, React]
  participant S as Library rules [Component, Node]
  participant DB as Metadata store [Container, SQLite]
  participant FS as Original / blob stores [Data stores, FS]
  alt Relink a missing, moved or edited original
    U->>UI: Choose exact file in picker
    UI->>S: LOCAL POST documents/id/relink {path}
    S->>DB: DB READ old kind and SHA
    S->>FS: FS META + header, read all bytes, hash, restat
    alt Exact kind and digest match
      S->>DB: DB WRITE update original path, size, mtime, opened_at
      S-->>UI: Refresh detail, same document ID / annotations
    else Different or unavailable file
      S-->>UI: 409 or file error. Keep original mapping
    end
  else Keep a library copy
    U->>UI: Keep a library copy (when not retained)
    UI->>S: LOCAL POST documents/id/retain
    S->>DB: DB READ stored path and expected digest
    S->>FS: FS WRITE copy to blob .part, FS READ hash temp
    Note over S,FS: Verify against stored edition, chmod, fsync, rename to content address
    alt Successful copy
      S->>DB: DB WRITE pinned = 1 after publish
      S-->>UI: Saved library copy. Future reads use blob
    else Failed copy / digest mismatch
      S-->>UI: Error. Clean .part, leave record unpinned
    end
  end
  Note over U,DB: Neither action replaces the document UUID or changes saved passage data
```

## Lifecycle states

The following conceptual states describe the user-visible lifetime. Durable records and transient state remain owned by the components described above.

```mermaid
stateDiagram-v2
 [*] --> Choosing
 Choosing --> Cancelled: native picker dismissed
 Choosing --> Verifying: identifyFile
 Verifying --> Rejected: invalid or changed bytes
 Verifying --> Registered: stable digest / SQL write
 Registered --> Missing: source absent or changed
 Missing --> Verifying: choose exact file
 Registered --> Retaining: retainFile
 Retaining --> Registered: copy failed / leave reference
 Retaining --> Pinned: verified blob published
 Pinned --> Missing: retained blob missing
```
