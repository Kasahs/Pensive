# Local releases and website deployment

## Publish from an Apple silicon Mac

Use native Node 24.24.0, npm, Git, Xcode command line tools and a signed-in GitHub CLI. Run from a clean, pushed main branch. The Mac must be awake with an interactive desktop for the Electron tests. Keep the owner-only Ed25519 seed at `.release-keys/update.key` and a backup outside the checkout. Its public key must match `config/release.json`.

```sh
npm run release -- 0.1.0
```

Use the next increasing stable version. Add `--required` only for a critical fix. This creates an annotated tag containing `update: required` and raises the signed minimum version. Subsequent releases preserve that floor. Ordinary releases use lightweight tags.

For browser publication without GitHub CLI authentication, append `--prepare`. The command still runs the checks and pushes the tag. On [GitHub Releases](https://github.com/Kasahs/Pensive/releases), choose that existing tag, paste the generated notes.md, attach the DMG, ZIP, update.json and SHA256SUMS.txt from the printed directory, verify all four uploads, and publish as latest. The signing key stays on this Mac.

## Release flow

```mermaid
flowchart TD
 Mac["Maintainer Mac · Node 24.24.0 arm64<br/>Read Git refs and public GitHub history over HTTPS/SSH"]
 Mac -->|"1. Export tracked commit to temporary storage"| Test["Local npm and Electron<br/>Install locked packages, check, build and run E2E with disposable profiles"]
 Test -->|"2. Verify two-version Sparkle install and relaunch"| Pack["Local package tools<br/>Verify Electron and Sparkle downloads, ad-hoc sign, verify arm64, write DMG and ZIP"]
 Pack -->|"3. Run packaged UI tests and check main again"| Sign["Local publisher<br/>Hash files, Ed25519 sign ZIP and manifest, write checksums and notes"]
 Sign -->|"4. Push stable tag and upload four assets over HTTPS"| Release["GitHub Releases · external storage<br/>Publish complete draft"]
 Release -->|"5. Published event"| Pages["GitHub Actions · Ubuntu<br/>Build VitePress and deploy static Pages"]
 Release -->|"6. HTTPS download"| Reader["Reader Mac · Apple silicon<br/>Install DMG or verify signed update ZIP"]
```

**Key.** Boxes identify execution and storage owners. Arrows show ordered operations and transfers. Website deployment is independent of the updater and direct release links.

## Trust and recovery

[The publisher](https://github.com/Kasahs/Pensive/blob/main/scripts/publish-release.mjs) runs on the maintainer Mac. No GitHub macOS runner, hosted signing secret or GitHub build attestation is used. The maintainer must trust the build host and reviewed source. A fresh export excludes local profiles, ignored files and old build products. It is not a sandbox against malicious dependencies running under the same account. Only the public key enters the package. Never rotate the key without a verified migration.

Build or test failure stops before publication. A failed upload can leave a tag or draft. Rerun the same command from the same commit and with the same update policy. Never move published tags. For published fixes advance the version. Signed ZIPs protect updates, while the initial ad-hoc signed DMG relies on the GitHub distribution channel. Developer ID and notarization remain future work.

An administrator can run `node scripts/setup-release.mjs` to configure tag and main protections, immutable releases and Pages. This step does not read the signing key. [The Pages workflow](https://github.com/Kasahs/Pensive/blob/main/.github/workflows/pages.yml) renders the docs and static download page after publication and website changes. Before the first stable release it links to source instructions. The sole installer is Pensive-mac-arm64.dmg.

See [automated updates](./automated-updates.md), [installation](/getting-started/installation.md) and [ADR 003](/decisions/003-distribution.md).
