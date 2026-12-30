---
title: "PDF and EPUB reading — flows and states"
---

# PDF and EPUB reading — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## C4 dynamic · Change reading colours with a book open

**Key** Numbered arrows show UI and worker work. A dotted reply supplies data. The alternative branches cover the mounted format. This is a display-only change for an open document.

```mermaid
sequenceDiagram
  autonumber
  actor R as Reader [Person]
  participant UI as Reading shell [Component, React]
  participant T as Reading colours [Component, TypeScript]
  participant B as Format views [Component, EPUB and PDF]
  participant W as PDF.js worker [Worker, JavaScript]
  R->>UI: Toggle original colours or image brightness
  UI->>T: Pass current named colours and session flags
  alt EPUB chapter mounted
    T->>B: Replace frame CSS or restore publisher paint
    B->>B: CPU batch computed contrast reads and ink corrections
  else PDF page active
    B->>W: Request drawing operations and tags when available
    W-->>B: Cached or decoded operators and structure
    B->>B: CPU map eligible text and neutral paper or draw original
  end
  opt Dark monochrome image or scan
    B->>B: Sample small pixel grid and dim locally if bright
  end
  B-->>R: Repaint with selection and locations intact
```

A change in [Settings](/features/settings/flows-and-states.md) updates the same views after the local preference change. The transient reading controls do no database writes. Content still loads through normal file/range requests.

## C4 dynamic · Selecting a record — metadata, format mount and byte path {#view-document-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport. GET open metadata precedes byte GET; Range requests apply chiefly to PDF.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant A as App shell [Component, React]
  participant D as Library service [Container, Node + SQLite access]
  participant F as Content stores [Data stores, FS]
  participant V as Format views [Component, React + format engine]
  U->>A: Select existing ID (library or search)
  par Prepare shell and record access
    A->>A: FS READ lazy ReadingPane chunk via app protocol
    A->>D: LOCAL POST /documents/id/open
    D->>D: DB READ row, WRITE opened_at, availability projection
  end
  A->>A: Await queued position PATCH for this ID
  A->>D: LOCAL GET /documents/id
  D->>D: DB READ row, threads + highlight links + notes + highlights
  D->>F: FS META availability check
  D-->>A: Detail: record, saved Position, highlights and threads
  alt Another open / Back occurred first
    A->>A: Ignore stale response using openNonce
  else Current open
    A->>A: Mount pane, restore view, reset per-doc focus if different
    alt Missing book
      A-->>U: Show Relink and metadata / saved companion
    else Available
      A->>V: Lazy-load PDF, EPUB or Article surface
      V->>D: LOCAL authorized file / snapshot requests
      D->>F: FS META then FS READ (full or byte ranges)
      F-->>V: Stream content, decode/render in view
    end
  end
  A->>D: Refresh recents asynchronously
  Note over A,D: Metadata detail omits actual file bytes and transcript turns. File endpoint enforces source identity
```

## PDF — fixed page geometry

PDF pages have stable coordinates and usually a native text layer. PDF.js can request just the byte ranges needed for a page or its cross-reference data, render drawing operations and expose the text layer for selection. Pensive deliberately uses that engine instead of building a PDF parser. Page geometry and normalized highlight rectangles are local to the view; the service only exposes bytes and persists positions/passages.

## Data and computation flow · PDF open and page turn — disk ranges, worker parsing and visible canvases {#view-pdf-layers}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order. DPR = device pixel ratio; xref = cross-reference; OCR = optical character recognition.

```mermaid
flowchart TB
  View["PdfView loads saved page + layout. Lazy PDF.js chunk / local font assets"] --> Req["LOCAL PDF.js GET /file, 64 KiB range chunks, no auto-fetch / streaming"]
  Req --> Read["DB READ document, FS META source / size, FS READ requested range (or full response if needed)"]
  Read --> Worker["CPU PDF.js worker parses xref, page tree, objects, fonts and operators"]
  Worker --> Nav["Page count, first-page aspect and async outline destinations"]
  Worker --> Strategy{"Layout?"}
  Strategy -->|"Scroll"| Scroll["All page placeholders, IntersectionObserver activates near viewport (850 px extra) and selected pages"]
  Strategy -->|"Single / spread"| Paged["Current and adjacent spreads rendered ahead. Hidden neighbours inert"]
  Scroll --> Render["CPU/GPU renderer: getPage and render canvas (DPR <= 2), text and filtered link layers"]
  Paged --> Render
  Render -->|"Needed bytes not cached"| Req
  Render --> Marks["UI: scale normalized rectangles, hover and select text, no OCR"]
  Nav --> Turn["Page number, contents, internal links -> bounds checked go()"]
  Turn -->|"Missing page data"| Strategy
  Turn --> Saved[("DB WRITE page via queued Position PATCH. Scroll debounced 200 ms")]
  Marks -->|"User chooses save"| Highlight["Annotation write path (next story). Selection alone is in memory"]
  class Read fs
  class Worker,Render cpu
  class Saved db
  class Req,View,Strategy,Scroll,Paged,Marks,Nav,Turn,Highlight memory
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

