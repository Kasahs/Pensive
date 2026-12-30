---
title: "Headless and private access — flows and states"
---

# Headless and private access — flows and states

[User story and acceptance criteria](./index.md) · [Internals and performance](./internals-and-perf.md)

## C4 deployment · Private headless access to the Mac {#view-headless-deployment}

**Key** Dashed frames are machines/execution environments. Blue boxes and tan cylinders are Pensive container instances; grey boxes include external client, agents and private ingress infrastructure. Private ingress is optional and configured by the owner.

```mermaid
flowchart TB
  Person["Reader / library owner<br/>[Person]<br/>Uses authenticated private clients"]
  subgraph Remote["Remote device [Deployment Node: paired client environment]"]
    Client["Paired API client<br/>[External Software System Instance]<br/>Uses device credential for allowed /v1 calls. Future phone UI not delivered"]
  end
  subgraph Mac["Owner's Mac [Deployment Node: macOS arm64]"]
    Tunnel["Private ingress<br/>[Infrastructure Node: Tailscale Serve HTTPS or SSH local forwarding]<br/>Owner configures access to loopback listener"]
    CLI["Pensive CLI instance<br/>[Container Instance: Node.js]<br/>pensive serve --listen and local admin commands"]
    Service["Library service instance<br/>[Container Instance: Node.js HTTP]<br/>Private Unix listener + optional loopback TCP, pair/auth on remote"]
    UI["Desktop UI instance (optional)<br/>[Container Instance: React renderer]<br/>Pensive client when desktop is open"]
    Host["Desktop host instance (optional)<br/>[Container Instance: Electron main]<br/>Reuse standalone service"]
    DB[("Metadata store instance<br/>[Container Instance: SQLite schema + WAL]<br/>One owner per profile")]
    Blob[("Blob store instance<br/>[Container Instance: local filesystem]<br/>Retained/archived bytes")]
    Devices[("Device store instance<br/>[Container Instance: JSON file]<br/>Hashes, IDs, expiry")]
    Codex["Codex instance<br/>[External Software System Instance]<br/>Installed local ACP agent"]
    Grok["Grok Build instance<br/>[External Software System Instance]<br/>Installed local ACP agent"]
  end
  Person -->|"Uses privately paired client"| Client
  Person -->|"Starts service and creates pairing code"| CLI
  Client -->|"Private HTTPS or SSH transport, /v1 requests"| Tunnel
  Tunnel -->|"HTTP to 127.0.0.1 configured port; device auth required"| Service
  CLI -->|"Starts standalone service and uses local socket for admin"| Service
  UI -->|"reader://app/v1 and native IPC"| Host
  Host -->|"Unix-socket HTTP, health-check reused service"| Service
  Service -->|"SQL reads/writes"| DB
  Service -->|"Authorized file streams and publication"| Blob
  Service -->|"Private credential JSON reads/writes"| Devices
  Service -->|"ACP stdio child process"| Codex
  Service -->|"ACP stdio child process"| Grok
  style Remote fill:#f3f6f8,stroke:#738297,stroke-dasharray:5 4
  style Mac fill:#f3f6f8,stroke:#738297,stroke-dasharray:5 4
  class Person person
  class CLI,Service,UI,Host container
  class DB,Blob,Devices data
  class Client,Codex,Grok external
  class Tunnel infra
  classDef person fill:#214f77,stroke:#123a5d,color:#fff
  classDef system fill:#2b6695,stroke:#1c4b73,color:#fff
  classDef external fill:#edf0f3,stroke:#687989,color:#263747
  classDef container fill:#dcecf9,stroke:#507ca2,color:#183852
  classDef component fill:#e2f1ee,stroke:#567e75,color:#1c3e35
  classDef data fill:#f8ecd5,stroke:#a5843e,color:#493a16
  classDef infra fill:#eef0f2,stroke:#768491,color:#344450
```

## Data and computation flow · Local and private remote clients use the same application rules {#view-transport-boundary}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order.

