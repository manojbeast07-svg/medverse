# Technical debt and known issues

Last updated: 2026-12-01

| Finding | Location | Impact | Severity | Suggested resolution |
|---|---|---|---|---|
| Segmentation can fail from GPU OOM | data/jobs.json recorded job; backend/segmentation.py | Processing is unreliable under GPU contention or large inputs | High | Add admission control, memory budgeting, cleanup/retry guidance, and constrained-VRAM integration tests. |
| No clinical validation or approval | README.md, backend/findings.py | EF/findings can be misinterpreted clinically | Critical for clinical use | Add ground-truth validation, uncertainty/reporting policy, and clinical governance. |
| File-backed catalog/jobs, no migrations | backend/main.py, backend/jobs.py, data/*.json | Concurrent hosts, recovery, querying, and scale are limited | High | Define transactional storage/object lifecycle or document strict single-host limits. |
| Live link state is process memory | backend/main.py | Restart loses state; presenters cannot be isolated | Medium | Use a broker/session store or enforce single-presenter scope. |
| No CI workflow or verified backend run in this review | repository root | Regressions can reach users undetected | High | Add CI for Python, frontend, and extension tests. |
| Encryption at rest is external | README.md, backend/settings.py | CT and generated artifacts may be exposed if host disk is compromised | High for sensitive data | Require encrypted volume/object storage and key-management documentation. |
| Burned-in identity/file-name privacy is incomplete | backend/uploads.py and README.md | Pixel or filename identifiers may remain | High for clinical data | Add pixel PHI review and neutral-name policy; verify per modality. |
| Python dependencies are not fully lock-recorded | requirements.txt, uv.toml | Rebuilds may drift | Medium | Commit a resolved lock and record model/template checksums. |
| Runtime artifacts and token metadata are local mutable state | data/ | Backups and promotion need careful handling | Medium | Separate secrets, generated data, and fixtures; add restore tests. |
| Omniverse runtime was not validated here | omniverse-app/ | Kit compatibility or live rendering failures may go unnoticed | Medium | Run documented extension tests and a showcase smoke test. |

No unsupported claim of code duplication or specific performance bottleneck was found; those areas require profiling.
