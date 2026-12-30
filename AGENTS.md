# Pensive repository instructions

These instructions reflect the owner's product and engineering decisions across the Reader development sessions. Apply them throughout this repository.

## Project reference

- Read [docs/index.md](docs/index.md) and the affected feature story at the start of unfamiliar work. The documentation site contains the living architecture, state flows, storage/API and ACP contracts, build guide and evaluation record.
- [README.md](README.md) is the quick setup entry point. The [original product specification](https://chatgpt.com/space/page_c371db3db9988191b9bb9ff373b98eef) is the product-level spec.
- Verify current behavior in the source and built application. Keep implemented features, design intent, proposed work, and evidence from tests or benchmarks explicit.

Pensive is pre-launch, local-first macOS software for PDFs, EPUBs and cached web articles. It uses Electron, React and TypeScript, a shared standalone Node.js HTTP service and local ACP-based Codex and Grok Build agents. The service owns SQLite, files, application rules and agent lifetimes. A future client must be able to use the same service without Electron running.

## Architecture and code

- Preserve clean separation between UI, application rules, data access, ACP access and third-party browser integrations. Native window/file/network-capture capabilities belong in the Electron host and its narrow bridge. The UI consumes typed domain records through the versioned HTTP API.
- Favor plain, sufficiently complete data structs, composition, direct calls and simple concrete interfaces at real boundaries. Avoid inheritance, state-management frameworks, speculative abstraction layers, one-use forwarding wrappers and unnecessary dependencies.
- Make a component's inputs, outputs and state lifetime clear. Store domain state in the service; local UI/renderer state in the appropriate component or workspace hook. Derive status and availability from existing state rather than adding redundant fields.
- Keep user input separate from application and state handlers. Register remappable bindings in `src/ui/commands.ts`; keyboard, palette, buttons and future gestures should invoke the same named action handlers. `src/ui/workspace.ts` owns header/sidebar visibility and focus restoration. Format renderers implement the `ReadingViewProps`, `ReadingEvents` and `ReadingControls` contracts.
- Use performance-focused libraries for their core work (PDF.js, epub.js, SQLite, Streamdown). Preserve lazy loading, range reads, rendered-page virtualization, bounded capture/extraction, batched stream updates and responsive interactions. Avoid blocking the renderer with hashing, parsing or exports.
- Every source module should start with a short, current responsibility/behavior comment. Update it when the module changes. Explain complex ordering, concurrency, state transitions, security boundaries or data repairs at the relevant code.
- Fix the shared cause of a regression and test it on representative sources/surfaces. Avoid per-document, per-article or per-widget workarounds for a general issue.

## Product invariants

- Original files are referenced in place by default. Verify digest and kind for relinking or retaining a copy. PDF text-layer selection, canonical EPUB CFI and article quote/context anchors must survive normal layout changes; view image-only scans without OCR in current scope.
- First opening a web link captures an offline copy of the original publisher page, including available resources. Only explicit Reload fetches a new version. Reader mode derives a simplified view from the cache and preserves core prose, code, figures and captions in source order.
- The interface uses transparent header/footer islands and shared light/dark theme/control tokens. The header is visible by default. Both sidebars and header are independently toggleable, focus mode saves/restores visibility, and a floating companion retains full-height margins. Fixed mode changes reading width with coordinated header movement. Follow the user's motion preference; keep paged text sharp during turns and animate surrounding transitions/scrolling consistently.
- Respect Escape, outside-click dismissal, keyboard focus, text editing and frame-aware input. Do not intercept bare Backspace in an editor or navigate behind a modal. Make controls accessible and visible in both themes and at narrow window widths.
- A highlight can link to multiple document chats and a chat to multiple highlights. Attaching a passage does not send a turn. Preview the quote and nearby context before Send (nearby on by default); only the explicit pending context is used by the next turn. Once accepted, retain the actual passage in the transcript and clear pending context, leaving future follow-ups context-free unless another passage is attached.
- Rich replies use editable Vercel AI Elements-inspired React components, Streamdown, strict Mermaid, sanitized HTML and isolated JSX widgets. Maintain ordering of text/rich blocks, controlled citations/attachments and the widget's process, origin, token, network and import boundaries.

## Persistence, access and provider safety

- Keep stable IDs, document-scoped asset/highlight/thread associations, note revision checks, and the verified atomic publication order for immutable content and database references. Use explicit versioned migrations for schema changes. Back up actual profiles before an intentional data repair; preserve IDs and links. The owner prefers correcting pre-launch invalid data (as with EPUB locators) over accumulating ad hoc legacy handling. Existing schema migrations are part of the durable profile contract.
- Pensive's SQLite transcript and associated local blobs are currently the authoritative portable history; the native ACP session ID/host is a resume mapping. The proposed single Pensive project in Codex and native-authoritative chat history are future work. Verify provider support, history and backup semantics before changing this contract.
- Reuse the user's local CLI authentication and enforce Pensive's current read-only configuration/permission rejection. Do not expose arbitrary file or terminal capabilities over ACP or allow generated content access to the desktop bridge. The service, not the UI, owns streaming, persistence, stop and recovery.
- Preserve private Unix-socket ownership, loopback-only remote listener, device pairing/revocation and origin checks, local-only filesystem/configuration actions and document-scoped range/asset reads.
- Never commit real profiles, document contents, tokens, provider credentials, CLI/native conversation stores, temporary test data, generated `dist/` or `release/` outputs. Exercise changes in disposable `--data-dir` profiles or the ignored `.pensive-data/` directory inside the checkout. Any document fixture committed under `test/fixtures/` must be deliberately created for testing. Do not copy an actual profile's credentials into fixtures or documentation.

## Build and verify

Target Node.js 24.2+ on Apple silicon macOS. The local release command pins Node 24.24.0 LTS because Electron Packager's ZIP extraction is unreliable on Node 26.

```sh
npm ci
npm run check
npm run build
npm test
```

- **End-to-end tests only.** All scenarios are `test/*.e2e.mjs`. API tests launch the built standalone CLI and exercise the HTTP contract and durable profile. UI tests launch the actual Electron application. Use deterministic publisher/ACP fixtures at external boundaries and temporary profiles; no unit tests, isolated helper/component test suites or mocked application/service implementations.
- `npm run test:api` runs the headless process/API scenarios; `npm run test:ui` runs the Electron scenarios serially. Rebuild before tests so they exercise current sources. `PENSIVE_APP=/absolute/path/Reader.app npm run test:ui` verifies the packaged runtime.
- Add a targeted E2E regression for an uncovered user-visible bug or changed contract. Confirm reload/reopen, failure/stop, integrity, and isolation cases relevant to the change. Do not claim manual live-agent, security or latency evaluation from fixture results.
- Use `npm start -- --data-dir "/tmp/pensive-dev-profile"` during development. `npm run package:mac` rebuilds and ad-hoc signs `release/Pensive-darwin-arm64/Pensive.app`. If reviewing a Finder-launched package, rebuild and restart that exact app; updating `dist/` alone does not update the package.
- Release tags must be stable, increasing versions on main. Use `npm run release -- X.Y.Z` on Apple silicon. Only arm64 is supported. Local E2E checks gate publication. Run the packaged update fixture with `PENSIVE_TEST_UPDATES=1 node --test --test-timeout=600000 test/updates.ui.e2e.mjs` when changing release or update behavior. Keep signing seeds out of Git, build jobs and package contents. See [release operations](docs/operations/ci-cd-plan.md).
- Keep cold startup and common local-feedback performance goals from the specification: approximately 2 seconds to an interactive window and p95 under 100 ms for common local interactions. Measure actual interaction acknowledgement separately from intentional animation duration and provider latency.
- DO NOT RUN E2E TESTS or REGRESSION TESTS AFTER EVERY CHANGE. If required, only run the relevent tests that could help identify issues caused by the specific change or help verify the change. When in doubt, wait for approval to run the entire test suite.

## Keep the living reference current

Update the relevant feature, C4 views, ADR and evaluation pages under `docs/` in the same change whenever product behavior, architecture, module boundaries, state flows, data/API/ACP contracts, tradeoffs, build steps or test coverage change. Update the linked product specification Page for user-visible and design decisions when available; if inaccessible, record the pending synchronization while keeping the repository reference accurate.

- The reference is a static, themeable VitePress site. Follow [CONTRIBUTING_DOCS.md](CONTRIBUTING_DOCS.md). Edit Markdown and Mermaid fences in the feature pages. Run `npm run docs:build` to validate diagrams and links, and inspect the static site. Keep assets local and preserve source links. Treat legacy identity contracts listed in the compatibility ADR as stable.
- Organize the reference by reader journeys, from the action and user-visible outcome through UI state, application rules, storage, agents, and rendering. Cover the normal path and each handled failure or alternate case. Explain why a design choice exists, what it enables, and its cost or limitation close to that workflow.
- Use the C4 model for architecture views (system context, containers, scoped components, selective code and deployment views) and numbered dynamic views for user stories. Reuse the named elements across levels. Give each diagram a scope/title, typed element descriptions, technology where applicable, directional relationship labels and its own key. Use supporting state, data and operation-flow diagrams for branch and persistence details. See [C4 notation](https://c4model.com/diagrams/notation).
- Show actual data I/O and compute in the diagrams themselves. Identify DB reads/writes, synchronous filesystem metadata checks, full or ranged file reads, copies and flushes, local IPC, external network calls, and intensive parsing/hash/render work with the owning process or worker. Distinguish logical I/O from physical disk activity and actual measured results from review hypotheses. Keep technical contracts and source links with the story they support.
- Keep the scope of test coverage honest: distinguish E2E results, manual live compatibility checks, historical measurements, and unimplemented work. Record evaluation results with their context.
- In Git, use cohesive, descriptive commits with the reason for meaningful architectural decisions. Include documentation alongside the behavior it describes. Preserve independent existing changes and the user's local data.
