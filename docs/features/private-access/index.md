---
title: "Headless and private access"
---

# Headless and private access

## User story

As a reader, I want the same library and agent service available with the app closed, so that paired clients can use it privately.

## Acceptance criteria and supported cases

- Start CLI with app closed; desktop reuses the same profile service.
- Unpaired requests rejected, remote local-only actions denied, assets scoped by document.
- Pair once with expiry; revoke access and live SSE; reconnect retrieves latest snapshot.

The owner wants to keep a Mac-hosted library and installed agents available without the desktop app, use local administrative commands, or allow a paired future phone client to access the same library privately.

Pensive's CLI is deliberately independent of Electron. It exposes the exact same `startService()`, socket, SQLite profile and API contracts that the desktop uses. A separate service process means a future lightweight client need not embed Chromium, copy the database or reimplement annotations/agent logic. It also makes end-to-end API and migration tests possible through the real executable. Today the remote HTTP contract exists; a native or web phone UI and fresh web capture in a headless-only service remain future work. Desktop Chromium is still required for capturing original publisher pages and preparing desktop graphics.

| Case / user intent | Behavior | I/O and design tradeoff |
| --- | --- | --- |
| Run `pensive serve` with app closed | Start Node service with canonical profile, same private socket and profile lock. Optional loopback port and HTTPS origin. Electron later health-checks and reuses. | Profile/schema/credential reads, lock and socket creation. No desktop rendering/capture process. App closing does not stop independent service. |
| Use CLI backup / pair / devices / revoke | CLI performs single local HTTP request through private socket; service handles authorization/state. Restore works on a new directory without service. | No CLI parallel SQLite writer for running profile. CLI restore copies and modifies staged backup separately. For backup service must already run. |
| Paired remote requests | TCP listener only when explicitly created and only `127.0.0.1`. Tailscale Serve or SSH provides private transport. Origin restrictions plus token hash comparison in memory. Browser cookie writes require exact configured HTTPS origin. | Network and proxy hop plus same DB/FS/ACP work as local client. Every asset request must be document-scoped. User can read existing files/passages/chats and perform allowed domain operations, but local-only import/relink/retain/config/backup/snapshot mutation prohibited. |
| Register article remotely | Allowed metadata registration for public URL. Remote can read existing archives and derive from saved HTML if present. New Chromium capture and graphics replay require desktop. | No automatic public network fetch from standalone server; initial remote article row can lack offline snapshot. No remote UI currently shipped. |
| Pairing and expiry | Single-use 3 min code, max 20 active codes, 16 attempts per minute global window; devices expire after 90 days. Credentials stored at rest as hashes in private JSON. | Random and SHA CPU small, synchronous JSON write/flush/rename on pair/revoke (service event loop). Origin checking and in-memory credential list per request. Session credential file is not SQLite backup data. |
| Revocation / network loss / slow stream | Revocation removes credentials and ends tracked SSE. Heartbeat at 15 s checks expiry; slow queued response >1.5 MB destroyed. Reconnect gets current snapshot. | No per-token database read for device check, but whole turn snapshot on reconnect. SSE clients disconnected from stream do not cancel active model turn. |


## Implementation trace

Service, Api, Pairing, devices.json, ThreadEvent, profileSocket, handle, subscribe, sendBytes; HTTP router and CLI.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — `reader.api.e2e.mjs` checks single-use pairing, restricted settings and rejection of a revoked token before and after restart. See [the evaluation record](/operations/evaluation.md) for results and gaps.
