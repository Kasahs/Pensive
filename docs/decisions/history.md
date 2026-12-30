---
title: "Design history and open work"
---

# Design history and open work

The design decisions now sit beside the reader action that needs them. This history records the owner instructions and the reasons the implementation evolved. Earlier live-agent and latency observations are historical evidence. The current automated test matrix identifies exercised cases; open work is still marked as such.

## Cross-story design decision summary

These choices reflect the initial approved specification and later project conversations. Some earlier approaches were superseded by user feedback. The table describes the current choice and the rationale, with deviations and proposed work made explicit.

| Decision | Reason and consequence |
| --- | --- |
| React/TypeScript + Electron with standalone Node service | Keep UI and backend separable for the future phone client, with one implementation of application rules. Electron provides native controls and a battle-tested browser engine; bundled Chromium has a size/memory cost. No extra application frameworks, inheritance or unnecessary abstract interfaces. |
| Direct SQLite + hash store, originals by reference | The owner chose originals stay in place by default, with relink and optional library copies. Indexed local SQL, stable IDs and immutable files provide offline capability, integrity checking and a future sync foundation. Export gathers every referenced byte and restore pins verified copies. Runtime local model inference still belongs to provider CLIs. |
| ACP instead of direct provider model calls | Reuse local Codex/Grok installations, accounts and built-in web tools. Keep provider-specific executable discovery and mode negotiation inside the agent adapter layer. Standard protocol and reading-only configuration allow both in one interface. Provider feature differences must be verified through actual ACP capabilities. |
| Pensive authoritative transcript with native session mapping | Offline history, cross-provider portability and backups already work even if native history is unavailable. Fresh sessions can seed bounded transcript context. The proposed single Codex Pensive project and native authoritative history would require new supported APIs and migration/backup guarantees. Do not promise that grouping is implemented. |
| Per-turn quote with nearby context | The owner selected quote plus nearby text automatically, editable preview and no OCR requirement for scans. Linkage to a chat is many-to-many; sending is explicit. Used context becomes a transcript passage and is cleared from the next composer, so unrelated follow-ups do not silently repeat an excerpt. |
| Automatic original web snapshot + Reader mode | Preserve site fidelity and offline behavior; simplify only when requested. Reuse saved resources on reopen or mode change. Explicit Reload changes the snapshot and invalidates the derived format. Persist two offsets and logical anchors rather than separate article documents. |
| Keep core article illustrations and code | Readability alone may drop diagrams/galleries or alter source text. Protect ordered blocks, decode saved responsive assets, rasterize complex graphics during offline replay, remove clutter before extraction, and apply general code-widget normalization and local syntax highlighting. No article-specific rules. Generated graphics become static in Reader mode. |
| Use PDF.js and epub.js | Libraries specialize in complex format correctness and performance. Respect publisher XHTML declarations and link semantics. Canonical CFIs preserve EPUB reflow. The owner preferred a one-time repair of corrupt pre-launch saved locator data over continued legacy branches. Keep legitimate schema migrations. |
| Crisp page replacement and polished motion | Early sliding page transforms caused stretched text and chapter flashes. Keep page images sharp, serialize navigation and [prepare adjacent EPUB sections](./005-epub-window.md) so paged chapter changes can switch live documents directly. Use smooth outer view transitions, scroll and panel motion with a single configurable Reduce Motion policy. |
| Transparent control islands, floating/fixed companion | A floating panel keeps the full reading layout stable with edge margins. Fixed mode synchronizes the header and book margins. EPUB repagination uses the final width once as the panel moves. Holding native-size paints costs temporary compositor memory and avoids distorted text or a delayed second layout change. The footer/header have no opaque bands obscuring content. Shared color tokens eliminate hover whiteouts; library/chat style and accessibility contrast follow both themes. |
| Explicit header visibility and independent commands | The latest request supersedes hover-only header tracking. Native traffic lights follow current header state. Focus snapshots prior visible surfaces, and independent buttons/shortcuts change the intended surface only. Command IDs and named action handlers separate user input from state changes. |
| Rich response isolation | Learning answers can embed diagrams, tables and interactive data. Reuse Streamdown, strict Mermaid and sanitization. Complete JSX runs only after a separate-process frame handshake, with embedded data/no general host access. Persistent source permits offline display and fallback for malformed rich blocks. |
| Private headless listener and pairing | Keep the API reusable while protecting local-only file and configuration operations. Device tokens are revocable and hashed; private HTTPS via Tailscale or SSH forwarding is future client transport. No hosted server or multi-user account system in v1. |
| Only end-to-end tests | Owner's latest review instruction is to exercise real workflows and boundary contracts. Keep deterministic external fixtures and actual app/service processes instead of direct helper unit tests. The living document lists scenario and manual release coverage separately. |

