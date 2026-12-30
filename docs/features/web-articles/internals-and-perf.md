---
title: "Offline web articles — internals and performance"
---

# Offline web articles — internals and performance

[User story](./index.md) · [Flows and states](./flows-and-states.md)

## Entities and participating C4 components

ArticleSnapshot, DocumentRecord, ArticleResource, reader_format, WebArticle, createArticleBrowsers, prepareReaderCopy; Article browser and Extraction worker.

## I/O boundaries

Publisher GET during capture; body uploads, SHA blobs and guarded manifest SQL write; local scoped replay ranges.

## Heavy compute operations

Chromium capture/layout/rasterize; bounded jsdom/Readability worker, highlighting and sanitized DOM parse.

## Frame Rate & Snappiness Impact

Capture/graphics use isolated Chromium, parsing and sanitization use bounded Node worker. Replay asset I/O and DB checks can contend with streams. Keep preparation asynchronous, cap response/graphics sizes, and profile DOM reconstruction and highlight scans separately.

See the [shared performance budget](/architecture/performance-budget.md).

## C4 level 3 · Component diagram — Desktop host container (article and native surfaces) {#view-host-components}

**Key** Dashed frame scopes the Electron host. Green denotes host components, blue Pensive containers, grey external systems. Labeled arrows give direction and mechanism; CDP = Chrome DevTools Protocol, IPC = inter-process communication.

```mermaid
flowchart LR
  UI["Desktop UI<br/>[Container: React renderer]<br/>Requests file/dialog/capture/action and service data"]
  Guest["Article guest<br/>[Container: Chromium webview]<br/>Consumes saved original page"]
  subgraph Host["Desktop host [Container boundary: Electron main, TypeScript]"]
    Native["Native window actions<br/>[Component: main.ts, preload IPC]<br/>Trusted picker, controls and links"]
    Bridge["App protocol bridge<br/>[Component: main.ts, reader:// HTTP]<br/>Local assets and service forwarding"]
    Boot["Service bootstrap<br/>[Component: main.ts ensureService, utilityProcess]<br/>Canonical profile, health-check reuse or launch bundled service"]
    Browsers["Article browser manager<br/>[Component: articles.ts, Electron sessions]<br/>Isolated capture and replay"]
    Capture["Article capture<br/>[Component: article-capture.ts, CDP]<br/>Record and hash actual GET responses"]
    Graphics["Graphics preparation<br/>[Component: article-media.ts, DOM/CDP]<br/>Lazy images and offline diagram rasterization"]
    Replay["Archive resolver<br/>[Component: articles.ts, protocols]<br/>Map URL to local response"]
    Iso["Widget isolation check<br/>[Component: main.ts, frame PID check]<br/>Verify expected token/frame and separate renderer"]
  end
  Service["Library service<br/>[Container: Node.js HTTP]<br/>Domain API and saved bytes"]
  Publisher["Publisher sites<br/>[External Software System]<br/>Serve original HTML/assets"]
  Browser["System browser<br/>[External Software System]<br/>Opens clicked external links"]
  UI -->|"Native trusted preload IPC"| Native
  UI -->|"Fetch/EventSource reader://app/v1"| Bridge
  UI -->|"Start/cache/prepare IPC with document ID"| Browsers
  UI -->|"Check widget frame token/PID via IPC"| Iso
  Native -->|"Opens safe external link via OS"| Browser
  Bridge -->|"Resolve existing service / launch once"| Boot
  Boot -->|"Health HTTP or utility process start"| Service
  Bridge -->|"Unix HTTP /v1, Range/SSE"| Service
  Browsers -->|"Load original on first open or Reload"| Capture
  Browsers -->|"Prepare saved Reader graphics if needed"| Graphics
  Browsers -->|"Select current snapshot replay map"| Replay
  Capture -->|"HTTP(S) via hidden online Chromium"| Publisher
  Capture -->|"PUT bodies/manifest via local HTTP"| Service
  Guest -->|"GET/HEAD saved URLs via offline protocol"| Replay
  Graphics -->|"Uses same documented offline assets"| Replay
  Graphics -->|"PUT assets/manifest, POST reader"| Service
  Replay -->|"GET scoped assets via Unix HTTP"| Service
  style Host fill:#f7fafc,stroke:#62819a,stroke-dasharray:5 4
  class Native,Bridge,Boot,Browsers,Capture,Graphics,Replay,Iso component
  class UI,Guest,Service container
  class Publisher,Browser external
  classDef person fill:#214f77,stroke:#123a5d,color:#fff
  classDef system fill:#2b6695,stroke:#1c4b73,color:#fff
  classDef external fill:#edf0f3,stroke:#687989,color:#263747
  classDef container fill:#dcecf9,stroke:#507ca2,color:#183852
  classDef component fill:#e2f1ee,stroke:#567e75,color:#1c3e35
  classDef data fill:#f8ecd5,stroke:#a5843e,color:#493a16
  classDef infra fill:#eef0f2,stroke:#768491,color:#344450
```

