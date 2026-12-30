# Update flows and states

## UP-2 and UP-3 · Signed background update and explicit installation

```mermaid
sequenceDiagram
  actor Reader
  participant UI as React / UpdateDialog
  participant Host as Electron / updates.ts
  participant Release as GitHub Releases
  participant Cache as Profile update cache
  participant Installer as Sparkle helper
  participant App as Pensive bundle / service
  Host->>Release: HTTPS GET latest update.json
  Release-->>Host: Signed payload + Ed25519 signature
  Host->>Host: CPU verify signature and validate versions
  Host->>Cache: FS atomically persist signed metadata
  Host->>Release: HTTPS GET architecture-specific ZIP
  loop Stream chunks
    Release-->>Host: ZIP bytes
    Host->>Host: CPU incremental SHA-256
    Host->>Cache: FS stream partial archive
    Host-->>UI: IPC batched download progress
  end
  Host->>Cache: FS rename verified ZIP
  Host-->>UI: IPC ready state + signed changelog
  alt Reader chooses Later
    Reader->>UI: Dismiss
    Note over Host,Cache: Keep ZIP, normal quit waits for consent
  else Reader chooses Update & Relaunch
    Reader->>UI: Consent
    UI->>App: Flush reading position saves
    UI->>Host: Trusted frame IPC install
    Host->>Installer: Spawn signed helper + private loopback feed
    Installer->>Host: Loopback HTTP appcast and ZIP
    Installer->>Installer: CPU EdDSA verify, extract
    Installer->>App: Graceful termination and replace bundle
    Installer->>App: Relaunch exact app with same profile
  end
```

## Updater states

```mermaid
stateDiagram-v2
  [*] --> Disabled: Developer app
  [*] --> Idle: Packaged release
  Idle --> Checking: Startup delay, timer or manual check
  Checking --> Idle: No newer release
  Checking --> Downloading: Verified newer release
  Checking --> Ready: Verified cached archive
  Checking --> Error: Network or metadata failure
  Downloading --> Ready: Size and hash valid
  Downloading --> Error: Connection or integrity failure
  Ready --> Ready: Later (non-critical)
  Ready --> Installing: User explicitly approves
  Ready --> [*]: Normal or critical quit
  Installing --> Error: Installation failure before quit
  Installing --> [*]: Replace and relaunch
  Error --> Checking: Manual or periodic retry
```

For a verified critical update, the ready state presents a modal once the current dialog and passage save have settled. Quit preserves the update for the next launch. The installation journey preserves the existing local profile and does not require the standalone service to be stopped when the app did not start it.
