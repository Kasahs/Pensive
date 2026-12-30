---
title: "AI conversations — flows and states"
---

# AI conversations — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## C4 dynamic · Select an existing conversation or open a draft {#view-chat-open}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport.

```mermaid
sequenceDiagram
  autonumber
  actor R as Reader [Person]
  participant UI as Reading companion [Component, React]
  participant API as HTTP route / stream adapter [Component, Node]
  participant Chat as Chat turn manager [Component, TypeScript]
  participant DB as Metadata store [Container, SQLite]
  R->>UI: Open Chats list (from already-loaded document detail)
  alt New chat
    UI->>UI: MEM new draft, selected agent, optional pending passage. No thread yet
  else Existing thread
    UI->>API: LOCAL GET thread/events (EventSource)
    API->>Chat: turnSnapshot(threadId)
    Chat->>DB: DB READ thread / all Turn JSON ordered by rowid
    DB-->>Chat: Checkpointed transcript
    Chat->>Chat: Overlay current in-memory active turn, if any
    Chat-->>API: Snapshot and EventEmitter subscription
    API-->>UI: SSE snapshot, then chunks/status/title events
    UI->>UI: CPU arrange inline passages and render saved replies
  end
  R->>UI: Type, toggle Web/nearby, attach or remove pending context
  UI->>UI: Local composer state until Send
  alt Hide companion / keep selected thread
    Note over UI,Chat: Component stays mounted. SSE stays bound to thread. Live agent unaffected
  else Switch thread or close document
    UI->>API: Close old subscriber. Server turn can continue in memory
  end
  Note over UI,DB: Opening history needs storage reads, but no native agent launch. Send triggers separate dynamic flow
```

## State machine · Compose one question with a passage — attachment and sending are different state changes {#view-composer-state}

**Key** Transitions are triggered by the labeled action/result. The filled start/end marker marks lifecycle entry/exit. Notes identify where state lives and what is persisted.

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Pending: Select saved passage / Add to chat
  Pending --> Draft: Remove passage from next prompt (link stays)
  Pending --> Pending: Include nearby text toggle, edit question
  Draft --> Sending: Send document-only question
  Pending --> Sending: Send with explicit highlightId and nearby flag
  Sending --> Draft: Rejected without passage, keep draft for retry
  Sending --> Pending: Rejected with passage, keep draft/context for retry
  Sending --> Accepted: 202 after DB writes streaming Turn
  Accepted --> Draft: Clear used pending context and draft (only if still current thread)
  note right of Pending
    In-memory: quote preview and one-shot context.
    Link attachment is already durable for an existing chat.
  end note
  note right of Accepted
    Turn.context stores exact sent quote and location.
    Future follow-up sends highlightId null unless another passage attached.
  end note
```

## Send and stream a turn

## C4 dynamic · One turn — durable acceptance, local agent IPC, remote work and disk checkpoints {#view-acp-turn-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport. ACP = Agent Client Protocol, SSE = server-sent events, SHA-256 = digest of attachment bytes.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant UI as Reading companion [Component, React]
  participant L as Library rules [Component, Node]
  participant S as Chat turn manager [Component, Node]
  participant A as ACP agent manager [Component, ACP SDK]
  participant DB as Metadata store [Container, SQLite]
  participant F as Blob store [Container, filesystem]
  participant CLI as Codex or Grok [External Software System]
  participant M as Configured model/tools [External Software System]
  U->>UI: Send question and pending context
  opt First send in new chat
    UI->>L: LOCAL POST document/threads(agent, optional highlight)
    L->>DB: DB READ document/highlight, WRITE thread + link transaction
    L-->>UI: Thread ID, UI subscribes and refreshes detail
  end
  UI->>S: LOCAL POST thread/turns (question, highlightId or null, nearby, search)
  S->>DB: DB READ thread, document and linked passage
  S->>S: MEM guard one active turn per agent
  S->>DB: DB WRITE new Turn.status streaming with actual context
  S-->>UI: 202 + turn event, clear used composer draft/context
  Note over S: Acceptance is after persisted turn. Cold discovery may run synchronous FS checks before response
  S->>A: readingSession(saved ID if same-host)
  A->>CLI: LOCAL connect / initialize ACP v1 if needed
  alt Resume same-host session
    A->>CLI: reuse live ID or session/load, negotiate reading mode
  else New session / unsupported load / restore
    A->>CLI: session/new and reading mode
  end
  A-->>S: ACP connection, session ID and resumed flag
  S->>DB: DB WRITE native session ID and hostname
  opt Fresh native session
    S->>DB: DB READ all saved turns, take last 6 prior pairs (12k chars)
  end
  S->>A: LOCAL prompt one text block via returned connection
  A->>CLI: ACP session/prompt
  CLI->>M: NETWORK inference / native tools (agent configuration)
  loop Streaming updates (while turn active)
    M-->>CLI: content or tool results
    CLI-->>A: ACP JSON-RPC session/update
    A-->>S: Dispatch matching session update
    S-->>UI: LOCAL SSE buffered chunks about every 45 ms + search status
    S->>DB: DB WRITE whole Turn JSON about every 450 ms
    opt Image/audio/resource attachment
      S->>S: CPU decode base64 and SHA
      S->>F: FS WRITE temp/sync/rename
      S->>DB: DB WRITE document asset link
    end
  end
  CLI-->>A: stopReason or error
  A-->>S: Prompt completed/failed
  S->>DB: Drain asset writes, collect sources, DB WRITE final Turn
  S-->>UI: Terminal turn with reply, sources and results
  opt Title published later by agent
    CLI-->>A: session_info_update title
    A-->>S: Notify title handler
    S->>DB: DB WRITE title for matching agent/id/host
    S-->>UI: title event refreshes document detail
  end
```

