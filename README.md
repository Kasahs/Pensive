# Reader

Reader is a local-first macOS app for PDFs, EPUBs, and saved web articles. The reading companion keeps notes and agent conversations beside the selected passage. It supports inline Mermaid, sanitized HTML, and small isolated React components.

Open [PROJECT.html](PROJECT.html) for the living project anatomy. It follows reader stories from the UI through storage, rendering and ACP. C4 architecture and dynamic views show the runtime boundaries, while detailed flow diagrams mark database and filesystem I/O, compute work and failure paths. It includes design rationale, end-to-end evaluation, the as-built specification and build guide, and works offline as a single HTML file. [AGENTS.md](AGENTS.md) records the repository's implementation and maintenance instructions. The [Reader v1 specification](https://chatgpt.com/space/page_c371db3db9988191b9bb9ff373b98eef) is the product-level spec.

## Run the desktop app

Use Node.js 24.2 or later on Apple silicon macOS.

```sh
npm ci
npm run build
npm start
```

`npm run package:mac` builds `release/Reader-darwin-arm64/Reader.app` for local use. Open a PDF or EPUB with ⌘O or drag a file onto Reader. Open an article link with ⇧⌘O. The library includes a sample article you can open to try highlighting.

Use ⌘P to search your library and ⇧⌘P to open the command palette. In the reader, ⇧⌘F toggles focus mode, ⇧⌘T toggles the header, and ⇧⌘[ or ⇧⌘] toggles the contents or reading companion. Open highlights with ⇧⌘H and chats with ⇧⌘C. Press Backspace or ⌘[ to return to the library and ⌘] to resume the last document.

The reader and saved history work offline. Reader caches web articles on first open. For web articles, the top-right Reader mode button switches to simplified formatting, and Reload fetches a new copy. Codex and Grok Build run locally and can send your prompt and the previewed passage to their model provider.

In **Settings → Animations**, choose **Full motion** to enable Reader's transitions and smooth navigation regardless of macOS Reduce Motion, or choose **System** to follow the Mac's preference.

## Connect the agents

- Install `@agentclientprotocol/codex-acp` with `npm install -g @agentclientprotocol/codex-acp`. Reader looks for `codex-acp`, which starts the Codex App Server. Open **Settings** to test the connection and sign in when prompted. [Codex ACP adapter](https://github.com/agentclientprotocol/codex-acp)
- Install the Grok Build CLI and run `grok login` on the Mac. Reader connects over ACP with Grok's read-only sandbox and denies tool permission requests. If the CLI offers an Ask session mode, Reader selects it. [Grok Build ACP](https://docs.grok.com/build/cli/headless-scripting#acp)

Use **Choose executable** in Settings for an agent outside the usual CLI locations.

## Run headless

The desktop and `reader serve` use the same service, profile, and `/v1` API. The service binds to a per-user Unix socket by default. Use a separate `--data-dir` to try it with a fresh profile.

For a development profile inside the checkout, use `.reader-data/` (ignored by Git). Keep personal books, exported libraries, provider credentials, and generated build outputs out of repository history.

```sh
npm run serve
node dist/node/server/cli.js serve --data-dir /absolute/path/to/profile --listen 8842
node dist/node/server/cli.js pair --data-dir /absolute/path/to/profile
```

The optional TCP listener binds to `127.0.0.1`. Pair through `POST /v1/pair` with the issued `code` and a device `name`, then use the returned bearer token in the `Authorization` header. Browser clients use the configured private `--origin` and can request a secure cookie with `browser: true`. The recommended phone transport is Tailscale Serve over a restricted tailnet. SSH local forwarding can reach the same loopback port. Both require Reader pairing. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) · [OpenSSH forwarding](https://man.openbsd.org/ssh#L)

The API offers library and document snapshots, byte-range reads, annotation commands, and SSE conversation updates. The desktop owns native file picking and captures web pages in Chromium. The Node service stores the cache and annotations, prepares Reader mode from the saved page, and manages ACP sessions.

## Back up and restore

**Export backup** in the library copies a consistent SQLite snapshot and referenced content into a portable folder. Reader checks the bytes of original books when exporting. Use **Relink** for a moved source or **Keep a library copy** to retain its bytes in Reader.

```sh
node dist/node/server/cli.js backup /absolute/path/to/Library.reader-backup
node dist/node/server/cli.js restore /absolute/path/to/Library.reader-backup --data-dir /absolute/path/to/new-profile
```

Start the desktop with `npm start -- --data-dir /absolute/path/to/new-profile` to open a restored development profile. Agent credentials and remote device enrolments stay on their host. A phone frontend and cloud replication can build on the API and portable records described in the specification.

## Verify

```sh
npm run check
npm run build
npm test
```

All tests exercise actual end-to-end workflows through the built standalone service or Electron application. Run `npm run test:api` or `npm run test:ui` for a smaller suite. Set `READER_APP` to the absolute path of a packaged app to test that build. Rebuild before running tests.

Update the relevant user story in `PROJECT.html` alongside behavior or design changes, including the reason for the design, I/O and compute paths, handled cases, end-to-end coverage and evaluation record. After editing Mermaid sources in the document, run `npm run docs:diagrams` to regenerate its embedded diagrams.
