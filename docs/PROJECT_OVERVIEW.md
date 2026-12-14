# Project overview

Last updated: 2026-12-01

## Identity and purpose

MedVerse XR converts cardiac CT into GPU-segmented, animated 3D anatomy and presents it through a FastAPI service, a browser viewer/Heart Explorer, and an NVIDIA Omniverse Kit application. Its stated purpose is medical education, visualization, and client presentation—not diagnosis. The root README explicitly says the AI output is not clinically validated and the model was trained on adult whole-body CT.

## Problem and outcomes

The system turns volumetric CT data into an explorable explanation of the heart. A user can import or upload CT, run MONAI wholeBody_ct_segmentation, inspect labels and slices, calculate ventricular volumes/ejection fraction, generate USD/glTF, and present a beating model. The intended outcome is a reusable visualization artifact and teaching experience, not a treatment recommendation.

Identifiable stakeholders are presenters/clients, developers, imaging/ML users, and Omniverse operators. A formal requirements document and user-account model are not present.

## Main capabilities

- Import two built-in public samples or upload DICOM, NIfTI, NRRD, or MHA images.
- Validate file content, optionally malware-scan, and de-identify accepted uploads.
- Segment one or all cardiac phases; mesh 13 configured structures; calculate ventricular function.
- Serve axial/coronal/sagittal CT slices with window presets and label overlays.
- Export USD for Omniverse and GLB for the browser.
- Build a data-backed Heart Explorer with anatomy, CT, labels, motion, a captioned tour, quiz, monitor, breathing, operations, and presentation controls implemented in the React client.
- Link browser state and RTX frames with the Omniverse extension; optionally encode a six-second film.

## Major workflow

sample/upload → file-backed dataset → asynchronous import/segmentation job → labels and meshes → scene.json + USD/GLB → optional presentation export → browser/Omniverse exploration.

## Maturity and limitations

This is an advanced research/demo implementation with checked-in client tests and generated artifacts. It is not production clinical software: there is no clinical validation, database, CI configuration, user directory/SSO, or demonstrated deployment. GPU-heavy processing is single-process and can exhaust VRAM. Current checked-in data contains two datasets with scenes and presentations, but that is evidence of local artifacts, not a deployment guarantee.

Scope is cardiac CT visualization around the configured structures in backend/anatomy.py; arbitrary anatomy, multi-tenant governance, clinical reporting, and diagnostic approval are outside verified scope.
