# ADR 006 — Repaginate EPUBs during the fixed sidebar slide

Status: Accepted

## Context

Waiting for the panel to stop moving before resizing the book caused a second visible jump. Capturing a sheet whose width was already changing could stretch the old text. Repeated resizing also moved the reader backwards when each new spread's first word became the next target.

## Decision

The reading pane and header follow the panel. The EPUB surface receives its destination width immediately, so it can choose one or two columns and resize the active chapter once. The [adjacent chapters](./005-epub-window.md) follow the active chapter's geometry.

Capture the book in a constant-width viewport. Dim the text briefly and switch between native-size layouts at the midpoint without superimposing them. Reduced Motion skips the slide and fade. Keep the original passage as the resize target while it remains visible. A page turn or jump establishes a new position.

## Consequences and verification

The capture uses temporary compositor memory. Large chapters may still take longer to render than the slide. Live window resizes retain the debounce. A floating companion leaves pagination alone.

The EPUB passage scenario in `test/reading.ui.e2e.mjs` checks both snapshot widths and scaling during the slide, then checks that pinning and unpinning restore the same mid-chapter spread. It follows the saved highlight through free scrolling and reopening.
