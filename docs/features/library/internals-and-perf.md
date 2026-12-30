---
title: "Library and search — internals and performance"
---

# Library and search — internals and performance

[User story](./index.md) · [Flows and states](./flows-and-states.md)

## Entities and participating C4 components

DocumentRecord, Settings, activeId, recentDocuments, ensureService; HTTP router, Storage queries, Library service and Desktop UI.

## I/O boundaries

Unix HTTP initial GETs; SQL recents/settings; filesystem existence checks; JSON response.

## Heavy compute operations

Service projection/manifest parsing and UI list filtering/rendering.

## Frame Rate & Snappiness Impact

Render the shell first. Filter recents in memory; measure startup/library paint, synchronous SQLite row projection and per-record filesystem metadata checks. Large cached manifests, slow mounts and broad searches can stall the service or UI.

See the [shared performance budget](/architecture/performance-budget.md).

## Why one Node service, plus a CLI?

### One owner for durable state

SQLite, original bytes, migrations, pairing and ACP child lifetimes need coordinated access regardless of how a request arrives. [service.ts](https://github.com/Kasahs/Pensive/blob/main/src/server/service.ts) acquires a per-profile PID/UUID lock. WAL supports consistent snapshots. A stale PID is recoverable only after checking the original lock inode. A desktop and headless request share the same rules without keeping competing databases or histories.

### CLI is an entry point to the same service

[cli.ts](https://github.com/Kasahs/Pensive/blob/main/src/server/cli.ts) exposes `serve` for running without Electron. Pair, devices, revoke and backup issue HTTP requests to a running service. Restore builds a new profile directly since it must work without a running service. The desktop's utility child calls the same `startService()`. This permits real headless E2E tests, private phone access later and keeping agents running while the window is closed.

### Private socket and thin native bridge

The GUI uses relative `/v1` requests, forwarded by [main.ts](https://github.com/Kasahs/Pensive/blob/main/src/desktop/main.ts) over a user-owned 0600 Unix socket. The shortened hash of the canonical profile path keeps socket names inside macOS's path limit. It also avoids needing a public port for every local app session. Native file dialogs, web capture and window controls use a restricted preload API. Cost: an extra serialization, process crossing and new local connection per API request.

### Lightweight metadata first

An indexed SQLite query returns the information needed to show recents and recover locations. Books can be very large, so the library does not open their bytes. Pensive starts rendering format chunks on demand. Choosing direct synchronous SQL simplifies transactions and projections but puts this work, including filesystem existence checks, on a single service event loop.

## Zoom into the service that owns the library

## C4 level 3 · Component diagram — Library service container {#view-service-components}

**Key** Dashed frame scopes one container. Green boxes are components in the Node service. Blue boxes and cylinders are collaborating containers. Arrows show labeled calls/dependencies; FS = filesystem, SSE = server-sent events, ACP = Agent Client Protocol.

```mermaid
flowchart LR
  Host["Desktop host<br/>[Container: Electron main]<br/>Forwards scoped UI/byte requests"]
  CLI["Pensive CLI<br/>[Container: Node.js]<br/>Local administration"]
  subgraph Service["Library service [Container boundary: Node.js HTTP, TypeScript]"]
    Api["HTTP API router<br/>[Component: api.ts, HTTP + Zod]<br/>Request validation, byte/SSE routes"]
    Library["Library rules<br/>[Component: library.ts, TypeScript]<br/>Open, position, annotations and attachments"]
    Article["Article cache and extraction<br/>[Component: article-snapshot.ts, web.ts]<br/>Publish snapshot, prepare offline readable HTML"]
    Chat["Chat turn manager<br/>[Component: chat.ts, TypeScript]<br/>Context, send, checkpoints, stop"]
    Agents["ACP manager<br/>[Component: agents.ts, ACP SDK]<br/>Launch and resume native sessions"]
    Pair["Device pairing<br/>[Component: pairing.ts, TypeScript]<br/>Issue/validate/revoke private device credentials"]
    Storage["Storage queries<br/>[Component: storage.ts, node:sqlite]<br/>Schema, projections and transactions"]
    File["File access and backup<br/>[Component: files.ts, FS + crypto]<br/>Hash, verify, publish and export"]
  end
  DB[("Metadata store<br/>[Container: SQLite WAL]<br/>Domain records")]
  Blobs[("Blob store<br/>[Container: filesystem]<br/>Owned bytes")]
  Devices[("Device store<br/>[Container: devices.json]<br/>Credential hashes")]
  Originals[("Original documents<br/>[External Data Store: filesystem]<br/>User-owned bytes")]
  Codex["Codex<br/>[External Software System]<br/>Local agent"]
  Grok["Grok Build<br/>[External Software System]<br/>Local agent"]
  Host -->|"Unix HTTP JSON, SSE and ranges"| Api
  CLI -->|"Unix HTTP commands"| Api
  Api -->|"Library and annotation commands"| Library
  Api -->|"Article cache commands"| Article
  Api -->|"Start, stop and subscribe turns"| Chat
  Api -->|"Pairing and auth"| Pair
  Library -->|"Entity reads and writes"| Storage
  Library -->|"Identify/verify/retain byte content"| File
  Article -->|"Save snapshot/Pensive metadata"| Storage
  Article -->|"Publish HTML and assets"| File
  Chat -->|"Context and turn persistence"| Storage
  Chat -->|"Connect, prompt, cancel"| Agents
  Chat -->|"Stores received attachments"| File
  Pair -->|"Reads/writes hashes using private JSON"| Devices
  Storage -->|"SQL, schema, WAL and projections"| DB
  File -->|"Streams, verifies and publishes blobs via FS"| Blobs
  File -->|"Read/copy original bytes"| Originals
  Agents -->|"ACP JSON-RPC stdio"| Codex
  Agents -->|"ACP JSON-RPC stdio"| Grok
  style Service fill:#f7fafc,stroke:#62819a,stroke-dasharray:5 4
  class Host,CLI container
  class Api,Library,Article,Chat,Agents,Pair,Storage,File component
  class DB,Blobs,Devices data
  class Originals,Codex,Grok external
  classDef person fill:#214f77,stroke:#123a5d,color:#fff
  classDef system fill:#2b6695,stroke:#1c4b73,color:#fff
  classDef external fill:#edf0f3,stroke:#687989,color:#263747
  classDef container fill:#dcecf9,stroke:#507ca2,color:#183852
  classDef component fill:#e2f1ee,stroke:#567e75,color:#1c3e35
  classDef data fill:#f8ecd5,stroke:#a5843e,color:#493a16
  classDef infra fill:#eef0f2,stroke:#768491,color:#344450
```

## Where startup and search can slow down

| Operation / location | Cost and what to inspect |
| --- | --- |
| [`ensureService`](https://github.com/Kasahs/Pensive/blob/main/src/desktop/main.ts), [`startService`](https://github.com/Kasahs/Pensive/blob/main/src/server/service.ts) | Cold start includes Electron bundle reads, process spawn, synchronous profile/schema/permission-file work and recovery scanning serialized turns. Warm reuse only needs health/socket. Measure shell first paint separately from library ready; unhealthy service can take seconds. |
| [`recentDocuments` / `documentView`](https://github.com/Kasahs/Pensive/blob/main/src/server/storage.ts) | For N records, all rows are allocated, and each file record may do a synchronous metadata lookup. Article rows contain whole snapshot JSON; parsing just to read reader-version flags gets expensive as cache manifests grow. Slow/removable paths may stall even a metadata existence check. No paging or thumbnails currently. |
| [`DocumentSearch`](https://github.com/Kasahs/Pensive/blob/main/src/ui/CommandPalette.tsx) | Uses one fresh list and O(N) string filtering, with a rendered option for every match. Cheap for small libraries; measure broad and narrow queries on a large library before deciding if pagination/indexing is needed. |
| [`localRequest`](https://github.com/Kasahs/Pensive/blob/main/src/server/local.ts) / protocol bridge | One socket HTTP connection per call; UI receives complete JSON. Measure IPC round-trip and JSON bytes independently of DB and FS. Subsequent recents fetches after an open can overlap first page rendering. |

## Technical component map and process boundaries

## C4 deployment · Pensive on one Apple silicon Mac {#view-process-topology}

**Key** Dashed frames are deployment/ execution environments. Each named container instance is an actual runtime or data store on the Mac; the service has one instance per profile. Grey elements are outside Pensive ownership. PID = process ID.

```mermaid
flowchart TB
  Person["Reader / library owner<br/>[Person]<br/>Uses desktop or CLI"]
  subgraph Mac["Pensive's Mac [Deployment Node: macOS arm64]"]
    subgraph Desktop["Pensive.app [Deployment Node: Electron runtime]"]
      Host["Desktop host instance<br/>[Container Instance: Electron main]<br/>Native IPC, capture and protocols"]
      UI["Desktop UI instance<br/>[Container Instance: Chromium renderer]<br/>reader-local partition, PDF.js worker + EPUB frames"]
      Guest["Article guest instance<br/>[Container Instance: Chromium webview]<br/>reader-articles-offline partition"]
      Widget["Widget runner instance<br/>[Container Instance: separate Chromium renderer]<br/>Opaque-origin sandbox, distinct PID verified"]
    end
    CLI["Pensive CLI instance<br/>[Container Instance: Node.js]<br/>Process for local admin/restore commands"]
    Service["Library service instance<br/>[Container Instance: Node.js runtime]<br/>Exactly one per canonical profile. Electron utility child OR standalone pensive serve"]
    subgraph Disk["Canonical profile [Deployment Node: local filesystem]"]
      DB[("Metadata store instance<br/>[Container Instance: SQLite + WAL files]<br/>Versioned profile")]
      Blobs[("Blob store instance<br/>[Container Instance: blobs/ filesystem]<br/>Owned content")]
      Devices[("Device store instance<br/>[Container Instance: devices.json]<br/>Hashed credentials")]
    end
    Codex["Codex instance<br/>[External Software System Instance]<br/>codex-acp launches native agent"]
    Grok["Grok Build instance<br/>[External Software System Instance]<br/>grok ACP process"]
    Originals[("User original paths<br/>[External Data Store: filesystem]<br/>Referenced local PDFs/EPUBs")]
  end
  Publisher["Publisher websites<br/>[External Software System Instance]<br/>Remote web pages"]
  Person -->|"Uses desktop"| UI
  Person -->|"Runs commands"| CLI
  UI -->|"Electron preload IPC, local reader:// fetch"| Host
  UI -->|"Webview IPC"| Guest
  UI -->|"Verified code and token via postMessage"| Widget
  Guest -->|"Offline HTTP(S) resource protocol"| Host
  Widget -->|"Tokened size and mount status"| UI
  Host -->|"Unix-socket HTTP, health/reuse or bundled child spawn"| Service
  CLI -->|"Unix HTTP admin; serve starts independent process"| Service
  Host -->|"Online hidden Chromium capture via HTTP(S)"| Publisher
  Service -->|"Read/write via SQLite"| DB
  Service -->|"Read/write files"| Blobs
  Service -->|"Read/write private credential file"| Devices
  Service -->|"Read/stat/hash original files"| Originals
  Service -->|"ACP JSON-RPC stdio with local child"| Codex
  Service -->|"ACP JSON-RPC stdio with local child"| Grok
  style Mac fill:#f3f6f8,stroke:#738297,stroke-dasharray:5 4
  style Desktop fill:#f7fafc,stroke:#6d89a0,stroke-dasharray:5 4
  style Disk fill:#fff9ed,stroke:#b09658,stroke-dasharray:5 4
  class Person person
  class Host,UI,Guest,Widget,CLI,Service container
  class DB,Blobs,Devices,Originals data
  class Codex,Grok,Publisher external
  classDef person fill:#214f77,stroke:#123a5d,color:#fff
  classDef system fill:#2b6695,stroke:#1c4b73,color:#fff
  classDef external fill:#edf0f3,stroke:#687989,color:#263747
  classDef container fill:#dcecf9,stroke:#507ca2,color:#183852
  classDef component fill:#e2f1ee,stroke:#567e75,color:#1c3e35
  classDef data fill:#f8ecd5,stroke:#a5843e,color:#493a16
  classDef infra fill:#eef0f2,stroke:#768491,color:#344450
```

## Source map

All source resides under `src`. Public records are shared by renderer and service. Heavy libraries load only when used. The following map provides the first place to look for a bug or change.

| File or group | Responsibility and key entry points |
| --- | --- |
| [`shared/model.ts`](https://github.com/Kasahs/Pensive/blob/main/src/shared/model.ts), [`article-markup.ts`](https://github.com/Kasahs/Pensive/blob/main/src/shared/article-markup.ts) | Shared TypeScript DTOs, anchors, turn status, article manifest and size/version constants. Shared article-clutter selector used by capture and extraction. |
| [`desktop/main.ts`](https://github.com/Kasahs/Pensive/blob/main/src/desktop/main.ts) | BrowserWindow, session/CSP and scheme handlers, service bootstrap, trusted IPC, menu actions, navigation and popup restrictions, widget isolation test, native window button visibility. |
| [`desktop/preload.cts`](https://github.com/Kasahs/Pensive/blob/main/src/desktop/preload.cts), [`service-child.ts`](https://github.com/Kasahs/Pensive/blob/main/src/desktop/service-child.ts) | Main-frame contextBridge; Electron utility-process entry starts the Node service and reports readiness or stop. |
| [`desktop/articles.ts`](https://github.com/Kasahs/Pensive/blob/main/src/desktop/articles.ts), [`article-capture.ts`](https://github.com/Kasahs/Pensive/blob/main/src/desktop/article-capture.ts), [`article-media.ts`](https://github.com/Kasahs/Pensive/blob/main/src/desktop/article-media.ts), [`article-preload.cts`](https://github.com/Kasahs/Pensive/blob/main/src/desktop/article-preload.cts) | Article browser partitions; cache snapshots, resource replay, graphic capture, lazy images, isolated guest selection, links, navigation, shortcuts, highlight painting and scroll status. |
| [`server/cli.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/cli.ts), [`service.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/service.ts), [`local.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/local.ts) | Standalone commands, service lifecycle, lock and listeners, socket derivation and HTTP request client. |
| [`server/api.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/api.ts) | Versioned HTTP routing, Zod validation, local-only/device authentication boundary, range reads, SSE subscription and cleanup. |
| [`server/library.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/library.ts) | File identity/relink/retain, article registration and simplified copy, document detail actions, highlight keys, note revision updates and same-document attachment checks. |
| [`server/storage.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/storage.ts), [`files.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/files.ts), [`pairing.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/pairing.ts) | SQL schema and projections, transactions, turns and settings, atomic blob publication and verified backups, pairing credentials and origin checks. |
| [`server/article-snapshot.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/article-snapshot.ts), [`web.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/web.ts), [`article-worker.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/article-worker.ts), [`article-code.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/article-code.ts) | Validate and atomically publish cached manifests; validate article addresses; extract offline HTML in bounded worker; preserve figures/code, sanitize, syntax-highlight and map images to stored digests. |
| [`server/agents.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/agents.ts), [`chat.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/chat.ts) | Discover and start agents, negotiate ACP modes and sessions, handle title and permission events, construct prompts, stream/save/cancel turns and artifacts. |
| [`ui/main.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/main.tsx), [`App.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/App.tsx), [`api.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/api.ts) | React root, orchestrating library and reader, domain action handlers, dialogs, refreshes, position queuing and document search. API client and bridge types. |
| [`ui/workspace.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/workspace.ts), [`commands.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/commands.ts), [`CommandPalette.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/CommandPalette.tsx), [`dismissal.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/dismissal.ts) | Transient layout/chrome and companion focus; command metadata and input translation; shared accessible command/document picker; frame-aware overlay dismissal. |
| [`ui/Library.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/Library.tsx), [`Settings.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/Settings.tsx), [`Modal.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/Modal.tsx), [`styles.css`](https://github.com/Kasahs/Pensive/blob/main/src/ui/styles.css) | Recent library, settings and device/agent controls, native dialogs, shared light/dark glass and interaction/motion tokens. |
| [`reading/ReadingPane.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/ReadingPane.tsx), [`navigation.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/navigation.ts), [`selection.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/selection.ts), [`motion.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/motion.ts) | Shared reader shell, header, contents/footer, reading control/events contract, navigation, passage range/context helpers, Reduce Motion policy. |
| [`reading/PdfView.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/PdfView.tsx), [`pdfLinks.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/pdfLinks.ts), [`EpubView.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/EpubView.tsx), [`epubContent.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/epubContent.ts) | Format-specific rendering, text layers and ranges, links, saved locations, layout and stable page turns, EPUB manifest parsing and publication destination resolution. |
| [`reading/WebArticle.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/WebArticle.tsx), [`ArticleView.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/ArticleView.tsx) | Switch original/simplified view, host guest IPC, request capture/prepare, display sanitized local HTML, reattach highlights and scroll-to-heading. |
| [`chat/SidePanel.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/chat/SidePanel.tsx), [`elements.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/chat/elements.tsx) | Document highlights, note editors, linked-chat list, conversation selection and transcript, prompt input, stream snapshots/offsets, passage jump and citations. |
| [`rich/RichReply.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/rich/RichReply.tsx), [`compile.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/rich/compile.ts), [`widget.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/rich/widget.tsx), [`widget.css`](https://github.com/Kasahs/Pensive/blob/main/src/ui/rich/widget.css) | Streamdown and Mermaid; sanitize static HTML; compile JSX in worker and render inside process-isolated opaque sandbox. |
| [`test/`](https://github.com/Kasahs/Pensive/tree/main/test/) and [`scripts/`](https://github.com/Kasahs/Pensive/tree/main/scripts/) | End-to-end API and GUI scenarios, deterministic server/agent fixtures, packaging and embedded documentation diagrams. See evaluation section. |

## Dependency choices

React and TypeScript give composable desktop surfaces and explicit interfaces. Electron gives native macOS integration, Chromium fidelity, and WebContents/partition isolation. PDF.js and epub.js own their format-specific rendering work. Vite lazy chunks and PDF workers keep the shell small. SQLite's SQL and WAL provide stable, searchable data and portable snapshots with little local infrastructure. Zod is the request-boundary validator. ACP SDK handles the standard JSON-RPC transport. Mozilla Readability, jsdom, DOMPurify and Highlight.js handle extraction and safe rich text. Streamdown and the Vercel AI Elements-inspired local components handle streaming chat. Reuse these responsibilities instead of replacing them with hand-rolled rendering or transport layers.
