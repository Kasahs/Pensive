---
title: "Offline web articles"
---

# Offline web articles

## User story

As a reader, I want an offline original and a simplified article, so that I can revisit the same edition and refresh only on demand.

## Acceptance criteria and supported cases

- First capture and subsequent offline replay use captured resources.
- Reader mode and the sample use the shared text and code colours. **Reading options → Theme web page** applies them to the cached publisher layout until disabled or the document closes. Both actions stay offline.
- Reader mode derives preserved figures/code from cache; only explicit Reload fetches a new copy.
- Failed Reload keeps prior snapshot; unresolved mark retains saved quote and associations.

The reader pastes a public web article, reads the page in its original design, reopens it without internet, optionally switches to a simplified reading view, and presses Reload when they want a fresh copy.

For articles the choice is different from local books: a URL may change or disappear and a site depends on resources other than HTML. Pensive owns a bounded offline snapshot of what Chromium fetched. The manifest maps resource URLs to stored content hashes. Pensive can replay that page and build a second sanitized HTML representation from the same saved bytes. Original layout is the default so illustrations, styles and scripts that worked during capture can survive rather than be lost during extraction. Explicit reload is the user-controlled change to the saved edition.

| Pensive case | What the code does | I/O and boundaries |
| --- | --- | --- |
| Enter new URL / existing URL | Normalize for validation. Only public-looking HTTP(S), no credentials, explicit non-default port, local domains or non-unicast literal IPs. Match through stored requested/final URL; insert row if new. URL-backed row can exist before capture. | DB read/write only. The desktop performs capture after opening. Current URL check does not verify every DNS result or subresource. Different URLs are not guaranteed to deduplicate after redirect. |
| Original cached view | Manifest and URL-map replay with the captured response body; per asset request is document-scoped and can be ranged. No service-worker cache or live source credentials carried across. | Local HTTP, DB lookup per asset, disk stat/stream and guest JS/layout. Missing request returns 404. External links open the browser; the original cache remains fixed. |
| Network down on first open | No manifest to render. Show error and offer Reload to retry. | Network/browser startup cost, no successful manifest. Row persists. Previously staged blobs can exist without publication. |
| Reload cached article | Fetch new snapshot on explicit action. If publication succeeds, reset old derived fields when manifest changes; if in Reader mode, prepare again. Position offsets/notes are kept. | Full capture costs again and may reuse digest paths but uploads can rewrite bytes. Failed network/save retains old manifest; failed re-derive after successful capture falls back to new original. Old asset associations are retained, so disk and backup usage can grow. |
| Toggle Pensive already prepared | Use existing `reader_format` and graphics version if valid. Persist mode, separate saved scroll offsets. | Local file GET, client-side sanitize/DOM parse, asset GET for images. No publisher fetch or extraction worker if ready. Stale derived copy can trigger regeneration on file read; desktop can prepare graphics offline when needed. |
| Illustrations, lazy/responsive images, code blocks | Chromium resolves image sources and renders graphics for screenshots. Worker preserves normalized source code and ordered figures/galleries/captions; only references captured bytes. | CPU DOM/graphics analysis, rasterization, highlighting, worker serialization. Inline data images decoded/stored from data itself. Missing captured image becomes a placeholder; Reload can fetch new publisher data. No fetching arbitrary image URLs in service extraction. |
| Saved highlight after switching representation or reload | Try offsets + quote, then match quote/context on text in the target view; positions saved independently for original/Pensive. Unmatched passage keeps quote, note and chat. | CPU DOM traversal, quote matching and range/geometry reconstruction. Potential cost scales with text × highlights. No DB write simply to reattach; anchor is unchanged. |
| Open sample | Create bundled text HTML as a blob and article row, dedup by fixed final URL. No URL toolbar buttons/capture. | CPU small buffer hash and FS WRITE + DB INSERT/touch on selection. Then normal simplified ArticleView and annotation path. |


## Implementation trace

ArticleSnapshot, DocumentRecord, ArticleResource, reader_format, WebArticle, createArticleBrowsers, prepareReaderCopy; Article browser and Extraction worker.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — articles.ui.e2e.mjs; article-code.api.e2e.mjs. See [the evaluation record](/operations/evaluation.md) for results and gaps.
