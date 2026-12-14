# Overview

- `client.py`: client for the backend; requests run off the UI thread.
- `scene.py`: viewport actions on an opened MedVerse scene (open, front view, select,
  highlight, focus, visibility, heartbeat). Edits go to the session layer, so the scene
  file is never modified.
- `slices.py`: the CT slice viewer. Slice images from the backend go into the dynamic
  texture `dynamic://medverse_ct_slice`, shown in the panel and on a session-layer plane
  (`/MedVerse/Imaging/CTSlice`), and follow the heartbeat while it plays.
- `window.py`: the panel (backend status, dataset browser, imaging and AI segmentation,
  CT slices, segmentation results).

`medverse.anatomy.get_window()` returns the panel for scripting, for example
`await get_window().load_scene(dataset_id)` or `get_window().focus("left_ventricle")`.
