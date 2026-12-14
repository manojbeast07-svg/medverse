# MedVerse XR

Cardiac CT → GPU AI segmentation → animated 3D anatomy in an NVIDIA Omniverse RTX viewer.

A FastAPI backend imports a CT scan and segments the heart chambers, myocardium, great vessels, airway, lungs and skeleton with a MONAI model on the GPU. For a 4D scan it does this for every cardiac phase. It then turns each structure into a mesh, writes an OpenUSD scene in which the heart beats, and measures ventricular volumes and ejection fraction. Two clients connect to the backend:

- **Desktop:** the MedVerse XR Omniverse Kit app.
- **Browser:** a three.js web viewer.

Both let you pick a dataset, run the AI, and explore the result: select and highlight organs, focus on one, and play the heartbeat. Both also show the CT itself: axial, coronal and sagittal slices with the AI labels outlined, in the panel and as a plane through the 3D anatomy.

A third client, the **Heart Explorer**, is for showing the result to people without a medical background, such as a client on a video call. See [Presenting to a client](#presenting-to-a-client).

> Research and visualization only. The AI output is not validated for diagnosis, and the model was trained on adult whole-body CT.

## Set up from scratch

On a Linux machine with an NVIDIA GPU and its driver (built here on an L40S, driver 580, CUDA 13.0). This repository holds the code; the scans, the AI model's weights, the results and NVIDIA's Omniverse template are fetched or made by the steps below.

```bash
# 1. Tools, in ~/.local/bin: uv (Python), and Node.js for the web app
curl -LsSf https://astral.sh/uv/install.sh | sh
#    Node.js 22 or newer from https://nodejs.org (this was built with Node 26)

# 2. The backend's Python environment (PyTorch for CUDA 13 comes from the index in uv.toml)
uv venv --python 3.11 .venv && uv pip install -r requirements-dev.txt

# 3. The AI model: MONAI's wholeBody_ct_segmentation bundle (built with version 0.2.7) into models/
.venv/bin/python -m monai.bundle download --name wholeBody_ct_segmentation --version 0.2.7 --bundle_dir models

# 4. Check the GPU, then start the backend and import a scan (Quick start below)
.venv/bin/python scripts/gpu_check.py
./scripts/run_backend.sh

# 5. The Heart Explorer: build it, then build its presentation of a segmented scan
cd frontend/heart-explorer && npm ci && npm run build && cd ../..
.venv/bin/python scripts/present.py --dataset <id>    # the dataset id from the catalog, after step 4's segmentation

# 6. The Omniverse app (optional): NVIDIA's kit-app-template at Kit 110.4.1 plus our app and extension
scripts/omniverse_app.sh install     # accept NVIDIA's licence terms when the build asks
```

After changing the Omniverse extension in `omniverse/`, run `scripts/omniverse_app.sh export` to copy it into `omniverse-app/` before committing.

## Quick start

```bash
./scripts/run_backend.sh      # API on http://127.0.0.1:8000, this machine only (interactive docs at /docs; see Production and security)
./scripts/run_viewer.sh       # MedVerse XR app; the MedVerse XR panel docks right of the viewport
```

The browser client is at **http://127.0.0.1:8000/viewer/**. This VM has no web browser, so open it one of two ways:

- **In VS Code:** run **Simple Browser: Show** from the command palette and enter that URL.
- **From your own computer:** start an SSH tunnel with `ssh -L 8000:127.0.0.1:8000 <you>@<vm>`.

To start the backend automatically whenever you log in, install the included user service (and remove it with `systemctl --user disable --now medverse-backend`):

```bash
systemctl --user link "$PWD/scripts/medverse-backend.service" && systemctl --user enable --now medverse-backend
```

In the **MedVerse XR** panel, or the same sections of the web viewer:

1. **Dataset browser** → choose *SlicerHeart 4D cardiac CT* → **Import**. The 1.27 GB download happens once, is checksum-verified and is cached.
2. **Imaging and AI segmentation** → **Run AI segmentation**. All 21 phases take about 35 s on the L40S, and the 3D scene then loads automatically.
3. **Segmentation results**:
   - click an organ in the viewport, or its name, to select it and make it glow
   - **Focus** fades everything else and frames that organ
   - the checkboxes show and hide organs
   - **Play** / **Pause** and the phase slider run the heartbeat (one beat per second)
   - **Front view** resets the camera
4. **CT slices**:
   - pick **Axial**, **Coronal** or **Sagittal** and a window preset (cardiac, soft tissue, lung, bone)
   - drag the slider to move through the scan (the mouse wheel also works over the image in the browser)
   - the slice follows the heartbeat and outlines the structures shown in 3D; **Focus** moves all three slices to the focused organ and outlines only that organ
   - **Show in 3D** places the slice in the 3D view; **AI labels** toggles the outlines

The desktop app opens the newest segmented scene when it starts, as the browser viewer does. Under **Segmentation results**, **Look** switches the desktop app between teaching colors and realistic tissue, and **Photoreal** turns on RTX path tracing, which is clearest with the heartbeat paused.

The same workflow from the command line, without the viewer:

```bash
.venv/bin/python scripts/demo.py                    # import the sample, segment, print volumes and EF
.venv/bin/python scripts/demo.py --dataset <id>     # re-segment an existing dataset
```

The first launch of the viewer on a new machine compiles RTX shaders, which takes 5–8 minutes.

## Presenting to a client

The Heart Explorer is a simpler, self-contained page about one segmented scan:
- a realistic, beating heart with a "look inside" cut and a "take apart" slider. It moves smoothly through the beat rather than stepping through the scan's 21 moments: each part is one detailed mesh (up to 60,000 triangles) whose motion was tracked on the GPU, and the page blends between the moments every frame. Its surface is shaded as tissue, with baked ambient occlusion in the folds, yellow fat in the heart's grooves, darker patches and soft undulations under a wet coat, all moving with the tissue as it beats, and light scattering in the flesh: the edge between light and shadow warms to red and thin edges glow where a light behind them shines through
- an **ultra** quality level on strong graphics cards such as this machine's: twice the screen's resolution in each direction, and 4096-pixel soft shadows. The page picks it from the card's name and steps down by itself if frames come too slowly
- plain-language cards for each part, with volumes as everyday amounts ("about ¾ of a cup")
- **The heart's own artery**: in the realistic look the front coronary artery (the LAD) runs down the heart's front, carried with the beat. The scan does not show it, so its course is worked out from the model: the groove over the wall between the ventricles, where the surface is as close to one ventricle as to the other. In a heart attack a clot blocks it and the artery beyond turns dark; opening it puts a wire stent there, which stays. The Omniverse RTX view path traces the artery, clot and stent too
- **Oxygen** (controls): which blood carries oxygen. The parts holding oxygen-rich blood (left atrium and ventricle, aorta) turn red and those holding oxygen-poor blood (vena cava, right atrium and ventricle, pulmonary artery) blue, each named with "oxygen-rich" or "oxygen-poor", the heart's wall and the rest faded and the blood cells flowing in the same colors. A key explains it, pointing out the pulmonary artery, an artery that carries oxygen-poor blood, and **True colors** swaps blue and red for blood's real dark and bright reds. The Omniverse RTX view colors the blood the same way, and the tour's "Two pumps side by side" step uses it
- **Blood flow**: red blood cells, each a dimpled disc tumbling as it goes, loop through the heart: dark red from the body to the lungs and bright red back out to the body in the realistic look, blue and red in the colored one. They surge as the heart squeezes and drift while it fills, so it follows the beat itself: slower for a weak pump, in fits for an irregular one, with each tap of a viewer pacing it
- **CT in 3D**: the scan itself as a 3D rendering, with density setting what shows and the AI's labels setting the colors; "Look inside" cuts it open, and the organ buttons peel it (Bones off strips the rib cage away)
- **Silent by design**: the page plays no sound at all (no narrator, heartbeat, breathing, monitor beeps, alarms or chimes), so it presents the same from the VM's remote desktop, which has no sound output, as from a laptop. The tour and the operations tell themselves in on-screen captions, each held for its reading time
- **Try this** hints while exploring, each with a button that does it
- **The heartbeat line** in the controls: drag along it to stop the heart at any moment and watch it fill and squeeze; **←** and **→** step through the beat while exploring. A chamber's card has the same line, with **Show it full** and **Show it squeezed**
- **Pick on the CT**: point at a CT slice to see what the AI found there in plain words ("Left ventricle · blood made bright by contrast dye"); clicking it opens that part's card, marks the spot in 3D and turns the other two slice directions through it. Scrolling over the image moves through the body
- a captioned guided tour that tells itself: one journey, from a breath of air to the heart and round the body. Air streams down the windpipe into the lungs as the chest breathes (and back out, greyer, carrying carbon dioxide); its oxygen passes into the blood; the oxygen-rich blood enters the left atrium, drops into the left ventricle and is squeezed out through the aorta to the body; it comes back oxygen-poor through the vena cava to the right atrium and ventricle, and is pumped up the pulmonary artery to the lungs for more. Then the whole loop at once, what makes each beat, the heart's own arteries and a heart attack, and how the model was built from the CT scan. Each line comes up as a caption, held for its reading time, and the view shows it: the tour is played as a film: the controls bar is put away (Explore has it), the caption is a narrow card of subtitles, one line at a time, with a bar per line to go back to one, and the camera turns to face the parts the line is about and fills the space the panels leave free with them (measured on screen: right of the tour's card, below the top bar), from an angle chosen for the line where one shows it best (the left atrium from above and to the left, over the lung; the aorta side on from the left; the left heart from the left, the pumps' outflow from the front and above) and otherwise from the side they face but never more than 65° round from the front or 30° above it, so the heart stays upright and its left and right where the front view has them; it then drifts slowly round them to show their depth, and with the lungs on show it frames them whole, the rest fades, and each part's name tag pops up and the part lights up as the reader reaches its name (at reading pace), staying named while it stays in view. Up close (measured to the part being looked at), the blood cells shrink and turn see-through, smaller still in the tour, so they don't hide the part being named. The steps about the heart alone (what makes it beat, its own arteries) leave the ribs and lungs out of the way. Clicking a part, during the tour or while exploring, selects it and its card says what it is and does; the tour keeps playing. A journey map in the tour's card (Air → Lungs → Left heart → Body → Right heart, and back) lights up the stretch being told; clicking a stop there, or a line's bar under the caption, goes back to it, and **Pause**, **Back** and **Next** step through by hand.
- a 3-question quiz that follows the tour's journey (where blood from the lungs enters the heart, the pump to the body, the vessel to the lungs), answered by clicking the model, or the CT
- **Operate** (scans of a whole heartbeat): three patients, each with one of What if?'s problems, and the operation that fixes it, done step by step on the model while the card says what to do and the bedside monitor shows the heart's state. Each begins with what the disease does in the body, told in captions a part at a time and shown as it is told: what goes wrong (a cracked plaque's clot blocking a heart artery; the beat's electrical signal held up on its way down; stray sparks from the lung veins), what happens in the body (the starved muscle and its pain; a slow heart's tiredness, dizziness and fainting; quivering atria and a fluttering, irregular pulse, with the monitor lit up), why it matters (muscle dying by the minute; falls, or the heart stopping; clots and strokes) and how the operation helps; any part can be told again, and **Start the operation** begins it. **Heart attack → angioplasty and stent**: inject X-ray dye, which runs down the artery and stops dead at the clot; click where it stops, hold to thread a wire past it, then hold to inflate a balloon wrapped in a stent and let go in the gauge's green zone (8-16 atmospheres; too much and the balloon is let down, too little and the clot still narrows the artery): the clot is squashed, the stent stays, blood reaches the starved muscle and the raised line on the monitor settles; a second injection of dye runs all the way down. **Slow heartbeat → fitting a pacemaker**: click below the left collarbone to make a pocket, hold to guide one lead down a vein into the right atrium and a second through the valve to the right ventricle's tip, then switch it on: the heart goes from 40 to a steady 70, each beat on the monitor starting with the pacemaker's sharp spike. **Irregular heartbeat → catheter ablation**: stray electrical sparks flicker out from where the veins from the lungs join the left atrium and wander across it; hold to guide a catheter up from the leg through the right atrium and across into the left, then click each glowing spot around the right and then the left veins from the lungs to scar them: each ring's sparks stay trapped inside it, and the rhythm settles. Instruments are drawn over the heart as on an X-ray, the parts involved are named, and **Do it for me** does a step for a presenter in a hurry. **X-ray** shows the operation as on the cath lab's screen: grey, in the round field of the X-ray's image intensifier, bone, metal and dye dark on a pale field (the dye stops dead at the clot, as on an angiogram), with the view's angle named as cardiologists name them (LAO or RAO, cranial or caudal) as the heart turns. When it is done, the card compares the patient's heart rate, blood pressure and oxygen before and after, with the time taken and the best time so far for that operation (kept in the browser). The opening screen's **Perform an operation** goes straight there.
- **Breathing** (controls): the lungs fill and empty 14 times a minute, mostly downwards as the diaphragm drops, the rib cage widens and lifts, and the heart and vessels ride down a few millimetres. Puffs of air stream in from above the scan, down the windpipe and into both lungs as they fill, and back out, greyer, as they empty with each breath. An illustration, as the scan was taken holding a breath; it holds when the beat is paused, and the Omniverse RTX view breathes with it
- **Puzzle**: the heart's eight parts lie scattered and the viewer drags each one onto its glowing outline. A piece snaps in when let go close enough, the card says what each part does as it goes in, and a clock keeps the best time on that computer. **Help me** places the next piece. When the heart is whole it turns realistic again and starts to beat
- **Presenter pen** (**D**, or the pen button): draw over the screen to point something out; strokes fade after a few seconds
- **Heart monitor**, top centre under the top bar (over the page's own half while the RTX view is open): a typical ECG trace sweeping in time with the scan's beat, its spike at the fullest moment, when the ventricles start to squeeze, with the heart rate; the tour's "The spark of each beat" step explains it. A click (or **M**) opens it into a **bedside monitor**: under the ECG, the arterial blood pressure wave (a sharp rise, a rounded top and the notch where the outflow valves shut, the "dub") and the pulse oximeter's softer wave, with heart rate, blood pressure (and its mean), oxygen saturation and, while breathing, the breathing rate. They follow What if?: lower pressure and a weaker pulse for a weak pump, no pulse and dashes when the heart stops but a pressure bump with each chest compression, the raised line of a heart attack
- **The CT beats too**: in "CT in 3D" and in the CT slices, the scan moves with the heartbeat, carried by the motion tracked from the AI's labels (a 2 MB motion file with the presentation)
- **Full-size outline** (**O**): a glowing outline of the heart at its fullest around the beating model, so the squeeze shows as the gap between them
- **What if?** (Explore, **W**): the scanned heart beating as it would with a common problem: a **weak pump** (heart failure: the ventricles squeeze 40% as far, at 90 bpm), **racing** (150 bpm), **slow** (40 bpm) or an **irregular** rhythm (atrial fibrillation: the beats come at random, about 100 a minute on average, the upper chambers barely move, and the heart monitor loses the small wave before each spike and ripples instead). **Pacemaker** hands the beat to the viewer: the heart waits, nearly full, and each tap on it (on the page or in the RTX picture), on **Beat** or on **T** sets off one beat, with its spike on the monitor; the panel shows the rate of the taps against a resting heart's 60 to 100. **Heart attack** blocks the artery feeding the front of the heart: a wedge of the main pump's wall at its front and tip, through all its layers, turns dusky and stops squeezing (the healthy muscle around still pulls it along), the monitor shows the raised line after each spike (ST elevation), and a clock counts the time without blood while the patch slowly grows, “time is muscle”. **Open the artery** places a stent: the muscle recovers and the panel says how long it took. In the RTX view the patch stops squeezing and darkens too. **Heart stops** is a cardiac arrest to save: the heart goes into ventricular fibrillation, its surface quivering in patches, the monitor turning red with a chaotic trace, and the blood stopping. Each tap on the heart, on **Push** or on **T** is a chest compression that squashes the heart between breastbone and spine and pushes the blood on, and the panel counts them and coaches the pace (100 to 120 a minute). **Shock** charges the defibrillator, flashes the screen and throws a spike on the monitor, and the heart beats again. The RTX view quivers and squashes along with it. The model eases into each one; the panel gives the heart rate, the blood each beat pumps and the liters a minute, and the heartbeat line, a chamber's card and its pumping-strength gauge follow, the card's chart and gauge with the scan's own values faintly behind. The Omniverse RTX view beats the same way. The tour shows the weak pump in its own step. Each is an illustration made from this scan, not a diagnosis
- **Ride along** (Explore): the camera follows one blood cell, larger than the rest and in slow motion, round its whole loop with the heart cut open: up the vena cava, through the right atrium and ventricle, out to the lungs where it turns bright red, back through the left atrium and ventricle and out of the aorta. A caption says at each of its ten stops what is happening to it and whether it carries oxygen, and the part it is in is named. Turning the view, or **Stop the ride**, leaves the camera where it got to
- **Light** (controls): swings the key light round the heart, to the side or behind it; the soft fill dims as it goes, so the heart falls into shadow and its thin edges glow red where the light shines through. The Omniverse RTX view's light swings with it
- **Measure** (Explore): click two points on the anatomy and a ruler between them gives the distance in millimetres and centimetres, drawn over the tissue so it stays in sight; a third click starts a new one, Escape puts it away
- **Save a picture** or **record a six-second clip** of the 3D view (camera and record buttons, top right), captioned, for the client to keep. On the shared claude.ai page the viewer confirms each save
- **Omniverse RTX** (green button, top bar): the right half shows the same view rendered live by the Omniverse desktop app with RTX ray tracing, the heart as large as on the page, following every turn, the beat, the look, layers, take-apart and look-inside. **Cinematic** switches the app to path tracing with depth of field and holds a still of that moment, which sharpens in three passes over about 0.7 s; the idle spin stops for it. **Light** swings the scene's lights around the body and dims the soft fill as they go, so the ray-traced shadows and the glow through thin tissue move. **Glass** turns the heart's wall to glass around the blood in its teaching colors, which RTX bends light through. With **Blood flow** on, the red blood cells are in the RTX scene too, path traced where they flow, so they show in the opened chambers, through the glass and on a ride along. Dragging the RTX picture turns the heart, as on the page, and the mouse wheel zooms; pointing at a part names it, and clicking it shows what it does and makes it glow in RTX (in the quiz, clicking answers); in a path-traced still the click also focuses the lens on that point, opened wide so everything nearer and further falls out of focus. **Compare** lays the page's own WebGL rendering of the very view a frame shows over the RTX picture, up to a divider to drag (or move with the arrow keys): the browser's best against Omniverse, from the same camera at the same moment, which is why it holds the beat while on. **Show me** plays a 44-second captioned reel of all this in plain words (real-time ray tracing, the light sweeping round, glass, a path-traced still, the comparison with the divider sweeping across) and hands the view back when anything is touched. The camera button in the panel saves the RTX picture, and **Film** has the app render a six-second turn around the beating heart, frame by frame at 1280 × 720, as an MP4 to keep: with real-time ray tracing in about 14 s, or path traced with depth of field in about 40 s when **Cinematic** is on. Each frame shows in the panel as it is rendered, with how many are left and a **Stop**; the finished film plays in the panel, looping, with **Save film**. Only offered when the page comes from this backend with the desktop app running on the same machine, so not on the shared claude.ai page

How the RTX panel works: the page posts its view to the backend (`/api/live/state`, thirty times a second at most). The desktop app asks for the next view with `wait`, so the backend answers the moment the page sends one; the app applies what changed on Kit's session layer, renders at the panel's size and posts the frame back (`/api/live/frame`), and the page, which has already asked for the next frame the same way, shows it once decoded. Frames are read straight from the GPU into memory and turned into JPEG on a worker thread; the next frame is already being read back as one is sent, and sending a frame doubles as asking for the page's newest view. A frame due within a couple of the app's updates is waited for update by update, since a short wait at the backend overshoots by one. A capture takes the next frame Kit finishes, and the two after a change still began before it: so a frame of a change goes out at once (a drag keeps its pace), labelled with the view before, and once the view stops changing a frame rendered three frames on, which surely shows it, follows; a paused view then gets one more, cleaner frame. The link starts only once the app has docked its panel and opened its first scene, since the page's view may open a scene and resize the viewport. While the panel is open the app's viewport is a stage: no grid, axes or CT plane, and the page's dark backdrop instead of the dome light's sky; it gets the editor's settings back when the panel closes. The presentation build writes the scene the app renders, `presentation/showcase.usd`: each part as a smooth mesh time-sampled through the beat, with OmniSurface tissue (light scattering under the surface, a wet coat) through the project's own MDL material, `backend/mdl/MedVerseTissue.mdl`, written beside the scene: it adds what the page's shader draws, mottled colour and fine bumps from noise at each point's resting position (so the pattern stays on the tissue as it beats) and yellow fat in the heart's grooves from the baked occlusion, read from the `rest` and `openness` primvars, so ray tracing has the same detail to light, key, rim and dome lights, and an anterior and a cinematic camera. The app keeps rendering while minimized (`app.renderer.skipWhileMinimized = false` in its `.kit` file), and its **Omniverse RTX** panel section has **Follow the web page**, **Cinematic RTX**, **Turntable**, **Take apart** and **Look inside**. While the panel is open the page draws its own, half-covered view at the screen's resolution rather than supersampled, which leaves more of this machine to Omniverse (Chrome went from up to two cores to under one). In Chrome on this machine the panel shows about 23 frames a second while the heart beats and turns (the app sends up to 30, about 26 when only the beat moves), 19–27 during a drag, and a change on screen within about 0.1 s; fewer while other programs use the GPU or the CPU (this VM has 4 cores, shared by Kit and the browser). Path tracing gathers four samples a pixel in each frame, so stills and films take a quarter of the frames. A film is asked for in the page's view (`film`, an id): the app orbits the camera about the view's target, steps the beat on at the page's heart rate, renders each frame (3 real-time frames, or 6 path-traced at four samples a pixel, for each film frame) and posts it as an RTX frame marked with the film, (the next frame renders while one uploads), and the backend feeds the frames to ffmpeg (bundled by `imageio-ffmpeg`) as they arrive, so the H.264 MP4 is ready a moment after the last. Only the latest film is kept, in `data/films/`. A backend restart is picked up by the app, which takes any view other than the one it has.

Build it from the browser viewer (**Create client presentation**, under the results) or with `.venv/bin/python scripts/present.py`, which takes about 30 s for the 4D sample (motion tracking of 20 moments takes about 7 s of it on the GPU). It then opens at **http://127.0.0.1:8000/present/**, which shows the presentation built most recently; `/present/<dataset>/` opens a particular one. A scan of a single moment, such as the *3D Slicer cardiac CTA* sample, works too: the heartbeat controls and steps drop out. The export crops the CT to the labelled chest and keeps it to about 7 million voxels, so the page's data stays near 18 MB: 11 MB of it the detailed, moving 3D model and 2 MB the motion that moves the CT. The page needs no backend once built: its data is in `data/processed/<dataset>/presentation/`, and the same files were published as a private claude.ai page that you can share from its **Share** menu.

With more than one presentation built, the page offers a **patient picker** (top bar and opening screen): switching restarts the tour, quiz or exploration for the new heart. To host the Heart Explorer anywhere, without this backend, build a static site with every presentation:

```bash
.venv/bin/python scripts/present.py --bundle site/ --dataset <first-patient-id>
```

`site/` then holds `index.html` and `data/` (the first patient, with `patients.json` listing the rest under `data/patients/`). Copy it to any web server, S3, Netlify or an intranet share. The shared claude.ai page is published from the same files.

The Heart Explorer is a React app in [frontend/heart-explorer/](frontend/heart-explorer/): Vite, React 19 and TypeScript, with React Three Fiber and drei for the 3D view and zustand for state. Install once, then:

```bash
cd frontend/heart-explorer
npm install
npm run dev      # http://localhost:5173, with hot reload; data comes from the backend's newest presentation
npm test         # unit tests (Vitest): slice orientation and picking, the blood route, the beat's stages, the scan's look, the puzzle's layout and scoring, the tour, quiz and hints, the heart conditions' squeeze and rhythm, data decoding
npm run build    # type check, tests, then dist/index.html: one self-contained page, served at /present/
```

| Folder | Contents |
|---|---|
| `src/three/` | The 3D scene: `Stage` (canvas, renders only when something changes), `CameraRig` (controls, lights, camera moves), `Anatomy` (the model, picking), `Labels` (keeps the name tags over their parts), `SlicePlane` (with the point picked on the CT), `BloodFlow` with `blood.ts` (the route), `AirFlow` (air in and out of the lungs, with Breathing), `Operation` (the operations' instruments, the spots to click, scars and sparks, and what the RTX view is sent of them), `Coronary` (the front coronary artery, its clot, stent and dye), `ScanVolume` (the ray-marched CT), `Build` with `build.ts` (the puzzle: scattering, dragging, outlines, snapping), `Outline` (the full-size outline, with `ghost.ts`), `Capture` (pictures and clips), `LiveLink` (sends the view to the Omniverse app for the RTX panel), `Driver` (heartbeat and its rhythm, blending the moments, scan sweep, quality fallback), `anatomy.ts` (materials, looks, morphing through the beat and a heart condition's weaker squeeze, take-apart, cut) and `tissue.ts` (baked occlusion, tissue, fat and bump shading) |
| `src/ui/` | Panels: top bar, heart monitor, controls dock with the heartbeat line, What if? (`WhatIf`), organ card with its draggable volume chart, tour and quiz captions, the operations' card (`OperateCard`), CT scan card, the puzzle's card, name tags, presenter pen, welcome screen, the Omniverse RTX panel and its showreel (`reel.ts`) |
| `src/state/` | The zustand store with every action, the tour steps and quiz, startup and keyboard shortcuts |
| `src/data/` | Loading the presentation files, the plain-language text and the tissue colors |

On a Zoom call:
1. **Share your screen** with the Heart Explorer full screen (**F**). **O** draws the heart's full-size outline to show the squeeze, and the record button saves a short clip to send afterwards. The tour tells itself in captions: start it and let it play, or step it with **→** and **←**; pause the heartbeat with **Space**; **B** toggles the blood flow, **V** the CT in 3D and **P** pauses or plays the tour; while exploring, **W** opens **What if?** to show a weak, racing, slow or irregular heart, or to hand the client the beat with **Pacemaker** (they tap, it beats). Press **D** and circle what you are talking about; **Esc** puts the pen down. In Zoom's share options, tick **Optimize for video clip** to keep it smooth (the page is silent, so there is no sound to share).
2. **Operate live.** Open **Operate** and do the heart attack's stent while you talk: inject the dye and let the client see it stop dead at the clot, thread the wire, inflate the balloon into the green zone, and inject again to show the artery open; the card ends with the patient's vitals before and after. Use **Do it for me** to move on quickly.
3. **Hand over control.** Paste the shared link in the chat so the client can open it themselves, or give them Zoom's remote control. Then ask them to fit the pacemaker or do the ablation, to take the quiz, or to beat your time at the puzzle or an operation, while you watch. A link ending in `#tour`, `#explore`, `#build` (the puzzle), `#operate` or `#quiz` opens straight in that mode.
4. **Show the engine.** Press **Omniverse RTX** on the page (the desktop app must be running), then **Show me** for the captioned reel, or drive it yourself: turn the heart and the RTX render follows; press **Cinematic** for a path-traced still, drag **Light** around the body and press **Glass**; the client can turn the heart by dragging the RTX picture itself. An operation done with the RTX view open is path traced there too (the metal stent, the titanium pacemaker, the glowing sparks and scars). Press **Film** for a six-second Omniverse video to send them afterwards. The browser viewer runs the AI on a scan live (about 35 s).

The page lowers its quality by itself (shadows, then resolution) if a laptop struggles while screen sharing. The page has no sound, so presenting from the VM's remote desktop loses nothing.

## How it fits together

```
 CT file (.seq.nrrd 4D, .nrrd, .nii(.gz), .mha, DICOM series)
   │
   ▼
 backend/  FastAPI ── jobs.py: one GPU worker, progress polling
   ├─ segmentation.py   MONAI SegResNet (wholeBody_ct_segmentation, 1.5 mm), per phase
   ├─ scene.py          mask cleanup → VTK surfaces → USD meshes, materials, lights, camera;
   │                    time-sampled heart for 4D; EDV / ESV / EF
   ├─ imaging.py        CT slices: radiological orientation, window presets, label outlines
   ├─ presentation.py   Heart Explorer data: detailed meshes and heart surface, compact CT and labels
   ├─ showcase.py       the RTX showcase scene for Omniverse: time-sampled meshes, OmniSurface tissue, lights
   ├─ mdl/              MedVerseTissue.mdl: OmniSurface with the page's tissue detail, for RTX
   ├─ motion.py         4D: the beat tracked on the GPU (multi-channel demons registration of the
   │                    labels), so each part keeps its vertices through the beat: morph targets;
   │                    inverted, it also moves the CT itself through the beat
   ├─ occlusion.py      ambient occlusion baked per vertex on the GPU, for shading and fat in grooves
   ├─ film.py           films of the RTX view: JPEG frames into an H.264 MP4 with ffmpeg, as they arrive
   ├─ glb.py            glTF writer with a morph target per moment (then gltfpack: quantized, meshopt)
   └─ anatomy.py        which model labels form each structure, colors, opacity
   │
   ▼
 data/processed/<dataset>/  labels/phase_NN.nii.gz · scene-<time>.usd · scene-<time>.glb · scene.json
   │
   ├─▶ omniverse/  Kit 110.4.1 app "medverse.editor" + extension "medverse.anatomy"
   │               (client.py → HTTP API, scene.py → viewport actions, slices.py → CT slices
   │                in a dynamic texture, live.py → follows the Heart Explorer and sends RTX
   │                frames back through /api/live, window.py → panel)
   ├─▶ frontend/   browser client served at /viewer/ (three.js; one glTF node per phase, "key@NN")
   └─▶ frontend/heart-explorer/   Heart Explorer, a React app: served at /present/, published as a shareable page
```

Viewer-side highlighting, focus, visibility and the slice plane are written to Kit's session layer, so they never change the scene file. For the slice viewer, the backend keeps the most recently opened CT in memory (about 1.8 GB for the 4D sample), which also lets a segmentation run skip re-reading it; the first slice of a new file takes a few seconds while it loads.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health`, `/api/ready` | Liveness; readiness: catalog, disk, GPU, page build (503 if not ready) |
| GET | `/api/gpus` | GPU memory, utilization and temperature |
| GET | `/api/samples` | Public cardiac CT scans available to import |
| POST | `/api/samples/{id}/import` | Create a dataset and download the sample (job) |
| GET / POST | `/api/datasets` | List / register datasets |
| POST | `/api/datasets/{id}/files` | Upload images (DICOM, NIfTI, NRRD, MHA; up to 2 GiB each): checked, scanned if configured, de-identified |
| DELETE | `/api/datasets/{id}` | Delete a dataset and everything made from it |
| GET | `/api/datasets/{id}/files/{name}/metadata` | Image geometry; technical DICOM tags only |
| POST | `/api/datasets/{id}/segment` | Run AI segmentation and build the 3D scene (job); body `{"file": ..., "phases": "all"\|"first"}` |
| GET | `/api/datasets/{id}/scene` | Structures, volumes, ejection fraction, USD path |
| GET | `/api/datasets/{id}/scene.usd` | The USD scene file |
| GET | `/api/datasets/{id}/scene.glb` | The same scene as glTF, for browsers |
| GET | `/api/datasets/{id}/volume` | Slice geometry: phases, slices per view, RAS bounds, window presets; `?file=` picks the CT file |
| GET | `/api/datasets/{id}/slice.png` | A CT slice: `view` (axial, coronal, sagittal), `index`, `phase`, `window`, `labels`, `structures` (comma-separated keys) |
| POST | `/api/datasets/{id}/presentation` | Build the Heart Explorer for a segmented dataset (job) |
| GET | `/viewer/` | The browser client |
| GET | `/present/`, `/present/{id}/` | The Heart Explorer: the newest one, or one dataset's |
| POST / GET | `/api/live/state` | The Heart Explorer's view for the Omniverse app; the app asks with `?after=<seq>`, the view it has, and `wait=<s>` to be answered as soon as the page sends another (204 if none came) |
| POST / GET | `/api/live/frame` | The app's newest RTX frame (JPEG or PNG; `pass` and `passes` for a path-traced still); the page asks with `after=<frame>&wait=<s>` for the next one, with `X-Frame`, `X-State`, `X-Pass`, `X-Passes` and `X-Render-Ms` headers. A POST with `after=<seq>` also brings back the page's view if it is another, saving the app a poll; with `film`, `index` and `of` the frame is also one of a film, and the reply's `filming` says whether to go on |
| GET | `/api/live/film` | The latest film of the RTX view, an MP4, once made |
| GET | `/api/live/status` | Whether the app is following, the newest frame, the app's own status, and the film's progress (`filming`, `encoding`, `ready`, `stopped` or `failed`) |
| GET | `/api/jobs`, `/api/jobs/{id}` | Job status and progress |

## Environment

| Part | Version / setting |
|---|---|
| GPU | NVIDIA L40S (pass-through, 44.4 GiB usable), driver 580.178, CUDA 13.0 |
| Python | 3.11 in `.venv`, managed with uv: `uv pip install -r requirements.txt` |
| PyTorch | 2.14.1+cu130. [uv.toml](uv.toml) routes PyTorch to the CUDA 13.0 index |
| MONAI / VTK / OpenUSD | 1.6.1 / 9.7.1 / usd-core 26.11 (scenes written in USD crate 0.8.0, which Kit's USD 25.11 reads) |
| glTF export / web 3D | trimesh 5.2 / three.js 0.170.0 (loaded from jsDelivr) |
| Heart Explorer | React 19.3, React Three Fiber 9.8, drei 10.7, three.js 0.182, zustand 5.0, Vite 8.3, TypeScript 5.9 (exact versions in `package.json`) |
| Omniverse | Kit SDK 110.4.1 via NVIDIA's kit-app-template in `omniverse/` (its own git checkout) |
| Tools in `~/.local/bin` | uv, cmake, ninja, git-lfs, Node.js 26 LTS, gltfpack 0.24 (compresses the Heart Explorer model; optional) |
| Browser | Google Chrome 156, installed system-wide (`/usr/bin/google-chrome`). The Vulkan switches put WebGL on the GPU, which this remote desktop's X server cannot: `google-chrome --use-angle=vulkan --enable-features=Vulkan --ignore-gpu-blocklist --start-maximized --app=http://127.0.0.1:8000/present/` |

After changing the app's `.kit` file or adding an extension, rebuild with `cd omniverse && ./repo.sh build`. Python edits to `medverse.anatomy` reload live in a running app.

## Tests

```bash
uv pip install -r requirements-dev.txt && .venv/bin/python -m pytest      # backend: slice and export orientation, label colors, motion tracking, morph-target glTF, baked occlusion, the live link and its films, access control, upload checks and de-identification, jobs across restarts
omniverse/_build/linux-x86_64/release/tests-medverse.anatomy.sh          # the Omniverse extension
```

## Data, model and licenses

- **SlicerHeart 4D cardiac CT** (`TruncalValve_4DCT.seq.nrrd`) comes from the SlicerHeart project's public TestingData release. SlicerHeart is BSD-3-Clause.
- **Cardiac CTA** (`CTA-cardio.nrrd`) comes from 3D Slicer's public sample data. Its checksum matches the one Slicer publishes.
- **AI model:** the MONAI `wholeBody_ct_segmentation` bundle (Apache-2.0), trained on the TotalSegmentator dataset. See `models/wholeBody_ct_segmentation/docs/data_license.txt`.
- **NVIDIA Omniverse Kit** is used under the NVIDIA Software License Agreement and the Omniverse product-specific terms.

## Production and security

The backend is built to run as a service, with these protections on by default.

**Access.** There is no sign-in, so the API answers this machine only: requests from any other address get 403, and the API refuses to start on a non-local address. Reach it from your own computer through SSH (`ssh -L 8000:127.0.0.1:8000 <you>@<vm>`) or VS Code port forwarding. To show the Heart Explorer to people without access to this machine, share its static copy (`scripts/present.py --bundle`, see [Presenting to a client](#presenting-to-a-client)), which needs no backend.

**Uploads.**
- **Formats:** each file must be the format its name claims, checked by its content. MetaImage and NRRD files that point at pixel data in other files are refused, as they could make the server read files it should not.
- **Limits:** each upload is capped at 2 GiB a file, 8 GiB a dataset and 2,000 files, plus a decoded-size limit so that a small compressed file cannot ask for a huge volume. An upload is also refused unless 4 GB of disk stays free.
- **Malware scanning:** the configured scanner is run on each file.
- **De-identification, before anything is kept:**
  - DICOM loses the patient, staff, institution, date and free-text attributes of the PS3.15 Basic Profile (in nested sequences too), its private tags and overlays. Its UIDs are replaced with keyed hashes, so a series still holds together.
  - NIfTI loses its description and extensions.
  - NRRD and MetaImage keep only their geometry fields.
- **Refusals:** DICOM marked as having text burned into its pixels is refused, and a refused upload leaves nothing behind.

**Records.** Every request (except the high-rate live link and health checks) goes to `data/logs/audit.jsonl`: who, from where, what and the outcome, with the request ID that each response carries in `X-Request-ID`. Accepted images and what was removed from them, and deletions, are recorded too. Jobs are saved to `data/jobs.json`, so their outcome survives a restart; a job cut short by one is marked failed. `DELETE /api/datasets/{id}` removes a dataset's images, labels, scenes and presentation.

**Responses.** Responses carry a Content-Security-Policy, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` and, over HTTPS, `Strict-Transport-Security`. Request bodies are limited to their kind (1 MB for JSON), and unexpected errors return only a request ID. `/api/health` is for liveness checks; `/api/ready` reports the catalog, disk, GPU and page build, and returns 503 when the service cannot work.

**Deploying.** Keep the API on `127.0.0.1`: with no sign-in it must not be reachable from other machines, and requests forwarded by a reverse proxy from elsewhere are refused too. Run one process (it owns the GPU and the live link), for example with the user service in `scripts/medverse-backend.service`. Set `MEDVERSE_DOCS=0` to hide the interactive API pages, and back up `data/` (catalog, images, results, `secret.key`, `jobs.json`, `logs/`).

| Setting | Default | |
|---|---|---|
| `MEDVERSE_HOST` | `127.0.0.1` | Address to listen on; only this machine's addresses are allowed |
| `MEDVERSE_DATA_DIR` | `data/` | Images, results, logs |
| `MEDVERSE_CORS_ORIGINS` | `http://localhost:5173` | Other web origins allowed to call the API |
| `MEDVERSE_MAX_UPLOAD_MB`, `MEDVERSE_MAX_DATASET_MB`, `MEDVERSE_MAX_IMAGE_MB`, `MEDVERSE_MAX_FILES` | 2048, 8192, 6144, 2000 | Upload, dataset, decoded image and file-count limits |
| `MEDVERSE_MIN_FREE_DISK_MB` | 4096 | Free space an upload must leave |
| `MEDVERSE_SCAN_COMMAND` | none | Malware scanner, `{path}` for the file; for ClamAV `clamdscan --fdpass --no-summary {path}` |
| `MEDVERSE_SECRET` | `data/secret.key` | Key for the DICOM UID hashes |
| `MEDVERSE_DOCS` | on | `/docs` and `/openapi.json` |
| `MEDVERSE_FORWARDED_ALLOW_IPS` | `127.0.0.1` | Proxies trusted for client address and scheme |

**What still needs work before clinical data.** The application cannot fix these by itself:
- **Encryption at rest.** Put `data/` on an encrypted volume, such as LUKS or the cloud provider's disk encryption.
- **Identity in pixels and file names.** Burned-in text is caught only when DICOM declares it, and file names are kept as uploaded, so give files neutral names.
- **No malware scanner on this machine.** ClamAV needs installing by an administrator; uploads are not scanned until `MEDVERSE_SCAN_COMMAND` is set.
- **Token-based access only.** There are no user accounts, single sign-on or per-dataset permissions.
- **One process.** It doesn't scale out across machines.
- **Clinical validation and approval.** These are still needed for the segmentation and the volume and ejection-fraction measurements, whose results are for education and visualisation, not diagnosis.
