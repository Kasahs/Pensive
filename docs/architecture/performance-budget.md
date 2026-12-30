---
title: "Performance budget"
---

# Performance budget

## Performance targets and measurement

The original design target was an interactive window within 2 seconds on a cold Apple silicon launch and 95th-percentile local UI feedback under 100 ms for opening the drawer, showing selection controls and acknowledging a note edit. These are targets, not a continuous CI benchmark. An initial development session measured a library of 91 documents: cold startup 2.54 s, repeat 0.86 s, drawer/selection feedback roughly 34–35 ms p95. That run predates later reader and companion changes; the cold result was above the stated 2-second goal. This revision's end-to-end run verifies function, not new latency figures.

1. Use a packaged or development build identified by commit, machine/OS, Electron/Node versions, motion/theme preference, profile size, agent/service state. Populate a reproducible library, substantial PDF/EPUB, cached article and a long saved chat. Report cold startup separately from warm startup with an independent service already running.
2. Measure startup from process launch to the Library ready with controls and document list interactive. Measure local input-to-response from pointer/keyboard action to updated visible state on the next committed paint, rather than the end of an intentionally 300 ms animation. Await animation settle separately to evaluate smoothness.
3. Collect repeated samples (for example at least 30 interactions per action), record median and p95 and any error case. Use the actual Electron page and monotonic clock/paint checks. For notes, measure local API acceptance and visible updated body. For chapter jumps, measure acknowledgement plus correct settled reading location; for page turns, verify sharp paints and no transient wrong section.
4. Run with large document rendering and import/export activity underway. Observe UI responsiveness, PDF canvas/text-layer counts, memory, EPUB reflow, stream checkpoints, and startup laziness. Measure provider response time separately from local UI feedback; live model and web tool latency is provider-dependent.
5. Regressions should be reproduced with end-to-end sequences and recorded evidence. Keep expensive format/rendering work with PDF.js/epub.js/Streamdown and article workers, batch stream writes/chunks, and avoid blocking main UI with file hashing, extraction or backup.

## Frame budget and execution ownership

| Refresh rate | Budget per frame | Implication |
| --- | --- | --- |
| 60 Hz | 16.67 ms | Input, JavaScript, style/layout, paint and compositing share this budget. |
| 120 Hz | 8.33 ms | Keep critical input handlers and synchronous work especially small. |

These budgets are theoretical display intervals, not measured Pensive frame rates. Existing interaction targets are approximately 2 s cold interactive launch and p95 under 100 ms local acknowledgement. Transition duration, first usable page and provider latency are separate metrics.

- UI renderer owns input, DOM selection, layout and paint. PDF.js worker parses PDF bytes; EPUB archive parsing/reflow and article DOM range scans can compete with paint.
- Electron main handles IPC, captures and replay. Chromium guests/graphics windows isolate publisher work. Do not add synchronous full-file reads to input handlers.
- Service owns synchronous SQLite and some filesystem metadata, plus streaming hashes, range/copy I/O, ACP and SSE. A long service event-loop task can affect all callers.
- Reader extraction and JSX compilation run in workers. Widgets execute in an opaque, separate renderer. Distinguish worker computation from IPC serialization and transfer.
- Collect traces with Chromium Performance and monotonic input-to-next-paint measurements, frame timing/long tasks, memory, service loop delay, SQL/FS counters and network wait. Compare repeatable fixture size and cold/warm conditions.

Each feature's internals page contains its own Frame Rate & Snappiness Impact analysis, with risks and existing mitigations.
