# Pensive

Pensive is a local-first macOS app for PDFs, EPUBs and saved web articles, with passage notes and AI conversations through local Codex and Grok Build agents.

## Start locally

Apple silicon macOS, Node.js 24.2 or later and npm.

```sh
npm ci
npm run build
npm start -- --data-dir /tmp/pensive-dev-profile
```

Package the local app with `npm run package:mac`. The package is at `release/Pensive-darwin-arm64/Pensive.app`.

## Download and releases

[Download Pensive](https://kasahs.github.io/Pensive/) or see [GitHub Releases](https://github.com/Kasahs/Pensive/releases). The first public release is pending GitHub setup. Tagged releases include Intel, Apple silicon, and universal builds with signed automatic updates.

## Documentation

The [living documentation](docs/index.md) covers user stories, C4 architecture, runtime flows, state, I/O and performance, data/API contracts, agent integration and decisions.

```sh
npm run docs:dev
npm run docs:build
npm run docs:preview
```

The static site builds into `docs/.vitepress/dist/`. See the [build guide](docs/getting-started/building-from-source.md), [installation guide](docs/getting-started/installation.md), [release plan](docs/operations/ci-cd-plan.md), and [documentation conventions](CONTRIBUTING_DOCS.md).

Verify the application with `npm run check`, `npm run build` and `npm test`. All scenarios are end-to-end.
