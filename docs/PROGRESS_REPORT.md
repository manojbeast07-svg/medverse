# Project progress report

Last updated: 2026-12-01

## Overall status

Partially Completed / research-demo maturity. The end-to-end path exists in code and has local artifacts: catalog entries show two datasets with 3D scenes and Heart Explorer presentations. The browser test suite passes 141 tests. Backend verification was not run because pytest is unavailable in this environment; backend and Omniverse functionality is therefore not marked production-ready.

## Status by area

| Area | Status | Evidence and qualification |
|---|---|---|
| FastAPI service and route surface | Partially Completed | Implemented in backend/main.py; runtime not revalidated here. |
| Dataset catalog and file storage | Completed locally / not production-ready | data/catalog.json, data/raw/, data/processed/; JSON/file-backed, no DB. |
| Upload validation/de-identification | Implemented and repository-tested | backend/uploads.py and tests/test_uploads.py; pytest not executed here. |
| MONAI segmentation | Completed for recorded samples, unverified now | Successful jobs and output artifacts exist; one recorded job failed CUDA OOM. |
| USD/GLB scene generation | Completed for recorded samples, unverified now | Scene metadata and files are recorded; backend/scene.py. |
| CT slices and overlays | Implemented and browser-integrated | backend/imaging.py and legacy viewer; backend runtime not exercised. |
| Heart Explorer | Completed for checked-in client behavior | 23 files / 141 tests passed with npm test -- --run. |
| Omniverse extension | Implemented, unverified here | Extension and tests exist; Kit runtime was not launched. |
| Auth/security controls | Implemented, not operationally audited | backend/security.py; no integration run here. |
| Deployment/CI | Incomplete | Local service/build scripts exist; no CI workflow found. |

## Completed milestones evidenced by artifacts

- SlicerHeart 4D sample: 21 phases, 13 structures, scene and presentation recorded in the catalog.
- 3D Slicer cardiac CTA sample: 1 phase, 13 structures, scene and presentation recorded.
- Job persistence contains successful import/presentation/segmentation records and one failed segmentation caused by CUDA out-of-memory.
- Browser coverage spans state, motion, rhythm, slices, sounds, rendering helpers, and UI helpers.

## In progress, planned, or blocked

- Operational concern: reliable GPU memory management; an existing segmentation failed at 10% with CUDA OOM.
- Unverified: backend test suite, Omniverse test suite, live RTX link, deployment, and security under a real reverse proxy.
- Planned/recommended, not commitments: clinical validation, encrypted storage, identity/SSO, dataset permissions, CI, database migration strategy, and multi-process scaling.

## Risks

Clinical misuse, privacy exposure, one-process availability limits, lack of Python lock/CI/reproducibility records, and the difference between checked-in artifacts and current runtime health are the main risks.
