# ADR 004 — Shared reading colours

Status: Accepted

Date: 2026-12-26

## Context

A chapter can set a black heading and purple code tokens even after a reader changes its paper to green-grey. Replacing every foreground loses readable author emphasis. PDF.js whole-page high-contrast mode also maps diagrams, photos and text to the same scale.

## Decision

A reader chooses one hue and tint strength in [Settings](/features/settings/index.md). The renderer derives both palettes in [palette.ts](https://github.com/Kasahs/Pensive/blob/main/src/ui/theme/palette.ts). OKLCH separates the perceived lightness of each ink and surface from the colour chosen by the reader. At the sRGB boundary the renderer reduces chroma and checks the displayed pairs. Syntax accents have distinct hues and similar lightness to keep saturated punctuation or numbers from dominating the page.

The [desktop components](/features/workspace/internals-and-perf.md#view-ui-components) pass a single set of named colours to [book views](/features/book-reading/internals-and-perf.md) and [articles](/features/web-articles/internals-and-perf.md). HTML and XHTML use common role selectors. EPUB checks residual contrast in mounted frames. PDF adapts eligible canvas paints using the structure tree and display operators. The [preference flow](/features/settings/flows-and-states.md) writes only the tint to the existing local settings record alongside the appearance choice.

## Consequences

Changing colour preserves source bytes, page geometry, CFIs and text offsets. A computed contrast check can only establish contrast on a known background. Complex PDF pages may use publisher colours and an untagged page cannot reliably identify document roles. Offline sites keep their CSS by default. The reader can opt in on the current site, or choose original book colours. Bright paper illustrations and scans have a reversible display adjustment. No OCR, artwork inversion, recapture or database schema change is needed.

## Verification

The built application exercises both modes, pointer input, a saved tint, syntax contrast, original colours, sampled illustrations, a tagged heading, mixed PDF artwork and an image-only page. See [evaluation](/operations/evaluation.md).
