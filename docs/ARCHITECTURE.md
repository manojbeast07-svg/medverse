# System architecture

Last updated: 2026-12-01

## High-level view

~~~mermaid
flowchart LR
  U[Presenter or developer] --> V[Legacy viewer / Heart Explorer]
  U --> K[Omniverse Kit extension]
  V --> A[FastAPI backend]
  K --> A
  A --> F[(data JSON and files)]
  A --> M[MONAI GPU inference]
  A --> X[USD, GLB, and presentation export]
  X --> V
  X --> K
~~~

## Processing flow

~~~mermaid
sequenceDiagram
  participant C as Client
  participant API as FastAPI
  participant J as JobManager
  participant FS as data
  participant AI as MONAI/CUDA
  C->>API: import sample or create/upload dataset
  API->>J: enqueue job
  J->>FS: write source and catalog metadata
  C->>API: POST /segment
  API->>J: enqueue segmentation
  J->>AI: load volume and infer labels
  AI-->>J: per-phase label maps
  J->>FS: NIfTI labels, USD, GLB, scene.json
  C->>API: POST /presentation
  API->>J: enqueue export
  J->>FS: presentation.json, compressed data, showcase.usd
  C->>API: load scene, presentation, or live endpoints
~~~

## Components

The API is the integration boundary. data/catalog.json describes datasets and generated status; data/raw/<id> stores accepted source images; data/processed/<id> stores labels, scenes, presentations, and showcase output; data/jobs.json persists job state; audit logs and token/session material are under data/. No relational database or migration mechanism exists.

SecurityMiddleware answers this machine only (there is no sign-in), and adds request IDs, security headers, body limits and the audit log. Uploads have size, format, decoded-memory, disk, optional malware-scan, and de-identification checks.

The Omniverse live link is in-memory and single-presenter: the browser posts view state, Kit polls it, Kit posts PNG/JPEG frames, and the browser polls frames. Films are encoded through backend/film.py.

## Deployment architecture

The documented deployment is one Uvicorn process on a GPU host, normally loopback-bound and reached through a tunnel or TLS reverse proxy. scripts/medverse-backend.service provides a user service. No container, Kubernetes, CI, or cloud deployment configuration was found.
