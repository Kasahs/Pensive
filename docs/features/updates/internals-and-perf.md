# Update internals and performance

## C4 component view · Desktop updater

```mermaid
C4Component
title Pensive desktop update components
Person(reader, "Reader", "Approves installation")
Container_Boundary(host, "Desktop host") {
  Component(updater, "Update controller", "updates.ts", "Fetches signed metadata, caches ZIP, owns update state")
  Component(manifest, "Manifest verifier", "update-manifest.ts / Ed25519 / Zod", "Authenticates release policy and architecture metadata")
  Component(bridge, "Update bridge", "main.ts / preload.cts", "Trusted main-frame IPC")
}
Container(ui, "Desktop UI", "React", "Shows notes and consent")
Container(installer, "Installer", "Native Objective-C / Sparkle", "Verifies and installs signed ZIP")
ContainerDb(cache, "Update cache", "Profile filesystem", "Signed metadata and archive")
System_Ext(releases, "GitHub Releases", "Versioned assets and metadata")
Rel(reader, ui, "Approves or defers")
Rel(ui, bridge, "Requests status and explicit install", "IPC")
Rel(bridge, updater, "Invokes typed actions")
Rel(updater, manifest, "Verifies envelope")
Rel(updater, releases, "Checks and downloads", "HTTPS")
Rel(updater, cache, "Reads/writes archive and metadata", "FS")
Rel(updater, installer, "Serves verified archive", "Private loopback HTTP")
Rel(installer, cache, "Writes installation status", "FS")
```

**Key.** Components are modules within the desktop host, containers are separate execution/storage boundaries, and labeled arrows identify direction and transport.

| Entity or operation | Implementation | Boundary |
| --- | --- | --- |
| Release manifest | `ReleaseManifest`, `readManifest` | Signed JSON, CPU Ed25519 and schema validation |
| Update state | `UpdateState`, `createUpdates` | Desktop host state, typed IPC |
| Download cache | `download`, `validArchive` | I/O HTTPS and filesystem; CPU incremental SHA-256 |
| Consent | `UpdateDialog`, `App` | UI state, flush positions, explicit IPC |
| Installation | `scripts/native/update-installer.m` | Native process; I/O local archive, app replacement; CPU EdDSA and ZIP extraction |

## Frame Rate & Snappiness Impact

- Initial check waits 1.5 seconds. HTTP streaming and disk writes are asynchronous, hashing is incremental on the host thread, progress is throttled to 200 ms.
- Verification and extraction run in the helper process after approval. The renderer processes modest state changes and text-only notes.
- Host CPU contention with reading, cache rehash on restart and extraction disk bandwidth are review risks. No FPS or interaction-latency figures have been measured for this feature.

See [evaluation](/operations/evaluation.md) and [ADR 003](/decisions/003-distribution.md).
