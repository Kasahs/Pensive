---
title: "Library and search"
---

# Library and search

## User story

As a reader, I want to open and search my library, so that I can resume a book quickly.

## Acceptance criteria and supported cases

- On launch, show recents or sample action without opening book bytes or launching agents.
- Search loaded records by title/URL/format; selecting active ID closes the picker.
- Missing original keeps saved metadata and companion; service failure shows a notice.

The reader launches the desktop, sees a list of recently opened documents, and can find one without parsing any book or starting an AI agent.

Pensive needs the library to appear quickly even with large books and cached articles. The list is a projection of persisted metadata. The service is the only normal owner of SQLite, while Electron handles the native window and renders what the service returns. A standalone CLI is deliberately a second entry point into that same service, allowing tests, backups and future remote clients to run with the desktop closed.

## Cases the reader sees

| User situation | What happens | Work on this path |
| --- | --- | --- |
| Fresh profile / no documents | Show empty state and sample action. The sample is created only when selected. | DB open/migrate on first service start; one library query and one settings query. No per-document checks. |
| Library has documents | `recentDocuments` selects all rows ordered by `opened_at`. Each item shows title/format and availability badges. | Synchronous DB read; synchronous existence checks for paths or pinned objects; parse JSON; serialize and transfer the whole result. |
| Original moved, deleted or unavailable | Books remain in the library; missing original shows Relink needed. Clicking still opens its saved metadata and companion. | `existsSync` tests availability only. No hash or automatic filesystem search in the list. A changed file that exists may still look available. |
| Open Command-P document search | Immediately show current `recent` array and refresh it asynchronously. Typing only filters those records. | One refresh of the same library query on open/toggle; in-memory scan on every input change, no filesystem crawl or full-text document search. Selecting active ID only closes the popup. |
| Return to library after reading | Unmount reader, keep last document ID and restore `libraryScroll`. Refresh recents. | UI state and a metadata GET; format cleanup may flush pending position write. No re-import or per-file hash. |
| Service unavailable / migration fails | App displays a notice and finishes loading after request failure. Existing empty/current UI state remains. | Bridge returns 503 if unable to get service. Newer unsupported schema prevents service opening; local lock avoids two writers. The paired initial GETs use `Promise.all`. |


## Implementation trace

DocumentRecord, Settings, activeId, recentDocuments, ensureService; HTTP router, Storage queries, Library service and Desktop UI.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — commands.ui.e2e.mjs; reader.api.e2e.mjs. See [the evaluation record](/operations/evaluation.md) for results and gaps.
