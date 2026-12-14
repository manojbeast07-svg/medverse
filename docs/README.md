# MedVerse XR documentation

Last updated: 2026-12-01

This suite is the evidence-based project reference for MedVerse XR. It describes the implementation currently present in the repository; it is not a clinical validation record or a promise of future behavior.

## Documents

| Document | Audience | Purpose |
|---|---|---|
| [Project overview](PROJECT_OVERVIEW.md) | Everyone | Product purpose, scope, users, and maturity. |
| [Progress report](PROGRESS_REPORT.md) | Project managers, technical leads | Verified status, milestones, risks, and gaps. |
| [Developer report](DEVELOPER_REPORT.md) | Developers | Implementation, modules, build, and test details. |
| [Architecture](ARCHITECTURE.md) | Architects, developers | Components, data flow, deployment, and diagrams. |
| [Roadmap](ROADMAP.md) | Project managers, technical leads | Completed work and proposed sequencing. |
| [Technical debt](TECHNICAL_DEBT.md) | Developers, security, operations | Findings, severity, impact, and remediation. |
| [Developer guide](DEVELOPER_GUIDE.md) | Developers | Setup, local operation, testing, and troubleshooting. |
| [API and integrations](API_AND_INTEGRATIONS.md) | Developers, integrators | Implemented interfaces and external dependencies. |
| [Data model](DATA_MODEL.md) | Developers, data/ML stakeholders | File-backed entities and artifact lifecycle. |
| [Decisions and assumptions](DECISIONS_AND_ASSUMPTIONS.md) | Architects, maintainers | Evidence-backed decisions and unknowns. |

## Recommended reading order

New developers: Overview → Developer Guide → Developer Report → Architecture → API and Integrations → Data Model → Technical Debt. Project managers can start with Overview → Progress Report → Roadmap. Technical stakeholders should also read Decisions and Assumptions before changing architecture or security behavior.

## Maintenance

Update Overview when product scope changes; Progress and Roadmap after milestones; Developer Report, Architecture, API, and Data Model with implementation changes; Technical Debt when an issue is confirmed, fixed, or reclassified; Developer Guide when commands or prerequisites change; and Decisions and Assumptions when a decision or its evidence changes. Every update should retain the date and distinguish verified facts from inference or recommendation.

Existing Omniverse extension documentation remains under omniverse-app/extensions/medverse.anatomy/docs/ and is referenced rather than replaced.
