---
title: "Backup and durable storage"
---

# Backup and durable storage

## User story

As a reader, I want to export and restore a verified library, so that documents and history travel independently of their old paths.

## Acceptance criteria and supported cases

- Export consistent metadata and all referenced bytes or fail without publishing partial output.
- Restore to a fresh profile validates checksums, pins files and clears native session mappings.
- Keep note/link/turn IDs and old schema migrations intact.

The reader wants to move a library to another Mac or keep a recoverable copy, including original editions, cached sites, notes, complete saved conversations and assets. The new profile must work even when paths or native agent sessions from the old Mac are gone.

Copying the open SQLite database file alone is insufficient: recent changes may be in WAL, and unretained books or assets live outside it. Pensive exports a consistent SQLite snapshot and copies every unique digest reachable from that snapshot into a verified content-addressed tree. Restore creates a new profile rather than overwriting a running one. Stable IDs, checksums and immutable blob paths make the backup portable and reduce duplicate content in an archive. Settings come from SQLite; provider login/session stores and paired-device credentials remain host-local.

| Data / case | What export and restore do | Reason / cost |
| --- | --- | --- |
| Original by reference | For every nonempty doc digest not already in sources, use original path if unpinned; require readable file and verify bytes of copied temp. | Backup contains original so it moves independently of paths. Missing/changed source fails whole backup unless matching digest already covered by authorized stored bytes. Relink first. Full copy and full re-read/hash. |
| Retained book, cached article, image, agent attachment | Use stored digest blob and unique source set; copy each exact digest once. Asset associations remain in SQLite. Article with no snapshot/empty digest has row only. | All offline content referenced in snapshot travels with it. Old article assets that remain associated are included too; no automatic GC. No re-download required for backup. |
| Notes, highlights, positions, chat turns and settings | SQLite backup creates consistent DB snapshot. Note revisions and stable IDs preserved; restore pins docs and clears native ACP IDs. | Avoid live WAL copy and torn metadata. Pending in-memory UI drafts/position or uncheckpointed reply chunks are absent; last committed state included. Restore recovery marks stale streaming turn failed. |
| Provider auth, executable/path on other Mac | Restore includes Settings JSON, with machine-specific exe override and original path metadata. Does not copy agent workspace/native credentials or devices.json. Re-login and pair on new Mac. | Keep auth/session authority separate. Native id/host cleared so next turn starts a fresh session with Pensive history; verify executable path after restore. |
| Existing destination, tampered checksum or missing file | Export requires new target. Restore validates compatible manifest and all listed hashes, plus every DB reference must be supplied. Invalid copy leaves no completed profile. | Staged directory and exact SHA verification guard against partial or accidental corrupted backups. Manifest detects inconsistency/accidental corruption but is not a signature. Backup is not encrypted by Pensive; file sync and rename do not make the DB+filesystem a single atomic transaction. |
| Disk capacity / interrupt / live changes | Staged backup or restored profile consumes full output size. Copy verified source bytes in sequence; clean stage on handled failure. Concurrent DB writes do not mutate snapshot, but a changed original can fail copy verification. | Measure total unique bytes and re-read/flush throughput, DB backup stock size, event-loop blocking and final publication. Crash may leave .part or orphan blobs. No concurrent restore into active profile. |


## Implementation trace

Storage, DocumentRow, BackupManifest, schemaVersion, exportLibrary, restoreLibrary, copyVerifiedFile; Metadata store, Blob store and CLI.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — `reader.api.e2e.mjs` restores a mixed library with a relocated book, linked annotations, preferences, cached article bytes and an uncached URL. Separate upgrade cases reopen old profiles. See [the evaluation record](/operations/evaluation.md) for results and gaps.
