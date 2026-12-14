# Developer and technical report

Last updated: 2026-12-01

## Stack

Python 3.11 is described in README.md; dependencies are declared in requirements.txt and requirements-dev.txt, with PyTorch 2.14.1 and CUDA 13.0 routing in uv.toml. FastAPI/Uvicorn, Pydantic, MONAI, SimpleITK, NiBabel, pydicom, NumPy/SciPy, VTK, trimesh, OpenUSD, and imageio-ffmpeg are used. The Heart Explorer declares React 19.3.1, React Three Fiber 9.8.2, drei 10.7.9, Three 0.182.0, Zustand 5.0.15, TypeScript 5.9.3, Vite 8.3.4, and Vitest 5.0.5. Omniverse targets Kit SDK 110.4.1 through NVIDIA's kit-app-template.

## Backend

backend/main.py owns lifecycle, routes, catalog access, job submission, segmentation orchestration, scene/presentation endpoints, and the in-memory live link. Supporting modules separate security, uploads/de-identification, image volumes/slices, model inference, meshing, motion, presentation export, RTX showcase, and job persistence.

Segmentation loads frames with SimpleITK, invokes the MONAI bundle, writes NIfTI label maps, then calls build_scene. The scene writes USD and GLB, with dynamic structures sampled by cardiac phase and static structures taken from phase 0. Ventricular function is derived from max/min segmented volumes.

## Clients

The legacy browser viewer is frontend/app.js and frontend/index.html. The Heart Explorer is a React/Vite app under frontend/heart-explorer; its build is inlined by scripts/inline.mjs and served from generated presentation data. The Omniverse extension uses asynchronous backend calls, session-layer viewport edits, CT textures, USD scene controls, and the /api/live/* protocol.

## Execution and testing

Use scripts/run_backend.sh for Uvicorn and scripts/run_viewer.sh for Kit. Use scripts/demo.py for sample import/segmentation and scripts/present.py for presentation export. npm run build typechecks, runs Vitest, builds Vite, and inlines the page. The repository documents .venv/bin/python -m pytest and an Omniverse extension test command. This review verified 141/141 frontend tests; Python pytest and Kit tests were not run.

## Conventions

- Data paths derive from MEDVERSE_DATA_DIR and default to data/.
- JSON catalog and job files use replacement/locking; image data and generated artifacts are ordinary files.
- API jobs return 202 and are polled via /api/jobs/{id}.
- Omniverse highlighting/focus/visibility are session-layer changes, not scene-file mutations.
- Supported upload extensions are .dcm, .nii.gz, .nii, .nrrd, and .mha.
- The backend is intended to remain loopback-only unless tokens are enabled; browser sessions use signed HttpOnly SameSite cookies.
