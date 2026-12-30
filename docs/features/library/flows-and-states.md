---
title: "Library and search — flows and states"
---

# Library and search — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## C4 dynamic · Cold and warm launch — where the time is spent {#view-startup-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport. IPC = inter-process communication; WAL = SQLite write-ahead log.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant E as Desktop host [Container, Electron]
  participant R as Desktop UI [Container, React]
  participant S as Library service [Container, Node]
  participant P as Profile files [Data Store, filesystem]
  participant DB as Metadata store [Container, SQLite]
  U->>E: Open Pensive
  E->>P: FS READ built index, JS and CSS on demand
  E-->>R: Show shell, loading library
  par Initial metadata requests
    R->>E: LOCAL GET /v1/library
    R->>E: LOCAL GET /v1/settings
  end
  E->>P: FS META mkdir and canonical realpath, private socket
  E->>S: LOCAL GET /v1/health (800 ms check)
  alt Running standalone or existing service
    S-->>E: Ready. Reuse same profile owner
  else Cold service
    E->>S: utilityProcess.fork (same startService as CLI)
    S->>P: FS META lock, create directories and SQLite open
    S->>DB: DB READ/WRITE schema migrations and recover streaming turns
    S->>P: FS READ devices.json, mkdir agent-workspace
    S-->>E: Private socket ready (host waits up to 10 s)
  end
  E->>S: LOCAL forward GET library and settings
  S->>DB: DB READ recents and settings
  S->>P: FS META synchronous exists checks per projected source
  S-->>E: JSON records and preferences
  E-->>R: Library rendered from list, apply theme / motion
  Note over R,S: No PDF/EPUB parse, file hash, web fetch or agent launch for library
  Note over E,S: Desktop-owned child stops at quit. Standalone CLI keeps serving
```

## C4 dynamic · Populate and search the library — metadata query and per-record availability {#view-library-list-io}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport. Cmd+P filters already-loaded metadata. SELECT and existsSync run synchronously on the service.

```mermaid
sequenceDiagram
  autonumber
  actor R as Reader [Person]
  participant UI as App / Library [Component, React]
  participant Host as Protocol bridge [Component, Electron]
  participant API as HTTP router [Component, Node]
  participant Storage as Storage queries [Component, SQLite API]
  participant DB as Metadata store [Container, SQLite]
  participant Files as Original / blob storage [Data stores, FS]
  R->>UI: Launch, return or open Cmd+P document search
  UI->>Host: LOCAL GET reader://app/v1/library
  Host->>API: HTTP GET /v1/library, private Unix socket
  API->>Storage: recentDocuments()
  Storage->>DB: DB READ sync SELECT * FROM documents ORDER BY opened_at DESC
  DB-->>Storage: All metadata rows, indexed recency order
  loop Each row
    Storage->>Storage: CPU parse position / article manifest, project metadata
    alt Referenced original
      Storage->>Files: FS META existsSync(original path). No byte read or hash
    else Retained copy or derived article
      Storage->>Files: FS META existsSync(SHA blob path), check derived format
    else URL row without saved copy
      Note over Storage: Available URL, offline badge from manifest presence
    end
  end
  Storage-->>API: DocumentRecord[] with availability, flags and saved positions
  API-->>Host: Serialize complete JSON list
  Host-->>UI: LOCAL response, render recents / status
  R->>UI: Type search query
  UI->>UI: CPU filter in-memory title, extension, URL, byline, kind (no per-key DB / FS lookup)
  R->>UI: Select result ID, opens through the next story
  Note over UI,DB: Metadata-only listing avoids parsing large books. Cost scales with rows, manifest size and path lookups
```

## Lifecycle states

The following conceptual states describe the user-visible lifetime. Durable records and transient state remain owned by the components described above.

```mermaid
stateDiagram-v2
 [*] --> Loading
 Loading --> Ready: library and settings GET
 Loading --> Failed: service unavailable
 Failed --> Loading: reopen / retry
 Ready --> Opening: select stable ID
 Opening --> Ready: stale open or error
 Opening --> Reading: current detail arrives
 Reading --> Ready: back / refresh recents
 Ready --> Ready: filter resident metadata
```
