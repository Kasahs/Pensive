---
title: "PDF and EPUB reading"
---

# PDF and EPUB reading

## User story

As a reader, I want to navigate, change layout and resume at a stable location, so that reading feels continuous.

## Acceptance criteria and supported cases

- Open PDF/EPUB and restore page or canonical CFI; bound navigation to valid locations.
- Layout and text scaling keep valid highlights stable. Colour changes keep existing text nodes, page rectangles and selection anchors.
- In **Reading options**, **Original colours** restores book paint during this open session. In dark mode, **Dim bright images** controls automatic dimming of bright monochrome illustrations and suitable scans. Click a dimmed, unlinked EPUB illustration to inspect it at full brightness.
- Headings and code remain readable when an EPUB declares fixed text colours. Simple PDF pages use reading colours, with structure tags when available. Mixed photographs, charts and complex layouts need their original colours.
- Internal/external links, outlines and page turns resolve safely; invalid content surfaces a problem.
- In paged reflowable EPUBs, keep both adjacent chapters ready when available. A turn or Contents jump leaves the current page visible at its original size until the destination is ready. Resize both neighbours after the active page. If a neighbour fails to load, show an error only when the reader requests it.

The reader chooses an existing record, starts at the last location, turns pages, follows an outline or link, changes the layout, and can come back later. The common document contract lets the app treat those actions consistently while each format owns its geometry and parser.

Pensive opens metadata first, then loads exactly the reading surface needed. Keeping format work out of the library avoids paying PDF, EPUB, article or rich-response rendering costs at startup. The format receives a stable ID, saved position, and already-projected highlights; it has no direct SQLite access.


## Implementation trace

Position, Passage, ReadingViewProps, ReadingEvents, ReadingControls, PdfView, EpubView, PDF.js worker and epub.js frames; Format views.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — colours.ui.e2e.mjs (paired preferences, EPUB contrast, image dimming, PDF ink and scan fallback); reading.ui.e2e.mjs. See [the evaluation record](/operations/evaluation.md) for results and gaps.