## Project history from all development sessions

The design was reconstructed from the five Pensive workspace conversations, the original specification Page, commits, and current source. These are consolidated outcomes, not transcript copies. Prior debug scripts, user document contents, screenshots, private local paths and actual profile repairs are outside the repository.

| Session | Decisions and evidence retained here |
| --- | --- |
| Specify local-agent reading app<br>Initial specification and implementation | Owner selected nearby text by default, view scans without OCR, original file references plus relinking, public articles and offline rich replies. Chose minimal React/Electron/headless architecture, Vercel AI Elements patterns, local storage, private remote connectivity, simple interfaces/composition, module header docs and latency targets. Built and tested the base app; manually verified Codex ACP search, rich output, packaging, backup/restore and headless reuse. Follow-up work fixed shared button hover, page flicker/streaking, XHTML parsing, PDF/EPUB link behavior, click-outside/Escape, original web caching, Reader mode simplification, illustration preservation and general syntax highlighting. |
| Explain agent panel data flow<br>Chat ownership and UX | Confirmed Pensive's authoritative stored transcript and ignored reasoning chunks. Explored one Codex Pensive project and native title/history, left project/history transfer pending. Implemented many-to-many highlights, delayed title updates, attach picker, contextual questions, transcript passages, highlights pill and filtered linked chats. Refined both themes, removed curved library item edges and green highlight stripe, replaced native chat selector, stabilized EPUB scroll rail, added independent shared motion setting. Repaired pre-launch saved CFI data once with preserved IDs/links instead of shipping competing locator logic. |
| Fix Grok ACP agent error | Grok Build 1.0.112 advertised model and reasoning options with no Ask mode. Made Ask optional while continuing read-only launch sandbox and permission rejection. A real Grok 4.7 reply passed. The current fixture reproduces this capability shape and checks restart/session load. |
| Add fixed sidebar mode | Pin/unpin control, full-height floating margins and animated fixed layout shift. Kept top-right buttons/menu out of the drawer at narrow widths, transparent header and footer islands. Earlier native cursor tracking addressed hover-area traffic-light flicker; latest header behavior replaces that mechanism with explicit visibility. |
| Add reader shortcuts and command palette<br>Current living-reference session | Always-visible default reader header, independently toggleable surfaces, focus snapshot, keyboard command registry and search pickers, document return/navigation, left contents current position, right last focus/pin, frame-aware shortcut handling and native state. Committed accumulated feature work. Converted remaining direct tests to real process/API E2E, added this living project reference and maintenance instructions. |

## Git history checkpoints

| Commit | Milestone |
| --- | --- |
| `5a738ca` | Initialize standalone Pensive repository with baseline implementation. |
| `42c2214` | Many-to-many highlight-to-chat links. |
| `c7214c7` | Remove temporary article graphics test diagnostics. |
| `bc8eb68` | Preserve and highlight source code in simplified articles. |
| `56aa520` | Architecture and product implementation summary checkpoint with detailed rationale. |
| `bf6bec6` | Translucent library and companion visuals. |
| `84d7df1` | Attached passages become inline chat content, context-free follow-ups. |
| `9f3d51f` | Consolidated subsequent migration, Grok reliability, EPUB navigation, motion, sidebar modes, transparent chrome, focus commands and picker implementation. |
| `f3aa43b` | Living specification, architecture diagrams and real-process-only end-to-end test methodology. |

## Open product and design work

| Direction | Current gap or dependency |
| --- | --- |
| Phone experience | Headless API/credentials exist. A separate phone interface, pairing QR UI/scanner and deployment/onboarding flow are future work. Verify actual remote origin/cookie/tunnel path and service availability. |
| Cloud synchronization | UUIDs, file hashes, note revisions and portable backup provide a start. No cloud service, revision replication/cursors/tombstones, merge or encrypted cloud credential handling yet. |
| One Codex Pensive project and native transcript ownership | Common working directory and native session IDs exist. Explicit project creation/assignment and read-native-only conversation loading do not. Need tested provider protocol extensions, history/artifact portability and preservation of current SQLite transcripts before changing authority. |
| Document/source scope | No OCR for scans, no DRM handling guarantee, no live original-site remote session in cached viewer, no guaranteed final-redirect deduplication and no standalone Chromium capture on headless-only server. |
| Data lifecycle and release readiness | No document/note deletion endpoints or garbage collection policy, signed/notarized production installation, automated update delivery, exhaustive security/performance gating or full live-provider/multi-format manual matrix in CI. Current version is pre-launch. |
