# ADR 003 — tag-driven distribution

Status: Accepted, implemented repository-side. Production deployment pending.

## Context

Pensive needs simple macOS delivery and verified, consent-based automatic updates with no initial membership expense.

## Decision

Use public GitHub Actions, Releases and Pages, Electron Packager, a pinned Sparkle framework with a small native installer, and Ed25519 release metadata and archive signatures. Initial packages are ad-hoc signed. A version tag on main triggers native tests, verified native and universal packaging, attestation verification and draft publication. Keep the update-signing private seed solely in the protected release environment and offline backup.

## Consequences

Initial downloads may require explicit Gatekeeper approval. No Apple-verified developer identity is provided before enrolling and notarizing. Intel and arm64 runners gate publication. The update controller preserves explicit user consent and local profile ownership. Developer ID notarization and key-rotation migration are future work.

See [CI/CD plan](/operations/ci-cd-plan.md), [automated updates](/operations/automated-updates.md), and [update feature](/features/updates/index.md).
