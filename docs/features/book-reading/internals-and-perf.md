---
title: "PDF and EPUB reading — internals and performance"
---

# PDF and EPUB reading — internals and performance

[User story](./index.md) · [Flows and states](./flows-and-states.md)

## Entities and participating C4 components

Position, Passage, ReadingViewProps, ReadingEvents, ReadingControls, PdfView, EpubView, PDF.js worker and epub.js frames; Format views.

## I/O boundaries

Authorized range GET/HEAD PDF; full EPUB GET; deferred position PATCH; static engine assets.

## Heavy compute operations

PDF worker parsing, canvas/text paint; EPUB ZIP decode/layout, frame reflow, selection range traversal.

## Frame Rate & Snappiness Impact

PDF.js parses in a worker; canvas/text layers and epub.js layout use renderer resources. Range reads, nearby-page virtualization, pre-rendered spreads, serialized repagination and deferred position PATCH limit input-to-paint latency. Measure canvas counts, first paint, frame time and GC.

See the [shared performance budget](/architecture/performance-budget.md).

`readDetail()` makes separate synchronous queries for thread rows, link rows, notes and highlights after the document lookup, joins/group-counts in JavaScript, parses passage JSON, sorts highlights into reading order and projects availability. The actual turn transcript is loaded when a thread is selected. This keeps content and long chat payloads out of the document list, but returning whole detail can become expensive for heavily annotated books. The format's code chunks and document contents have separate load times.

## Performance and correctness review

Instrument metadata-ready, first usable page paint, bytes transferred and first navigation separately. For PDF use the number of Range/HEAD calls, content bytes, source validation work, active canvas count, device-pixel allocation and worker/main-renderer paint time. For EPUB use compressed file size vs loaded memory, first manifest/spine ready, frame count, decompression, render queue latency/reflow and paint. Test large image-only PDFs, long books, malformed publications, missing outline/CFI, rapid turns, layout changes and resize while streaming chat. Delayed position PATCH and service event loop wait should be measured independently from intended transitions. The current implementation uses the libraries, but does not expose per-format telemetry by default.

## Detailed renderer interfaces, PDF links, EPUB locators and layout contract

[`ReadingViewProps`](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/navigation.ts) is the small shared renderer interface. Each format receives the `DocumentRecord`, projected `ReadingColours`, highlights, layout, reserved sidebar width, scale, a stable `ReadingControls` ref, and event callbacks. The format emits `ReadingNavigation` (label, previous/next availability, contents, active section, optional page info) and exposes `turn()`, `goTo()`, optional `openPage()` and `clearSelection()`. `ReadingEvents` carries selection, position, missing passage, highlight click/hover, command and jump data. Adding a source type means implementing this concrete boundary.

## Page colours

The [shared palette](/decisions/004-reading-colours.md) supplies text, page, code, links, captions, selection and chrome. The reading pane owns **Original colours** and **Dim bright images** for this opening only. They never enter the source digest, Position, file bytes or saved passage.

