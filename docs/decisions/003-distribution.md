# ADR 003 — Local Apple silicon releases

Status: Accepted

## Context

Hosted Apple silicon runner shortages prevented release checks from starting. The initial supported platform is Apple silicon macOS 13 or later.

## Decision

Run the native release checks, packaging and Ed25519 signing on the maintainer Mac. Publish the arm64 DMG, ZIP, signed update manifest and checksums to GitHub Releases. The website builds from main on a Linux runner. Its stable download URL follows the latest GitHub release without a new deployment. The Pages environment rejected a tag-based deployment for v0.1.0. The release key stays local.

## Consequences

Release availability depends on the maintainer Mac. The build has no hosted provenance attestation. Intel and universal downloads are out of scope. Ad-hoc signing can require first-launch approval until Apple Developer ID signing and notarization are available. Sparkle still verifies update archives and the reader controls installation.

See [release operations](/operations/ci-cd-plan.md) and [updates](/features/updates/index.md).
