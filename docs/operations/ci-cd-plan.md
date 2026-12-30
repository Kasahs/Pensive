# CI/CD for Pensive

**The app ships from an Apple silicon Mac.** A maintainer runs the checks and publishes with GitHub CLI. GitHub Releases hosts the files. Only the website and documentation use a GitHub Actions runner. Pushing a commit or tag alone never publishes an app.

| Event | Where it runs | Result |
| --- | --- | --- |
| `npm run release -- X.Y.Z` | Maintainer Mac | Run the release checks, build, sign, push the tag and publish a complete GitHub release |
| Same command with `--prepare` | Maintainer Mac | Stop after pushing the tag. Leave the tested files and release notes together for later upload |
| Manual dispatch on main or matching push to main | GitHub Actions, Ubuntu 24.04 | Build and deploy the download page and VitePress reference |
| Weekly [Dependabot checks](https://github.com/Kasahs/Pensive/blob/main/.github/dependabot.yml) | GitHub | Propose npm and GitHub Actions dependency updates for review |

## Prepare the release Mac

1. Use native arm64 macOS, an interactive desktop, **Node 24.24.0** and npm. The publisher enforces this exact Node version because Electron Packager ZIP extraction was unreliable on Node 26. The development requirements are [less restrictive](/getting-started/building-from-source.md).
2. Install Git, Xcode Command Line Tools and GitHub CLI (`gh`). Use a Git remote with push access to Kasahs/Pensive. Git pushes and GitHub API requests authenticate separately. SSH access alone does not sign in the CLI. If `gh` is outside PATH, set `PENSIVE_GH` to its absolute executable path for the publisher and setup script.
3. Keep the Ed25519 seed in the ignored owner-only file `.release-keys/update.key` with an independent protected backup. The publisher checks ownership, permissions and the corresponding public key in [release.json](https://github.com/Kasahs/Pensive/blob/main/config/release.json). Never paste the seed into a command, commit it, or upload it as a release asset. Losing it breaks the existing update trust chain.
4. Use a clean, reviewed main checkout. Keep the Mac awake and leave the desktop available for real Electron windows. Allow network access for npm, GitHub, Electron and Sparkle downloads.

```sh
node -p '[process.version, process.platform, process.arch]'
npm --version
xcode-select -p
gh auth status --hostname github.com
# If signed out, run gh auth login --hostname github.com --web
git switch main
git pull --ff-only origin main
git status --short --branch
gh release view --repo Kasahs/Pensive --json tagName,url
```

## Publish the next version

Choose a stable version greater than the latest public version. Pass the number without a leading v. For example, after 0.1.0 the next patch can be published with this command.

```sh
npm run release -- 0.1.1
```

The version argument supplies the packaged version and tag. Review commit subjects before publishing because they become release notes after the first release. For a critical fix only, append `--required`. This creates an annotated tag containing `update: required` and raises the signed minimum version. Subsequent releases carry the minimum forward. Ordinary releases use lightweight tags.

### Local checks and tools

[The Node publisher](https://github.com/Kasahs/Pensive/blob/main/scripts/publish-release.mjs) performs these stages in order. A failure stops the command.

| Stage | Tools and work |
| --- | --- |
| 1. Check identity and history | Git checks main, working tree, origin, fetched tags and the exact remote commit. The normal path checks push access through `gh api`. Node fetches public release history over HTTPS and verifies the previous signed manifest, version and ancestry. |
| 2. Export and compile | `git archive` and `tar` extract only the tracked commit into a temporary directory. `npm ci` installs the lockfile. `npm run check` type-checks the host and UI. `npm run build` compiles TypeScript and bundles the renderer with Vite. |
| 3. Test the app | `npm test` runs the Node test runner serially against the built service and Electron via Playwright. Disposable profiles and publisher/ACP fixtures isolate tests from the reader’s data. |
| 4. Test the updater | `PENSIVE_TEST_UPDATES=1 node --test --test-timeout=600000 test/updates.ui.e2e.mjs` runs the [two-version fixture](https://github.com/Kasahs/Pensive/blob/main/test/updates.ui.e2e.mjs) separately with a temporary key, loopback server and real Sparkle install. It checks tampering, deferral, required updates, relaunch and library retention. |
| 5. Package | [package-mac.mjs](https://github.com/Kasahs/Pensive/blob/main/scripts/package-mac.mjs) checks SHA-256 for Electron and Sparkle 2.11.1, builds an arm64 ASAR bundle with Electron Packager and compiles the Objective-C installer with xcrun, clang and Cocoa. `codesign` applies and verifies ad-hoc signatures. `lipo` checks arm64. `ditto` writes the ZIP and stages the app beside an Applications shortcut. `hdiutil` creates the DMG. |
| 6. Test the package | `PENSIVE_APP` points to the new bundle for `npm run test:ui`. The publisher moves the tested archives into a fresh ignored directory under `release/`, removes the scratch build and checks main again locally and remotely. |
| 7. Sign and tag | Node crypto computes SHA-256 digests, signs the exact ZIP and manifest with Ed25519, and writes the files below. Git creates and pushes the stable tag. The local key stays off GitHub. |
| 8. Publish | Unless preparing only, GitHub CLI creates a draft or resumes a compatible draft. It checks the four expected asset names, count and uploaded state before marking the release public and latest. Check the public bytes separately as described below. |

| Output | Purpose |
| --- | --- |
| `Pensive-mac-arm64.dmg` | First install on Apple silicon, macOS 13 or later |
| `Pensive-X.Y.Z-mac-arm64.zip` | Versioned application archive for Sparkle |
| `update.json` | Signed version, minimum version, notes and arm64 ZIP size, SHA-256 and signature |
| `SHA256SUMS.txt` | Digests of the DMG, ZIP and manifest |
| `notes.md` | GitHub release description, kept outside the four attachments |

### Finish a prepared release with GitHub CLI

Use `npm run release -- 0.1.1 --prepare` to separate local building from publishing. It still pushes a public tag. This was the path used for [v0.1.0](https://github.com/Kasahs/Pensive/releases/tag/v0.1.0). After authentication, enter the exact output directory printed by the command. Substitute the prepared version below. Check that the tag points to the tested commit and that no release already exists.

```sh
version=0.1.1
tag="v$version"
repo=Kasahs/Pensive
git rev-parse "$tag^{commit}"
git ls-remote origin "refs/tags/$tag" "refs/tags/$tag^{}"
shasum -a 256 -c SHA256SUMS.txt
gh release create "$tag" --repo "$repo" --verify-tag --draft \
  --title "Pensive $version" --notes-file notes.md \
  Pensive-mac-arm64.dmg "Pensive-$version-mac-arm64.zip" update.json SHA256SUMS.txt
gh release view "$tag" --repo "$repo" --json isDraft,assets \
  --jq '.isDraft, (.assets[] | [.name,.state,.size,.digest])'
shasum -a 256 Pensive-mac-arm64.dmg "Pensive-$version-mac-arm64.zip" update.json SHA256SUMS.txt
```

Compare the four remote SHA-256 digests with the matching local files. Confirm that all four show uploaded and the release is still a draft. Stop on any discrepancy. Publish only after that review.

```sh
gh release edit "$tag" --repo "$repo" --draft=false --latest
gh release view --repo "$repo" --json tagName,url,isDraft,isPrerelease
```

## Release flow

```mermaid
flowchart TD
 Mac["Maintainer Mac · Node 24.24.0 arm64<br/>Read Git refs and public GitHub history over HTTPS/SSH"]
 Mac -->|"1. Export tracked commit to temporary storage"| Test["Local npm and Electron<br/>Install locked packages, check, build and run E2E with disposable profiles"]
 Test -->|"2. Verify two-version Sparkle install and relaunch"| Pack["Local package tools<br/>Verify Electron and Sparkle downloads, ad-hoc sign, verify arm64, write DMG and ZIP"]
 Pack -->|"3. Run packaged UI tests and check main again"| Sign["Local publisher<br/>Hash files, Ed25519 sign ZIP and manifest, write checksums and notes"]
 Sign -->|"4. Push tag via Git, upload four assets over HTTPS"| Release["GitHub Releases · external storage<br/>Publish complete draft"]
 Main["GitHub repository · main<br/>Site and documentation source"] -->|"5. Matching push or manual dispatch"| Pages["GitHub Actions · Ubuntu<br/>Build VitePress and deploy static Pages"]
 Pages -->|"6. Serve latest download link over HTTPS"| Reader["Reader Mac · Apple silicon<br/>Install DMG or verify signed update ZIP"]
 Release -->|"7. HTTPS download"| Reader
```

**Key.** Boxes identify execution and storage owners. Arrows show ordered operations and transfers. Website deployment is independent of the updater and direct release links.

## Trust and recovery

[The publisher](https://github.com/Kasahs/Pensive/blob/main/scripts/publish-release.mjs) runs on the maintainer Mac. No GitHub macOS runner, hosted signing secret or GitHub build attestation is used. The maintainer must trust the build host and reviewed source. A fresh export excludes local profiles, ignored files and old build products. It is not a sandbox against malicious dependencies running under the same account. Only the public key enters the package. Never rotate the key without a verified migration.

Build or test failure stops before publication. A failed upload can leave a tag or draft. Rerun the same command from the same commit and with the same update policy. Never move published tags. For published fixes advance the version. Signed ZIPs protect updates, while the initial ad-hoc signed DMG relies on the GitHub distribution channel. Developer ID and notarization remain future work.

## Website and documentation deployment

[pages.yml](https://github.com/Kasahs/Pensive/blob/main/.github/workflows/pages.yml) runs on main for changes matching `website/**`, `docs/**`, `scripts/*docs*`, `package*.json` or the workflow itself. Select main for manual runs. The Pages environment rejected the first tag-based deployment, so the site links directly to [the latest arm64 DMG](https://github.com/Kasahs/Pensive/releases/latest/download/Pensive-mac-arm64.dmg). Keeping the same asset name lets GitHub resolve each new release automatically.

1. Pinned checkout and setup-node actions fetch the repository and Node 24.24.0 on Ubuntu 24.04. The build uses read-only repository access, `npm ci --ignore-scripts` and Playwright’s Chromium system dependencies.
2. `xvfb-run -a npm run docs:build` provides a virtual display for Electron. [The diagram renderer](https://github.com/Kasahs/Pensive/blob/main/scripts/render-doc-diagrams.mjs) uses esbuild, Playwright, Electron and Mermaid to render light and dark SVGs. VitePress builds HTML under `/Pensive/docs/`. [The link checker](https://github.com/Kasahs/Pensive/blob/main/scripts/check-docs.mjs) uses JSDOM to validate local files and fragments. External URLs need a live check.
3. The job copies the generated site into `website/docs/` and uploads `website/` using upload-pages-artifact. A separate deploy-pages job uses Pages write and OIDC permissions in the github-pages environment. A newer run can cancel an older deployment.

Run the production-path check locally on macOS. Preview the site at the address VitePress prints, including the base path.

```sh
PENSIVE_DOCS_BASE=/Pensive/docs/ npm run docs:build
PENSIVE_DOCS_BASE=/Pensive/docs/ npm run docs:preview
```

To inspect a deployment, use `gh run list --workflow pages.yml` and `gh run view RUN_ID --log-failed`. To redeploy the current main branch, run `gh workflow run pages.yml --ref main`. Check the resulting run with `gh run watch RUN_ID --exit-status`. A website failure does not remove a published release.

## Verify delivery and recover

- **Download.** Follow the [README](https://github.com/Kasahs/Pensive#readme) to the [website](https://kasahs.github.io/Pensive/). Download the DMG, compare its SHA-256 with the release and inspect the mounted image. Follow the [installation guide](/getting-started/installation.md) on a test Mac. Check first launch separately from a local build because a browser download can trigger Gatekeeper.
- **Updates.** Compare the public latest `update.json` with the signed local file. Confirm the versioned ZIP is available. A real update requires an older installed version. The disposable two-version test covers the installer without proving live delivery.
- **Partial upload.** Inspect the draft and tag first. The publisher can replace matching draft assets. Never overwrite an already published version. If main advanced, preserve the original tested files and tag or choose a higher version.
- **Tool or key failure.** Restore the pinned Node version, CLI authentication or original protected key before retrying. A signature mismatch requires investigation. Keep the last good release available.
- **Repository administration.** [setup-release.mjs](https://github.com/Kasahs/Pensive/blob/main/scripts/setup-release.mjs) is a separate admin operation. It configures main and tag rulesets, workflow permissions, immutable releases and Pages. It does not read the signing key. At the v0.1.0 check GitHub reported no repository rulesets and immutable releases disabled. Do not assume server-side enforcement.

See [release evidence](./evaluation.md#release-updater-evidence), [automated updates](./automated-updates.md) and [ADR 003](/decisions/003-distribution.md).