Capture is naturally the largest network path in Pensive itself. CDP records recognized HTTP(S) GET responses with valid body/status, selected headers and redirects, plus bounded rendered DOM when available. The desktop caches in-memory Buffers by digest before sending them to the service, six concurrent body uploads at a time. The service calculates the supplied digest again, `storeBuffer` hashes again and writes+syncs. Manifest validation performs metadata checks for each distinct file. This deliberate publication ordering allows offline replay to see a complete snapshot. It costs memory, repeated hashes, local IPC and disk writes. Measure network wait, decode/hash time, unique body count, read/write bytes and manifest commit separately. An incomplete resource may render blank offline, even if the main page succeeded.

## Review the expensive and fragile boundaries

**Capture** is a network + browser + memory + FS pipeline. Record unique bodies, duplicate bytes overwritten, time waiting for publisher vs DOM-ready/lazy-decoding, per-body CPU and fsync, and total archive size. The 64 MiB logical archive limit is not an upper bound on Chromium memory. **Replay** may make many concurrent local asset reads; measure query count/latency and byte throughput from actual offline loads. **Pensive preparation** adds a serialized graphics queue and may rasterize many graphics; worker startup, full DOM clones, Readability and syntax highlighting have CPU/heap costs. Measure worker deadline/heap failures and render-time updates on long, image-heavy or code-heavy articles. The desktop graphics queue serializes preparation because it has one replay mapping. Direct /reader API calls can still duplicate compute on the same snapshot, while the SQL snapshot guard rejects publishing outdated output. Check stale-cache races and ensure earlier data remains available after failed uploads. Each article fixture should exercise general publisher patterns, not special-case one site.

## Capture formats, exact limits, extractor and article locator contract

The state diagram is a conceptual combination of durable flags and transient UI work, not a persisted status enum. `documents.article_snapshot`, `reader_format`, the content digest and `pinned` generate `offlineCopy`, `readerCopy` and `readerGraphics` in the API. `WebArticle` tracks `readerMode`, revision, work (`cache` or `reader`) and failure locally. Position stores `articleMode`, `webOffset` and `offset`. Older stored `online`/`offline` values open in the web view; new writes use `web` or `reader`.

## Reader mode and preserving illustrations

Graphics preparation is serialized through a Pensive-mode queue because the graphics replay session has one selected archive mapping. The hidden page replays cached resources, resolves responsive and lazy image URLs, identifies actual SVG/canvas and styled chart elements, and captures their rendered bounds as PNG images. A synthetic `https://reader-graphics.invalid/<digest>.png` identifier points to each stored image in the manifest. The copied DOM replaces graphics at their original positions and keeps figures and captions. Where no rendered graphic replacement is required the existing rendered DOM is reused. The graphics manifest write uses an `If-Match` SHA-256 of the observed snapshot to reject an intervening refresh.

