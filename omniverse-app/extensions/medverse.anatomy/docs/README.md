# MedVerse XR Anatomy [medverse.anatomy]

The MedVerse XR panel. It connects the editor to the MedVerse XR backend
(`exts."medverse.anatomy".backend_url`, default `http://127.0.0.1:8000`) to browse
cardiac CT datasets, run AI segmentation on the GPU, and explore the resulting
3D anatomy: select and highlight organs, focus one, toggle visibility, and play
the heartbeat of 4D scans. CT slices (axial, coronal, sagittal) with the AI labels
outlined appear in the panel and as a plane through the anatomy in the viewport. A look
switch shows teaching colors or realistic tissue, and Photoreal turns on RTX path tracing.

Once a client presentation is built, the app opens its RTX showcase scene instead
(`presentation/showcase.usd`): each part a smooth, time-sampled mesh with OmniSurface tissue
under key, rim and dome lights. The **Omniverse RTX** section links the viewport to the Heart
Explorer page served by the backend: with **Follow the web page** on, the viewport takes the
page's view whenever the page's Omniverse RTX panel is open, and RTX frames of it go back to
the page (`/api/live`); asked by the page for a film, the app renders a six-second turn around
the beating heart a frame at a time, which the backend makes into an MP4. **Cinematic RTX** path-traces with depth of field, **Turntable** orbits
the camera, and **Take apart** and **Look inside** move the parts and the near clipping plane. In a
showcase scene, **Look** also offers **Glass**: the heart's wall as glass around the blood in
its teaching colors.
Keep the app's `app.renderer.skipWhileMinimized` false, so a minimized window still renders.

With `exts."medverse.anatomy".open_latest_scene` (default `true`), the newest
segmented scene opens when the app starts.
