# API and integration reference

Last updated: 2026-12-01

The canonical implementation is backend/main.py; FastAPI can expose /docs and /openapi.json when MEDVERSE_DOCS is enabled. Exact validation errors should be confirmed from the running OpenAPI document.

## Endpoints

| Method | Path | Purpose / body or query |
|---|---|---|
| GET | /, /api/health, /api/ready, /api/gpus | Service metadata, liveness, readiness, GPU state. |
| GET | /api/samples | Built-in sample catalog. |
| GET/POST | /api/datasets, /api/datasets/{id} | List/register/read datasets. POST fields: name, description, modality, source. |
| DELETE | /api/datasets/{id} | Delete source and generated artifacts when no job is active. |
| POST | /api/datasets/{id}/files | Multipart image upload. |
| GET | /api/datasets/{id}/files/{filename}/metadata | Technical image metadata. |
| POST | /api/samples/{sample_id}/import | Enqueue public sample import; returns dataset and job. |
| POST | /api/datasets/{id}/segment | Enqueue segmentation; body supports file and phases: all or first. |
| GET | /api/datasets/{id}/scene, .usd, .glb | Scene metadata or generated files. |
| GET | /api/datasets/{id}/volume | Slice geometry and window definitions. |
| GET | /api/datasets/{id}/slice.png | PNG slice; view, index, phase, window, labels, structures, file. |
| POST | /api/datasets/{id}/presentation | Enqueue Heart Explorer export. |
| GET | /api/jobs, /api/jobs/{id} | Job status/progress/result. |
| POST/GET | /api/live/state, /api/live/frame, /api/live/status | Browser↔Omniverse state/frame protocol. |
| GET | /api/live/film | Latest encoded RTX film. |
| GET | /viewer/, /present/... | Browser clients and presentation files. |

Long-running mutations return HTTP 202 and must be polled. The security layer maps reads/live operations to view, Omniverse rendering to render, and mutations to edit; health and session bootstrap routes are public according to backend/security.py.

## External integrations

MONAI model download, NVIDIA CUDA/driver, SimpleITK/pydicom/VTK, SlicerHeart and 3D Slicer sample URLs, OpenUSD/Omniverse Kit, Three.js browser rendering, and ffmpeg-backed film encoding are present. Operational availability of external services is not guaranteed by repository configuration.

No webhook implementation or third-party identity provider was found.
