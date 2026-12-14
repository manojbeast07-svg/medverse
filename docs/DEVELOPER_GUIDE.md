# Developer guide

Last updated: 2026-12-01

## Prerequisites

Linux, NVIDIA GPU/driver for segmentation and RTX, uv, Python 3.11, Node.js (README says 22+), npm, and optionally NVIDIA Omniverse Kit tooling. A malware scanner is optional but recommended for uploads.

## Setup

~~~bash
uv venv --python 3.11 .venv
uv pip install -r requirements-dev.txt
cd frontend/heart-explorer && npm ci && npm run build
cd ../..
.venv/bin/python scripts/gpu_check.py
~~~

Download the MONAI bundle as documented in the root README into models/ before segmentation. Do not commit model weights, secrets, or CT data.

## Run locally

~~~bash
./scripts/run_backend.sh
# API: http://127.0.0.1:8000; viewer: http://127.0.0.1:8000/viewer/
.venv/bin/python scripts/demo.py
.venv/bin/python scripts/present.py --dataset <id>
~~~

The browser app can also run with cd frontend/heart-explorer && npm run dev; its Vite proxy targets the local backend. Omniverse installation/build is handled by scripts/omniverse_app.sh install; run scripts/run_viewer.sh after the template is available.

## Configuration

Use MEDVERSE_* variables documented in backend/settings.py and the root README, especially MEDVERSE_DATA_DIR, MEDVERSE_HOST, size limits, CORS, scan command, and MEDVERSE_DOCS. The API has no sign-in, so it only runs on a loopback host; reach it from elsewhere through an SSH tunnel or port forwarding.

## Tests and debugging

~~~bash
.venv/bin/python -m pytest
cd frontend/heart-explorer && npm test -- --run && npm run typecheck
~~~

Check /api/health, /api/ready, /api/gpus, and /api/jobs. A failed job keeps its message in data/jobs.json. For missing presentations, verify frontend/heart-explorer/dist/index.html and run npm run build. For GPU failures, inspect nvidia-smi and competing processes.

## Data safety

Use synthetic or approved de-identified data. Upload processing validates and de-identifies supported formats, but burned-in pixels and filenames require additional controls. Back up data/ only through an approved secret/data handling process.
