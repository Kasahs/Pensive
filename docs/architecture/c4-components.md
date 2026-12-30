# C4 — components

This view scopes the Library service, which owns application rules and durable state. The host and UI have their own scoped component diagrams linked below.

```mermaid
C4Component
title Pensive - Library service components
Container(host, "Desktop host", "Electron main", "Native actions and Unix HTTP bridge")
Container_Boundary(service, "Library service (Node.js)") {
  Component(api, "HTTP router", "api.ts / Zod", "Validates requests, scoped ranges and SSE")
  Component(library, "Library rules", "library.ts", "File identity, annotations and positions")
  Component(storage, "Storage queries", "storage.ts / node:sqlite", "Domain projections, migrations and transactions")
  Component(files, "File access", "files.ts", "Verified reads, atomic blobs and backups")
  Component(article, "Article extraction", "web.ts / article-worker.ts", "Bounded offline HTML preparation")
  Component(chat, "Chat turn manager", "chat.ts", "Accept, stream, checkpoint and stop")
  Component(agents, "ACP manager", "agents.ts", "Discover, connect and resume CLI agents")
  Component(pair, "Device pairing", "pairing.ts", "Private tokens and origin checks")
}
ContainerDb(db, "Metadata store", "SQLite WAL", "Domain records")
ContainerDb(blob, "Blob store", "Filesystem", "Hash-addressed bytes")
System_Ext(cli, "Installed agents", "Codex and Grok Build")
Rel(host, api, "HTTP /v1 over private socket")
Rel(api, library, "Validated domain commands")
Rel(api, chat, "Turns and subscriptions")
Rel(api, pair, "Authenticate remote devices")
Rel(library, storage, "DB reads/writes")
Rel(library, files, "File ranges and verified copies")
Rel(library, article, "Derive saved HTML")
Rel(chat, storage, "Checkpoints and history")
Rel(chat, agents, "ACP session and prompt")
Rel(agents, cli, "JSON-RPC over stdio")
Rel(storage, db, "SQL")
Rel(files, blob, "Read/write/flush")
```

Scope-specific component and selective code/data views from the implemented journeys

- [Library service](/features/library/internals-and-perf.md#view-service-components)
- [File and metadata responsibilities](/features/file-access/internals-and-perf.md#view-library-components)
- [Desktop updater](/features/updates/internals-and-perf.md)
- [Desktop UI](/features/workspace/internals-and-perf.md#view-ui-components)
- [Desktop host and article runtime](/features/web-articles/internals-and-perf.md#view-host-components)
- [ACP subsystem](/features/agent-conversations/internals-and-perf.md#view-agent-components)
- [Chat state and dependencies](/features/agent-conversations/internals-and-perf.md#view-chat-code)
- [SQLite schema](/features/backup-and-storage/internals-and-perf.md#view-storage-er)
- [Runtime deployment](/features/library/internals-and-perf.md#view-process-topology)
- [Remote deployment](/features/private-access/flows-and-states.md#view-headless-deployment)

**C4 key.** People are users, boundary frames scope the Pensive system or service, boxes label the type and technology, cylinders indicate data stores, and labeled arrows give direction and interaction.
