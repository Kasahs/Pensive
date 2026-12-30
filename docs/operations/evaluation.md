---
title: "End-to-end evaluation"
---

# End-to-end evaluation

A review should be able to reproduce a reader's action, identify the boundary where it stalls or fails, then verify the product behavior and the actual I/O/compute costs at that boundary. The automated suite uses real service/desktop entry points only. Fake publishers and ACP agents are deterministic external boundary fixtures, so provider and publisher behavior can be forced into error, stop and recovery cases without introducing unit-test implementations.

The EPUB sidebar E2E checks both transition snapshots at one-fifth playback speed so a slow CI renderer can sample the overlap. It restores normal playback after unpinning. This checks geometry only. Measure timing separately at normal speed.

## Profile each user story through its actual entry point

## Data and computation flow · Evaluation loop — connect user experience to measured work {#view-review-method}

**Key** DB = SQLite read/write; FS = filesystem metadata, bytes or write; CPU = local compute. Purple boxes indicate compute, blue data operations, tan filesystem, aqua external network, green local/UI state, red error/fallback. Arrows describe cases and order.

```mermaid
flowchart TB
  Scenario["Pick user story, fixture size, current commit, profile and cold/warm conditions"] --> Run["Real Electron UI or built reader CLI via /v1, temporary library"]
  Run --> Paint["Measure user-visible acknowledgement and settled result (monotonic clock + paint)"]
  Run --> Service["Measure requests, DB query count/time, JSON size, service event-loop lag"]
  Run --> IO["Count FS metadata calls, bytes read/written, hash and sync time, file/cache hit paths"]
  Run --> CPU["Measure worker/renderer CPU, heap, layout/paint, frame/canvas count"]
  Run --> Net["Measure publisher/agent connection, first byte/token, total external wait separately"]
  Paint --> Compare["Compare behavior, failure recovery and medians/p95 for identical scenarios"]
  Service --> Compare
  IO --> Compare
  CPU --> Compare
  Net --> Compare
  Compare --> Improve["Locate actual bottleneck, change smallest responsible layer, rerun relevant story and full E2E"]
  Improve --> Record["Update this story's why, flows, I/O costs and observed evidence"]
  class Service db
  class IO fs
  class CPU cpu
  class Net net
  class Scenario,Run,Paint,Compare,Improve,Record memory
  classDef db fill:#e3edf9,stroke:#587ba6,color:#1d3553
  classDef fs fill:#faecd4,stroke:#a37b31,color:#493710
  classDef cpu fill:#eee6fa,stroke:#8061a6,color:#392653
  classDef net fill:#dff1f3,stroke:#4e8791,color:#21454c
  classDef memory fill:#e6f3eb,stroke:#5b876e,color:#224937
  classDef fail fill:#fae8e5,stroke:#a25e55,color:#67332c
```

| Story | Stage timing / counters to collect in a review | Failure or growth case to exercise |
| --- | --- | --- |
| [Startup / library](/features/library/index.md) | Shell paint, health/spawn/migrate duration, SQL list query, per-row exists checks, manifest parse, serialized bytes and list first paint. Warm and cold separately. | Empty, many docs and URL manifests, unavailable/slow mounted original, stale lock, large search match list. |
| [Import / relink / retain](/features/file-access/index.md) | Metadata calls, bytes hashed and copied, CPU hash/FS sync time, duplicate vs new record SQL result, first open after registration. | Tiny vs huge books, moved/edited source (same/different bytes), interrupted copy, missing pinned blob, temporary disk capacity. |
| [Read books / navigate](/features/book-reading/index.md) | File GET/HEAD/range count and bytes, PDF worker time/active canvas and text layer count, EPUB first ZIP/manifest/iframe layout, reflow queue delay, position PATCH frequency. | Large PDF, image-only scan, long EPUB, invalid links, rapid turns, fixed layout shift/reflow and fast return to same doc. |
| [Capture / replay / Reader mode](/features/web-articles/index.md) | Network body count/bytes and wait, CDP decode and hash, uploads/fsync, local asset GETs, graphics rasterization, worker CPU/heap/deadline, final HTML paint. | Offline reopen, missing asset, slow publisher, Reload failed after previous cache, snapshot race, large diagrams/code and alternate publisher DOM. |
| [UI toggles / navigation](/features/workspace/index.md) | Input to next paint, animation settle, reflow time on fixed Sidebar, contents item count and modal/key focus. | Narrow window, rapid input across EPUB/frame contexts, independent focus/toggle restoration, reduced motion. |
| [Highlight / note / link](/features/annotations/index.md) | Selection range/quote capture, SQL INSERT/PATCH, detail query and JSON sizes, highlight association/DOM paint time, revision rejection. | Large number of passages/notes and repeated quote; multi-page PDF, changed article view, many links, stale note revision. |
| [Chat / resume / stop](/features/agent-conversations/index.md) | Acceptance latency, discover/spawn/session timing, first provider token separately, chunk cadence, whole JSON checkpoint bytes/SQL wait, active stream snapshots and attachment bytes. | Cold/warm/invalid session, huge reply/tools, auth missing, slow/disconnected clients, stop during connection and prompt, restart before terminal checkpoint. |
| [Rich reply](/features/rich-replies/index.md) | Per-chunk UI parse/render, Mermaid layout time, worker transform/iframe ready, frame memory/CPU, media read latency. | Malformed/incomplete fences, oversized widgets, denied isolation, many widgets, unsupported attachments and no external access. |
| [Settings](/features/settings/index.md) / [headless](/features/private-access/index.md) | Config read/write and discovery time; pairing save fsync; local vs remote API round trips / stream buffers. | Wrong binary, active turn conflict, expired/revoked token, cross-origin and local-only rejection, standalone service lifetime. |
| [Backup / restore](/features/backup-and-storage/index.md) | Snapshot time, unique digest count, DB/blob bytes copied and re-read for SHA, flush/publish, peak staged disk usage and service lag. | Missing or modified referenced original, retained bytes, partial backups, checksums, restored old schema and stale turns. |

