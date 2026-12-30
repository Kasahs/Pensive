---
title: "Preferences and agents"
---

# Preferences and agents

## User story

As a reader, I want to configure appearance and test an installed agent, so that I can read comfortably and use my authenticated CLI.

## Acceptance criteria and supported cases

- Theme and motion survive restart; agent default affects new drafts.
- Drag around the colour disc to pick a hue, toward the centre for a neutral page or toward the edge for a stronger tint. The light and dark samples update together. Preset swatches and keyboard sliders support the same edits. **Reset colours** restores the initial tint.
- A saved tint works with System, Light and Dark. When the Mac changes appearance in System mode, the app selects the other half of the same pair.
- Dropdown labels and chevrons have consistent internal spacing in both themes, including the shared agent chooser in the chat composer.
- Executable changes reject active turns; Test requires compatible ACP and shows authentication problems.
- Pairing controls create/revoke credentials locally.

The reader changes appearance or animation preferences, selects a default agent, configures its executable, tests connection/sign-in and manages paired devices.

Preferences are stored as one small Settings JSON record in SQLite so the desktop and service agree on defaults and executable configuration after restart. The UI owns transient drafts and visual state. Credentials for the actual provider are owned by its installed CLI, while Pensive owns only its private remote-device credentials. This keeps account setup reusable and avoids collecting provider tokens in the library.

| Case | What happens | Cost and review point |
| --- | --- | --- |
| Change appearance or animations | PATCH preferences. Older requests can omit motion or tint. System follows the Mac appearance setting. | Small SQLite settings read and write. The app applies palette variables and monitors system changes. |
| Drag, choose a swatch or reset | Preview both papers locally. Save hue and strength on pointer release or a keyboard edit. | No request per drag sample. The UI updates optimistically, orders edits and returns to the last saved choice on write failure. Executable changes refresh discovery. |
| Change default agent | Persist setting for new drafts. Existing threads retain their saved agent ID. Already mounted SidePanel uses draft agent state initialized from default at mount; existing draft can keep its selection. | Small config write. User can choose agent for a new draft. No provider prompt on setting change. |
| Choose executable / wrong path / active turn | Picker yields absolute path. Settings mutation checks no active turn on changed agent, closes existing process and clears login state; discovery later reports missing/non-executable. Changing settings for agent already answering returns 409. | Sync SQL read/write, process kill/connection close, FS access checks. No copying executable. Verify settings atomicity with both agents active and changed: process side effects can occur before full settings write if later validation fails. |
| Test connection | Discover binary, launch/reuse, initialize ACP, negotiate reading mode on a new native session; no Pensive turn or question. | FS path/directory discovery (sync), spawn, stdio; potential native auth/network wait. It verifies protocol/reading-mode availability, not model inference success. Live reply manual check separate. |
| Sign in | Codex uses advertised chat-gpt authenticate if available, otherwise CLI login guidance. Grok login happens in Terminal. State reflected in service memory, not password collection UI. | Provider-native I/O and browser auth. Pensive stores executable path/default, not login tokens in SQLite. |
| Create pairing code / revoke device | Pair code returned from local POST, device list from memory. Revoke persists credential removal then ends associated active SSE streams. | Pairing uses random tokens and hash, synchronous device-file save for successful pair/revoke. See [private access](/features/private-access/index.md). |


## Implementation trace

Settings, AgentStatus, findAgent, agentStatus, readingSession, signInCodex; Settings view and ACP manager.

- [Runtime flows and states](./flows-and-states.md)
- [Internals and performance](./internals-and-perf.md)
- [C4 component model](/architecture/c4-components.md)
- [Product specification](/reference/product-specification.md)

Coverage — `colours.ui.e2e.mjs` checks paired previews, system changes, reset and restart. `reader.api.e2e.mjs` checks restored settings and the Grok connection. Review dropdown spacing manually. See [the evaluation record](/operations/evaluation.md) for results and gaps.
