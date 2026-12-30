---
title: "Highlights, notes and chat links — internals and performance"
---

# Highlights, notes and chat links — internals and performance

[User story](./index.md) · [Flows and states](./flows-and-states.md)

## Entities and participating C4 components

Passage, Anchor, Highlight, Note, Thread, thread_highlights, passageKey, addHighlight, updateNote, linkHighlight; Format views and Library rules.

## I/O boundaries

POST/PATCH validated annotation API, SQLite inserts/revisions/links, detail projection, position save.

## Heavy compute operations

DOM text ranges and normalized PDF rectangles, EPUB CFI, article context matching, location hash.

## Frame Rate & Snappiness Impact

Text-range traversal and geometry are local renderer compute; service hashes bounded anchors, writes SQL and rereads detail. Measure selection-to-toolbar and save-to-visible mark. Reattachment scans and large highlight lists may cause frame drops; preserve bounds and avoid repeated scans.

See the [shared performance budget](/architecture/performance-budget.md).

## Why keep both a locator and text?

A locator supports returning to the place in the document. Quote/context make annotations and prompts useful offline and allow article reattachment when presentation changes. PDF normalized rectangles preserve fixed geometry, EPUB CFI is position in publication structure, and article offsets plus quote support two cached views. Storing only selected text would make repeated quotes ambiguous and navigation expensive; storing only coordinates would lose meaning when the source is unavailable. The cost is duplicated passage text in highlight/turn records and format-specific algorithms. Review source integrity and placement failures together.

## Review the growth paths

Measure time from selection to toolbar paint (DOM/text scans), Save to visible mark (bounded JSON request, synchronous SQL write, full detail read/projection and format overlay update), and jumping to far pages. When a document has many long passages, note/attachment edits reread the whole current detail and remap/repaint highlights. PDF filters mark rectangles per page; EPUB attaches CFI annotations; article representation can scan full text per unresolved mark and call `getClientRects()` for hover. These are useful targets for profiling before optimizing; the tests cover behavior and ID/link preservation, not a large-highlight load benchmark.

## Domain records and transcript placement details

## Domain data and passage anchors

| Record | Meaning |
| --- | --- |
| `SelectionBox` | A transient viewport position plus `Passage`. No SQLite row until the user chooses an action. |
| `Passage` | `anchor`, exact quote, context before and after, location label. PDF anchor holds one or more page ranges with text offsets and normalized rectangles; EPUB anchor a canonical CFI; article anchor start/end body-text offsets. |
| `Highlight` | Durable Passage, ID, document ID, created date, grouped notes and derived number of linked chats. The hash of logical location plus quote is the deduplication key in this document. |
| `Thread` | Document grouping and fixed agent, cached title, highlight IDs and timestamps. Contains zero or more attached highlights. Initial optional highlight field remains for schema/API compatibility. |
| `DrawerFocus` | `tab`, optional chat-list flag, selected highlight, thread, note-editing intent, and `pendingHighlightId`. UI focus is transient and must not be confused with persisted thread state. |
| `Turn.context` | Immutable snapshot of highlight ID (if any), quote, before, after and location actually used for that question. It remains accurate even if viewing or adding passages later. |

Click an annotation card to expand its notes and the subset of threads linked to that highlight, and jump the document to the saved passage. Click a linked chat or choose one from the dedicated Conversations list to switch to its transcript. Hovering a rendered highlight uses a format-specific range/overlay hit test and displays the same linked-chat count. Selecting a highlight in the chat's expandable pill jumps within the conversation to the message tagged with its highlight ID; it does not move the reading pane. A passage card's own location link can jump the document.

The transcript combines saved turns and standalone linked-passage messages. A passage already shown as the first context in a turn is not duplicated as a separate attachment at the same time. An earlier attachment separated by other turns can appear at its recorded `added_at`; the type of entry reflects when it was attached and when a question used it. Older turns without explicit highlight IDs match their saved quote/location/nearby text when possible. This existing fall-back is about already stored turn data, rather than alternate EPUB location formats. The scrollable Highlights pill counts all linked highlights plus any pending new one. The chat's scroll uses `use-stick-to-bottom`, supports following the newest reply, and temporarily stops following when an explicit passage jump positions the transcript.