**Interpreting measurements.** Separate logical I/O calls from physical disk bytes (OS cache/WAL), logical JSON size from actual allocation, and request acknowledgement from rendering settlement and provider network time. Current automated tests assert actual behavior; the app does not track all these per-step metrics today. Add temporary instrumentation in the responsible layer or use OS/Chromium profiling during an end-to-end run. Use representative fixture size, device, profile state, build revision and repeated samples; avoid declaring a review complete using startup screenshots or one latency sample.

## Supporting flow · End-to-end harnesses and deterministic boundaries {#view-test-harness}

**Key** Boxes name operations or components, and arrowheads indicate the order or dependency. Labels show dispatch and alternatives.

```mermaid
flowchart TB
  Build["npm run build - actual UI + Node entry"] --> Suite["node --test - serial E2E scenarios"]
  Suite --> UI["Playwright Electron tests"]
  Suite --> Headless["API tests launch built reader CLI"]
  UI --> Desktop["Electron main + React + format renderers"]
  Desktop --> Service["Real Pensive service over Unix socket"]
  Headless --> Service
  Headless --> TCP["Authenticated loopback API"]
  TCP --> Service
  Service --> Profile["Unique temporary SQLite / blob profile"]
  Service --> ACP["Real ACP SDK + fixture child over stdio"]
  Desktop --> FixtureSite["Local fixture HTTP publisher"]
  Desktop --> Files["Generated PDF / EPUB test sources"]
  Service --> Files
  UI --> Assertions["DOM, accessibility, geometry, scroll, recorded API state"]
  Headless --> Assertions
  Assertions --> Teardown["Close processes and remove temporary fixtures"]
```

**Testing policy:** maintain end-to-end scenarios only. Exercise a real built Pensive entry point with temporary profiles and actual system boundaries: Electron user workflows or the standalone CLI and documented HTTP API. Test inputs may be small generated files, a local web server or a deterministic ACP child because tests must be repeatable without accounts, external sites, or access to the user's library. Avoid unit tests for helper internals, isolated components or mocked service calls.

The previous direct article-extractor test and in-process service-start tests were converted to public API scenarios in this revision. All executable test files have `.e2e.mjs` names. No product unit-test suite remains. Migration fixture setup may prepare an old version of a database on disk while the service is closed; the scenario must then run the real built service to migrate and exercise its public behavior. Assertions may also inspect saved bytes/rows when that is the user-facing durability contract.

## How to run and diagnose

