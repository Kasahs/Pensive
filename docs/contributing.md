---
title: "Maintaining the documentation"
---

# Maintaining the documentation

**Keep the user story as the unit of documentation.** For each changed feature, update the relevant journey from the user's initial action through UI state, service rules, actual database/filesystem/network calls, computation, persistence and failure handling. Describe why the implementation was chosen, what cheaper or more robust behavior it enables, and which costs/tradeoffs it introduces. Use the C4 system, container and component hierarchy for architecture, with scoped titles, described/typed elements, technology, labeled directions and a key. Add numbered C4 dynamic views for the story and supporting state/data/compute flows where needed. Put operation labels and decision reasoning directly in the diagrams. Record the corresponding E2E scenario and meaningful performance observations separately from open review questions. Avoid adding a second technical inventory that a reviewer must cross-reference to understand a workflow.

## Where to make changes

| Change or investigation | First source boundary and end-to-end scenario |
| --- | --- |
| Add input, menu or command | `commands.ts` → App named action → `workspace.ts` or domain handler. Exercise buttons and keyboard in `commands.ui.e2e.mjs`; EPUB/webview inputs as appropriate. Never store duplicate state in the input layer. |
| Add an annotation use case | Shared Passage/Note/Thread DTO → API validation → library/storage transaction → App/SidePanel. Preserve document scope and ID invariants. Test actual API, reopen, revision and linked UI result. |
| Improve book rendering | `ReadingViewProps` → PDF/EPUB-specific controls/event code. Use valid fixture pages, links, saved anchors and layouts; check motion and resize. Stateful format handles remain inside the view. |
| Improve a web article | Check original snapshot manifest and bytes, then graphics preparation, extraction, code normalization and sanitized renderer. Add a general publisher-style fixture instead of targeting a user's URL. Verify Reload-only behavior and offline reopen. |
| Change ACP integration | `agents.ts` mode/session/capability/launch first, then `chat.ts` lifecycle/event mapping. Check fixture protocol, real provider versions when applicable, stopped/failed recovery, permission and transcript persistence. |
| Change storage or access | Explicit schema migration with transaction and data repair plan. Verify local/remote API boundary, snapshot/backups, old profiles and stable IDs. Keep user-profile data out of test fixtures. |
| Change appearance or rich output | Design tokens and shared button rules; existing React content primitives. Run light/dark and floating/fixed UI checks, respect motion and keyboard access, validate sandboxed rich renderer boundaries. |

## Owner's implementation conventions

1. Keep a simple React application and standalone backend. Separate application rules from persistence, ACP, third-party browser integrations and UI. Use fat domain structs, direct calls, concrete small interfaces and composition, with no inheritance or speculative abstraction layers.
2. Give each UI surface a clear input/output contract. Put state where its lifetime belongs, derive availability and status from actual state, and avoid duplicate booleans or input-specific mutations. All commands should be remappable to keys, palette, buttons, or future behaviors.
3. Prioritize fast launch and immediate local feedback. Reuse performance-focused libraries, lazy-load heavy work, and keep capture, parsing, rendering workers and disk work off the UI path. Check actual paint/geometry, not only a static screenshot of controls.
4. Keep a short source-module header comment describing its current responsibility and important behavior, update it when that changes, and explain complex ordering, races, security constraints and migration choices at the relevant code.
5. Prefer general fixes that cover all affected documents/surfaces. Reproduce failures and restore canonical data where an early-development data bug has created corrupt state. Back up actual profiles for intentional repair and retain IDs/relationships. Avoid creating redundant "legacy" branches for repaired formats.
6. Only add end-to-end regression scenarios at the real service or GUI boundary. Unit tests must not be introduced. Verify the actual packaged output when that is what a user is running. Preserve user data and unrelated changes.

## Maintaining this reference

The living reference is the [documentation site](/). README.md remains the quick entry point and AGENTS.md defines engineering conventions. Keep the product specification aligned with changes in behavior and design.

- Every feature/state/architecture or hot-path change updates the corresponding story, C4 and sequence/state diagrams, I/O and compute analysis, E2E evidence and affected ADR. Use the [feature template](/features/_template.md) and [ADR template](/decisions/000-template.md).
- Edit Mermaid fences directly, keeping each scope, source and key. Run `npm run docs:build` to validate and generate local light/dark SVGs and HTML. Use `npm run docs:preview` to inspect the result. The static renderer uses Mermaid, esbuild and Electron/Playwright from the lockfile. No external CDN is needed.
- Keep generated docs products, application builds and profile data out of Git. Mark changed contracts and pending spec synchronization clearly.

## Before sharing a repository revision

1. Read `AGENTS.md` and the affected sections here. Inspect Git status and changes, and differentiate current implementation from planned design.
2. Use a disposable data-dir for testing. Build the production entry points, run static checks and the full relevant E2E suite. Check the failure paths, persistent state, user input contexts and manual acceptance described above.
3. Update the living reference, source comments, affected diagrams and spec. Keep the repository free of profiles, native agent history, credentials, generated build/release output and personal reading artifacts.
4. Commit the coherent project changes with a descriptive reason. Preserve existing Git history. There is no prescribed remote in this repository; sharing a checkout or pushing to a remote is a separate owner action.