```mermaid
flowchart TB
  Desktop["Pensive renderer (reader://app) -> relative /v1"] --> Bridge["Electron host validates scheme, frame/origin, forwards JSON/Range/SSE"]
  CLI["CLI / local API tools: serve, pair, devices, revoke, backup"] --> Unix["LOCAL Unix socket mode 0600, owner directory. No TCP for normal desktop"]
  Bridge --> Unix
  Unix --> Local["handle(local=true). OS owner trusted for path/config operations"]
  Phone["Future paired phone client"] --> Tunnel["NETWORK Tailscale private HTTPS or SSH tunnel"]
  Tunnel --> Loop["Optional 127.0.0.1 listener only"]
  Loop --> Auth["Check origin + bearer or secure cookie, hash compare with in-memory devices"]
  Auth --> Remote["handle(local=false), forbid arbitrary filesystem/import/config/publish actions"]
  Local --> Routes["One /v1 route + Zod request validation. Same domain rules"]
  Remote --> Routes
  Routes --> Domain["Library, notes, threads, positions, streaming chat"]
  Domain --> Store[("DB READ/WRITE metadata, authorized FS range and blobs, ACP calls")]
  Routes --> Events["SSE snapshots/chunks and heartbeat. Revoke/expiry close stream"]
  class Store db
  class Tunnel,Phone net
  class Desktop,Bridge,CLI,Unix,Local,Loop,Auth,Remote,Routes,Domain,Events memory
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

## C4 dynamic · Pair, authorize and revoke a device — credential lifetime separate from the library {#view-pairing-sequence}

**Key** Numbered messages follow runtime order. Solid arrows are calls/actions, dotted arrows are replies/events, x-headed arrows indicate disconnect. alt/opt/loop group alternatives, optional work and repetition. DB = SQLite; FS = filesystem; CPU = local computation; LOCAL = IPC/HTTP; NETWORK = external transport. SHA-256 hashes the random credential; SSE = server-sent events.

```mermaid
sequenceDiagram
  autonumber
  actor Mac as Library owner [Person]
  participant S as Library service [Container, Node]
  participant F as Device store [Container, JSON file]
  participant P as Paired API client [External Software System]
  Mac->>S: LOCAL POST /v1/pair
  S->>S: CPU generate random 24-byte code, store SHA + expiry in memory (3 min)
  S-->>Mac: Single-use code. No DB or FS write yet
  Mac-->>P: Convey code privately
  P->>S: NETWORK POST /v1/pair code + name, check origin/rate
  alt Valid unexpired code
    S->>S: Generate device ID, random token and SHA, expiry 90 days
    S->>F: FS WRITE private temp devices JSON, flush then rename
    S-->>P: Bearer token or Secure HttpOnly SameSite cookie for paired HTTPS origin
    S->>S: Consume code after saved device
  else Wrong, expired or rate-limited
    S-->>P: 401/429. No new device persisted
  end
  P->>S: Authorized request or SSE, validate token and origin each request
  S->>S: MEM hash compare device list, route allowed operation
  Mac->>S: LOCAL DELETE /devices/id
  S->>F: FS WRITE remove device, atomic replace. Roll back memory if save fails
  S-->>P: End tracked streams, future requests 401
  Note over F,P: Codes are memory-only, tokens stored as hashes. Restoring a backup does not restore pairing credentials
```

## Lifecycle states

The following conceptual states describe the user-visible lifetime. Durable records and transient state remain owned by the components described above.

```mermaid
stateDiagram-v2
 [*] --> Unpaired
 Unpaired --> CodeIssued: local issue
 CodeIssued --> Unpaired: expires / invalid
 CodeIssued --> Paired: valid code and device saved
 Paired --> Streaming: authorized SSE
 Streaming --> Paired: client disconnects
 Paired --> Revoked: revoke / expiry
 Streaming --> Revoked: revoke / expiry closes SSE
 Revoked --> CodeIssued: new pairing
```
