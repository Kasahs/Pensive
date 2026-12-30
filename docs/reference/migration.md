# Documentation migration and identity audit

| Previous source | Destination |
| --- | --- |
| README.md | Concise repository entry and [getting started](/getting-started/building-from-source.md) |
| PROJECT.html overview and component maps | [Architecture](/architecture/overview.md), [feature pages](/) |
| PROJECT.html individual journeys | Eleven feature domains, each with an index, flows and internals |
| PROJECT.html security, setup and evaluation | [Trust boundaries](/architecture/security.md), [installation](/getting-started/installation.md), [E2E evidence](/operations/evaluation.md), [performance budget](/architecture/performance-budget.md) |
| PROJECT.html history and maintenance | [History](/decisions/history.md), [contributing](/contributing.md), ADRs |
| Original linked product Page | [Full specification snapshot](./product-specification.md) |
| Prior release/update planning conversation | [CI/CD plan](/operations/ci-cd-plan.md), [automated updates](/operations/automated-updates.md) |

Original technical diagrams have editable Mermaid fences, including the original C4-oriented flowcharts. Native Mermaid C4 views and additional lifecycle diagrams supplement them. The previous HTML reference remains available in Git history with `git show 1de45a5:PROJECT.html`.

## Identifier audit

| Identifier | Decision |
| --- | --- |
| Product/title/settings/agent display and prompts | Pensive |
| package name / primary CLI | pensive-desktop / pensive, reader alias retained |
| Bundle and packaged executable | Pensive.app / Pensive |
| Bundle identifier | com.reader.desktop (persisted app identity) |
| Profile, DB, backups | Legacy Reader directory, reader.sqlite, reader-library manifest and .reader-backup preserved |
| Local service and IPC | reader://app, reader:* channel names, /tmp/reader-UID, /v1 and service marker reader preserved |
| Remote authentication | __Host-reader cookie and token store preserved |
| Article cache | reader:sample-attention, snapshot reader field, Reader mode and reader-graphics.invalid preserved |
| Widget and browser isolation | reader-widgets.invalid and reader-* partitions preserved |
| Environment variables | PENSIVE_APP / PENSIVE_ELECTRON_ZIP_DIR preferred; READER_* aliases accepted |
| Git remote | Kasahs/Pensive already matches the project |
| Old CSS names / format interfaces | Reader/reader semantic reading-view names are internal role and control identifiers |

No personal profiles are imported or modified. The live product specification Page was rebranded and updated to point to the new docs site. The full pre-migration snapshot remains available here. External links to the repository use its current slug.
