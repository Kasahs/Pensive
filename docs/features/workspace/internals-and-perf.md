---
title: "Workspace and commands — internals and performance"
---

# Workspace and commands — internals and performance

[User story](./index.md) · [Flows and states](./flows-and-states.md)

## Entities and participating C4 components

useReadingWorkspace, DrawerFocus, focusRestore, commandDefinitions, App named actions, ReadingPane; Command registry and Workspace state.

## I/O boundaries

Native window-button IPC, metadata queries on navigation, position PATCH on layout changes.

## Heavy compute operations

React layout, CSS transitions and fixed-pane format reflow.

## Frame Rate & Snappiness Impact

Floating panels avoid layout reflow. A fixed companion changes the pane width. The EPUB surface gets its final width as the companion starts moving. Repagination can run alongside the slide. Measure acknowledgement/next paint separately from 180–300 ms transitions; protect focus and input during modal events.

See the [shared performance budget](/architecture/performance-budget.md).

## C4 level 3 · Component diagram — Desktop UI container {#view-ui-components}

**Key** Dashed frame scopes the Desktop UI container. Green boxes describe React/TypeScript component responsibilities; blue boxes are other containers. Arrows name command, data or API direction; IPC = inter-process communication.

```mermaid
flowchart TB
  Pensive["Pensive<br/>[Person]<br/>Uses reading controls and shortcuts"]
  subgraph UI["Desktop UI [Container boundary: React, TypeScript, Chromium]"]
    Commands["Command registry<br/>[Component: commands.ts]<br/>Map chords to command IDs and report availability metadata"]
    App["App shell and handlers<br/>[Component: App.tsx, React]<br/>Active ID, actions, request coordination"]
    Lib["Library / pickers<br/>[Component: Library, CommandPalette, React]<br/>Show recents and in-memory command/document matches"]
    Workspace["Workspace state<br/>[Component: workspace.ts, React hook]<br/>Own visibility, fixed mode, focus snapshot and companion target"]
    Pane["Reading shell<br/>[Component: ReadingPane, React]<br/>Measure format width and spread fit, host navigation and format controls"]
    Theme["Reading colours<br/>[Component: theme/palette.ts, TypeScript]<br/>Derive paired sRGB roles and evaluate contrast"]
    Format["Format views<br/>[Component: PDF.js, epub.js, article views]<br/>Decode/render, own navigation geometry and selection"]
    Side["Reading companion<br/>[Component: SidePanel, React]<br/>Annotation display, draft and selected chat subscription"]
    Rich["Rich reply<br/>[Component: Streamdown, Mermaid, DOMPurify, Sucrase]<br/>Render text and prepare isolated widget source"]
    Settings["Settings view<br/>[Component: Settings.tsx, React]<br/>Preferences, agent status and device management"]
    Api["API client<br/>[Component: api.ts, Fetch/EventSource URLs]<br/>Use service DTOs and authorized document/asset URLs"]
  end
  Host["Desktop host<br/>[Container: Electron main]<br/>Local HTTP and native action bridge"]
  Guest["Article guest<br/>[Container: Chromium webview]<br/>Offline publisher surface"]
  Widget["Widget runner<br/>[Container: React sandbox frame]<br/>Evaluates verified preview code"]
  Pensive -->|"Keyboard commands"| Commands
  Pensive -->|"Chooses library results"| Lib
  Commands -->|"Dispatch command ID to shared handler"| App
  Lib -->|"Open/import/command callbacks"| App
  App -->|"Visibility and focus actions"| Workspace
  Settings -->|"Preview hue and tint strength in both modes"| Theme
  App -->|"Selected tint and OS preference"| Theme
  Theme -->|"CSS properties and reading palette"| Pane
  App -->|"DocumentDetail and actions"| Pane
  App -->|"DocumentDetail, DrawerFocus and callbacks"| Side
  App -->|"Read library/detail and save position"| Api
  App -->|"Native controls IPC"| Host
  Pane -->|"ReadingViewProps with colours, layout and sidebarWidth, ReadingControls ref"| Format
  Format -->|"Emit onSelection, onPosition and commands"| App
  Format -->|"Authorized content URL"| Api
  Format -->|"Control original article and receive events via IPC"| Guest
  Side -->|"Notes, threads and SSE"| Api
  Side -->|"Pass current response text and saved results"| Rich
  Rich -->|"Send compiled code after isolation check via postMessage"| Widget
  Settings -->|"Read/write settings and agent/device commands"| Api
  Api -->|"reader://app/v1 Fetch/EventSource, HTTP semantics"| Host
  style UI fill:#f7fafc,stroke:#62819a,stroke-dasharray:5 4
  class Pensive person
  class Commands,App,Lib,Workspace,Pane,Format,Side,Rich,Settings,Api component
  class Host,Guest,Widget container
  classDef person fill:#214f77,stroke:#123a5d,color:#fff
  classDef system fill:#2b6695,stroke:#1c4b73,color:#fff
  classDef external fill:#edf0f3,stroke:#687989,color:#263747
  classDef container fill:#dcecf9,stroke:#507ca2,color:#183852
  classDef component fill:#e2f1ee,stroke:#567e75,color:#1c3e35
  classDef data fill:#f8ecd5,stroke:#a5843e,color:#493a16
  classDef infra fill:#eef0f2,stroke:#768491,color:#344450
```

