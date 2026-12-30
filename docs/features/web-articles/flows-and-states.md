---
title: "Offline web articles — flows and states"
---

# Offline web articles — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## Reading colours in the two views

The reader selects **Theme web page** in Reading options. The desktop UI inserts a generated stylesheet in the mounted guest by its webview handle. Reversal removes the sheet. Switching to Reader mode uses the saved reader HTML and its own scoped colours. Changes to tint or appearance repaint the active view. The guest receives only styles, with the same session isolation and local replay requests as before. Switching colours never triggers Reload. The temporary site override ends with the open document.

## Data and computation flow · Opening an article, switching modes, and reloading — network decision {#view-article-state}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order.

```mermaid
flowchart TB
  Paste["Open Link -> POST /documents/article. Validate public URL, canonicalize for lookup"] --> Reg[("DB READ lookup URL/final_url, create/touch row, digest initially empty. No network yet")]
  Reg --> Open{"Saved offline manifest?"}
  Open -->|"No"| Capture["NETWORK + CPU first Chromium capture, FS WRITE archived bodies, commit manifest"]
  Open -->|"Yes"| Mode{"Saved mode / requested mode?"}
  Capture -->|"Success"| Mode
  Capture -->|"Capture fails"| Previous{"Prior saved manifest?"}
  Previous -->|"No"| Fail["Show site could not load. Reload retries, URL row remains"]
  Previous -->|"Yes"| Keep["Previously saved snapshot remains. Notify reader"]
  Mode -->|"Original"| Replay["LOCAL replay URLs from manifest. FS READ assets. Internet disabled"]
  Mode -->|"Pensive"| Ready{"Reader HTML + graphics versions current?"}
  Ready -->|"Yes"| Text["FS READ sanitized article HTML + lazy referenced images"]
  Ready -->|"No"| Derive["CPU offline graphics and extraction worker, FS/DB save derived copy"]
  Derive -->|"Success"| Text
  Derive -->|"Failure"| Replay
  Text -->|"Toggle to original"| Replay
  Replay -->|"Toggle Pensive"| Ready
  Replay --> Reload["User explicitly chooses Reload"]
  Text --> Reload
  Reload --> Capture
  class Reg db
  class Capture,Reload net
  class Derive cpu
  class Replay,Text fs
  class Fail,Keep fail
  class Paste,Open,Mode,Ready,Previous memory
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

## First capture and later offline playback

## C4 dynamic · Capture once — record actual GET responses and publish only after bytes exist {#view-article-capture-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport. CDP = Chrome DevTools Protocol; SHA-256 identifies archived bytes.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant E as Desktop host [Container, Electron]
  participant C as Online capture [Runtime, Chromium]
  participant S as Library service [Container, Node]
  participant F as Blob store [Container, filesystem]
  participant DB as Metadata store [Container, SQLite]
  U->>E: Open newly registered URL / explicit Reload
  E->>S: LOCAL GET document detail, reuse manifest unless Reload
  E->>C: Create isolated capture window, attach CDP, bypass cache and service worker
  C->>C: NETWORK public site + GET resources, CPU layout, JS, lazy images
  Note over C: 20 s initial wait, 2.5 s grace, image decode <= 5 s, 320 ms settling. Captures are best-effort and bounded
  C-->>E: CDP bodies + headers + redirects and rendered HTML
  E->>E: CPU decode/hash SHA for bodies (up to 768 resources, 12 MiB each, 64 MiB archive)
  loop Batches of up to 6 bodies
    E->>S: LOCAL PUT snapshot/digest with binary payload
    S->>F: CPU verify SHA, storeBuffer rehash, FS WRITE temp, sync and rename
  end
  E->>S: LOCAL PUT snapshot manifest
  S->>F: FS META validate required blobs and sizes
  S->>DB: DB WRITE transaction: associate assets, publish manifest, invalidate old Reader copy if changed
  S-->>E: Updated DocumentRecord, archive ready
  E-->>U: Display offline guest for saved snapshot
  Note over E,DB: A failed upload or invalid manifest does not publish a partial snapshot. Old blobs may remain
```

## C4 dynamic · Reopen a saved website — every resource comes from the local library {#view-article-offline-read}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport.

