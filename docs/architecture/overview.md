---
title: "Architecture overview"
---

# Architecture overview

- Level 3 · Library service
- Level 3 · File access
- Level 3 · Desktop UI
- Level 3 · Desktop host
- Level 3 · ACP subsystem
- Level 4 · Schema
- Level 4 · Chat state
- Deployment · Mac
- Deployment · Private access

## C4 architecture and dynamic views

The architecture uses the C4 model's graduated scope. The system context names Pensive and the people/external systems around it. The container view shows executable applications and data stores, with technology and labeled relationships. Component views zoom into a single runtime container and connect its actual responsibilities to source modules. The schema and chat state are selective code-level views. Deployment diagrams explain the Mac and private-access environment; numbered dynamic views show a single user story using the same named components and containers. Supporting state, data/compute and decision diagrams add the exact case/operation detail needed for this product.

Notation follows the [C4 diagram levels](https://c4model.com/diagrams), [diagram notation](https://c4model.com/diagrams/notation) and [sequence-style dynamic diagram](https://c4model.com/diagrams/dynamic) guidance. Each figure states its type and scope and has its own key. The architecture colors represent element types. Workflow colors represent operation categories. This is one static model and story-specific views over it.

## Read the diagrams

- DB READ / WRITE — SQLite query or mutation. `DatabaseSync` runs on the service event loop, including cache hits.
- FS META / READ / WRITE — Filesystem metadata lookup, file bytes or write/flush. These are separate costs. A metadata check does not read the entire file.
- CPU / MEMORY — Hashing, parsing, compression or rendering. The diagram names the process or worker where it occurs.
- NETWORK — Traffic to a publisher, provider or paired remote client. Remote inference and tools belong to the configured agent.
- LOCAL / UI — In-memory state, local HTTP/IPC or paint. A local HTTP call can trigger DB or filesystem operations at its destination.

These labels describe logical operations visible in the code. SQLite and the operating system can satisfy some reads from cache. A logical read is not a claim that the physical disk was accessed. The review notes identify where to measure cost and where failure may occur. They are analysis of the implementation, with verified outcomes and measured historical results identified in [evaluation](/operations/evaluation.md).


- [System context](./c4-context.md)
- [Containers](./c4-containers.md)
- [Components](./c4-components.md)
- [Performance budget](./performance-budget.md)
- [Trust boundaries](./security.md)