- `npm run check` is static TypeScript verification. `npm run build` must run before E2E tests after source changes. `npm test` invokes the Node test runner against `test/*.e2e.mjs`, serially with a 90-second default timeout. The article test also has an explicit 70-second test timeout. Running GUI tests serially avoids competing macOS windows and unexpected keyboard focus changes.
- `npm run test:api` runs the `*.api.e2e.mjs` files. [`test/support/service.mjs`](https://github.com/Kasahs/Pensive/blob/main/test/support/service.mjs) spawns the actual built CLI (`node dist/node/server/cli.js serve`), waits for the readiness line and exposes socket/port. Startup is bounded at 12 seconds; SIGTERM/graceful shutdown is bounded at 8 seconds and a stuck process fails the test. Restore uses the standalone CLI command. No production domain helpers are called directly as test subjects.
- `npm run test:ui` launches Electron with `--data-dir` set to a unique temporary profile. `PENSIVE_APP` can select a packaged `Pensive.app` for a second run of the same suite. Fixtures can use real renderer events, native IPC, DOM ranges and guest WebContents input instead of fragile manual OS dialogs. Where an assertion examines a CSS color or geometry, it reads the actual rendered element and checks the expected outcome.
- [`test/fixtures/agent.mjs`](https://github.com/Kasahs/Pensive/blob/main/test/fixtures/agent.mjs) is an executable ACP fixture, not a mock of Pensive's transport. It speaks real newline JSON-RPC, advertises loadSession, returns Codex read-only modes or Grok's config-options-only shape, asserts Grok launch arguments and permission rejection, emits text/rich fences and links, emits a delayed title after the prompt, and waits for explicit cancellation on the designated question.
- The article E2E server publishes deterministic HTML/CSS/JS/data and images and changes its fixture on request. Electron's test-only host resolver maps a public-shaped hostname to that local server. Offline replay must work when the server's content changes or is unavailable. Tests use valid generated PDFs/EPUBs for GUI rendering and simple signature-valid PDF bytes for storage-only workflows. JSDOM in the API code-fidelity scenario parses the actual HTML returned by Pensive to inspect source order and syntax classes.
- Run within a normal macOS desktop environment with permission to launch Electron and bind the service's local socket/loopback port. Restricted execution environments can reject these launches. Use fresh temporary profiles and leave the live user library alone. On a failure, keep the test output, reproduce the relevant *.e2e.mjs test, check profile/build freshness, then trace through the appropriate code path. Prefer fixing the shared subsystem from a reproducible scenario to adding a one-off workaround.

## EPUB chapter changes

Electron captures of the Garden journal fixture originally showed stretched outgoing text despite stable layout measurements. Paint containment removed the extra sampled image on that fixture, but a subsequent reader report indicated the problem persisted. Paged chapter changes now switch live documents directly.

On 27 December 2026 the development build and the ad-hoc signed arm64 Pensive.app (Electron 45.8.1, temporary profiles) passed three targeted EPUB scenarios. With full motion the compositor check sampled only the outgoing and incoming prose during a distant Contents jump, backward turns and a forward turn. It checked iframe identity on reversal, both neighbours after switching to two columns and resizing, promotion of the resized chapter and the saved chapter on reopening. A missing archive entry left the current page and another link usable. The passage scenario covered highlights, companion reflow, free scrolling and restoration. The development build also passed the reading colour scenario.

The test samples a region clear of the controls. These runs do not cover every book or measure latency, memory use or sustained frame rate.

## Sidebar reflow check

A development Electron 45.8.1 run on arm64 macOS 26.6.2 used the generated Garden journal EPUB, a temporary profile, full motion and a 1380 × 900 window. On three opens and three closes of the fixed companion, frame samples showed the first pane movement after 28–31 ms and the new columns in the live iframe after 60–63 ms. The panel reached its final width after 310–313 ms. These samples measure a small fixture in the development build. They measure DOM readiness separately from the visible handoff and provide no estimate for a large illustrated publication.

The same fixture exposed position drift halfway through a section. Repeated toggles could return a reader from spread 5–6 to spread 1–2. Reusing the original visible CFI returned to 5–6 when the same width was restored. The next page command advanced to 7–8 in the narrower pane.

## Scenario coverage at the current revision

The default run covers seven standalone API stories and eight desktop stories. Release CI runs the packaged update story separately. Desktop scenarios share [launch and cleanup](https://github.com/Kasahs/Pensive/blob/main/test/support/desktop.mjs) and use a fresh library for each story. A restart within a story reuses its library.

| Entry point | User stories and observable outcomes |
| --- | --- |
| [Library and service](https://github.com/Kasahs/Pensive/blob/main/test/reader.api.e2e.mjs) | A missing book blocks export. After relinking, one restore recovers the book, range reads, position, notes, chat links, preferences, a cached page and an uncached URL. Two upgrade stories preserve a highlight link and regenerate an outdated Reader copy. A paired device loses access across restart. Codex stops with a partial reply and Grok resumes after denying a permission request. |
| [Publisher code](https://github.com/Kasahs/Pensive/blob/main/test/article-code.api.e2e.mjs) | Ten code examples retain their text, order, languages and highlighting through snapshot upload and Reader extraction. |
| [Web articles](https://github.com/Kasahs/Pensive/blob/main/test/articles.ui.e2e.mjs) | A cached site replays scripts and images offline. Reader mode preserves code selections and artwork. The last successful Reload survives a failed refresh and offline restart. |
| [Chats](https://github.com/Kasahs/Pensive/blob/main/test/chat.ui.e2e.mjs) | A preview becomes a sent passage, a follow-up carries no passage, attaching creates no turn and each highlight opens the right conversations. |
| [Workspace](https://github.com/Kasahs/Pensive/blob/main/test/commands.ui.e2e.mjs) | Focus mode restores the draft, panels and pin state. On macOS the host receives hide and show requests. Palette search opens a long PDF and resumes the selected page. |
| [Books](https://github.com/Kasahs/Pensive/blob/main/test/reading.ui.e2e.mjs) | PDF links and outline navigation lead to a saved spread. EPUB chapter changes reuse adjacent documents across turns and prepare both neighbours after resizing. Failed navigation preserves the visible page. An EPUB reader follows a footnote, selects a passage, pins and unpins the companion without losing the spread, changes layout, jumps back to the mark and reopens the book. |
| [Reading colours](https://github.com/Kasahs/Pensive/blob/main/test/colours.ui.e2e.mjs) | A saved tint follows system appearance. EPUB text stays readable, original colours can be restored and a tagged PDF keeps chart and image colours while a bright scan can be dimmed. |
| [Packaged updates](https://github.com/Kasahs/Pensive/blob/main/test/updates.ui.e2e.mjs) | The packaged app rejects tampering, allows deferral, enforces a critical update and relaunches with the same library. |

**Scoped verification after consolidation.** The development build passed all six revised Electron stories and the three changed API stories for mixed restore, revocation and code extraction on Apple silicon macOS with Node 26.15.1. The four unchanged API stories and packaged updater were outside this run.

**Historical result.** The 21 December 2026 run passed all 14 scenarios in the suite at that time.

## Manual release and evaluation matrix

Automated fixture tests establish regressions at real application boundaries; they are not evidence of every provider, publisher or operating-system runtime. The following acceptance checks retain the initial specification's broader release criteria. Some were performed manually in earlier development sessions; repeat them on the current packaged build when evaluating a release.

| Evaluation | Method and acceptance evidence |
| --- | --- |
| Real ACP compatibility | Record actual versions of `codex-acp`/Codex and Grok, selected model and authenticated status. From a temporary reading profile send real questions, stop a streaming reply, restart service, resume native session, test a known public source with native web search, inspect actual returned link. Verify permission behavior and failure states for missing CLI/sign-in. Earlier sessions confirmed live Codex web search and a real Grok 4.7 reply on CLI 1.0.112; current fixture suite does not reauthenticate or assert live network/tool availability. |
| Rich interactive surface | From a rich fixture or actual agent reply, verify paragraphs around diagrams, HTML table/details, and clickable JSX chart/control. Reopen the stored reply offline and check data, diagram, citations. Verify malformed/unfinished/oversized or unresponsive blocks fall back to source; attempt local API/network/file access in the widget and verify isolation. The current automated tests validate saved rich content and live chat paths; exhaustive widget rendering and post-mount abuse cases are release-review work. |
| Format fidelity | Open a substantial text PDF with links, image-only PDF scan (view only), multiple reflowable EPUB editions with TOCs/footnotes/styles, large page counts, several public websites with lazy and code-heavy content. Compare with a trusted viewer where layout correctness is in question. Zoom/reflow, switch modes, jump to selections, resize, reopen, and confirm retained context and notes. |
| Portability | Use a populated test profile with original, pinned, cached, simplified and received artifact bytes. Export, move original away, restore into a new profile, verify every referenced record loads offline. Confirm a changed/missing original blocks complete export. Repeat with a historical profile and new schema. Actual user data repair, when justified, starts from a verified backup and preserves stable IDs/links. |
| Headless and networking | Run CLI with Electron closed and read/annotate/send over Unix API. Launch desktop with the same data-dir and verify service reuse; quit desktop and verify CLI service stays alive. Exercise private HTTPS/tunnel path, origin/cookie mutations, token expiry and revocation of a live event stream, reconnect during streaming, and unauthorized file/path requests. A future phone UI must satisfy this same contract. |
| Accessibility and animation | Check light/dark/system appearance, full/reduced/system motion, and keyboard navigation. Verify that Backspace edits text in the composer and Escape restores focus across reading frames and menus. Review control contrast, keyboard focus, dropdown spacing and hover feedback. Confirm that the toolbar stays usable at the minimum 780 px width. Inspect text page turns frame-by-frame for intermediate smeared/stretched pages or chapter flashes. |

## Historical reading colour checks

Before consolidation, the scoped run on macOS used a built Electron application and disposable profiles. `colours.ui.e2e.mjs` dragged the tint disc, checked both samples, followed system appearance, restarted and reset. Generated XHTML reproduces a black nested heading and fixed code colours. The scenario samples computed foreground and paper pairs, checks a readable publisher colour, toggles original colours and inspects a bright monochrome illustration. The PDF scenario reads actual pixels for a tagged heading, coloured vector and raster and exercises a separate bright scan. `articles.ui.e2e.mjs` covered the archived page override and its removal plus both Reader syntax themes. The library backup and restore story in `reader.api.e2e.mjs` covered tint validation, older PATCH requests and restored preferences.

These are generated-fixture results. They establish behavior for the represented formats. Publisher CSS coverage, arbitrary chart fidelity, complex PDFs and perceived comfort across displays still need review. No live library, OCR or latency benchmark is part of this check. See [ADR 004](/decisions/004-reading-colours.md).

## Rebrand and documentation verification (23 December 2026)

- TypeScript check and production build passed on Apple silicon macOS with Node 24.24.0.
- Standalone API suite passed 8/8 using disposable profiles and fixture agents.
- Ad-hoc-signed `release/Pensive-darwin-arm64/Pensive.app` built and the packaged Electron suite passed 6/6. The commands scenario at that time checked the actual app name and visible brand.
- Documentation build validated 63 Mermaid sources in both themes, and checked local links, fragments and assets in 56 static HTML pages, at both the root and `/docs/` hosting base.

No new latency benchmark or live provider evaluation was performed during the rebrand. Signed public distribution remains planned.

## Dropdown control regression (23 December 2026)

The rendered Appearance dropdown had 2 CSS px after its native chevron in the baseline test. After applying the shared dropdown style, `buttons.ui.e2e.mjs` passed both scenarios in an Electron source build on Apple silicon macOS (Node 26.15.1). The retired screenshot checks required a visible chevron and at least 7 CSS px of trailing clearance for all three Settings dropdowns and the chat agent chooser, in both light and dark themes. The first post-change run failed an existing selection-toolbar hover assertion, then passed on rerun.

## Release updater evidence

On Apple silicon with Node 24.24.0, the packaged fixture in `test/updates.ui.e2e.mjs` installed a signed Pensive 0.1.1 bundle over 0.1.0, rejected a tampered manifest and archive, displayed signed notes, deferred through normal quit, enforced the critical dialog and relaunched with the same disposable profile. The test uses an isolated fixture bundle identifier and ephemeral key. The native universal bundle and DMG also built and passed bundle signature and architecture verification. Universal builds are historical. Current releases target Apple silicon only. Live GitHub release delivery, Gatekeeper acceptance and production update latency still require deployment validation.

### First public release · v0.1.0

[The Apple silicon release](https://github.com/Kasahs/Pensive/releases/tag/v0.1.0) came from commit `3af889e`. Local Node 24.24.0 checks passed 15 standard E2E scenarios, the separate two-version updater fixture and eight packaged UI scenarios. The eight scenarios repeat UI coverage against the packaged runtime. [Release operations](./ci-cd-plan.md) describes the local preparation and GitHub CLI publication steps.

The four draft asset digests matched the local files. The public latest manifest matched the locally signed file, and the first 1,024 bytes of the versioned update ZIP matched a ranged HTTPS read. Chrome displayed the Apple silicon download button. The browser download session disconnected, so the final check used curl to fetch the entire DMG from that button’s URL. It matched the local release byte for byte. The image mounted with an Applications shortcut. After copying to a temporary Applications directory and ejecting, the app passed strict deep codesign verification, reported arm64 and version 0.1.0, and passed the focus and search scenario in a disposable profile. This did not exercise browser quarantine, Gatekeeper approval or a live upgrade from an earlier public version.