| Pensive action / case | Implementation and why | I/O / computation |
| --- | --- | --- |
| Open PDF or jump to far page | PDF.js opens document from authorized endpoint. Load first page dimensions, cap saved page to page count; select saved page. Outline fetched and resolved asynchronously. | Possible several HTTP range reads from disk, local static assets for fonts/CMaps/WASM, worker parsing. Very small/unsupported range cases may read full file. No whole-book text extraction. |
| Scroll continuously | Only nearby pages and those involved in current selection mount active canvas/text/link layers; page placeholders keep geometry stable. | Observer, layout and paint on renderer. More byte ranges as new pages need data, cancel render/text layer on deactivation. Placeholders still scale with page count; marks are filtered per page. |
| Turn in single/spread layout | Pre-render current and neighboring spreads, replace sharply on turn. | Extra work/memory (up to 3 spreads) to improve turn feedback. New region may require more bytes; scale/size change rerenders active pages. No transformed sliding text. |
| PDF outline/link or footer page | Bounds check page and resolve named/internal destinations using PDF.js; filtered annotation links and allowed page actions. Public HTTP(S) link opens system browser. No outline → contents page list. | In-memory navigation / layout, potential missing range fetches for destinations. Link history separate from Library/Pensive. Invalid target reports error; stale asynchronous destination ignored. |
| Image-only scans, invalid/password PDF | Display page image if PDF.js can render. Selection tools need text. Parse/render failures show problem. | Canvas work can be expensive for image-heavy scans. No OCR or dedicated password-entry flow in current implementation. |

## EPUB — reflowable publication, not a fixed page

EPUB is a ZIP archive with a manifest, spine, chapters, images, fonts and links. Pensive fetches the whole authorized EPUB into an ArrayBuffer and lets epub.js manage archive loading and chapter views. A canonical EPUB CFI identifies a position within the publisher's structure across font-size and page-layout changes. Pixel position or a page number would change when the content is reflowed. The cost is full-file transfer and archive/layout computation in the renderer; the code does not currently stream just one chapter from the service.

## Data and computation flow · EPUB open — one whole archive, then local chapter layout {#view-epub-open}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order. CFI = EPUB canonical fragment identifier; ZIP = compressed publication archive.

```mermaid
flowchart TB
  Epub["EpubView mount, saved CFI and preferred layout"] --> Fetch["LOCAL GET /v1/documents/id/file (no Range), response.arrayBuffer()"]
  Fetch --> File["DB READ row, FS META validation, FS READ entire archive streamed by service"]
  File --> Book["CPU/MEM renderer: ePub(bytes) parses ZIP, manifest and spine"]
  Book --> Parse["Use declared XHTML parser, HTML recovery for malformed XML. Publication scripts disabled"]
  Parse --> Mode{"Preferred effective layout?"}
  Mode -->|"Continuous"| Scroll["Continuous manager inserts/removes chapter iframes. Stable book rail"]
  Mode -->|"Paged reflowable"| Page["Three default-manager stages share one archive. Only one accepts input"]
  Page --> Display["CPU renderer: layout chapters, styles/fonts, display saved CFI (fallback start)"]
  Scroll --> Display
  Display --> Nav["In-memory chapters/TOC, page flags, labels from relocated. CFI anchors remain stable"]
  Nav --> Position[("DB WRITE debounced CFI + layout through App")]
  Nav --> Control["Turns / outline / font changes use archive in memory. No new original file read in normal turns"]
  class File fs
  class Book,Parse,Display cpu
  class Position db
  class Epub,Fetch,Mode,Scroll,Page,Nav,Control memory
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

## C4 dynamic · EPUB page turn, chapter jump or resize — why serialize the rendering work {#view-epub-navigation}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport. CFI = EPUB canonical fragment identifier; q = rendition queue.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant V as EPUB format view [Component, React]
  participant Q as Navigation queue [Code, Promise chain]
  participant W as Chapter window [Code, epubWindow.ts]
  participant E as EPUB renditions [Code, epub.js/iframe]
  participant A as App and service position [Components, React/Node]
  U->>V: Turn / jump / font size / layout / resize
  alt Continuous scroll turn
    V->>E: UI scroll by viewport chunk
  else Paged or reflow
    V->>Q: Enqueue update. One pending turn + latest queued direction
    alt Within same section
      Q->>E: CPU change column offset using prev/next, direct paint
    else Change reflowable section
      Q->>W: Resolve spine target, fragment or CFI
      opt Destination not ready
        W->>E: Hidden stage reads in-memory ZIP, CPU parses XHTML and lays out columns
        E-->>W: Target ready or error
      end
      alt Load failed
        W-->>V: Keep visible chapter and report unavailable destination
      else Ready
        W->>E: Switch live stages in one paint
      end
    else Reflow
      Q->>E: CPU resize active columns around current CFI
    end
  end
  opt Active position reported
    E-->>V: relocated(CFI, section, flags)
    V->>A: UI navigation label, after 170 ms onPosition(CFI)
    A->>A: LOCAL queued PATCH, DB WRITE json_patch
  end
  opt Opened, changed or resized a paged reflowable section
    V->>W: Schedule idle work at active width, height, columns and scale
    W->>E: Reuse or lay out neighbours from memory, release evicted views
    Note over W,E: Hidden positions stay local. Retry failed preparation on explicit navigation
  end
  Note over V,A: Fixed companion supplies final width during slide. Live window resize waits 260 ms. Unmount flushes latest CFI
```

