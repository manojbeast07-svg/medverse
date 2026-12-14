# Development roadmap

Last updated: 2026-12-01

The repository contains no dated commitments or formal issue tracker. The following separates evidence from recommendations.

## Completed evidence

- End-to-end sample import, segmentation, scene creation, presentation export, browser exploration, and Omniverse integration are represented in code and local artifacts.
- Browser test coverage currently passes 141 tests.

## Recommended sequence

1. Reproduce and fix GPU-memory failures; add backend/Kit automated execution to CI.
2. Establish a reproducible Python lock/installation record and pin external model/template provenance.
3. Validate upload privacy and backup/restore operationally.
4. Add clinical/ground-truth validation before presenting measurements as more than educational estimates.
5. Define a persistence boundary: retain JSON files for single-host demos or introduce a database/object store for concurrent and multi-user use.
6. Add identity, dataset-level authorization, retention, encryption-at-rest, and audit-log operations if clinical data is in scope.
7. Only then assess horizontal scaling, queues, GPU scheduling, and multiple live presenters.

## Future enhancements

Clinical review workflows, richer modalities, versioned models, reproducible manifests, observability, accessibility review, and explicit browser/GPU/Kit compatibility matrices are plausible extensions. None is evidenced as a committed feature.

## Dependencies

Clinical validation depends on stable model/version provenance and representative datasets. Multi-user scaling depends on replacing in-memory live state and the single-process GPU assumption. Secure clinical deployment depends on infrastructure encryption and identity management in addition to application controls.
