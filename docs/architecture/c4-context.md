---
title: "C4 — system context"
---

# C4 — system context

## C4 level 1 · System context — Pensive {#view-system-context}

**Key** [Person] uses Pensive. Blue is the Pensive system, grey is a directly connected external system. Arrow text describes the interaction in its direction.

```mermaid
flowchart TB
  Pensive["Reader / library owner<br/>[Person]<br/>Reads, annotates, asks questions and manages a personal library"] -->|"Reads documents, saves passages, chats and manages library"| App["Pensive<br/>[Software System]<br/>Local-first library, reading surfaces and AI companion"]
  App -->|"Fetches original article pages when requested"| Publisher["Publisher websites<br/>[External Software System]<br/>Provide articles, media and page resources"]
  App -->|"Asks reading questions and receives results"| Codex["Codex<br/>[External Software System]<br/>User's installed agent, account, native history and tools"]
  App -->|"Asks reading questions and receives results"| Grok["Grok Build<br/>[External Software System]<br/>User's installed agent, account, native history and tools"]
  App -->|"Checks signed release metadata and downloads updates over HTTPS"| Releases["GitHub Releases<br/>[External Software System]<br/>Public update assets"]
  App -->|"Opens user-selected external links"| Browser["System browser<br/>[External Software System]<br/>Displays public source and publisher links"]
  class Pensive person
  class App system
  class Publisher,Codex,Grok,Browser external
  classDef person fill:#214f77,stroke:#123a5d,color:#fff
  classDef system fill:#2b6695,stroke:#1c4b73,color:#fff
  classDef external fill:#edf0f3,stroke:#687989,color:#263747
  classDef container fill:#dcecf9,stroke:#507ca2,color:#183852
  classDef component fill:#e2f1ee,stroke:#567e75,color:#1c3e35
  classDef data fill:#f8ecd5,stroke:#a5843e,color:#493a16
  classDef infra fill:#eef0f2,stroke:#768491,color:#344450
```

## C4 notation

```mermaid
C4Context
title Pensive - system context
Person(owner, "Reader / library owner", "Reads, annotates and converses")
System(pensive, "Pensive", "Local-first reader and AI companion")
System_Ext(publisher, "Publisher websites", "Public articles and assets")
System_Ext(codex, "Codex", "User-installed ACP adapter and account")
System_Ext(grok, "Grok Build", "User-installed ACP CLI and account")
System_Ext(browser, "System browser", "Opens selected external links")
Rel(owner, pensive, "Reads, annotates and asks")
Rel(pensive, publisher, "Captures on first open or Reload", "HTTPS")
Rel(pensive, codex, "Asks and receives replies", "ACP")
Rel(pensive, grok, "Asks and receives replies", "ACP")
Rel(pensive, browser, "Opens selected URLs")
```

**C4 key.** People are users, boundary frames scope the Pensive system or service, boxes label the type and technology, cylinders indicate data stores, and labeled arrows give direction and interaction.
