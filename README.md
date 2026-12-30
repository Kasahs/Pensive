# Pensive

Pensive is a local-first macOS app for PDFs, EPUBs and saved web articles, with passage notes and AI conversations through local Codex and Grok Build agents.

## Install on Apple silicon (macOS 13 or later)

[Get Pensive for Mac](https://kasahs.github.io/Pensive/) · [Release notes and checksums](https://github.com/Kasahs/Pensive/releases)

Open the downloaded DMG, drag Pensive into Applications, then open it from there. If macOS blocks the first launch, see the [installation guide](docs/getting-started/installation.md).

## Build from source

Apple silicon macOS, Node.js 24.2 or later and npm.

```sh
npm ci
npm run build
npm start -- --data-dir /tmp/pensive-dev-profile
```

Package the local app with `npm run package:mac`. The package is at `release/Pensive-darwin-arm64/Pensive.app`.

## Publish a release

On an Apple silicon Mac with Node 24.24.0, follow the [local signing setup](docs/operations/ci-cd-plan.md) and run `npm run release -- X.Y.Z` from a clean, pushed main branch.

## Documentation

The [living documentation](docs/index.md) covers user stories, C4 architecture, runtime flows, state, I/O and performance, data/API contracts, agent integration and decisions.

```sh
npm run docs:dev
npm run docs:build
npm run docs:preview
```

The static site builds into `docs/.vitepress/dist/`. See the [build guide](docs/getting-started/building-from-source.md), [installation guide](docs/getting-started/installation.md), [release plan](docs/operations/ci-cd-plan.md), and [documentation conventions](CONTRIBUTING_DOCS.md).

Verify the application with `npm run check`, `npm run build` and `npm test`. All scenarios are end-to-end.
