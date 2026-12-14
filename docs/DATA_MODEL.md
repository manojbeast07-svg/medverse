# Data model and database documentation

Last updated: 2026-12-01

There is no database server, ORM, schema migration, or SQL in the repository. The data model is a file-backed JSON catalog plus directory artifacts.

## Entities and relationships

~~~mermaid
erDiagram
  DATASET ||--o{ DATASET_FILE : contains
  DATASET ||--o| SCENE : produces
  SCENE ||--o{ LABEL_PHASE : contains
  DATASET ||--o| PRESENTATION : produces
  DATASET ||--o{ JOB : targets
  DATASET {
    string id PK
    string name
    string description
    string modality
    string source
    datetime created_at
  }
  DATASET_FILE { string name PK string format int size_bytes datetime uploaded_at }
  SCENE { int phases int structures string source_file string model datetime created_at }
  LABEL_PHASE { string path int phase }
  PRESENTATION { string url datetime created_at string manifest }
  JOB { string id PK string kind string status float progress string message }
~~~

## Storage layout

data/catalog.json maps dataset IDs to metadata, files, optional scene, and optional presentation. Raw files live under data/raw/<dataset-id>/; processed labels and scene/presentation artifacts under data/processed/<dataset-id>/. A scene commonly includes labels/phase_NN.nii.gz, scene-<timestamp>.usd, .glb, and scene.json. Presentation export adds presentation.json, compressed/base64 anatomy/CT/labels/motion data, showcase.usd, and showcase.json.

Jobs are records in data/jobs.json; the installation secret (data/secret.key) and audit logs are separate paths from backend/settings.py.

## Rules and lifecycle

Dataset IDs are 12-character UUID-derived strings. File names must be safe and use a supported extension. Uploads are size-limited, content-checked, optionally scanned, de-identified, and only then cataloged. Deleting a dataset removes its raw and processed directories. A segmentation requires a dataset file and creates per-phase labels; presentation requires a scene. No foreign-key enforcement, migration, retention, or garbage-collection policy exists beyond these code paths.

Manifest fields for the Heart Explorer include title, description, source, model, phases, structures, ventricular function, CT metadata, and optional motion. Structure records include key, name, group, color, opacity, volume, and optional per-phase volumes.