On the service side, `prepareReaderCopy()` reads that prepared or cached HTML. `web.ts` runs `article-worker.ts` in a worker with a 192 MB old-generation limit and 10-second timeout. The inert jsdom document does not execute page scripts or fetch subresources. The worker normalizes common syntax-highlighter markup before Readability, removes shared clutter selectors, converts safe self-contained SVG to local image sources where needed, and preserves source block order. It protects code and figures that Readability might otherwise rewrite or discard, restoring them against adjacent retained article blocks. Links are rewritten to public HTTP(S), then the output is sanitized to a tag/attribute allowlist. Service code resolves candidate URLs from archived resources (including captured redirects and embedded data images), writes local `data-reader-asset` references, and publishes the derived HTML blob only if the original snapshot still matches.

`ArticleView.tsx` sanitizes the derived HTML again before DOM insertion and maps image digests to `/v1/documents/:id/assets/:digest`. Missing artwork shows an explicit placeholder. Simplified figures preserve the original sequence and explanatory captions where capture/extraction can resolve them. Inline highlighting of publisher code uses semantic language hints, known wrapper formats (Enlighter, Prism, Rouge, Pygments, Highlight.js and others), line/gutter removal and exact source reconstruction. Highlight.js applies the supplied language or bounded auto-detection. Output is verified against the original code text so formatting cannot silently change code. Pensive owns both themes. The [shared semantic stylesheet](https://github.com/Kasahs/Pensive/blob/main/src/ui/theme/documents.ts) maps the sanitized HTML and Highlight.js classes to the same ink, code and image roles used for EPUB. A dark view can dim white monochrome figures after a small, local pixel sample. Reader mode keeps saved offset and quote anchors because theme changes leave its text and structure intact.

The cached publisher view keeps its own styles until the reader selects **Theme web page**. The [web adapter](https://github.com/Kasahs/Pensive/blob/main/src/ui/theme/web.ts) adds generated CSS to that isolated guest and removes the previous sheet on reversal, mode switch or palette change. This costs style recalculation in the guest. Publisher specificity, gradients, embedded frames, shadow roots and interactive graphics limit paint control. Reader mode gives more predictable results. There is no extra network capture, manifest revision, asset write or new guest permission. See [the colour decision](/decisions/004-reading-colours.md).

| Limit or guard | Current implementation |
| --- | --- |
| Web archive | 64 MiB aggregate saved response bodies, up to 768 URL resources, up to 12 MiB each. Rendered and prepared HTML are each limited to 6 MiB. Response headers are allowlisted and length-bounded. The root HTML must be saved successfully before publish. |
| Capture timing | Navigation has an initial 20-second deadline, a bounded additional load grace, lazy image decode waits (up to 5 seconds), and a brief drain of CDP body reads. It does not continuously record the publisher. |
| Reader graphics | Up to 32 MiB total captured graphics, each within the 12 MiB resource limit, capped screenshot scale around 4 million pixels. Archive replay is the source, so preparing a copy does not refetch the publisher. |
| Extractor | Rendered/prepared HTML bound to 6 MiB (captured root may be up to the 12 MiB resource limit), 45,000 element limit for Readability, 10-second worker timeout, 192 MB memory limit. Reject an unreadable extracted body under 100 characters. |
| Derived version | `articleReaderVersion = 1` tracks graphics manifest format and `articleReaderFormatVersion = 1` tracks simplified HTML. Existing derived HTML with an outdated version is regenerated from local cache; snapshots and annotations are not recopied from the live web. |

## Article anchors and operational limits

Both web and simplified views use body text offsets plus the exact quote and nearby text. The two surfaces have different DOM structure. Reattachment first checks the offsets/quote, then uses exact text and contextual matching. The simplified view also handles normalized whitespace and publisher code-line wrapper differences. Ambiguous or missing matches surface an annotation location notice; notes and chat history are preserved. This approach enables offline reformats and later reloads without assuming identical DOM offsets across versions.

Original web replay is deliberately an offline archive, not a general live browser session. Login-dependent sites, server-mediated interactions, POST/WebSocket actions and resources that arrive outside capture bounds may not work. Interactive charts in the simplified view are static graphics where captured. The original web view may still run saved interactive scripts locally. The headless API can register article URLs and read or derive saved snapshots; fetching a new publisher page currently needs the desktop Chromium capture path.
