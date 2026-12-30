---
title: "Preferences and agents — flows and states"
---

# Preferences and agents — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## Data and computation flow · Open Settings and change a preference or connect an agent {#view-settings-flow}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order.

```mermaid
flowchart TB
  Settings["Open settings (lazy UI chunk), existing Settings passed from startup"] --> Status["LOCAL parallel GET /agents and /devices"]
  Status --> Agent["DB READ settings for discovery, FS META sync check executable candidates (PATH / nvm / CLI dirs)"]
  Status --> Devices["MEM list paired devices (from devices.json loaded at startup)"]
  Agent --> Form["UI shows Found / Connected / Sign-in required, device list and controls"]
  Devices --> Form
  Form --> Change{"What user changes?"}
  Change -->|"Drag tint"| Preview["UI CPU: calculate both palettes in OKLCH, check sRGB contrast. No service I/O"]
  Preview -->|"Cancel"| Form
  Preview -->|"Release"| Patch["LOCAL PATCH settings: DB READ existing record, validate ranges, merge missing preferences"]
  Change -->|"Preset, keyboard, appearance, motion, default agent"| Patch
  Change -->|"Choose executable"| Pick["LOCAL native file picker returns path. PATCH checks agent busy"]
  Pick -->|"Active reply"| Conflict["409 stop reply first. Preserve config"]
  Pick -->|"Idle"| Stop["Stop cached agent process, clear login marker"]
  Stop --> Patch
  Patch --> Write[("DB WRITE settings JSON, UI applies colours and motion. Refresh discovery for path changes")]
  Patch -->|"Save failed"| Revert["UI restores last saved setting and shows error"]
  Change -->|"Test connection / sign in"| Test["LOCAL POST agents/id/test or Codex login. Process spawn/ACP initialize/session/new or authenticate"]
  Test -->|"Auth/provider calls as needed"| Remote["Agent's own credentials/network. No Pensive transcript created by Test"]
  Remote --> Form
  Change -->|"Pair / revoke"| Pair["Use pairing story: in-memory code or FS WRITE device credential. Refresh list"]
  class Agent fs
  class Write,Patch db
  class Test,Pick,Stop,Devices,Settings,Status,Form,Change,Pair memory
  class Remote net
  class Conflict,Revert fail
  class Preview cpu
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

## C4 dynamic · Test or change the configured local agent {#view-settings-connect}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport.

```mermaid
sequenceDiagram
  autonumber
  actor U as Reader [Person]
  participant UI as Settings view [Component, React]
  participant API as HTTP API router [Component, Node]
  participant Manager as ACP agent manager [Component, ACP SDK]
  participant DB as Metadata store [Container, SQLite]
  participant Agent as Codex or Grok [External Software System]
  U->>UI: Open Settings
  UI->>API: LOCAL GET /agents and /devices
  API->>Manager: Read discovered agent status
  Manager->>DB: DB READ executable overrides
  Manager->>Manager: FS META sync access candidates and nvm directory
  API-->>UI: Agent statuses and in-memory device list
  alt Change executable
    U->>UI: Pick absolute executable via native host
    UI->>API: PATCH settings
    API->>API: Validate config, reject with 409 if active turn
    opt Accepted idle agent change
      API->>Manager: Close old process connection and clear login marker
      API->>DB: DB WRITE Settings JSON
      API-->>UI: Updated config, refresh status
    end
  else Test connection or sign in
    UI->>API: POST agents/id/test or Codex login
    API->>Manager: Obtain reading session or authenticate
    Manager->>Agent: ACP initialize/new or advertised auth
    Agent-->>Manager: Capability / login result or error
    Manager-->>API: Session status, no Pensive Turn created
    API-->>UI: Show connected/needsLogin or error
  end
  Note over Manager,Agent: Test checks protocol and mode availability. Actual provider inference is checked by a Send scenario
```

## Lifecycle states

The following conceptual states describe the user-visible lifetime. Durable records and transient state remain owned by the components described above.

```mermaid
stateDiagram-v2
 [*] --> Closed
 Closed --> Loading: Settings opens
 Loading --> Ready: status response
 Loading --> Problem: request failure
 Ready --> Saving: PATCH settings
 Saving --> Ready: accepted
 Saving --> Problem: active agent / invalid setting
 Ready --> Connecting: test or sign in
 Connecting --> Ready: compatible session
 Connecting --> Problem: auth / connection failure
 Problem --> Ready: retry or dismiss
 Ready --> Closed: close
```