## Review the interaction cost

Measure time to next committed paint (header, drawer, selection menu) separately from smooth transition duration. Opening/closing the floating companion should avoid format reflow; fixed mode changes width and naturally costs PDF canvas rendering or EPUB repagination. Check that repeated/overlapping commands don't start multiple actions or navigate through a modal, and that hidden content is inert in keyboard navigation. There is no disk-backed UI layout session manager. Service-driven thread/annotation state remains durable regardless of which pane is visible.

## State ownership by lifetime, exact layout geometry, dismissal and motion

## State ownership by lifetime

| Where it lives | Fields or records | Ownership and lifetime |
| --- | --- | --- |
| SQLite and blob store | `DocumentRecord`, `Position`, `Highlight`, `Note`, `Thread`, `Turn`, `Settings`, content bytes | Persisted in service. Client can fetch a projection again after restart. UI code uses IDs and the API rather than manipulating rows. |
| Service memory | `Agents.pending/running`, per-agent sessions and update handlers, `Chat.active`, SSE listeners, pairing codes, pending requests | Ephemeral, owned by the service. Does not depend on whether the desktop or drawer is visible. |
| `App` | `recent`, `active`, `settings`, `selection`, `savingPassage`, `jump`, picker/dialog, attach picker, import/notice/drag flags | Transient shell and current API projections. `activeId`, `lastDocumentId`, `openNonce`, `positionSaves` and `libraryScroll` refs coordinate races and reading history outside render. |
| `useReadingWorkspace` | `headerVisible`, `contentsOpen`, `companionOpen`, `companionFixed`, `focusRestore`, `DrawerFocus` | Explicit, coordinated React state. Defaults to visible header, closed sidebars, floating companion, Highlights focus. The pin and visibility last for the app session. |
| `ReadingPane` | `preferredLayout`, effective layout, scale, `navigation`, menus, spread fit, reserved sidebar width, highlight hover and controls ref | Per-document UI. Receives controlled sidebar visibility and action props. Format-specific controls are populated by the mounted renderer. |
| PDF, EPUB, article views | PDF.js tasks/pages, epub.js active location and [neighbouring chapters](/decisions/005-epub-window.md), webview readiness/revision and offsets, text ranges and visible content | Format state and imperative library handles. Keep these inside that format; emit `ReadingEvents` when state needs to be persisted or reflected in the companion. |
| `SidePanel` | Draft, default/selected agent, nearby and search settings, `turns`, sending/searching/problem, note editor and passage-jump state | Draft and view state remain local to the component. `focus.threadId` selects one subscription. Persisted turn status drives busy/stop UI. Closing the drawer keeps it mounted and inert. |
| Command and document pickers | Search query and selected result ID | Ephemeral within a native modal. Scope and handlers supplied by App. Results are filtered from registry or library records; query does not change domain state until selection. |

