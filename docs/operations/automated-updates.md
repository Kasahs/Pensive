# Automated updates

Status: Implemented for tagged packages. The local developer package has the updater disabled. Public releases pass the [local Apple silicon release checks](./ci-cd-plan.md).

## Goals and update stages

Pensive checks after the interactive window starts and every four hours thereafter. Settings can request a check. The desktop host authenticates release metadata, reads the signed arm64 asset, streams and verifies the archive in the background, and offers signed change notes with an explicit Update & Relaunch button. Later dismisses the current version's notice for this app session. A normal quit leaves a downloaded update pending.

See [user stories and acceptance](/features/updates/index.md) and [sequence and state diagrams](/features/updates/flows-and-states.md).

## Tooling and trust

- The Electron host owns HTTPS release checks, manifest signature verification, version policy, and disk cache. The renderer receives typed state through trusted main-frame IPC. It has no URL, path or signing-key inputs.
- The packaged release configuration pins the repository and Ed25519 public key. Versioned ZIP URLs are formed locally. GitHub HTTPS redirects are restricted to accepted release asset hosts.
- An external, ad-hoc-signed native helper embeds the checksum-pinned Sparkle framework. After consent, it receives a short-lived loopback-only appcast for the exact verified archive, revalidates the EdDSA signature before extraction, and checks the expected version. Sparkle installs the bundle and the helper relaunches Pensive using the same profile. The standalone service, when separately launched, retains its own lifetime.
- Release metadata and notes are verified before rendering as inert text. Changes from recent skipped versions are included, subject to a bounded history of 100 releases and metadata size.

## Critical fixes and rollout

An annotated tag containing `update: required` sets the minimum supported version. Later signed releases carry that minimum forward. Once a critical update has downloaded and is verified, its dialog requires Update & Relaunch or Quit when an existing workspace dialog or passage save has finished. Escape cannot defer the required update. The install and quit actions flush local reading position saves and request graceful termination. The dialog warns that unsent drafts close at restart. Offline startup may continue using the last valid package when an applicable verified archive is unavailable.

## Security and rollback

Signed metadata cannot lower the previously cached minimum or release version. A partial or corrupt archive fails its signed size and SHA-256 checks. Sparkle verifies the archive signature independently, with verification before extraction and key rotation/package updates disabled. The bundle ID remains `com.reader.desktop`. The archive path and local feed are controlled by the host; the renderer has no native installer endpoints beyond consent and status. Manual DMG download remains available if an app is on a read-only volume or installation fails.

The update key is separate from the Apple Developer ID certificate, which may be added in a later release. The release chain advances only to a higher version.

## Frame Rate & Snappiness Impact

Network and disk streaming, SHA-256 hashing, native verification and extraction run in the desktop host or native helper; the renderer handles small progress state updates at most every 200 ms and inert change notes. The desktop host still incurs hashing and IPC work during download. Initial check is delayed 1.5 seconds after window creation. Measure actual startup, interaction p95 and restart time before claiming performance results.

## Open questions

The first release verified public metadata and a ZIP range read. Validate a full live upgrade, Gatekeeper approval and the Developer ID migration if adopted. See the [release pipeline](./ci-cd-plan.md) and [evaluation](./evaluation.md).
