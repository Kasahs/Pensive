---
title: "Preferences and agents — internals and performance"
---

# Preferences and agents — internals and performance

[User story](./index.md) · [Flows and states](./flows-and-states.md)

## Paired appearance and storage

The [picker](https://github.com/Kasahs/Pensive/blob/main/src/ui/theme/ThemePicker.tsx) owns the pointer draft. Angle is OKLCH hue and distance from the centre scales chroma. Presets, keyboard sliders and reset commit through the same ordered save handler. App derives both [palettes](https://github.com/Kasahs/Pensive/blob/main/src/ui/theme/palette.ts) and passes the active pair's light or dark values to the reading surface. Only the two small previews recalculate on pointer movement. PDF paint and chapter corrections run after a choice. A failed write rolls back the last optimistic update and shows the server error while Settings is open.

`GET /v1/settings` returns a `tint` object with integer `hue` (0–359) and `strength` (0–100). `PATCH` accepts that optional object alongside the existing preferences. Invalid or partial pairs fail validation. Omission preserves the stored pair. Missing keys in existing JSON use the default of 145° and 35%. The service uses the existing SQLite settings JSON value, with no schema version change. The local-only route, export and restore use that same record. The UI derives display colours on each device. [Decision](/decisions/004-reading-colours.md)

## Entities and participating C4 components

Settings, AgentStatus, findAgent, agentStatus, readingSession, signInCodex; Settings view and ACP manager.

## I/O boundaries

Settings/agents/devices HTTP, SQLite config, filesystem executable discovery, child ACP/auth.

## Heavy compute operations

Config validation, React style/layout, small discovery/projection overhead.

## Frame Rate & Snappiness Impact

Apply theme/motion in the UI; small config writes and synchronous executable discovery occur in the service. Auth and process startup can be slow, so retain responsive controls and measure local acknowledgement independently.

See the [shared performance budget](/architecture/performance-budget.md).

Code: [Settings.tsx](https://github.com/Kasahs/Pensive/blob/main/src/ui/Settings.tsx), [settings/agents routes](https://github.com/Kasahs/Pensive/blob/main/src/server/api.ts), [readSettings/saveSettings](https://github.com/Kasahs/Pensive/blob/main/src/server/storage.ts), [findAgent/agentStatus/readingSession](https://github.com/Kasahs/Pensive/blob/main/src/server/agents.ts). Refresh reads settings for both agent lookups and may scan many PATH entries; measure repeated appearance changes on systems with slow or extensive executable paths. Test connection and live inference have distinct timing and success conditions.