- [EPUB adapter](https://github.com/Kasahs/Pensive/blob/main/src/ui/theme/epub.ts) installs a scoped sheet in each new frame. Existing frames repaint on tint, appearance or override changes. A tree walker checks an initial batch of up to 650 elements, then up to 650 elements per animation frame for inherited or inline sRGB ink on known solid surfaces. Below 4.5:1 it tries a role colour, then a contrasting neutral. Publisher colours that already work outside the semantic rules can survive. The walker skips SVG, math and uncertain backgrounds. It batches style reads before writes, restores inline values on reversal and keeps text, CFIs and geometry intact. Chapter size affects total style work.
- [PDF adapter](https://github.com/Kasahs/Pensive/blob/main/src/ui/theme/pdf.ts) inspects display operators on active pages and requests the structure tree when marked content exists. Tagged headings, links, code and captions can use different ink. Untagged glyphs use readable body ink where needed. The adapter temporarily changes canvas paint at the corresponding PDF.js operator and restores it at the next operator. Neutral page rectangles, simple panels and thin filled rules can follow the paper. Raster draws retain their colours. A dense illustration, masks, OCR text or uncertain inspection can fall back to original rendering. This extra worker and operator work can delay first paint. Colour changes rerender active canvases independently of selection and links. Check PDF.js upgrades against actual tagged pixels and unchanged chart colours.
- [Bright-image detection](https://github.com/Kasahs/Pensive/blob/main/src/ui/theme/documents.ts) samples 32 × 32 pixels offscreen for nearby decoded images or a rendered scan. A dark view can soften predominantly white opaque monochrome paper. Unreadable samples keep their pixels. The heuristic can misclassify a monochrome photograph. Reader controls restore brightness. Scans receive no OCR.

## PDF implementation

- `PdfView.tsx` loads a `PDFDocumentProxy` via PDF.js with 64 KiB range chunks, disabled streaming and auto-fetch, and local CMaps/fonts/WASM. XFA is disabled. Worker parsing and canvas/text rendering stay within the PDF.js renderer. PDF details such as offsets and viewport coordinates remain confined to this module and `pdfLinks.ts`.
- Scroll mode keeps page geometry but uses IntersectionObserver with an 850 px vertical margin to activate nearby canvases and text/link layers. A page participating in a selection remains mounted. Paged mode prepares the current spread plus adjacent spreads and switches without stretching rendered text. Neighbor spreads are inert and hidden from accessibility navigation.
- Each page uses a canvas, text layer for selection, annotation link overlay, and normalized rectangle overlays for saved highlights. Positions are normalized to page bounds so text zoom and different layouts retain highlight locations. A multi-page selection stores one `PdfRange` per page (maximum 20). It stores text offsets and exact quote plus before/after context alongside the rectangles.
- `pdfLinks.ts` filters PDF annotation actions to safe public HTTP(S) links, internal destination arrays/names, and an allowed page-action list. It resolves page references and rotated viewport coordinates. Browser link opens go via native external-link handling. Dedicated link history handles PDF named GoBack/GoForward actions separately from app Library/Pensive shortcuts.
- Outline entries flatten to IDs and depths. Destination pages resolve asynchronously without fetching full page geometry. The current section is the explicitly selected section or latest outline destination at/before the current page. PDF without outline uses a list of page numbers. Contents opening scrolls to that marker, even on a long book.
- `go()` bounds the requested page, queues a placement when a different spread mounts, or scrolls to the page/normalized destination in continuous mode. A navigation request counter ignores stale async links. Scroll position updates are debounced about 200 ms and committed on teardown. Durable PDF position is page number and chosen layout, rather than an exact sub-page x/y pixel scroll offset. PDF internal link history can also retain x/y during the session.

## EPUB implementation

`EpubView.tsx` fetches the authorized EPUB bytes and hands them to epub.js (`0.3.93` at the current lock). `epubContent.ts` uses the manifest's declared XHTML MIME type rather than filename guessing. A valid XHTML section stays XML; an incorrectly declared, malformed section can use the HTML recovery parser. A past bug caused empty XHTML index anchors to wrap subsequent normal prose and inherit the publisher's colors. The fix keeps correct document structure and legitimate publisher styles. All new saved EPUB anchors are canonical CFI ranges; earlier bad CFI data was repaired in the user's profile, instead of adding parallel locator algorithms to runtime code.

- Paged mode uses the default manager and one or two columns. Continuous mode uses the continuous manager and remounts the rendition while carrying forward the saved CFI when switching between paged/scrolling. Spread preference falls back to single column when the pane is below 680 px, without overwriting the preferred layout.
- The epub.js frame renders publication content with scripts disabled and receives Pensive palette variables and typography. EPUB links resolve against the publication spine and fragment IDs, percent-decoded names, or CFIs; external HTTP(S) URLs go through Pensive's external-link action. Keyboard, pointer dismissal and text/hover events are attached inside the reading frame.
- [EpubView](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/EpubView.tsx) serializes foreground navigation and reflow. In paged reflowable books, [epubWindow](https://github.com/Kasahs/Pensive/blob/main/src/ui/reading/epubWindow.ts) maintains three default-manager renditions on a single book and archive. Each has a stable host, queue and independent scroll offset. Only the active stage accepts input and publishes the chapter label and CFI. All receive colour, font and highlight updates.
- After a chapter opens, an idle callback asks the spine for both linear neighbours. It prepares the previous chapter at its final spread and the next at its start. Each stage serializes its own work, skips superseded queued requests and unloads evicted chapter data. The foreground queue can use a prepared document directly or wait for an in-flight load. A distant Contents, internal link or highlight jump uses a hidden stage and resolves the destination there. The current document stays visible until the target is positioned. Swapping the stages' inert state reveals the new page in one paint. A missing archive entry fails before entering the epub.js display queue. A failed speculative load is silent and explicit navigation retries it.
- Within a chapter, turns still move the column offset. After a new viewport size, column count or text scale is applied, the active rendition's settings drive the idle stages' reflow. Dormant iframes keep layout while hidden, which costs memory. Parsing and text layout share the renderer thread and may delay interaction with a large section. See [ADR 005](/decisions/005-epub-window.md). The [paint boundary](https://github.com/Kasahs/Pensive/blob/main/src/ui/styles.css) still limits snapshots used for resizing and other layouts. Fixed-layout publications keep the library's native spread handling.
- Opening, closing, pinning or unpinning a fixed companion changes the reserved width. `ReadingPane` measures the destination surface and resolves the 680 px spread threshold together. If the sheet width changes, `EpubView` queues one resize at the reported CFI during the slide. Only continuous window resizing uses the 260 ms debounce.
- A scoped view transition captures the full viewport around the EPUB sheet so the old and new columns retain native text proportions. With full motion the text briefly dims during the slide. At the midpoint of the fade the new layout replaces the old one in a single frame, so the two sets of lines never overlap. Reversing the slide releases the older paint once its replacement is ready. Reduced motion uses an immediate swap. An unavailable capture API falls back to the same serialized resize. The snapshots cost temporary compositor memory and a large chapter can take longer than the slide to render.
- In paged mode, the first word of a new spread can precede the passage used to reach it. Repeated toggles would accumulate that rounding error. The sidebar passes the same EPUB CFI to `rendition.resize()` as long as that passage stays in view. The footer reflects the current pagination. Turning, following a link or leaving the passage updates the reading anchor.
- `relocated` events yield canonical CFI, chapter label, page counts and end flags. The current outline can preserve a selected subheading. Position is persisted after about 170 ms and on teardown. During scrolling the first readable frame below the header inset determines the current chapter when a sliver of the previous chapter is hidden above the viewport.
- Continuous mode uses a stable book-position rail instead of the native scrollbar of the changing lazy-loaded chapter viewport. Progress is approximately `(linear spine index + fraction within section) / number of spine sections`. It is a book-wide ordinal measure, not a character-weighted percentage. The rail keeps a consistent thumb and hides the native changing scrollbar. Pointer scrubbing previews a position; release or keyboard input seeks to that section and intra-section fraction. A seek-generation ref prevents stale completion from overwriting newer progress.
- Highlights are epub.js annotations using CFI range and ID. Jump collapses a saved CFI to its start and calls `displayTarget()` with header clearance. Saved highlight quote/note/chat remain readable if placement fails. Use the documented data repair approach for a known corrupt pre-launch CFI record; do not add persistent alternate EPUB locator code paths.

## Position, selection, and layout invariants

Layout preferences survive reopen via the `layout` property of Position. PDF zoom and EPUB/article text-size scale are in-session controls, not currently stored per document. Article modes have independent saved scroll offsets. The App queues position PATCH requests per document and waits for the latest save before reopening, so one field update cannot unexpectedly undo an earlier layout or position write. Views own reading geometry and supply partial updates. Keep commands and reading control handlers independent of keyboard or click input.
