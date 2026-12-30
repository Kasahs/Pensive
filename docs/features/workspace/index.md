---
title: "Workspace and commands"
---

# Workspace and commands

## User story

As a reader, I want independent panels, keyboard commands and focus mode, so that I can change the workspace without losing my place.

## Acceptance criteria and supported cases

- Header and each sidebar toggle independently; focus restores the prior snapshot.
- Pinning and unpinning preserve the draft. Opening or closing a fixed companion gives EPUB text its new columns during the slide, with no late jump or stretched letters.
- Keyboard/palette/mouse dispatch named actions; Escape/editor protections and motion settings apply.

The reader changes the workspace without losing the document or conversation: switch between library and reader, show contents at the current position, hide or pin the companion, toggle focus, and invoke the same actions with keyboard or UI.

The transient visibility and selected companion state belong to [workspace.ts](https://github.com/Kasahs/Pensive/blob/main/src/ui/workspace.ts). A command is an intent, such as opening highlights. Input handling translates a key, menu, palette choice or button to the same action. Separating the input from the state mutation makes remapping straightforward and avoids storing the document state in multiple controls. Visibility does not belong in SQLite because it only describes this open workspace. Document position/layout and settings are persisted separately when changed.

| Action | What happens and why | I/O / compute |
| --- | --- | --- |
| Toggle header or either sidebar | Independent booleans. Header visible by default with native traffic lights. Right toggle retains the drawer tab, selected thread and pinned/floating preference. Left, right and header can be used while focus snapshot is active. | Mostly React/CSS and native IPC for window buttons; no DB write for visibility. A hidden SidePanel stays mounted, including a selected thread subscription. |
| Toggle Focus mode | Capture existing H/L/R visibility, hide all three, restore the captured values on next toggle. If another document opens, reset contents and its restore value. | In-memory state; reduced visible chrome. If fixed companion disappears or returns, reading area width changes and can trigger rendering/reflow. |
| Open contents / choose current chapter or page | Navigation comes from format, not DB. On open, scroll current outline marker into view. Outline click closes contents and invokes format goTo/openPage. | UI DOM list and scroll. PDF large page list/outline and layout may cost CPU; target can request more bytes. EPUB may reflow. Position persisted through format callback. |
| Pin/unpin right companion | Floating mode covers reading content without narrowing it, full-height with margins. Fixed mode reserves width and coordinates header/reading size. Pin independent of open visibility. | CSS layout/animation; rerender PDF visible canvases on width change or one EPUB reflow at the target width during the slide. No source re-import, no DB write for pin. |
| Palette, shortcuts and dismissal | Command registry defines scope and chords. Palette exposes enabled actions with arrow navigation and Escape, bare Backspace respects text inputs; frames forward key and dismissal events. Native open-file and open-link feed App. | UI filtering / event callbacks; no server call for command lookup. Executed action may initiate normal metadata, format, annotation or chat path. |
| Reading layout, size, theme and motion | Shared small controls call format-specific handlers; selected layout persists in Position, effective narrow spread falls back to single, zoom/text scale session-local. Appearance and motion use global settings and a paired tint. Reading options offer [book colour overrides](/features/book-reading/index.md) and [site colours](/features/web-articles/index.md) during this opening. | Layout save is small DB PATCH; size/view change can cause CPU/GPU reflow or page rerender. Appearance/motion updates write settings once; browser paint and widget color constraints apply. |

## Command inventory

The commands are defined once in [`src/ui/commands.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/commands.ts). Native UI buttons, picker actions and keyboard events invoke the named actions in [`App.tsx`](https://github.com/Kasahs/Pensive/blob/main/src/ui/App.tsx) and [`workspace.ts`](https://github.com/Kasahs/Pensive/blob/main/src/ui/workspace.ts). Shortcuts use Command on macOS and Control on other platforms when the frontend runs there. The supported package target is macOS.

| Action | macOS shortcut | Behavior |
| --- | --- | --- |
| Command palette | `⌘ ⇧ P` | Search command names and aliases, move with arrow keys, Enter to execute, Escape to close. Commands unavailable in the current view are disabled. |
| Document search | `⌘ P` | Search the local library by title, format, filename extension, URL or byline. Select a result to open it. Current document selection closes the picker without reopening. |
| Focus mode | `⌘ ⇧ F` | Snapshot and hide header and both sidebars. Toggle again to restore their previous visibility. Independent toggles remain usable. |
| Header | `⌘ ⇧ T` | Toggle the reader header and corresponding native traffic lights. |
| Back to library | `Backspace` / `⌘ [` | Close the reading workspace and restore library scroll position. Bare Backspace edits text normally inside inputs. |
| Return to reader | `⌘ ]` | Resume the last opened document, or the latest recent document if the session has no previous reader. |
| Open highlights | `⌘ ⇧ H` | Open the companion on the Highlights tab. |
| Open chats | `⌘ ⇧ C` | Open the companion on its Conversations list. |
| Contents | `⌘ ⇧ [` | Toggle the left sidebar and scroll its current chapter or page into view. |
| Companion | `⌘ ⇧ ]` | Toggle the right sidebar, preserving its tab, selected thread, and floating or fixed mode. |
| Open file / link | `⌘ O` / `⌘ ⇧ O` | Native File menu actions. |
| Reading turns | `←` / `→` / `Page Up` / `Page Down` | Previous or next page/chunk. Up and down arrows also turn pages in paged layouts. Text editing and modal navigation take precedence. |


## Implementation trace

useReadingWorkspace, DrawerFocus, focusRestore, commandDefinitions, App named actions, ReadingPane; Command registry and Workspace state.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — `commands.ui.e2e.mjs` covers focus restoration, draft editing, navigation and macOS window control requests. `reading.ui.e2e.mjs` checks EPUB position after pinning and unpinning. Review transition quality and narrow windows manually. See [the evaluation record](/operations/evaluation.md) for results and gaps.
