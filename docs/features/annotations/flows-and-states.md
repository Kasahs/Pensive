---
title: "Highlights, notes and chat links — flows and states"
---

# Highlights, notes and chat links — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## Data and computation flow · From a text selection to a durable passage — renderer work and DB boundary {#view-annotation-flow}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order.

```mermaid
flowchart TB
  Select["Pensive selects text (nothing saved yet)"] --> Kind{"Format geometry?"}
  Kind -->|"PDF"| PDF["CPU inspect text-layer DOM ranges across up to 20 pages. Store page, text offsets, normalized rects"]
  Kind -->|"EPUB"| EPUB["CPU epub.js selected CFI range. Use frame range and chapter"]
  Kind -->|"Article"| Article["CPU body text offsets, exact quote. Guest forwards selection by IPC"]
  PDF --> Passage["MEM Passage: quote, before/after up to 1,000 chars each, location and anchor"]
  EPUB --> Passage
  Article --> Passage
  Passage --> Toolbar["UI selection toolbar: highlight / note / new chat / add to chat"]
  Toolbar -->|"Dismiss / collapse selection"| Nothing["No DB or file change"]
  Toolbar -->|"Choose action"| Post["LOCAL POST documents/id/highlights. Validate PDF/EPUB/article anchor kind and size"]
  Post --> Key["CPU SHA-256 of location and quote for idempotence. Not a file digest"]
  Key --> Lookup[("DB READ find same document + location_key, DB WRITE insert if absent")]
  Lookup --> Result["Return stable highlight ID, refresh detail from DB. Highlight visible in format and panel"]
  Result --> Note["Highlight only: done. Note: open editor. New chat: pending passage. Add: chat picker"]
  class Lookup db
  class PDF,EPUB,Article,Key cpu
  class Select,Kind,Passage,Toolbar,Nothing,Post,Result,Note memory
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

## C4 dynamic · Write a note or attach a passage — when SQL changes and when a draft stays local {#view-annotation-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant UI as App / companion [Components, React]
  participant S as Library rules [Component, Node]
  participant DB as Metadata store [Container, SQLite]
  U->>UI: Choose selection action or existing highlight
  opt New selection
    UI->>S: LOCAL POST highlights (passage JSON)
    S->>DB: DB READ document, look up anchor hash, WRITE highlight if new
    S-->>UI: Stable highlight ID
  end
  alt Write note
    UI->>UI: Open editor. Typing / Cancel changes memory only
    U->>UI: Save nonempty body
    UI->>S: LOCAL POST /highlights/id/notes
    S->>DB: DB READ highlight exists, WRITE note revision 1
  else Edit note
    UI->>S: LOCAL PATCH /notes/id {body, revision}
    S->>DB: DB WRITE update WHERE revision matches, +1
    alt Revision conflict
      S-->>UI: 409. Reopen before saving, no overwrite
    end
  else Attach to existing chat
    UI->>S: LOCAL POST /threads/id/highlights
    S->>DB: DB READ same-document join, WRITE link ON CONFLICT DO NOTHING
    S-->>UI: Linked. Pending context for next Send, no agent call
  else New AI chat
    UI->>UI: Open composer with pending passage, no thread until Send
  end
  UI->>S: LOCAL GET detail after saved mutations
  S->>DB: DB READ notes, links, counts, threads and highlights, CPU group/sort
  S-->>UI: Updated document projection
  Note over UI,DB: Original file/HTML never rewritten. Saved passage persists even if note/chat cancelled
```

## Data and computation flow · Review passages and jump back to the text {#view-highlight-reopen}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order.

```mermaid
flowchart TB
  Detail[("Open document already fetched detail: highlights, notes, thread links and counts")] --> List["UI: open Highlights tab, read sorted list, expand passage, show thread count/notes"]
  Detail --> Marks["Format paints saved locators. Hover hit-tests in DOM, no DB request"]
  List -->|"Click passage"| Jump{"Format jump"}
  Marks -->|"Click / open companion"| List
  Jump -->|"PDF"| PDF["Navigate to page + first normalized y. May load ranges and render canvas"]
  Jump -->|"EPUB"| EPUB["Collapse saved CFI to start and display. CPU local chapter layout"]
  Jump -->|"Article"| Article["Try saved offsets, match exact/normalized quote with before/after. CPU DOM text scan"]
  PDF --> Place{"Location available?"}
  EPUB --> Place
  Article --> Place
  Place -->|"Yes"| Reading["Jump / show highlight. Normal location-save path"]
  Place -->|"No"| Missing["Inform reader. Saved quote, notes and linked chats still in panel"]
  List -->|"Open linked chat"| Thread["Select thread -> SSE snapshot and optional new prompt context"]
  class Detail db
  class PDF,EPUB,Article cpu
  class Missing fail
  class List,Marks,Jump,Place,Reading,Thread memory
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

## Lifecycle states

The following conceptual states describe the user-visible lifetime. Durable records and transient state remain owned by the components described above.

```mermaid
stateDiagram-v2
 [*] --> Selection
 Selection --> Discarded: dismiss selection
 Selection --> Saving: explicit action
 Saving --> Selection: validation or request fails
 Saving --> Highlight: stable ID accepted
 Highlight --> Draft: note action
 Draft --> Highlight: cancel or accepted save
 Draft --> Conflict: stale revision
 Conflict --> Highlight: reopen saved note
 Highlight --> Attached: link to existing thread
 Attached --> Highlight: close companion
 Highlight --> Missing: locator unavailable
 Missing --> Highlight: reopen matching source
```
