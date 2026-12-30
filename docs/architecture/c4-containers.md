---
title: "C4 — containers"
---

# C4 — containers

Level 1 identifies Pensive's users and direct external systems. Level 2 introduces the executable applications and data stores inside Pensive. Desktop UI, host and isolated guest/widget runtimes are packaged together but have distinct execution boundaries; the Library service is the same logical container whether Electron launches it or `pensive serve` starts it. Phone UI remains a future product direction. The API is available to paired clients today. Direct writes to a fresh profile are shown in the restore dynamic view.

## C4 level 2 · Container diagram — Pensive {#view-c4-containers}

**Key** Dashed frame encloses the Pensive software system. Blue boxes are executable containers, tan cylinders are Pensive data stores, grey boxes are external dependencies. Arrows name responsibility and transport.

```mermaid
flowchart TB
  Pensive["Reader / library owner<br/>[Person]<br/>Reads and manages a personal library"]
  subgraph ReaderSystem["Pensive [Software System boundary]"]
    UI["Desktop UI<br/>[Container: React, TypeScript, Chromium]<br/>Library, reading state, commands, annotation and chat views"]
    Host["Desktop host<br/>[Container: Electron main, TypeScript]<br/>Native actions, service bridge, capture and offline protocols"]
    Installer["Update installer<br/>[Container: Objective-C, Sparkle]<br/>Verifies and replaces app after consent"]
    Updates[("Update cache<br/>[Container: profile filesystem]<br/>Signed release metadata and ZIP")]
    Guest["Article guest<br/>[Container: Chromium webview, isolated preload]<br/>Plays original cached pages and forwards reading events"]
    Widget["Widget runner<br/>[Container: React, sandboxed Chromium frame]<br/>Runs approved isolated JSX preview with embedded data"]
    CLI["Pensive CLI<br/>[Container: Node.js, TypeScript]<br/>Admin commands, standalone serving entry, offline restore"]
    Service["Library service<br/>[Container: Node.js HTTP, TypeScript]<br/>Owns domain rules, data access, article preparation and ACP"]
    Metadata[("Metadata store<br/>[Container: SQLite schema 5, WAL]<br/>Documents, highlights, notes, thread links, turns and settings")]
    Blobs[("Blob store<br/>[Container: local filesystem]<br/>Hash-addressed owned bytes for copies, archives and results")]
    Devices[("Device store<br/>[Container: JSON file]<br/>Pairing credential digests and expiration")]
  end
  Release["GitHub Releases<br/>[External Software System]<br/>Signed metadata and updates"]
  Host -->|"HTTPS checks and downloads"| Release
  Host -->|"FS stream/cache"| Updates
  Host -->|"Private loopback HTTP and process launch"| Installer
  Installer -->|"App replacement and relaunch"| Host
  Origins["User-owned original documents<br/>[External Data Store: filesystem]<br/>PDF and EPUB bytes at user-managed paths"]
  Publisher["Publisher websites<br/>[External Software System]<br/>Article pages and assets"]
  Codex["Codex<br/>[External Software System]<br/>Local CLI adapter, account and tools"]
  Grok["Grok Build<br/>[External Software System]<br/>Local CLI, account and tools"]
  Browser["System browser<br/>[External Software System]<br/>Opened source links"]
  Pensive -->|"Reads, highlights, asks and changes view"| UI
  Pensive -->|"Runs admin commands"| CLI
  UI -->|"Native IPC and reader:// fetch"| Host
  UI -->|"Controls reading via webview IPC"| Guest
  Guest -->|"Archived HTTP(S) requests"| Host
  UI -->|"Sends verified JSX code via postMessage"| Widget
  Host -->|"Unix HTTP /v1, JSON/SSE/Range"| Service
  Host -->|"HTTP(S) capture in Chromium"| Publisher
  Host -->|"Opens selected links via OS shell"| Browser
  CLI -->|"Unix HTTP admin, serve entry"| Service
  Service -->|"Metadata SQL via node:sqlite"| Metadata
  Service -->|"Verify/read/write blobs via FS"| Blobs
  Service -->|"Stat/read original bytes via FS"| Origins
  Service -->|"Device credential JSON via FS"| Devices
  Service -->|"ACP v1 newline JSON-RPC over stdio"| Codex
  Service -->|"ACP v1 newline JSON-RPC over stdio"| Grok
  style ReaderSystem fill:#f7fafc,stroke:#62819a,stroke-dasharray:5 4
  class Pensive person
  class UI,Host,Guest,Widget,CLI,Service container
  class Metadata,Blobs,Devices data
  class Origins,Publisher,Codex,Grok,Browser external
  classDef person fill:#214f77,stroke:#123a5d,color:#fff
  classDef system fill:#2b6695,stroke:#1c4b73,color:#fff
  classDef external fill:#edf0f3,stroke:#687989,color:#263747
  classDef container fill:#dcecf9,stroke:#507ca2,color:#183852
  classDef component fill:#e2f1ee,stroke:#567e75,color:#1c3e35
  classDef data fill:#f8ecd5,stroke:#a5843e,color:#493a16
  classDef infra fill:#eef0f2,stroke:#768491,color:#344450
```

## C4 notation

```mermaid
C4Container
title Pensive - container view on the Mac
Person(owner, "Reader", "Uses the desktop or CLI")
System_Boundary(pensive, "Pensive") {
  Container(ui, "Desktop UI", "React / Chromium", "Library, format views, annotations and chat")
  Container(host, "Desktop host", "Electron main", "Native integration and service bridge")
  Container(guest, "Article guest", "Chromium webview", "Offline captured page replay")
  Container(widget, "Widget runner", "Sandboxed React frame", "Isolated rich components")
  Container(cli, "CLI", "Node.js", "Starts and administers the service")
  Container(service, "Library service", "Node.js HTTP", "Application rules, data access and ACP")
  ContainerDb(db, "Metadata store", "SQLite WAL", "Stable records and turns")
  ContainerDb(blobs, "Blob store", "Filesystem", "Verified content and assets")
  ContainerDb(devices, "Device store", "Private JSON", "Token digests and expiry")
}
System_Ext(web, "Publishers", "HTTP(S) article resources")
System_Ext(agents, "Local agents", "Codex / Grok Build")
System_Ext(originals, "Original files", "User-managed PDF and EPUB")
Rel(owner, ui, "Reads and annotates")
Rel(owner, cli, "Runs commands")
Rel(ui, host, "Native IPC and reader protocol")
Rel(ui, guest, "Webview IPC")
Rel(ui, widget, "Tokened postMessage")
Rel(guest, host, "Offline asset requests")
Rel(host, service, "Unix HTTP /v1, Range and SSE")
Rel(cli, service, "Starts or calls service")
Rel(host, web, "Captures on demand", "HTTPS")
Rel(service, db, "SQL READ / WRITE")
Rel(service, blobs, "FS READ / WRITE")
Rel(service, devices, "Private token file")
Rel(service, originals, "FS stat / range / hash")
Rel(service, agents, "ACP v1 over stdio")
```

**C4 key.** People are users, boundary frames scope the Pensive system or service, boxes label the type and technology, cylinders indicate data stores, and labeled arrows give direction and interaction.
