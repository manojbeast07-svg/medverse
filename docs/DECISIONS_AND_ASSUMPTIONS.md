# Decisions and assumptions

Last updated: 2026-12-01

The repository has no formal ADR history and no Git commits in the inspected snapshot. The records below are implementation decisions; rationale is stated only where code/comments or README evidence support it.

## ADR-001: File-backed single-host persistence

Status: accepted in current implementation. Decision: use JSON catalogs/jobs and directories for source and generated files. Evidence: backend/settings.py, backend/main.py, backend/jobs.py. Trade-off: simple local operation and easy artifact inspection, but weak concurrency/query/scale semantics. Revisit when multiple hosts, users, or high-volume retention are required.

## ADR-002: FastAPI as the single service boundary

Status: accepted. Decision: expose ingestion, inference orchestration, artifacts, browser content, and live link from one FastAPI process. Evidence: backend/main.py and README.md. Trade-off: straightforward local integration; one process owns GPU/live state and limits scale.

## ADR-003: MONAI whole-body CT bundle for segmentation

Status: accepted for the demo. Decision: use wholeBody_ct_segmentation version 0.2.7 and configured TotalSegmentator label IDs. Evidence: README.md, backend/segmentation.py, backend/anatomy.py. Unknown: no repository evidence establishes clinical accuracy for this cardiac use case.

## ADR-004: Dual USD and GLB outputs

Status: accepted. Decision: build USD for Omniverse and GLB for browsers from the same label-derived meshes. Evidence: backend/scene.py. Trade-off: shared geometry semantics across clients at the cost of export and compatibility complexity.

## ADR-005: Loopback-first token security

Status: accepted (revised 2026-12-02). Decision: no sign-in; the API answers loopback clients only and refuses to start on a non-loopback address. Access tokens and browser sessions were removed. Evidence: backend/security.py, backend/settings.py, README.md. Unknown: production threat-model and penetration testing are not present.

## Assumptions requiring confirmation

- Adult whole-body CT model output is suitable only for education/visualization until validated; this is a limitation, not a clinical assumption to rely on.
- A single presenter and one GPU-owning process are sufficient for the current deployment.
- Host/infrastructure controls provide encryption at rest and identity governance; the application does not provide them.
- Checked-in generated artifacts represent a local state, not a reproducible or continuously deployed environment.
