---
title: "AI conversations"
---

# AI conversations

## User story

As a reader, I want to send a previewed passage, stop a streamed reply and continue later, so that I can learn without losing conversation history.

## Acceptance criteria and supported cases

- Pending context is previewed, submitted only on Send, and cleared after acceptance.
- Persist turn before provider request, stream text, keep stopped/failed partial replies and offline transcript.
- Same-host session load or fresh bounded history; reject concurrent turns per agent and tool permissions.

The reader opens Chats, chooses a conversation or drafts a new one, attaches a passage if useful, sends a question to Codex or Grok Build, follows the streamed answer, stops it if necessary, and resumes the same conversation after reopening.

Pensive uses ACP v1 to communicate with the locally installed CLI over stdin/stdout. The reader gets its own agent identity, existing sign-in, configured model and native web tools. Pensive avoids maintaining separate provider integrations, authentication or model request APIs. Its service owns the durable transcript, session mapping and streaming lifecycle; the UI is a subscriber. This allows an answer to continue as the reader switches views and makes chats portable even when the native session cannot be loaded.

## Why context is deliberately per turn

Reading-assistant questions usually concern a particular passage. The user previews that specific quote, with up to 1,000 nearby characters on each side by default, and can omit nearby text. The service reads the saved passage from the same-document link and rejects a prompt attachment with a quote longer than 16,000 characters. Native sessions keep conversational memory, but repeated follow-ups should not silently resend an old passage. The UI sends `highlightId: null` when none is pending. The stored Turn contains the content actually sent and `context.highlightId`, so it is understandable offline. If no passage is attached, the prompt has the document title and question; Pensive does not send the whole file, local path or all notes. On a fresh native session the last six prior question/reply pairs (at most the final 12,000 characters) provide bounded fallback history.

| Reader/action case | Implementation and outcome | I/O and tradeoff |
| --- | --- | --- |
| New chat without passage / attached passage | Create thread only on first Send. Attached highlight link already saved for existing chat; new thread and initial link created transactionally. Validate note/passage IDs belong to thread. | DB reads and insert thread then separately write turn. If turn acceptance fails after successful thread create, an empty thread can remain; draft stays for retry. No agent work on draft creation. |
| Same-agent second request / both providers | One active turn per agent across threads protects a connection/native tool session. A busy agent returns 409; Codex and Grok can run independently. | Service memory check, prevents conflicting per-agent prompts. Not global across hosts. Thread UI busy state and service guard both needed. |
| Agent missing / initial sign-in | Find configured executable or PATH candidates, spawn with filtered environment, initialize protocol v1. Auth failures recorded in memory and shown with settings/sign-in guidance. | Synchronous DB settings read and FS access/directory scan, then process spawn and ACP/provider I/O. Test connection creates a native session but does not send a question. |
| Same session still live / service restarted | Match stored hostname and session ID. Reuse cached active session or load if capability. Failed/unavailable load falls back to new reading session. | Live reuse avoids initialize/load. Cold recovery may load agent-owned history from disk via CLI; Pensive reads ALL saved turns before taking six for bounded fallback. No auto-repeat of old question. |
| Web toggle / native search | Web adds explicit instruction, native model configuration still controls tool availability. Tool search/fetch statuses update UI; provisional sources collected and final Markdown links parsed. | Provider network/tools outside Pensive local API; source JSON traversal bounded. Opening source links goes to system browser only on user action. |
| Stream updates / close drawer or switch thread | Server accumulates text and emits offset chunks (~45 ms), checkpoints (~450 ms). UI snapshots reconcile offsets; component closes EventSource on thread switch/unmount. | SSE transport local/paired. Closing UI does not cancel turn. Only selected thread subscribed; hidden pane retains subscription while mounted. Reconnect reads all turns; no separate event journal. |
| Stop while connecting or streaming | Flag stopped; if already prompting notify ACP cancel, kill process if slow/error. Stop before connection ready prevents prompt after connection; await connection handling. | Process and protocol work, persists partial response on finalization. One timeout per turn, prompt limit 600 s. Existing session may be reused next turn or require reload. |
| Service shutdown or save error | Orderly shutdown stops agents and waits for final checkpoint; desktop can force kill after 2.5 s. Recovery on next start marks streaming rows failed. | SQLite WAL/JSON checkpoint enables partial history. If final write fails, terminal error shown in memory; durable row may be stale. Uncheckpointed chunks can be lost at crash. |
| Reopen saved reply and media | Read saved transcript and attachment metadata. Local blob bytes only fetched when displayed. Native CLI need not be installed for transcript. | DB read and parse complete turn JSON on snapshot, lazy rendering/asset I/O. On reconnect UI overlays active in-memory turn to avoid stale checkpoint. |


## Implementation trace

Thread, Turn, Turn.context, Agents, ActiveTurn, startTurn, readingSession, turnSnapshot, cancelTurn; Chat turn manager and ACP manager.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — reader.api.e2e.mjs; chat.ui.e2e.mjs. See [the evaluation record](/operations/evaluation.md) for results and gaps.
