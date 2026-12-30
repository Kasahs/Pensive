---
title: "Highlights, notes and chat links"
---

# Highlights, notes and chat links

## User story

As a reader, I want to save passages and attach them to several chats, so that I can revisit context and notes.

## Acceptance criteria and supported cases

- Selecting alone writes nothing; choosing an action saves an idempotent highlight.
- Notes use revision checks; chat links are same-document and many-to-many.
- Click mark/card jumps to location where possible; unplaceable marks keep quote and notes.

The reader selects text, keeps a highlight or writes a note, reviews all passages and linked chats, and can return to a marked spot after resizing or reopening a document.

Annotations are application records independent of the publisher's PDF/EPUB or article HTML. Pensive keeps a format-specific locator, exact quote, nearby context and stable highlight ID. The note points to that ID, and a many-to-many table associates highlights and threads. This allows a single passage to participate in multiple conversations without copying annotations or modifying the original book. The quote remains available even if the location can no longer be rendered.

| Case | State and reason | I/O / edge case |
| --- | --- | --- |
| Select or hover without choosing action | SelectionBox and highlight hover live in renderer. Format calculates anchor/quote and context; toolbar opens based on selection. | DOM range traversal, bounds and hover scans; no SQLite or original file write. Large selections can be CPU-heavy. API caps quote, surrounding text, offsets, rect count and PDF pages. |
| Highlight same passage twice | Same document/location key and quote returns original ID. No duplicate row. | Location hash and indexed lookup; insertion only if needed. Key is tied to actual anchor, so similar text at another location is a separate passage. |
| Note action / cancel editor | Selection is saved before editor opens. Cancel abandons note draft, keeps highlight. Note save creates row, not file annotation. | DB insert on highlight then note on Save. Editing text and cancel are local; revision guard on edit returns 409 for stale saves. |
| Open highlights / click a mark | List uses the existing detail object. Counts computed at detail projection; split form chooses current target and may jump. | No additional DB query for basic toggle/list; local selection/scroll. PDF jump may read more bytes; frame and article jumps compute range; saved position may be patched. |
| New AI chat on a passage | Saved highlight and a pending composer passage. Thread creation deferred to Send so opening a draft alone creates no thread. | Only highlight save/refresh if newly selected. No ACP request or provider I/O until Send. |
| Add to chat | Choose one existing thread for the same document. Link insert can be repeated idempotently. Shows pending next-turn context. No send. | DB validates same-document association and inserts relationship. `readDetail` refresh builds counts. Link persists even if pending context removed/cancelled. |
| One highlight in several chats, several highlights in one chat | Link table keeps many-to-many IDs with attachment time. Thread original highlight is a legacy/initial field; linkage is authoritative for attach and counts. | DB joins and grouped projections. Pensive avoids duplicating passages. Thread-specific list and highlight count derived from links. No cross-document relationship. |
| Click Highlights pill inside a conversation | Presents all attached passages; choosing one scrolls to the matching inline passage message in the chat. A passage location link in the pending context can jump the reading pane. | In-memory list and scroll; no DB operation just to expand or navigate the chat. A document jump may use the normal format/position path. |
| Unplaceable mark from reflow / updated article / missing source | Preserve quote, notes and links, report location failure; valid EPUB canonical CFI and verified PDF bytes minimize this. | No destructive repair at runtime. Article fallback scans quote/context; no guaranteed match if text changed. Intentional legacy CFI repair previously done against backed-up profile. |


## Implementation trace

Passage, Anchor, Highlight, Note, Thread, thread_highlights, passageKey, addHighlight, updateNote, linkHighlight; Format views and Library rules.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — reader.api.e2e.mjs; chat.ui.e2e.mjs; reading.ui.e2e.mjs. See [the evaluation record](/operations/evaluation.md) for results and gaps.
