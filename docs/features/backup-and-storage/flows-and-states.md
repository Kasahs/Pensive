---
title: "Backup and durable storage — flows and states"
---

# Backup and durable storage — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## Data and computation flow · Data persistence boundary — metadata points to verified bytes {#view-blob-publication}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order. SHA-256 maps exact bytes to their file path; fsync asks the OS to flush the file.

```mermaid
flowchart TB
  Incoming["Content bytes from Retain, article capture, derived HTML, agent attachment or backup"] --> Kind{"Existing source path or in-memory buffer?"}
  Kind -->|"File"| Copy["FS WRITE copy to unique .part, FS READ temp entire, CPU SHA check expected digest"]
  Kind -->|"Buffer"| Hash["CPU SHA-256 bytes -> content address, FS WRITE exclusive .part"]
  Copy --> Verified{"Bytes verified / write succeeded?"}
  Hash --> Verified
  Verified -->|"No"| Error["Fail, remove temp. No new metadata reference"]
  Verified -->|"Yes"| Sync["FS WRITE chmod if copy, fsync file, close, rename to blobs/hash-prefix/hash"]
  Sync --> Commit[("DB WRITE document digest/pinned or document-scoped asset link, transaction where needed")]
  Commit --> Data["Pensive records can now find immutable payload by hash. Same hash resolves same path"]
  Commit -->|"Commit fails after rename"| Orphan["Unreferenced blob may remain. No current garbage collector"]
  class Copy,Sync fs
  class Hash cpu
  class Commit db
  class Error,Orphan fail
  class Incoming,Kind,Verified,Data memory
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

## C4 dynamic · Export a complete library — snapshot the DB, then verify bytes before publication {#view-backup-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant S as Library service [Container, Node]
  participant DB as Metadata store [Container, SQLite WAL]
  participant F as Original / blob stores [Data stores, FS]
  participant B as Staged backup [Data Store, filesystem]
  U->>S: LOCAL POST /backup destination (local only)
  S->>B: FS META target absent, mkdir staged .part
  S->>DB: SQLite backup API creates consistent snapshot
  DB-->>B: DB READ / FS WRITE reader.sqlite (no live WAL copy)
  S->>B: DB READ snapshot documents and DISTINCT asset digests
  Note over S,B: Use record snapshot for source set. Uncaptured URL with no digest has metadata only
  loop Each unique referenced digest in snapshot
    alt Pinned file or asset
      S->>F: Use content-addressed path
    else Original reference
      S->>F: FS META original exists or fail with Relink needed
    end
    S->>B: FS WRITE copy to temp, FS READ all copied bytes + CPU verify SHA, sync/rename
  end
  S->>B: FS READ database and CPU checksum, FS WRITE manifest.json, sync
  alt All sources verified
    S->>B: FS rename staged directory to final destination
    S-->>U: Complete backup saved
  else Missing/mismatched file or disk error
    S->>B: Remove partial directory, no published target
    S-->>U: 409/error. Relink or retry
  end
  Note over DB,B: Writers can continue. Snapshot contains committed turns at its point in time, not recent in-memory tokens
```

## C4 dynamic · Restore on another Mac — verify every referenced file before the new profile opens {#view-restore-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant CLI as Reader CLI [Container, Node]
  participant A as Backup directory [Data Store, FS]
  participant N as New staged profile [Data stores, SQLite + FS]
  participant S as Library service [Container, Node]
  U->>CLI: pensive restore BACKUP --data-dir NEW_PROFILE
  CLI->>N: FS META destination absent, create stage
  CLI->>A: FS READ manifest, validate format/version/digest list
  CLI->>N: FS WRITE copy SQLite, FS READ temp + verify database hash
  loop Unique manifest file digest
    CLI->>A: FS READ addressed blob
    CLI->>N: FS WRITE copy, FS READ temp + CPU verify SHA, sync/rename
  end
  CLI->>N: DB READ required digests (documents + assets) and compare set
  alt All required digests supplied
    CLI->>N: DB WRITE pin nonempty digests and clear thread session_id/host
    CLI->>N: FS rename stage to new profile, keep backup unchanged
    CLI-->>U: Restored profile ready
    U->>S: Launch with --data-dir new profile
    S->>N: DB open/migrate, recover stale streaming records as failed
    Note over S,N: Books now use verified blobs, saved transcript works without old path or native session
  else Invalid or incomplete backup
    CLI->>N: Cleanup stage, destination stays unpublished
    CLI-->>U: Report failure
  end
```

## Lifecycle states

The following conceptual states describe the user-visible lifetime. Durable records and transient state remain owned by the components described above.

```mermaid
stateDiagram-v2
 [*] --> Staging
 Staging --> Verifying: snapshot / copy required files
 Verifying --> Published: all hashes match / rename
 Verifying --> Failed: missing source / incorrect hash
 Staging --> Failed: filesystem error
 Failed --> Cleaned: remove stage
 Cleaned --> Staging: explicit retry
 Published --> [*]
```
