---
title: "Installation and local operations"
---

# Installation and local operations

Public downloads are provided by the [Pensive website](https://kasahs.github.io/Pensive/) and [GitHub Releases](https://github.com/Kasahs/Pensive/releases) after the first tag completes.

1. Download the Apple silicon DMG for macOS 13 or later. In About This Mac, look for an Apple M-series chip. Intel Macs are unsupported.
2. Open the DMG and drag Pensive into Applications. Eject the DMG.
3. Open Pensive. For ad-hoc-signed releases, macOS may require explicit approval in System Settings → Privacy & Security.
4. Release packages check for signed updates automatically. Review the changelog and choose Update & Relaunch when ready.

The local development package has updates disabled. See the [release plan](/operations/ci-cd-plan.md).

See [building from source](./building-from-source.md).

## Connect the real agents

| Agent | Setup and verification |
| --- | --- |
| Codex | Install `npm install -g @agentclientprotocol/codex-acp`. Settings → Local agents → Codex → Test connection. If the adapter advertises ChatGPT browser authentication and needs login, use Sign in. A missing login may also require `codex login`. The adapter launches Codex App Server. |
| Grok Build | Install Grok Build from its supported distribution. Run `grok login` on the Mac. Settings → Local agents → Grok Build → Test connection. Pensive launches `grok ... agent --no-leader stdio` with the read-only flags explained in [ACP connections](/features/agent-conversations/index.md). |

Choose executable lets the user select an alternative absolute binary path. Pensive discovers the executable on the service host, including common npm, nvm, Volta, Homebrew and Grok directories. The agent's own authentication and model availability apply. App Settings do not collect or store provider keys themselves. See the [Codex ACP adapter](https://github.com/agentclientprotocol/codex-acp) and [Grok Build ACP documentation](https://docs.grok.com/build/cli/headless-scripting#acp) for the provider-specific setup.

## Headless invocation

```text
# Standalone service, same profile as the desktop if desired
npm run serve

# Explicit profile and authenticated loopback HTTP endpoint
node dist/node/server/cli.js serve --data-dir "/path/to/profile" --listen 8842

# Private HTTPS origin for a browser client, via your own reverse proxy
node dist/node/server/cli.js serve --data-dir "/path/to/profile" --listen 8842 --origin https://reader.example.net

# Pairing and device operations against the running service
node dist/node/server/cli.js pair --data-dir "/path/to/profile"
node dist/node/server/cli.js devices --data-dir "/path/to/profile"
node dist/node/server/cli.js revoke DEVICE_ID --data-dir "/path/to/profile"
```

The executable name `pensive` is also declared (the former `reader` alias remains supported) in `package.json`'s `bin` field. CLI output reports the private Unix socket and optional listening port. With `--listen 0`, the OS chooses the port. The TCP listener is restricted to `127.0.0.1` and requires device authentication. A standalone service survives closing the desktop. Electron starts a bundled utility process only when it cannot reuse a running service for the same profile.

## Backup and moving a library to another Mac

```text
# Export from a running service (destination must not exist)
node dist/node/server/cli.js backup "/path/to/Pensive.reader-backup" --data-dir "/path/to/profile"

# Restore into a fresh directory (no service required)
node dist/node/server/cli.js restore "/path/to/Pensive.reader-backup" --data-dir "/path/to/restored-profile"

npm start -- --data-dir "/path/to/restored-profile"
```

Alternatively, use Export backup in Library or Document actions. The backup includes verified bytes for referenced originals and saved content. Relink an exact moved book first if export reports an unavailable source. Restore pins backed-up files, clears agent session IDs and hosts, and carries the Pensive transcript and non-secret settings forward. Recheck any absolute executable override on the new Mac. Re-authenticate agents and pair devices there. For the data format, see [storage](/features/backup-and-storage/index.md).