## Focus mode and independent sidebars

- `focusRestore` is absent in the normal state, or a snapshot of the three visibility booleans while focus mode is active. There is no second independent focus-enabled flag. Turning any of the three surfaces on inside focus mode is allowed; exiting focus restores the snapshot.
- `companionFixed` is independent of visibility and tab selection. In floating mode the panel overlays the reading area with 12 px edge margins, rounded glass surface, balanced height and shadow. In fixed mode it occupies `min(var(--drawer), 50%)` of available width. Workspace padding, header and panel follow the same 300 ms easing curve. The EPUB surface reserves its destination width immediately. The outer book margin slides with the panel while the format prepares the new columns. Pinning, hiding and focus restoration use this same geometry. The header's right edge moves to stay clear of the companion in both modes.
- The contents panel remains a dismissible sidebar. Reopening centers the element marked `aria-current="location"`. Keyboard shortcuts and header/companion/footer controls do not inadvertently close it. Clicking the document outside it, pressing Escape, or following an outline entry can close it.
- Right-side visibility uses CSS transitions, `aria-hidden` and `inert` while hidden; the SidePanel is mounted for the active document so reopening preserves the selected tab/thread and current draft. Window button visibility follows explicit header state through `setWindowButtonsVisible` IPC. Hover does not alter native traffic lights. The Library always shows its header.

## Input and transient UI

`commands.ts` declares the command ID, title, aliases, scope and key chords. The hook installs a capturing window listener and maps input into a `CommandHandler`. App checks command availability based on the active reading context and dialogs and routes to the same named actions used by buttons. EPUB document frames use the same matcher. The sandboxed article preload receives the binding strings and forwards a matching trusted chord to the host. Bare editing keys are protected in text controls. This arrangement lets a future gesture, menu or alternate shortcut invoke a state handler without changing state ownership.

`dismissal.ts` maintains a short stack of currently open popovers. Outside pointer events close eligible overlays from the top down and stop at a panel or trigger that owns the target. Escape dismisses the top transient surface and restores trigger focus when appropriate. Native modal dialogs manage their own Escape and light dismiss. EPUB frames and webview guest IPC forward equivalent dismissal events, including the special case of a rich-response frame receiving focus. Keep modal isolation and keyboard precedence consistent when adding surfaces.

## Motion and visual design

The reader uses [paired colour roles](/decisions/004-reading-colours.md) from `src/ui/theme/palette.ts` and shared control styles in `styles.css` for contrast, glass fills, feedback, borders and elevation in both themes. Buttons derive hover, pressed, selected, focus and disabled treatment from the same variables. The Library's recent items are flat rows within a rounded surface, with no individual curved separator edges. Header and footer are transparent so content can scroll behind the floating islands. The bottom chapter/page indicator itself remains a readable floating control.

Single-choice dropdowns share the closed-control styling in `styles.css`, with an 8 px inline inset, a themed chevron and reserved label space. Chromium's default chevron sits against the trailing edge despite text padding. The shared style controls its painted placement while keeping the native menu and keyboard interaction. Settings rows supply only their own vertical padding and border, so the same inline geometry applies to the chat agent chooser and future single-choice dropdowns.

The independent `Settings.motion` preference has System, Full motion and Reduced motion modes. `watchMotionPreference()` writes the resolved `data-motion` attribute and `readingScrollBehavior()` returns smooth or instant. CSS uses common timing tokens (quick 180 ms, standard 260 ms, panel 300 ms). EPUB page turns swap crisply. When a fixed companion changes the column width, a short fade hands off between two native-size paints. Reduced motion applies the new geometry directly and skips the fade. A past transform-based page transition caused streaking and a flash of the wrong EPUB section. Avoid animating live rendered text across a page turn.
