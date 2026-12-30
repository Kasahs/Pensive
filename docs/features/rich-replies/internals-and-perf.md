---
title: "Rich replies — internals and performance"
---

# Rich replies — internals and performance

[User story](./index.md) · [Flows and states](./flows-and-states.md)

## Entities and participating C4 components

Turn.reply, Source, AgentResult, RichReply, compile worker, widget runner, widgetIsolated; Desktop host and sandboxed frame.

## I/O boundaries

Lazy local chunks, asset ranges, tokened postMessage and native process verification IPC.

## Heavy compute operations

Markdown/Mermaid layout, sanitize, worker JSX transform, separate-frame evaluation and paint.

## Frame Rate & Snappiness Impact

Mermaid layout and Markdown parsing use renderer CPU. JSX compilation is off-thread and evaluation in an opaque separate process. Near-viewport mounting, fence caps and batched stream updates reduce work. Measure per-chunk frame time and widget memory; no hard post-mount CPU quota.

See the [shared performance budget](/architecture/performance-budget.md).

## Review CPU and isolation

Long streamed replies may rescan fences and rerender rich blocks often. Measure UI time per chunk as reply grows, Mermaid graph render time, worker compile and iframe mount time, number of active widgets and memory over a long chat. Check malformed, oversized, incomplete markup and failed process verification. The limit on source size is not a production sandbox CPU/time quota for arbitrary evaluated code; an infinite-loop widget could still consume a separate renderer's CPU. Use actual fixture responses and verify the fallback remains readable and no unexpected network or desktop API access occurs.

## Rendering libraries and exact isolation contract

The companion is intentionally a reading/learning surface, capable of rendering normal prose, diagrams, formatted tables, interactive React charts and source links in a single reply. Its base patterns are Vercel AI Elements written as editable local React components, with `use-stick-to-bottom` for transcript scrolling. Pensive uses the local ACP service rather than an AI SDK provider API directly in the frontend.

## JSX preview handshake

Compilation is performed inside `compile.ts` by Sucrase with JSX/classic imports transforms in a Web Worker; only compilation occurs in the host. A lazy IntersectionObserver (250 px margin) starts work when the widget is nearby. The host creates a sandboxed iframe at the dedicated local widget origin `https://reader-widgets.invalid/widget.html#<UUID>` with `allow-scripts` and no same-origin capability. It validates message source, opaque origin and token. `window.desktop.widgetIsolated()` asks the main process to confirm that exact frame is in a process different from the main renderer. Code and initial theme are sent only after both compilation and verified isolation finish.

The widget runtime checks parent origin and token and evaluates the compiled component inside that renderer with a React-only require function and exports object. It expects one default function/component and embedded data. The CSP restricts scripts, assets, network, forms and frames to the local widget resources and permits unsafe-eval only inside this renderer. The runtime disables WebRTC and WebTransport entry points before evaluating JSX. State such as a toggled chart legend exists inside that frame. ResizeObserver posts height, clamped between 45 and 620 px in the host. Mount errors, uncompiled blocks, isolation failure and the 6.5-second initial render timeout fall back to readable source. There is no guaranteed CPU/memory execution quota for a component that mounts successfully; that boundary is an important review topic for adversarial content.
