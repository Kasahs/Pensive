# CI/CD and releases

Status: Implemented in the repository. GitHub environment configuration and the first public release are deployment steps.

## Goals

One stable version tag from main publishes native Apple silicon and Intel DMGs, a universal DMG, signed update ZIPs, change notes and SHA-256 sums. GitHub hosts the artifacts and static website. The initial distribution uses ad-hoc signing, with the owner's approval to defer Apple membership and notarization.

## Pipeline stages

```mermaid
flowchart TD
 Tag["vX.Y.Z tag"] --> Gate["Validate version and main ancestry"]
 Gate --> Native["Native arm64 / Intel macOS<br/>npm ci, check, build, E2E"]
 Native --> Update["Two-version packaged update E2E<br/>ephemeral signing key"]
 Update --> Pack["Package and ad-hoc sign<br/>native DMGs and ZIPs, universal DMG"]
 Pack --> Verify["Verify codesign, architecture, packaged UI and attestations"]
 Verify --> Sign["Restricted release environment<br/>sign metadata and ZIPs; generate notes and checksums"]
 Sign --> Draft["Verify complete GitHub release draft"]
 Draft --> Publish["Publish latest release"]
 Gate -. failure .-> Previous["Keep previous release"]
 Native -. failure .-> Previous
 Update -. failure .-> Previous
 Pack -. failure .-> Previous
 Verify -. failure .-> Previous
 Sign -. failure .-> Previous
```

The trigger is [release.yml](https://github.com/Kasahs/Pensive/blob/main/.github/workflows/release.yml). Changes to the release workflow on main and manual runs on main rehearse both native builds using the package version. Only a version tag push can enter the publishing job. GitHub applies path filters only to branch pushes. Stable versions must increase. Annotated tags with a line containing `update: required` set the signed minimum supported version. Release notes use commit subjects between the previous published tag and the new tag, including direct commits.

```sh
git switch main
git pull --ff-only
git tag v0.1.1
git push origin v0.1.1

# Critical release (instead of the normal tag, using the next version)
git tag -a v0.1.2 -m "update: required"
git push origin v0.1.2
```

[pages.yml](https://github.com/Kasahs/Pensive/blob/main/.github/workflows/pages.yml) builds the existing VitePress docs and static download page on main. The build shows source instructions until a stable release exists. A successful version release triggers a fresh Pages build. Download links target GitHub’s latest stable release. The website chooses a native DMG when the browser supplies reliable architecture information, and defaults to the universal DMG for Safari and unknown browsers.

## Tooling

| Tool | Role |
| --- | --- |
| GitHub Actions | Native `macos-26` arm64 and `macos-15-intel` x64 gates, pinned Node 24.24.0, provenance, isolated release job |
| Electron Packager | Existing npm-locked packaging dependency, ASAR and universal bundle generation |
| macOS codesign, ditto, hdiutil, lipo | Ad-hoc signatures, ZIP archives, drag-to-Applications DMGs, architecture verification |
| Sparkle 2.11.1 | Native installer, archive signature verification and bundle replacement |
| GitHub Releases / Pages | Hosting and static site |
| Dependabot | Reviewable updates to npm dependencies and pinned actions |
| Apple Developer ID / notarytool / stapler [Planned] | Future Apple-verified identity and notarization |

## Security and rollback

The build jobs receive no update-signing secret and have no repository contents write privilege. Actions are pinned to full commit SHAs. The npm lockfile, Electron ZIP checksums and Sparkle distribution SHA-256 constrain downloaded dependencies. Only runtime files enter the app archive. Codesign and architecture checks run against packages. GitHub's publisher checks build provenance for the exact workflow, source ref and commit before signing and uploading.

The release job checks that its Ed25519 private seed matches the public key in `config/release.json`. It signs exact ZIP bytes and the metadata envelope, validates the previous release's signature and minimum version, and publishes only a complete draft. A failed attempt leaves the prior published release available. Retry an incomplete draft or issue a newer version for a published fix. Do not move version tags or distribute replacement bytes under the same release name.

## One-time GitHub setup

Run `node scripts/setup-release.mjs` once with an authenticated GitHub CLI and the protected local signing backup. The command configures the repository settings and uploads the key over stdin. It can also be completed in GitHub's settings:

- Enable Pages from GitHub Actions.
- Create the `release` Actions environment, restrict deployments to version tags, and add the secret `PENSIVE_UPDATE_SIGNING_KEY` from the protected offline signing backup.
- Protect main and version tags so only authorized maintainers can deploy reviewed code. Enable immutable releases and keep default workflow token permissions read-only.
- Keep the private update key backed up outside the checkout. The checked-in configuration contains only the public verification key. Do not change it without planning a verified update-key migration.

The release website is [kasahs.github.io/Pensive](https://kasahs.github.io/Pensive/) once Pages is activated. Public standard Actions runners, Releases and Pages are available without a separate paid host. Apple Developer Program membership remains optional for the initial stage, with Gatekeeper first-launch approval on downloaded apps. No paid service is required for the chosen pipeline. GitHub plan usage and future platform pricing apply.

## Open questions

The first GitHub release must pass both native CI jobs, including the packaged update fixture. Initial downloads on both CPU types must be manually verified on real Macs. Future Apple membership requires Developer ID signing, notarizing and stapling the final app before archiving, notarizing the DMG, and validating the transition from the ad-hoc update chain.

See the [update flow](/features/updates/flows-and-states.md), [ADR 003](/decisions/003-distribution.md) and [automated updates](./automated-updates.md).

References: [GitHub runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases), [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [Sparkle documentation](https://sparkle-project.org/documentation/), [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution).
