---
title: "Building from source"
---

# Building from source

## Prerequisites

- Apple silicon Mac (arm64), Node.js 24.2 or later and npm. `node:sqlite` is a built-in Node API used by the server. The Electron package uses its bundled Node runtime.
- Git and the repository's `package-lock.json`. Install from the lockfile. A production build includes the UI chunks, Node sources compiled to JavaScript, and PDF.js resources.
- For development and tests, Electron and Playwright are installed by npm. The UI suite launches the actual Electron binary. EPUB fixture creation uses the system `zip` command. A real Codex or Grok account is optional for automated tests.
- For local distribution, macOS `codesign` is used by the packaging script. The app is ad-hoc signed for this use case. A notarized installer, release signing identity, automatic update system and Intel build are outside the current package.

## Run from source

```text
git clone <repository-url>
cd Pensive
npm ci
npm run check
npm run build
npm start
```

If this repository is supplied as a local checkout, start at `npm ci` instead. `npm run check` performs strict TypeScript checks against the Node and UI configurations. `npm run build` invokes `tsc -p tsconfig.node.json` and Vite to produce `dist/node` and `dist/ui`. Vite builds `index.html` and `widget.html` separately and copies PDF.js character maps, standard fonts and WASM to `dist/ui/pdf`. `npm start` is `electron .` and uses the latest built assets.

## Use an isolated development profile

```text
npm start -- --data-dir "/tmp/pensive-dev-profile"
```

The default real profile is `~/Library/Application Support/Reader`. Both desktop and headless CLI accept `--data-dir PATH`. A dedicated development profile is preferable when experimenting with imports, schema changes or agents. Use `.pensive-data/` for a profile inside the repository, since Git ignores that directory. One service owns a given canonical profile. Do not run destructive fixture setup against a user's live library.

## Package the app

```text
npm run package:mac
open "release/Pensive-darwin-arm64/Pensive.app"
```

[`scripts/package-mac.mjs`](https://github.com/Kasahs/Pensive/blob/main/scripts/package-mac.mjs) uses Electron Packager to produce `Pensive.app` (`com.reader.desktop`, native darwin architecture by default, ASAR archive). The script ad-hoc signs and verifies the bundle with `codesign --verify --deep --strict`. `PENSIVE_ELECTRON_ZIP_DIR` can point at a directory containing Electron release ZIPs for the packager. The package and generated build directories are ignored by Git. CI pins Node 24.24.0 LTS; Node 26 currently exits early inside Electron Packager's ZIP extraction. Tagged release packaging enables Sparkle, signed update metadata and DMG/ZIP output. See the [release pipeline](/operations/ci-cd-plan.md).

Source and packaged app are separate build outputs.

Changes to TypeScript or CSS do not update an already packaged app. Rebuild with `npm run package:mac` and restart that exact `Pensive.app` when reviewing Finder-launched behavior. Earlier toolbar review sessions found this distinction important.

## Verification commands

```text
npm run check
npm run build
npm test

# Optional smaller end-to-end suites against the current build
npm run test:api
npm run test:ui

# Test the packaged runtime instead of electron .
PENSIVE_APP="$PWD/release/Pensive-darwin-arm64/Pensive.app" npm run test:ui
```

`npm test` runs the complete end-to-end suite. Build first, since both families exercise compiled production entry points. See [testing and evaluation](/operations/evaluation.md) for the scenario matrix and manual performance protocol.
