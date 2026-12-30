# Contributing to Pensive documentation

The [documentation site](docs/index.md) is the living reference. Open the relevant [feature template](docs/features/_template.md), [architecture](docs/architecture/overview.md) and [ADRs](docs/decisions/index.md).

Every PR adding a feature or changing a state machine, architectural boundary, I/O path or heavy compute on a hot path must update that feature's user story and acceptance criteria, sequence/state flow, participating C4 views, I/O/compute and Frame Rate & Snappiness Impact, and affected ADR (or a new numbered ADR). Keep changed contracts and source links with their story. Clearly mark proposed work [Planned], and record verified E2E and performance evidence separately from historical measurements.

- Edit Markdown and Mermaid fences; the build pre-renders both themes. C4 diagrams use scoped, named components and directional relationship labels. Dynamic diagrams show numbered messages and owning processes, including failure/stop/recovery.
- Document logical DB/FS operations, byte ranges/copies/flushes, serialization, IPC, networks and intensive compute. Distinguish frame acknowledgement from transitions and external latency.
- Use `npm run docs:build` and inspect `npm run docs:preview`. The build validates Mermaid renders, internal links/anchors and local assets. Use `PENSIVE_DOCS_BASE=/docs/` for a subpath build.
- Keep new ADRs indexed and mark superseded decisions explicitly. Preserve past decisions, durable identifiers and original evidence.
- Keep public distribution information and the product specification aligned. Record pending external synchronization. Never publish local profiles or credentials.

Application tests remain end-to-end only. See [AGENTS.md](AGENTS.md) for repository conventions.
