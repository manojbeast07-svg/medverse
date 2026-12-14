# Changelog

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).


## [Unreleased]
- Removed: the backend access token (MEDVERSE_API_TOKEN and the api_token setting); the backend no longer has sign-in

## [0.5.0] - 2026-11-03
- The page's operations in RTX (`set_instruments`, on the session layer): the guide wire, the pacemaker's leads and the ablation catheter as tubes following the page's, X-ray dye glowing down the artery, the balloon and its stent while inflating, the pacemaker (a smooth titanium pebble, its clear header on top), the scars, and atrial fibrillation's stray sparks (an instancer of glowing spheres); the coronary artery's wall turns see-through while a wire, balloon or dye is in it. Instruments made by an older version are made anew
- The parts the page shows, the rest faded (`fade_others`), as its tour and operations single parts out
- Heart conditions from the page's What if?: a moving part can squeeze less far than scanned (a weak pump, the quivering atria of an irregular rhythm), as its own time-sampled beat on the session layer, from the scene file's samples, so the timeline plays it as smoothly as the scanned beat (about 20 frames a second live); the session layer keeps the scene's rate of time codes, which the timeline sets for the heart rate
- An irregular rhythm, or one a viewer taps out as the heart's pacemaker, is driven by the page moment by moment, as the timeline can only beat evenly
- The page's red blood cells in RTX: one dimpled cell instanced where each of the page's is (a PointInstancer on the session layer), tumbling as on the page, oxygen-poor or oxygen-rich, in OmniSurface blood with light scattering in it
- Chest compressions from the page's cardiac arrest: the anatomy squashed front to back (a scale on each group, on the session layer) as far as the page's compression has it
- A heart attack's starved patch from the page: in the authored beat of the main pump's surface, muscle and chamber, a wedge of the wall out from its middle stops squeezing in (moving only along the wall, as the muscle around pulls it), and darkens: a per-vertex `infarct` primvar that MedVerseTissue.mdl tints by
- The page's front coronary artery, path traced: its tube (a subdivided mesh following the page's), and in a heart attack the clot and the stent, on the session layer
- The page's oxygen view: looks `oxygen-teaching` and `oxygen-true` color the blood by its oxygen (red and blue, or bright and dark red) with the heart's wall faded, the blood cells too
- Breathing from the page (an illustration): the lungs and rib cage grow about their middles and the heart and vessels ride down with the diaphragm, as transforms on each group composed with the compression
- Look inside lets the light in: the cut is the camera's near clipping, which light does not see, so cut-open chambers were black inside; while cut open the heart's and vessels' parts cast no shadows

## [0.4.0] - 2026-11-02
- Live link with the Heart Explorer page: the viewport follows the page's camera, beat, look, layers, selection, take-apart, look-inside and light, and RTX frames go back to the page at the size it shows them
- While the page shows the frames the viewport is a stage: no grid, axes or CT plane, the page's backdrop instead of the dome light's sky, render settings put back afterwards and again for each newly opened scene
- Cinematic stills: path tracing with depth of field, sent in three passes as the light gathers
- Light swing: the showcase's key and rim lights turn around the body, the dome's fill dimming as they go
- Glass look (showcase scenes, and from the page): the heart's wall as glass, tinted by its depth, around the blood in its teaching colors
- Live frames at about 22-26 a second while the heart beats, and 19-27 during a drag (from 4): captured to memory rather than a file, encoded on a worker thread, the next frame read back while one is sent, each frame upload doubling as the poll for the page's view, the backend holding the poll until the page's next view, and a frame due within a couple of updates waited for update by update
- A change of view now always reaches the page: a frame of it goes out at once, labelled with the view it shows, and a frame rendered three frames on follows once the view stops changing (a paused view kept showing the one before)
- Path tracing gathers four samples a pixel in each frame: cinematic stills final in about 0.7 s, path-traced films in about 40 s
- Tissue detail in RTX: the showcase's MedVerseTissue material (mottling, fine bumps, fat in the heart's grooves) for the realistic look, off for teaching colours and glass; compiled again a second after a scene opens, as RTX can fail its first compile just after the app starts and draw display colours
- The live view's render size is put back whenever opening a stage resets the viewport
- Focus for path-traced stills: the page's click sets the lens's focus distance, opened to f/0.35 so the rest falls away
- Sends the backend's access token when it has one: MEDVERSE_API_TOKEN, or the api_token setting
- The live link starts once the panel is docked and the first scene open (a page view pending at startup crashed the app), and never loops without letting the app update
- Films for the page: a six-second turn around the beating heart, rendered frame by frame at 1280 x 720 (real-time RTX, or path traced with depth of field), each frame sent as it is made for the backend to encode; the page can stop it
- Camera and light icons hidden from the viewport while the page shows its frames
- Omniverse RTX section: Follow the web page, Cinematic RTX, Turntable, Take apart and Look inside
- Opens the RTX showcase scene of a client presentation when there is one: smooth time-sampled meshes and OmniSurface tissue with subsurface scattering

## [0.3.0] - 2026-11-01
- Look switch between teaching colors and realistic tissue (blood, muscle, vessel wall, bone)
- Photoreal mode: RTX path tracing

## [0.2.0] - 2026-11-01
- CT slices: axial, coronal and sagittal views with window presets and the AI labels outlined, in the panel and as a plane through the anatomy; they follow the heartbeat, and Focus moves them to the focused organ
- The newest segmented scene opens when the app starts (`open_latest_scene`)
- Panel sections stay collapsed or expanded when the panel refreshes

## [0.1.0] - 2026-10-31
- MedVerse XR panel: dataset browser, AI segmentation jobs, segmentation results, organ highlight and focus, heartbeat playback