```mermaid
sequenceDiagram
  autonumber
  actor R as Reader [Person]
  participant V as Article guest [Container, webview]
  participant E as Desktop host [Container, Electron]
  participant S as Library service [Container, Node]
  participant F as Blob store [Container, filesystem]
  R->>V: Reopen cached article, original mode
  V->>E: startArticle(guestId, documentId)
  E->>S: LOCAL GET detail + snapshot in parallel
  S->>S: DB READ manifest and document data
  E->>E: Clear offline session storage and construct URL -> resource map
  E->>V: loadURL(saved publisher address) with network disabled
  loop Each archived resource request
    V->>E: GET/HEAD http(s) URL, optional Range
    alt URL exists and has bytes
      E->>S: LOCAL GET document/assets/SHA (Range forwarded)
      S->>S: DB READ matching document asset authorization
      S->>F: FS META stat, FS READ blob stream
      F-->>V: Original status/headers and saved bytes via bridge
    else Missing URL or unsupported request
      E-->>V: 404 or archived redirect / no-content response. No online fallback
    end
  end
  V->>V: CPU Chromium runs/layouts archived page. Reattach highlights and saved webOffset
  Note over V,S: Publisher scripts run only in the isolated guest. Reopen and scroll do not fetch fresh web resources
```

## Reader mode — derive from saved data, preserving author content

Readability solves prose extraction but can remove a chart or gallery, and code widgets can lose whitespace. Pensive first resolves rendered images and diagrams using Chromium, keeps figure/code order, then uses a bounded extraction worker. The saved original is the source of the simplified view, allowing repeated toggles without downloading a new article or introducing new versions of its words. Generated charts in simplified mode are images; any supported active behavior remains in the cached original page.

## C4 dynamic · First Pensive-mode preparation — expensive work occurs locally {#view-reader-mode-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport. DOM = document object model; CDP = Chrome DevTools Protocol; If-Match = expected cache checksum.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant E as Desktop host [Container, Electron]
  participant C as Graphics replay [Runtime, Chromium]
  participant S as Library service [Container, Node]
  participant F as Blob store [Container, filesystem]
  participant DB as Metadata store [Container, SQLite]
  participant W as Extraction worker [Runtime, Node worker_threads]
  U->>E: Toggle Reader mode / reopen saved Reader mode
  E->>S: LOCAL GET detail + snapshot
  alt Reader HTML and graphics current
    S-->>E: Existing derived copy. Skip the preparation
  else Preparation needed
    opt Graphics missing or stale
    E->>C: Serialized graphics queue, replay saved URL offline
    C->>S: LOCAL asset GETs via archive protocol
    S->>DB: DB READ scoped asset authorization
    S->>F: FS READ saved bytes
    C->>C: CPU load lazy images, detect SVG/canvas/styled diagrams, capture PNGs
    Note over C: Cap pixel count (4M per capture), graphics total 32 MiB, use currentSrc and original DOM order
    C-->>E: Graphics bytes + HTML with image substitutions
    E->>S: LOCAL PUT bytes, then manifest with If-Match snapshot hash
    S->>F: FS WRITE verified blobs
    S->>DB: DB WRITE version-guarded manifest
    end
  E->>S: LOCAL POST /documents/id/reader
  S->>F: FS READ chosen saved HTML (graphics, rendered snapshot, or root)
  S->>W: CPU bounded worker: JSDOM, code normalization, Readability, restore figures/code, sanitize
  Note over W: Heap old-generation limit 192 MiB and 10 s deadline. No publisher request. Isolate heavy DOM work from service
  W-->>S: Clean HTML and candidate image URLs
  S->>S: Resolve saved responsive/redirected assets, decode inline data images
  S->>F: FS WRITE derived HTML and any new images
  S->>DB: DB WRITE if same snapshot still current. Set digest, size, pinned, reader_format
  S-->>E: Updated document
  end
  E-->>U: Pensive view GET file + lazy local assets, sanitize again and paint
  Note over E,S: Snapshot race returns 409. Restore original mode if prepare fails
```

## Lifecycle states

The following conceptual states describe the user-visible lifetime. Durable records and transient state remain owned by the components described above.

```mermaid
stateDiagram-v2
 [*] --> Registered
 Registered --> Capturing: first open / Reload
 Capturing --> Cached: publish validated manifest
 Capturing --> Unavailable: no previous cache
 Capturing --> Cached: failure with previous cache
 Unavailable --> Capturing: Reload
 Cached --> Preparing: Reader mode stale or missing
 Preparing --> Simplified: save matching snapshot
 Preparing --> Cached: failure or stale snapshot
 Simplified --> Cached: toggle original
 Simplified --> Capturing: Reload
 Cached --> Capturing: Reload
```
