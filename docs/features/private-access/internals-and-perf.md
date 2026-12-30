---
title: "Headless and private access — internals and performance"
---

# Headless and private access — internals and performance

[User story](./index.md) · [Flows and states](./flows-and-states.md)

## Entities and participating C4 components

Service, Api, Pairing, devices.json, ThreadEvent, profileSocket, handle, subscribe, sendBytes; HTTP router and CLI.

## I/O boundaries

Private Unix/loopback HTTP, device JSON persist, DB/FS reads and writes, SSE/Range, ACP stdio.

## Heavy compute operations

Token hashing, request/response JSON, data projection, stream buffering.

## Frame Rate & Snappiness Impact

Unix/loopback HTTP, JSON projection, range streaming and SSE share the service event loop. Token checks are in memory; device saves are synchronous. Measure client acknowledgement, serialized bytes, range throughput and slow-subscriber cutoff separately from network and provider wait.

See the [shared performance budget](/architecture/performance-budget.md).

## Review shared boundaries and remote cost

Use the same end-to-end test against the Unix socket and authenticated loopback route where available, including rejected local-only operations. Measure extra local/proxy HTTP latency, JSON sizes and streamed byte ranges, simultaneous requests and SSE backpressure. The single event loop handles synchronous SQLite/metadata/credential operations, so large library scans or checkpoints may affect all clients. Current private access trusts possession of the paired token for the profile; there are no per-document multi-user ACLs, hosted UI or cloud access. Test expiry, revoke while streaming and invalid-origin mutations with a disposable profile.

## HTTP route catalog, limits, SSE contract and device configuration

## Routes

