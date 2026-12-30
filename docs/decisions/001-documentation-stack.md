# ADR 001 — living documentation stack

Status: Accepted

## Context

The self-contained PROJECT.html grew into a multi-megabyte document with generated SVGs, and the external product specification and release plan lived separately. The repository needs reviewable feature traces and a themeable static site.

## Decision

Use [VitePress](https://vitepress.dev/) for Markdown, static HTML, search, navigation and light/dark presentation. It builds with Node and Vite, matching the existing toolchain. Keep theme CSS variables in docs/.vitepress/theme. Use existing Mermaid, Electron, Playwright and esbuild to validate and pre-render Mermaid fences into local SVG assets for both themes. C4 notation and numbered sequence, state and flow charts share feature/component names. Store only Markdown diagram definitions in Git.

## Consequences

The site output is independent of the desktop build and supports a configurable hosting base. Documents are editable as plain Markdown. A documentation build uses the existing Electron tooling to render the diagrams and will fail on Mermaid or internal-link errors. The previous HTML remains a historical source artifact with its original terminology. The original product specification is preserved in the site.

See [the documentation governance](/contributing.md), [C4 model](/architecture/overview.md) and [feature template](/features/_template.md).
