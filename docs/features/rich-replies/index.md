---
title: "Rich replies"
---

# Rich replies

## User story

As a reader, I want diagrams, citations and interactive learning components in a conversation, so that I can understand and revisit an answer offline.

## Acceptance criteria and supported cases

- Preserve Markdown/rich-block order; incomplete or invalid blocks fall back to source.
- Static HTML sanitized and Mermaid strict; JSX runs in verified opaque frame only.
- Saved results and citation links are document-scoped and remain readable offline.

The reader wants an answer containing explanatory text, source links, a diagram, a table or an interactive chart, and expects it to remain readable from the locally saved transcript.

The service stores answer text and results rather than storing a rendered UI. A common fenced-block contract lets both agents produce ordinary Markdown and richer elements in the same order. Streamdown is chosen for streaming text and Mermaid integration. HTML is sanitized static markup. React JSX is an optional executable preview in a constrained isolated frame. Rich content is loaded on demand to reduce initial startup cost; the tradeoff is extra parsing, compilation and paint when an answer contains complex content.

| Answer content / case | Why/how it renders | I/O and compute |
| --- | --- | --- |
| Streaming partial Markdown | Render text incrementally and hold incomplete recognized rich fences until close. Incomplete when reply ends becomes source fallback. | CPU scan and markdown parse for each changed text; no DB write from renderer. Streamdown lazy chunk loads locally. |
| Mermaid diagram / static HTML | Strict Mermaid renders graph; DOMPurify sanitizes static complete HTML, caps size and removes active tags, src/media/forms/unsafe attributes. | CPU layout or sanitization in renderer, no arbitrary network resource fetch. Source remains available if block invalid. |
| JSX interactive widget | Only near view, transform source in worker, verify actual cross-process opaque iframe, handshake tokens and origin; React-only import resolver. | Worker CPU, browser frame/process allocation, dynamic evaluation in separated frame. Preview deadline handles readiness/errors; no hard execution CPU quota once code runs. CSP and disabled P2P entry points limit network; user interactions remain local. |
| Images/audio from ACP | Agent payload bytes are bounded, decoded/hashed/published to blob storage before asset link. Approved image/audio MIME types are previewed; other saved attachments show label. | FS writes on turn, DB asset association and lazy/local byte reads on view. Arbitrary resource paths from agent are not opened. Inline Markdown remote images displayed as alt text. |
| Citations and source list | HTTP(S), no credentials, dedup by normalized URL; provider tool output or Markdown links saved with reply. Browser opens only when clicked. | CPU bounded source collection/final citation scan and UI link rendering. External browser can perform network traffic on click; Pensive replay itself remains local. |


## Implementation trace

Turn.reply, Source, AgentResult, RichReply, compile worker, widget runner, widgetIsolated; Desktop host and sandboxed frame.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — `reader.api.e2e.mjs` checks stored JSX and a source URL. Review interactive rendering and isolation manually. See [the evaluation record](/operations/evaluation.md) for results and gaps.
