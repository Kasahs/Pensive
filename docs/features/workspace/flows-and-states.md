---
title: "Workspace and commands — flows and states"
---

# Workspace and commands — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## State machine · Independent visibility, with an explicit saved focus snapshot {#view-focus-state}

**Key** Transitions are triggered by the labeled action/result. The filled start/end marker marks lifecycle entry/exit. Notes identify where state lives and what is persisted.

```mermaid
stateDiagram-v2
  [*] --> Normal
  state "Normal - header visible initially, sidebars closed" as Normal
  state "Focus active - previous H/L/R snapshot retained" as Focus
  Normal --> Normal: Toggle header, left, or right individually
  Normal --> Focus: Focus on - save H/L/R, hide all three
  Focus --> Focus: Individual toggles still work, saved snapshot retained
  Focus --> Normal: Focus off - restore original snapshot
  note right of Focus
    State is in memory. Does not fetch documents, write settings,
    or stop a chat. Native traffic lights follow header visibility.
  end note
  note right of Normal
    Right tab/thread and fixed preference survive hide/show.
    Opening a different document resets contents and companion target.
  end note
```

## State machine · Library and reader navigation state — stale completions cannot replace a newer selection {#view-document-state}

**Key** Transitions are triggered by the labeled action/result. The filled start/end marker marks lifecycle entry/exit. Notes identify where state lives and what is persisted.

```mermaid
stateDiagram-v2
  [*] --> LibraryLoading
  LibraryLoading --> Library: GET library plus settings finish (or notice on failure)
  Library --> Opening: choose document or Cmd+]
  Opening --> Pensive: POST open, await queued position, GET detail, current nonce
  Opening --> Library: Back invalidates nonce
  Opening --> Opening: choose newer ID - increment nonce
  Pensive --> Opening: choose different ID
  Pensive --> Library: Backspace or Cmd+[, unmount reader, restore library scroll, refresh recents
  Pensive --> Pensive: Same ID picker closes only
  Opening --> Library: failed from library - notice
  Opening --> Pensive: failed while previous reader still active - notice
  note right of Opening
    A response from an obsolete open is ignored by UI.
    Its earlier opened_at DB write may already have occurred.
  end note
  note right of Pensive
    Last ID kept in memory. New process can resume latest recent from DB.
  end note
```

## Toggle a surface through a shared action

```mermaid
sequenceDiagram
 autonumber
 actor User
 participant Input as commands.ts / toolbar / frame
 participant App as App named action
 participant Work as useReadingWorkspace
 participant View as ReadingPane / SidePanel
 participant Host as Electron main
 User->>Input: Command or click
 Input->>App: Dispatch named intent
 alt modal or editing takes precedence
  App-->>User: Ignore unavailable action
 else available
  App->>Work: Toggle or restore visibility snapshot
  Work-->>View: MEM React state update
  View->>View: CPU layout and paint
  opt header changed
   App->>Host: LOCAL window buttons IPC
  end
  opt fixed width changed
   View->>View: CPU measure target width and spread fit
   alt EPUB columns need a different width
    View->>View: Queue one epub.js layout at the current CFI
    View->>View: Keep old paint until ready, hand off at native size
   else PDF or article
    View->>View: CPU layout and paint at the available width
   end
  end
 end
```