## State machine · Connection and native-session cases — when a fresh session is necessary {#view-agent-state}

**Key** Transitions are triggered by the labeled action/result. The filled start/end marker marks lifecycle entry/exit. Notes identify where state lives and what is persisted. ACP = Agent Client Protocol; ID = identity; FS = filesystem.

```mermaid
stateDiagram-v2
  [*] --> Disconnected
  Disconnected --> Connecting: First Send / Test, discover executable (DB + sync FS)
  Connecting --> Connected: spawn and ACP initialize v1 within 16 s
  Connecting --> Disconnected: missing binary, wrong protocol, timeout or exit
  Connected --> ActiveSession: session/new / session/load with reading mode
  ActiveSession --> ActiveSession: matching same-host native ID already live, reuse memory
  ActiveSession --> Connected: load unavailable / failed, use fresh session + bounded DB history
  Connected --> NeedsLogin: authentication required
  ActiveSession --> NeedsLogin: auth error
  NeedsLogin --> Connected: supported Codex auth or CLI login + retry
  ActiveSession --> Disconnected: child closes / setting change / cancel timeout
  Connected --> Disconnected: stopAgent / child exit
  note right of ActiveSession
    Codex requires advertised read-only mode.
    Grok Ask is optional (CLI sandbox + permission denial remain).
    Session ID and host are persisted only when a turn connects.
  end note
```

## Stop, fail, reconnect and resume

## State machine · Persisted turn status — recovery belongs to the service {#view-turn-state}

**Key** Transitions are triggered by the labeled action/result. The filled start/end marker marks lifecycle entry/exit. Notes identify where state lives and what is persisted.

```mermaid
stateDiagram-v2
  [*] --> Streaming: DB WRITE accepted question before inference
  Streaming --> Streaming: append in memory, checkpoint JSON each ~450 ms
  Streaming --> Completed: prompt completed, asset writes settled, final DB write
  Streaming --> Stopped: stop requested or ACP cancelled, final checkpoint
  Streaming --> Failed: provider/transport/disk failure, terminal error if possible
  Streaming --> Failed: service startup recoverTurns finds unfinished record
  Completed --> [*]
  Stopped --> [*]
  Failed --> [*]
  note right of Streaming
    SSE subscribers may disconnect or hide. Turn remains owned by service.
    If disk save fails, final visible failure may not be durable.
  end note
```

## C4 dynamic · Stop or disconnect — keep partial reply, recover without automatic resend {#view-cancel-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant UI as Reading companion [Component, React]
  participant S as Chat turn manager [Component, Node]
  participant A as Codex or Grok [External Software System]
  participant DB as Metadata store [Container, SQLite]
  alt Pensive clicks Stop
    U->>UI: Stop
    UI->>S: LOCAL POST thread/stop
    S->>S: Mark active.stopped (no new send)
    opt Session already ready
      S->>A: session/cancel notification
      Note over S,A: 3.5 s fallback or cancel error -> stop agent process
    end
    A-->>S: cancelled / disconnect / completion
    S->>DB: DB WRITE stopped with accumulated reply after attachments
    S-->>UI: Terminal stopped event
  else Provider error or child exited
    A--xS: Connection closes or request fails
    S->>DB: DB WRITE failed, retain question and partial text if possible
    S-->>UI: Error and terminal turn. Sign-in/settings as needed
  else Service exits / crashes before final checkpoint
    S--xUI: Stream closes
    Note over DB: Last committed checkpoint survives, most recent uncheckpointed text may be lost
    S->>DB: On next start recoverTurns marks persisted streaming rows failed
  end
  UI->>S: Reconnect SSE or GET turns for snapshot
  S->>DB: DB READ saved turns, overlay live turn if present
  S-->>UI: Current transcript and status. User decides next Send
```
