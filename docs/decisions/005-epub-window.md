# ADR 005 — Prepare adjacent EPUB chapters

Status: Accepted

Date: 2026-12-27

## Context

A [chapter turn](/features/book-reading/flows-and-states.md#view-epub-navigation) can replace a multi-page EPUB document even when the window width stays constant. The default epub.js manager clears the old view before rendering a different section. Chromium sometimes stretched the snapshot used to hide that gap. Paint containment helped on the test book, but the reader reported further distortion.

## Decision

The [format view](/features/workspace/internals-and-perf.md#view-ui-components) keeps up to three sections of a paged reflowable EPUB mounted. [The chapter window](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/epubWindow.ts) uses separate default-manager renditions on one epub.js book. Adjacent sections have independent offsets, isolated publisher styles and live CFI targets. Rewriting the active iframe would discard the old document and its layout before the new one was ready. The continuous manager loads and trims sections by distance from the viewport. It remains appropriate for free scrolling, where a chapter can span the viewport boundary.

## Consequences

A ready chapter can be shown directly. A distant jump waits with the old page visible. Background work starts during renderer idle time, shares its main thread and can be expensive for long illustrated chapters. The window bounds live sections, not their byte size. Reflowing the visible page takes priority. Hidden pages follow at the same geometry and text scale. The archive, position API, saved CFIs and iframe script restrictions stay unchanged.

## Verification

The [Electron scenario](/operations/evaluation.md#epub-chapter-changes) samples painted frames and checks that prepared iframes survive promotion and reversal. It also checks both neighbours after a viewport change and the chapter restored on reopening.
