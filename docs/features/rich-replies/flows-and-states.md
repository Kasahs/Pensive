---
title: "Rich replies — flows and states"
---

# Rich replies — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## Data and computation flow · Display an answer — text, static rich blocks, and local attachment bytes {#view-rich-flow}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order.

```mermaid
flowchart TB
  Turn[("DB / SSE Turn.reply text, sources and result digests. No HTML rendering in service")]
  Turn --> View["UI TurnView lazily mounts RichReply when reply has text"]
  View --> Scan["CPU scan rich fences on each changed text. Hold incomplete Mermaid/HTML/JSX blocks"]
  Scan -->|"Plain Markdown"| Markdown["CPU Streamdown parse and paint, links use native safe external action"]
  Scan -->|"Completed Mermaid"| Mermaid["CPU strict Mermaid diagram layout, max 26k chars"]
  Scan -->|"Completed HTML"| HTML["CPU DOMPurify sanitize <= 60k chars. Static markup without forms/scripts/media"]
  Scan -->|"Completed JSX in view"| JSX["CPU worker compiles <= 45k chars, isolated frame mounts only after handshake"]
  Scan -->|"Incomplete at finish / invalid"| Fallback["UI show source / error. Original text remains saved"]
  Turn --> Asset["Saved image/audio results use /assets/digest, doc-scoped DB check + FS READ stream"]
  Turn --> Sources["Source list from tool events and citations. Open external browser if user clicks"]
  class Turn db
  class Scan,Markdown,Mermaid,HTML,JSX cpu
  class Asset fs
  class Fallback,Sources,View memory
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

## C4 dynamic · Render an executable preview without giving it the desktop process {#view-widget-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport. JSX = React component source; UUID = random frame identifier; IPC = inter-process communication.

```mermaid
sequenceDiagram
  autonumber
  participant U as Rich reply [Component, React]
  participant W as Compile worker [Runtime, Sucrase]
  participant F as Widget runner [Container, React frame]
  participant E as Desktop host [Container, Electron]
  U->>U: IntersectionObserver sees completed JSX within 250 px
  par Compilation
    U->>W: LOCAL postMessage source (<=45k)
    W->>W: CPU Sucrase transform, no evaluation
    W-->>U: Compiled JS or error
  and Isolation handshake
    U->>F: Load local virtual widget origin, sandbox allow-scripts
    F-->>U: Ready with UUID token (opaque origin null)
    U->>E: LOCAL IPC check widget token + actual different process ID
    E-->>U: Confirm or deny isolation
  end
  alt Compilation and process check succeed
    U->>F: postMessage compiled JS + token, dark theme
    F->>F: CPU evaluate only inside iframe. Require React only, no network/bridge
    F-->>U: mounted + bounded size messages
    U-->>U: Reveal widget, height clamped 45..620 px
  else Timeout / parse / isolation failure
    U-->>U: Show original source or error (6.5 s preview timeout)
  end
  Note over U,F: Executable source stored as reply text. No generated code runs in host or service, no external imports
```

## Lifecycle states

The following conceptual states describe the user-visible lifetime. Durable records and transient state remain owned by the components described above.

```mermaid
stateDiagram-v2
 [*] --> Streaming
 Streaming --> Streaming: render Markdown / hold incomplete fence
 Streaming --> Static: complete Mermaid or HTML
 Streaming --> Waiting: complete JSX
 Waiting --> Compiling: near viewport
 Compiling --> Mounted: transform and process check succeed
 Compiling --> Source: timeout or failure
 Streaming --> Source: terminal incomplete fence
 Static --> Source: render error
 Mounted --> Source: mount failure
```
