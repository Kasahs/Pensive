# Feature documentation template

Copy this shape into a dedicated feature domain. Use real function, entity and source links.

## index.md

- Status (Implemented or [Planned]), user story in As a / I want / so that form.
- Acceptance criteria, normal and alternate cases, error recovery and corresponding E2E scenario.
- Links to flows, internals, scoped C4 and affected ADRs.

## flows-and-states.md

- Numbered Mermaid sequence diagrams for actual runtime messages, including process/worker, DB/FS/network/IPC and CPU steps.
- Mermaid stateDiagram-v2 for lifecycle, failed/cancelled/retried outcomes. Identify which states are durable and which are derived.
- Explain scope, actors, direction and notation. Reference actual components and functions.

## internals-and-perf.md

- Domain entities and ownership, exact data contract and code links.
- I/O operations (DB, FS, serialization/IPC, network) and heavy compute operations (thread/process and input scale).
- **Frame Rate & Snappiness Impact** with the UI/main/worker boundaries, bottlenecks, existing mitigations and proposed measurements.
- Link to evidence, limitations and decision record. Keep historical measurements dated.
