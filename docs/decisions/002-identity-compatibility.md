# ADR 002 — branding and durable identity

Status: Accepted

## Context

The project is now Pensive. Existing library profiles, native session mappings, backup archives, cached articles and local clients already rely on stable identifiers.

## Decision

Use Pensive for visible UI, product and package names, app/executable name, agent client metadata and CLI help. Add `pensive` as the CLI entry while retaining `reader` as an alias. Use `PENSIVE_APP` and `PENSIVE_ELECTRON_ZIP_DIR` as preferred configuration names with previous aliases.

Preserve the default `~/Library/Application Support/Reader` profile, `reader.sqlite`, backup format and extension, bundle ID `com.reader.desktop`, `reader://app`, private socket prefix, health service identifier, existing cookie, IPC names, article cache identifiers and widget/guest origins. These values are technical contracts. No profile migration or data rewrite is needed. Reader mode remains the name of the simplified article reading feature.

## Consequences

The Finder package moves to `release/Pensive-darwin-arm64/Pensive.app`. Packaged tests and any local automation referring to the old path need the new path. Git remote already uses the Pensive slug. The unchanged bundle/profile identifiers allow reuse of existing durable data and isolation settings. A future identifier change requires explicit compatibility and security review.

See [migration inventory](/reference/migration.md), [file identity](/features/file-access/) and [storage](/features/backup-and-storage/).