All paths below are relative to `/v1`. **Local** means only the Unix listener. **Both** means that a paired, authenticated remote device may also call it. The one unpaired TCP route is the device-pairing exchange. IDs are UUIDs unless otherwise noted. Consult [`src/server/api.ts`](https://github.com/Kasahs/Pensive/blob/main/src/server/api.ts) for the exact runtime schemas.

| Method and path | Access | Input / result and purpose |
| --- | --- | --- |
| `GET /health` | Both | `{ready:true,apiVersion:1,service:"reader"}`. Used by desktop startup; TCP still requires pairing. |
| `GET /library` | Both | All document records in most-recent order. No filesystem paths in the document DTO. |
| `POST /documents/file` | Local | `{path}` absolute source; validates/hash/deduplicates and returns document (201). |
| `POST /documents/article` | Both | `{url}` registers or reopens article document (201). Desktop capture is separate. |
| `POST /documents/sample` | Both | Open/create bundled sample article (201). |
| `GET /documents/:id` | Both | DocumentDetail: document, highlighted passages with notes and thread counts, ordered threads and attachments. |
| `POST /documents/:id/open` | Both | Marks recency and returns document. |
| `GET/HEAD /documents/:id/file` | Both | Authorized original/pinned file or simplified article bytes. Regenerates outdated saved Reader HTML when needed. Range supported. |
| `GET/HEAD /documents/:id/assets/:digest` | Both | Require matching document-asset association, then stream digest bytes; Range supported. |
| `PATCH /documents/:id/position` | Both | Partial `Position` JSON; merges independent keys, returns `{saved:true}`. |
| `POST /documents/:id/relink` | Local | `{path}`; verify identical kind/digest, update path/metadata. |
| `POST /documents/:id/retain` | Local | Verified copy into profile and pin source bytes. |
| `PATCH /documents/:id/title` | Local | `{title}` for a URL-backed article. |
| `GET /documents/:id/snapshot` | Both | Original article manifest with resource URLs, statuses, headers, digests. 404 before capture. |
| `PUT /documents/:id/snapshot/:digest` | Local | Raw binary body verified against digest. Stages content before manifest. |
| `PUT /documents/:id/snapshot` | Local | Complete validated ArticleSnapshot; optional `If-Match` manifest checksum protects graphics augmentation from a changed page. |
| `POST /documents/:id/reader` | Both | Derive simplified HTML from existing snapshot; return updated DocumentRecord. Requires a cached page. |
| `POST /documents/:id/highlights` | Both | Passage (anchor, quote, before, after, location); returns `{id}` (201), deduplicated by location key. Document kind checked. |
| `POST /highlights/:id/notes` | Both | `{body}`; create Note revision 1 (201). |
| `PATCH /notes/:id` | Both | `{body,revision}`; revision-guarded update, returns new Note or 409. |
| `POST /documents/:id/threads` | Both | `{agent,highlightId?}`; create Pensive thread and optional initial attachment transactionally (201). |
| `POST /threads/:id/highlights` | Both | `{highlightId}`; idempotent same-document attachment, returns `{linked:true}`; no AI request. |
| `GET /threads/:id` | Both | Ordered Turn array; overlay active in-memory turn on checkpointed records. |
| `GET /threads/:id/events` | Both | SSE initial snapshot, chunks with offsets, state/agent title and search transitions. |
| `POST /threads/:id/turns` | Both | `{question,nearby?,search?,highlightId?}`, hydrate context and save streaming turn before contacting ACP, return Turn (202). Explicit null means no highlight; omitted means initial association for older clients. One active turn per agent. |
| `POST /threads/:id/stop` | Both | Request cancellation; returns `{stopped:true}`. Final stopped/completed/failed update arrives through turn events. |
| `GET/PATCH /settings` | Local | Get or replace agent, theme, optional [paired tint](/features/settings/internals-and-perf.md#paired-appearance-and-storage), optional motion and executable overrides. Changing an active agent's executable is rejected with 409. |
| `GET /agents` | Both | Status for Codex and Grok (found, path if found, connected, needsLogin). May expose executable path to a paired device. |
| `POST /agents/:id/test`<br>`POST /agents/codex/login` | Local | Test by opening a reading session or authenticate with advertised ChatGPT method. 422 on actionable connection failure. |
| `POST /backup` | Local | `{destination}`; verified complete new backup. 409 if source missing/changed or target already exists. |
| `POST /pair` | Local / unpaired TCP (different payloads) | Local issues short-lived code. TCP accepts `{code,name,browser?}`, issues device token or secure browser cookie (201). |
| `GET /devices`<br>`DELETE /devices/:id` | Local | List device IDs/names/expiry without token, revoke device and end its SSE streams. |

## Validation and error contract

Request parsing is bounded (default JSON body 1,500,000 bytes, manifest 4 MiB, snapshot assets 12 MiB). Anchor kind is a discriminated union. Highlights permit quote length up to 120,000 characters, nearby strings up to 1,000 per side, location up to 300, CFI up to 4,096, at most 20 PDF page ranges with, per range, at most 1,500 rectangles in normalized unit space. Page numbers and offsets are finite, bounded integers. Notes and questions require nonempty trimmed text up to 20,000; prompt quote is separately capped at 16,000. The API records what was accepted and rejects invalid type/relationship instead of allowing API callers to create cross-document state.

Typical errors use `{error: string}`. 400 is invalid input, 401 invalid pairing code or device credential, 403 wrong origin or local-only action, 404 missing route/record, 409 stale writes, changed files, or competing active turns, 413 request/asset limit, 416 invalid byte range, 422 agent connection or Pensive-copy failure, 429 pairing rate limit. Other failures map to 500; the server logs method/message locally and redacts the 5xx detail from remote callers. Agent needs-login on a turn is saved in the failed turn with an actionable message for an explicit resend.

`sendBytes()` streams a single byte range (inclusive explicit/open-ended/suffix) or entire resource via Node streams, sets `Accept-Ranges`, `Content-Length`, correct 206/416 `Content-Range`, and no-store/nosniff/sandbox headers. HEAD sends the same response headers and no body. Asset authorization uses document ID plus digest; it never accepts a client-controlled filesystem path.

## SSE projection and recovery

| ThreadEvent type | Meaning |
| --- | --- |
| `snapshot {turns}` | Initial subscription state. Active in-memory turn overlays durable checkpoint so clients reconnect to the latest available reply. |
| `turn {turn}` | Accepted or final complete turn record. Insert/replace by turn ID (including status, context, citations/results/error). |
| `chunk {id,offset,text}` | Text batch at an absolute JavaScript string offset. Client replacement logic prevents duplicated text when a snapshot already includes a pending chunk. An impossible gap is ignored; the final event/snapshot reconciles it. |
| `search {active}` | Agent search/fetch tool activity flag; controls the waiting indicator. |
| `title {title}` | Generated native session title mapped to the Pensive thread; client refreshes the document projection. |

Every SSE connection immediately receives a snapshot, subscribes to its thread's EventEmitter and receives ordered live JSON events. There is a 15-second heartbeat (also checks paired device expiry) and a 1.5 MB buffered-write cutoff: slow clients disconnect and reconnect. This is snapshot-based reconciliation, rather than a durable event log with Last-Event-ID replay. `SidePanel` subscribes to its selected thread; switching threads closes the old stream. It requests a turn snapshot on a stream error while EventSource handles reconnect. Hiding the companion does not cancel the active server turn.

## Device pairing and private connectivity

`Pairing.codes` is an in-memory map of SHA-256 digests with 3-minute expiry. The service issues 24 random bytes encoded base64url (32 chars), permits up to 20 outstanding codes and 16 pairing attempts per minute per service window. Successful use generates a 32-byte base64url token (43 chars) and random device UUID. Devices live 90 days; only their token digest, ID, name and expiry are persisted to `devices.json` by write/flush/rename. Persistence failure rolls the map back and does not consume the code. Expired codes/devices are rejected. Revocation ends tracked streams and subsequent HTTP access fails.

Native remote clients use `Authorization: Bearer <token>`. Browser exchange can request `browser:true` only from the configured HTTPS `--origin`, receiving a `__Host-reader` cookie with Secure, HttpOnly, SameSite Strict, Path=/ and 90-day max age. Unexpected Origin is rejected. Cookie-based mutations require the configured origin. The CLI accepts only an HTTPS origin with no path, query, user info or fragment. The service itself listens in HTTP on loopback; use a private transport rather than exposing a public listener. Pairing grants library-wide access to the service, not per-document sharing.

The original deployment design recommends [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) as private HTTPS over a tailnet, with access control and Pensive pairing. An SSH local-forward tunnel (for example `ssh -L 8842:127.0.0.1:8842 user@mac`) is a manual alternative with the same Pensive authentication. Neither creates a mobile UI or hosts a public service. The Mac must be awake and the service and agents available. Agents execute locally on that Mac, not on the phone.
