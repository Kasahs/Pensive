---
title: "Pensive"
---

# Pensive

How a reader's action becomes work in the UI, local service, stored library or AI agent — and why those boundaries exist.

Pensive is a local-first macOS application for reading PDFs, reflowable EPUBs and cached web articles, making passage annotations and asking the user's installed Codex or Grok Build agent. Follow the stories in the left outline from opening the library to restoring it on another Mac. Each story includes the normal path, other cases the app handles, data and state changes, I/O, expensive computation, and design tradeoffs. Detailed module, API and schema references sit with the workflow that uses them.

Pensive 0.1.0 · Apple silicon · SQLite schema 5 · HTTP API v1 · ACP v1. The migrated reference cited historical checkpoints `9f3d51f` and `f3aa43b`. The current checkout before rebranding was `b092879`; the implementation checkpoint and E2E documentation correspond to `91c4921` and `c158f95` in its history. Source paths point to the checked-out repository. The [product specification](https://chatgpt.com/space/page_c371db3db9988191b9bb9ff373b98eef), [repository instructions](/contributing.md) and this file evolve together.

**Design constraint.** A file's location is allowed to change independently of its notes. The service must keep the identity, passage anchors and transcript usable without the desktop and without an agent account. This constraint explains the SHA-256 identity, storage split, CLI and local API described in the stories.

## Supported product scope

| Area | Current behavior |
| --- | --- |
| Sources | PDF and reflowable, unprotected EPUB from disk, a public HTTP(S) article URL, and an offline sample article. Originals stay at their existing paths by default. Image-only PDF scans can be viewed, with no OCR text extraction. |
| Reading | Selectable text, saved positions, outlines, PDF page numbers and zoom, EPUB font size and canonical CFIs. Single-column, two-column and continuous-scroll modes for books. Articles scroll continuously. |
| Pensive controls | Transparent floating title, control and footer islands. Header controls are visible by default. Left contents panel and right companion are independently toggleable. The companion floats or occupies fixed width. Focus mode hides all three and restores prior visibility. |
| Article display | Original site layout with cached resources and script behavior from the first capture. One Reader mode toggle for the simplified view and one Reload button, only for URL-backed articles. Reopening or changing mode uses the cache. |
| Annotations | Text selection offers Highlight, Note, New AI chat, and Add to chat. Highlights and editable notes remain linked to each document. Each highlight may link to several chats and each chat to several highlights, with counts, hover feedback and passage jumps. |
| Local AI | Codex via `codex-acp` and Grok Build via native ACP. Context is a selected quote plus nearby text by default, previewed before sending. The app can show plain and rich replies, web citations and received artifacts. Conversations and received context remain locally readable. |
| Data portability | SQLite plus content-addressed blobs, verified relink and retain operations, full portable library backup and restore. Headless service with Unix socket and optional authenticated loopback HTTP. |
| [Planned] Future work | Phone client, cloud sync, OCR, and the proposed single Pensive project in the Codex desktop with native history ownership are design directions. Current repository implements the backend foundations only. See [design decisions and open work](/decisions/history.md). |


## Explore the features

- [Installation and updates](/features/updates/index.md)
- [Library and search](/features/library/index.md)
- [File identity and recovery](/features/file-access/index.md)
- [PDF and EPUB reading](/features/book-reading/index.md)
- [Offline web articles](/features/web-articles/index.md)
- [Workspace and commands](/features/workspace/index.md)
- [Highlights, notes and chat links](/features/annotations/index.md)
- [AI conversations](/features/agent-conversations/index.md)
- [Rich replies](/features/rich-replies/index.md)
- [Preferences and agents](/features/settings/index.md)
- [Backup and durable storage](/features/backup-and-storage/index.md)
- [Headless and private access](/features/private-access/index.md)

## Project status

See [open work and design history](/decisions/history.md), the [product specification](/reference/product-specification.md), and the [CI/CD guide](/operations/ci-cd-plan.md).
