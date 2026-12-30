---
title: "File identity and recovery"
---

# File identity and recovery

## User story

As a reader, I want to reopen or relink the exact edition and optionally retain its bytes, so that my annotations survive file moves.

## Acceptance criteria and supported cases

- Repeated exact import keeps ID; changed edition receives a new ID.
- Relink rejects mismatched kind/digest, preserves annotations on success.
- Retain atomically publishes verified bytes; missing or changed sources surface errors.

The reader chooses a PDF or EPUB in a native picker, drops one on the window, opens one from Finder, or selects an existing library record. Existing passages must stay associated with the exact edition even if the file moves.

**Choice of storage:** Pensive registers the original file, by absolute path and exact content identity. A normal import creates a few SQLite fields and a stable ID. It does not copy the book into the profile. The SHA-256 digest is computed from all original bytes once on each import or relink. [library.ts](https://github.com/Kasahs/Pensive/blob/main/src/server/library.ts) performs these actions for every client.

## File cases and the guarantees in each

| Case | Result and reason | I/O and limits |
| --- | --- | --- |
| Picker cancelled | No document is opened or registered. Native dialog returns null. | No import HTTP or book byte reads. |
| Unsupported, missing, directory, unreadable file | Local import errors. Validation checks absolute path, regular file, extension and PDF magic or ZIP signature. Renderer later verifies actual EPUB/PDF parsing. | FS metadata + up to 1 KiB read before full hash. A ZIP named EPUB or malformed PDF may pass header check then fail to render. |
| Same file chosen again / byte-identical different path | Existing (kind,digest) row reused, original path and stats updated. Title and annotations stay on that existing record. | Full-byte identity check every explicit import, even known path. Reopens reader after registration. |
| Different revision with same filename | New digest creates a new separate document. The old row and notes persist. | Read/hash entire new edition. Relink intentionally refuses mismatched bytes (409), avoiding stale anchors. |
| Original removed before reading | Library shows Relink needed when its metadata check sees absence. If it disappears after list, the byte endpoint fails. Document detail, notes and chats remain. | No background search or Trash recovery. Choose matching file in Relink. Missing retained blob has no automatic fallback to original path: even relinking an exact original only updates path metadata, because pinned remains set. Restore a healthy copy needs backup/profile repair. |
| Original modified in place | If an unpinned file is present but size/mtime differ, `sourceFile` rehashes. Same digest updates metadata. Changed digest returns 409. | One full read/hash when observed metadata changes, before serving bytes. Fast path trusts size and mtime, so unchanged stats are not proof of byte equality; file change after check is possible. Pinned originals are read from their saved bytes. |
| Keep a copy, then move/delete original | Pinned record uses content-addressed bytes for reads and availability. Original path remains recorded, but content no longer depends on it. | Full copy plus full re-read/hash, flush, rename. If temp fails, no flag update. Already-pinned retain is a no-op at service level. Relinking an already pinned record updates the reference path only, not the stored bytes. |
| Pensive restore from backup | Restored nonempty file digests are pinned so the archive does not require paths from the first Mac. | Restore verifies all provided content. See [the backup story](/features/backup-and-storage/index.md). |


## Implementation trace

DocumentRecord, documents.kind/digest/path/pinned, addFile, relinkFile, retainFile, sourceFile, fileDigest; Library rules and File access.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — reader.api.e2e.mjs. See [the evaluation record](/operations/evaluation.md) for results and gaps.