| Pensive action / case | Implementation and why | I/O / computation |
| --- | --- | --- |
| Open/resume EPUB | Manifest determines valid XHTML/XML parsing with HTML recovery; use EPUB.js. No valid saved CFI → library falls back to start display. No TOC → linear spine section list. | Full archive streamed and buffered. ZIP parse/decompress, XML/HTML parsers, styles/fonts and frame layout. Cost depends on compressed and expanded size. |
| Read next/previous | Move within the active chapter or show the prepared first or last spread of a neighbour. Wait on a hidden stage if it is still loading. | Local archive reads in memory, CPU layout/paint and small deferred CFI write. No new source data endpoint for ordinary turns. |
| Switch continuous ↔ paged | Remount rendition over the same downloaded bytes and carry CFI. Narrow spread falls back to single while retaining saved preference. | New EPUB book/render objects may reparse archive in memory and reflow. No additional source fetch from layout change alone. |
| Change font size, fixed companion or window size | Resize at the current CFI. Repeated toggles keep the same visible passage as the reference until the reader navigates. For a fixed companion, select the final column count and width together as the panel starts moving. A floating companion leaves the layout alone. | Local CPU repagination and paint. Live window resizing waits 260 ms after the last change. The companion can finish sliding while a large section is still rendering. |
| Contents/link/jump to highlight | Resolve manifest spine and fragment/CFI through format logic. Chapter heading, local fragment or safe external URL; jump to CFI start with clearance. | Possible local chapter loading and reflow. Missing link/CFI reports a problem; saved annotation intact. No arbitrary publication-script access. |
| Long continuous book / progress rail | Stable ordinal progress based on linear spine index plus fraction within section. Seek on release or keyboard, with generation guard for stale completion. | Compute frame bounds during animation frames, schedule target display on seek; no full-book location generation. Progress is approximate by section, not weighted by word count. |

## Leave, resume or switch layout — saving just the position

## Data and computation flow · Position persistence is small, deferred and merged {#view-position-save}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order. CFI = EPUB canonical fragment identifier.

```mermaid
flowchart TB
  Input["Pensive scrolls, turns, changes layout or article mode"] --> Format{"Format owns current location"}
  Format -->|"PDF"| PDF["Page number. Explicit turn saves immediately, scroll waits ~200 ms"]
  Format -->|"EPUB"| EPUB["Canonical CFI. Relocation waits ~170 ms"]
  Format -->|"Article"| Article["Original webOffset or Pensive offset. Scroll waits ~200 ms"]
  Format -->|"Pensive controls"| Layout["Partial layout or articleMode patch. Scale stays in memory"]
  PDF --> Queue["App.positionSaves: serialize PATCH promises per document ID. Views flush pending saves at cleanup when possible"]
  EPUB --> Queue
  Article --> Queue
  Layout --> Queue
  Queue -->|"LOCAL HTTP"| DB[("DB WRITE UPDATE documents SET position = json_patch(position, patch). Avoid clobbering other fields")]
  DB --> Reopen["Before reopen, wait for prior write for this ID and GET detail. Restore saved location"]
  Queue -->|"Write failure"| Fail["Best-effort: position save errors swallowed. No retry persisted, older position may be restored"]
  class DB db
  class Format,Input,PDF,EPUB,Article,Layout,Queue,Reopen memory
  class Fail fail
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

**Why small writes are enough.** Reading position changes much more often than file content. Recording partial fields allows layout and location to be updated without rewriting a file or replacing all position attributes, and debouncing avoids a SQLite write for every scroll event. Abrupt process exit can lose the last unflushed location. Concurrent clients update the same JSON fields with last-write semantics.

## Lifecycle states

The following conceptual states describe the user-visible lifetime. Durable records and transient state remain owned by the components described above.

```mermaid
stateDiagram-v2
 [*] --> Mount
 Mount --> Reading: bytes parsed and view ready
 Mount --> Problem: source or parser failure
 Reading --> Navigating: page / chapter / link
 Navigating --> Reading: current target rendered
 Navigating --> Problem: destination unavailable
 Reading --> Reflow: layout or width / font change
 Reflow --> Reading: rendition ready / position restored
 Problem --> Mount: reopen
 Reading --> Closed: leave / flush position
 Closed --> Mount: reopen saved record
```
