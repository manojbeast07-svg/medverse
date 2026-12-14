import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const $ = (id) => document.getElementById(id);
const VENTRICLES = { left_ventricle: "Left ventricle", right_ventricle: "Right ventricle" };
const HIGHLIGHT_GLOW = 0.35;
const FOCUS_OPACITY = 0.08;
// Image columns (left to right) and rows (top to bottom) as RAS directions, as in backend/imaging.py:
// radiological convention, with the patient's right on the image left. Edges: left, right, top, bottom.
const SLICE_VIEWS = {
  axial: { columns: [-1, 0, 0], rows: [0, -1, 0], axis: 2, edges: "RLAP" },
  coronal: { columns: [-1, 0, 0], rows: [0, 0, -1], axis: 1, edges: "RLSI" },
  sagittal: { columns: [0, -1, 0], rows: [0, 0, -1], axis: 0, edges: "APSI" },
};
const AXIS_LETTERS = ["LR", "PA", "IS"]; // negative and positive end of each RAS axis

const state = {
  datasets: [],
  samples: [],
  datasetId: null,
  summary: null, // scene description from the backend
  anatomy: null, // loaded glTF scene
  structures: new Map(), // key -> { info, objects (one mesh, or one per phase), dynamic, material, visible }
  phase: 0,
  playing: false,
  clockStart: 0,
  selected: null,
  focused: null,
  busy: false,
  file: null, // CT file chosen for the slice viewer; null means the one the scene was built from
  slice: {
    datasetId: null,
    volume: null, // slice geometry from the backend
    view: "axial",
    index: { axial: 0, coronal: 0, sagittal: 0 },
    token: 0, // discards volume responses that a newer request has superseded
    requested: null, // newest slice still to load: { url, view, index }
    loading: null, // slice the image element is fetching
    shown: null, // slice the image element shows
  },
};

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.detail ?? `${response.status} ${response.statusText}`);
  return body;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// 3D view. Scenes are Z-up, in millimetres, centred on the heart.
const canvas = $("view");
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a2c30);
const camera = new THREE.PerspectiveCamera(35, 1, 1, 100000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x4a4c55, 1.6));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
keyLight.position.set(-150, 400, 350);
scene.add(keyLight);

let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = canvas.parentElement;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }).observe(canvas.parentElement);
  renderer.setAnimationLoop((time) => {
    if (state.playing) {
      const phases = state.summary.phases;
      // A frame's timestamp can precede the moment playback started; wrap into 0..phases-1.
      const elapsed = Math.floor(((time - state.clockStart) / 1000) * state.summary.time_codes_per_second);
      const phase = ((elapsed % phases) + phases) % phases;
      if (phase !== state.phase) showPhase(phase);
    }
    controls.update();
    renderer.render(scene, camera);
  });
} catch {
  $("viewer-message").textContent = "This browser cannot show 3D because WebGL is unavailable.";
}

// Scene

async function loadScene(datasetId) {
  if (!renderer) throw new Error("This browser cannot show 3D because WebGL is unavailable");
  setMessage("Loading 3D scene...");
  const summary = await api(`/api/datasets/${datasetId}/scene`);
  const gltf = await new GLTFLoader().loadAsync(
    `/api/datasets/${datasetId}/scene.glb?v=${encodeURIComponent(summary.created_at)}`,
  );
  if (state.anatomy) {
    scene.remove(state.anatomy);
    state.anatomy.traverse((object) => {
      object.geometry?.dispose();
      object.material?.dispose();
    });
  }
  state.anatomy = gltf.scene;
  scene.add(gltf.scene);
  state.summary = summary;
  state.datasetId = datasetId;
  state.selected = null;
  state.focused = null;
  state.structures = new Map(
    summary.structures.map((info) => [info.key, { info, objects: [], dynamic: false, material: null, visible: true }]),
  );
  // Animated structures have one node per phase, named "key@NN".
  gltf.scene.traverse((object) => {
    if (!object.isMesh) return;
    const [key, phase] = object.name.split("@");
    const entry = state.structures.get(key);
    if (!entry) return;
    entry.dynamic = phase !== undefined;
    entry.objects[entry.dynamic ? Number(phase) : 0] = object;
    entry.material = object.material;
    object.userData.key = key;
  });

  state.playing = summary.phases > 1;
  state.clockStart = performance.now();
  $("viewer-message").hidden = true;
  showPhase(0);
  frontView();
  setMessage(`Loaded ${summary.structures.length} structures from ${summary.source_file}`, "good");
  renderSidebar();
  renderResults();
  renderPlayer();
  openVolume(); // the new segmentation brings labels for the slices
}

function showPhase(phase) {
  state.phase = phase;
  for (const entry of state.structures.values()) {
    entry.objects.forEach((object, index) => {
      object.visible = entry.visible && (!entry.dynamic || index === phase);
    });
  }
  $("phase").value = phase;
  $("phase-label").textContent = `Phase ${phase + 1} of ${state.summary.phases}`;
  if (state.structures.get(state.selected)?.dynamic) $("selection").textContent = selectionText();
  updateSlice();
}

function frontView() {
  const box = new THREE.Box3();
  for (const entry of state.structures.values()) {
    if (entry.info.group === "Heart" || entry.info.group === "Vessels") box.expandByObject(entry.objects[0]);
  }
  const radius = Math.max(box.min.length(), box.max.length()) || 100;
  // Same viewpoint as the USD scene camera: the patient's front (+Y), superior (+Z) up.
  controls.target.set(0, 0, 0);
  camera.position.set(0, 3.6 * radius, 0);
}

function select(key) {
  state.selected = key;
  for (const [structureKey, entry] of state.structures) {
    const glow = structureKey === key ? HIGHLIGHT_GLOW : 0;
    entry.material.emissive.setRGB(...entry.info.color.map((value) => value * glow));
  }
  renderResults();
}

function focus(key) {
  for (const [structureKey, entry] of state.structures) {
    const faded = key !== null && structureKey !== key;
    const opacity = faded ? Math.min(entry.info.opacity, FOCUS_OPACITY) : entry.info.opacity;
    entry.material.opacity = opacity;
    entry.material.transparent = opacity < 1;
    entry.material.depthWrite = opacity >= 1;
    entry.material.needsUpdate = true;
  }
  state.focused = key;
  if (key !== null) {
    const entry = state.structures.get(key);
    const sphere = new THREE.Box3()
      .setFromObject(entry.objects[entry.dynamic ? state.phase : 0])
      .getBoundingSphere(new THREE.Sphere());
    const direction = camera.position.clone().sub(controls.target).normalize();
    controls.target.copy(sphere.center);
    camera.position.copy(sphere.center).addScaledVector(direction, 3.6 * sphere.radius);
    moveSlicesTo(sphere.center);
    select(key);
  }
  updateSlice(); // the slices outline only the focused structure
}

function setVisible(key, visible) {
  state.structures.get(key).visible = visible;
  showPhase(state.phase); // also redraws the slice outlines
}

// Clicking an organ selects it; dragging orbits the camera.
const raycaster = new THREE.Raycaster();
let pointerDown = null;
canvas.addEventListener("pointerdown", (event) => {
  pointerDown = [event.clientX, event.clientY];
});
canvas.addEventListener("pointerup", (event) => {
  const moved = pointerDown ? Math.hypot(event.clientX - pointerDown[0], event.clientY - pointerDown[1]) : Infinity;
  pointerDown = null;
  if (!state.anatomy || moved > 4) return;
  const rect = canvas.getBoundingClientRect();
  const pointer = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    1 - ((event.clientY - rect.top) / rect.height) * 2,
  );
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObject(state.anatomy, true).filter((hit) => hit.object.visible);
  // Look through translucent context (lungs, faded organs) to the organ behind it.
  const hit = hits.find((candidate) => candidate.object.material.opacity >= 0.5) ?? hits[0];
  select(hit?.object.userData.key ?? null);
});

// CT slices. The slice image doubles as the texture of a plane placed at the same spot in the 3D view.

const sliceImage = $("slice-image");
const sliceTexture = new THREE.Texture(sliceImage);
sliceTexture.colorSpace = THREE.SRGBColorSpace;
const slicePlane = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({ map: sliceTexture, side: THREE.DoubleSide, toneMapped: false }),
);
slicePlane.matrixAutoUpdate = false;
slicePlane.visible = false;
scene.add(slicePlane);

async function openVolume() {
  const slice = state.slice;
  const dataset = currentDataset();
  const token = ++slice.token;
  Object.assign(slice, { datasetId: dataset?.files.length ? dataset.id : null, volume: null });
  placeSlicePlane();
  renderSlices();
  if (!slice.datasetId) return;
  setSliceMessage("Loading CT volume...");
  try {
    const query = state.file ? `?file=${encodeURIComponent(state.file)}` : "";
    const volume = await api(`/api/datasets/${slice.datasetId}/volume${query}`);
    if (token !== slice.token) return;
    slice.volume = volume;
  } catch (error) {
    if (token === slice.token) setSliceMessage(error.message, "bad");
    return;
  }
  const windowName = $("window").value || "cardiac";
  $("window").replaceChildren(
    ...Object.entries(slice.volume.windows).map(([name, { width, level }]) =>
      el("option", { value: name, textContent: `${name[0].toUpperCase()}${name.slice(1).replace("_", " ")} (W ${width}, L ${level})` }),
    ),
  );
  $("window").value = windowName;
  // Start at the heart when its scene is loaded, otherwise in the middle of the scan.
  const center = sceneMatchesSlices() ? state.summary.center_ras_mm : null;
  for (const view of Object.keys(SLICE_VIEWS)) slice.index[view] = sliceIndexAt(view, center);
  renderSidebar();
  updateSlice();
}

function sceneMatchesSlices() {
  return Boolean(state.slice.volume && state.summary?.dataset_id === state.slice.datasetId);
}

function slicePosition(view, index) {
  const { axis } = SLICE_VIEWS[view];
  const [low, high] = state.slice.volume.bounds_ras_mm;
  return low[axis] + ((index + 0.5) * (high[axis] - low[axis])) / state.slice.volume.slices[view];
}

function sliceIndexAt(view, point) {
  const count = state.slice.volume.slices[view];
  if (!point) return Math.floor(count / 2);
  const { axis } = SLICE_VIEWS[view];
  const [low, high] = state.slice.volume.bounds_ras_mm;
  const index = Math.floor(((point[axis] - low[axis]) / (high[axis] - low[axis])) * count);
  return Math.min(count - 1, Math.max(0, index));
}

function moveSlicesTo(scenePoint) {
  if (!sceneMatchesSlices()) return;
  const center = state.summary.center_ras_mm;
  const point = scenePoint.toArray().map((value, axis) => value + center[axis]);
  for (const view of Object.keys(SLICE_VIEWS)) state.slice.index[view] = sliceIndexAt(view, point);
}

function sliceRequest() {
  const { datasetId, volume, view, index } = state.slice;
  const matches = sceneMatchesSlices();
  const params = new URLSearchParams({
    file: volume.file,
    view,
    index: index[view],
    // Follow the heartbeat when the loaded scene has the same phases as the scan.
    phase: matches && state.summary.phases === volume.phases ? state.phase : 0,
    window: $("window").value,
    labels: $("slice-labels").checked,
    v: state.datasets.find((dataset) => dataset.id === datasetId)?.scene?.created_at ?? "",
  });
  if (matches) {
    const shown = state.focused ? [state.focused] : [...state.structures.keys()].filter((key) => state.structures.get(key).visible);
    if (shown.length < state.structures.size) params.set("structures", shown.join(","));
  }
  return { url: `/api/datasets/${datasetId}/slice.png?${params}`, view, index: index[view] };
}

function updateSlice() {
  const slice = state.slice;
  if (!slice.volume) return;
  renderSlices();
  const request = sliceRequest();
  placeSlicePlane();
  if (request.url === (slice.requested ?? slice.loading ?? slice.shown)?.url) return;
  slice.requested = request;
  if (!slice.loading) loadRequestedSlice();
}

// One slice loads at a time; while playing, the newest phase waits for the previous image.
function loadRequestedSlice() {
  const slice = state.slice;
  const request = slice.requested;
  slice.requested = null;
  if (request.url === slice.shown?.url) return; // already on screen
  slice.loading = request;
  sliceImage.src = request.url;
}

sliceImage.addEventListener("load", () => {
  const slice = state.slice;
  slice.shown = slice.loading;
  slice.loading = null;
  // three.js keeps a texture's GPU storage size, so another view's image size needs new storage.
  const size = `${sliceImage.naturalWidth}x${sliceImage.naturalHeight}`;
  if (sliceTexture.userData.size !== size) {
    sliceTexture.dispose();
    sliceTexture.userData.size = size;
  }
  sliceTexture.needsUpdate = true;
  placeSlicePlane();
  setSliceMessage("");
  if (slice.requested) loadRequestedSlice();
});
sliceImage.addEventListener("error", () => {
  const slice = state.slice;
  slice.loading = null;
  setSliceMessage("Could not load this slice.", "bad");
  if (slice.requested) loadRequestedSlice();
});

function placeSlicePlane() {
  const { volume, shown } = state.slice;
  slicePlane.visible = Boolean(shown && sceneMatchesSlices() && $("slice-3d").checked);
  if (!slicePlane.visible) return;
  const { columns, rows, axis } = SLICE_VIEWS[shown.view];
  const [low, high] = volume.bounds_ras_mm;
  const center = state.summary.center_ras_mm;
  const middle = low.map((value, i) => (value + high[i]) / 2 - center[i]);
  middle[axis] = slicePosition(shown.view, shown.index) - center[axis];
  const extent = (direction) => {
    const i = direction.findIndex(Boolean);
    return high[i] - low[i];
  };
  // The plane's +x runs along the image columns and its +y towards the image top.
  const across = new THREE.Vector3(...columns).multiplyScalar(extent(columns));
  const up = new THREE.Vector3(...rows).negate().multiplyScalar(extent(rows));
  const normal = new THREE.Vector3().crossVectors(across, up).normalize();
  slicePlane.matrix.makeBasis(across, up, normal).setPosition(...middle);
  slicePlane.matrixWorldNeedsUpdate = true;
}

function renderSlices() {
  const { datasetId, volume, view, index } = state.slice;
  $("slices").hidden = !datasetId;
  for (const button of $("views").children) button.className = button.dataset.view === view ? "selected" : "";
  ["left", "right", "top", "bottom"].forEach((side, i) => ($(`edge-${side}`).textContent = SLICE_VIEWS[view].edges[i]));
  for (const id of ["window", "slice-index", "slice-labels", "slice-3d"]) $(id).disabled = !volume;
  if (!volume) return;
  $("slice-labels").disabled = !volume.labels;
  $("slice-3d").disabled = !sceneMatchesSlices();
  $("slice-index").max = volume.slices[view] - 1;
  $("slice-index").value = index[view];
  const position = slicePosition(view, index[view]);
  const letter = AXIS_LETTERS[SLICE_VIEWS[view].axis][position >= 0 ? 1 : 0];
  $("slice-label").textContent = `${index[view] + 1} / ${volume.slices[view]}, ${letter} ${Math.abs(position).toFixed(1)} mm`;
}

function setSliceMessage(text, tone = "muted") {
  $("slice-message").textContent = text;
  $("slice-message").className = tone;
}

// Panel

function currentDataset() {
  return state.datasets.find((dataset) => dataset.id === state.datasetId) ?? null;
}

function setStatus(text, tone) {
  $("status").textContent = text;
  $("status").className = tone;
}

function setMessage(text, tone = "muted") {
  $("message").textContent = text;
  $("message").className = tone;
}

function renderSidebar() {
  const items = state.datasets.map((dataset) => {
    const status = dataset.scene ? `3D scene, ${dataset.scene.phases} phase(s)` : "not segmented";
    const button = el("button", {
      textContent: `${dataset.name} | ${status}`,
      className: dataset.id === state.datasetId ? "selected" : "",
    });
    button.addEventListener("click", () => {
      state.datasetId = dataset.id;
      state.file = null;
      renderSidebar();
      openVolume();
    });
    return el("li", {}, button);
  });
  $("datasets").replaceChildren(
    ...(items.length ? items : [el("li", { className: "muted", textContent: "No datasets yet. Import a public sample below." })]),
  );
  $("samples").replaceChildren(
    ...state.samples.map((sample) => el("option", { value: sample.id, textContent: `${sample.name} (${sample.size_mb} MB)` })),
  );
  $("import").disabled = state.busy || !state.samples.length;

  const dataset = currentDataset();
  $("dataset-name").textContent = dataset ? dataset.name : "Select or import a dataset.";
  $("files").replaceChildren(...(dataset?.files ?? []).map((file) => el("option", { value: file.name, textContent: file.name })));
  if (state.slice.volume && state.slice.datasetId === dataset?.id) $("files").value = state.slice.volume.file;
  $("segment").disabled = state.busy || !dataset?.files.length;
  $("load").disabled = state.busy || !dataset?.scene;
}

function renderResults() {
  const summary = state.summary;
  $("results").hidden = !summary;
  if (!summary) return;
  $("function").replaceChildren(
    ...Object.entries(summary.function).map(([key, values]) =>
      el("p", {
        textContent:
          `${VENTRICLES[key]}: ejection fraction ${values.ejection_fraction_percent}% ` +
          `(EDV ${values.edv_ml} mL at phase ${values.ed_phase}, ESV ${values.esv_ml} mL at phase ${values.es_phase})`,
      }),
    ),
  );
  $("structures").replaceChildren(...[...state.structures.values()].map(structureRow));
  $("selection").textContent = selectionText();
  renderPresentation();
}

// The Heart Explorer: a simpler, shareable presentation of the loaded dataset for clients.
function renderPresentation() {
  const presentation = state.datasets.find((dataset) => dataset.id === state.summary?.dataset_id)?.presentation;
  $("present-build").textContent = presentation ? "Rebuild presentation" : "Create client presentation";
  $("present-build").disabled = state.busy || !state.summary;
  $("present-open").hidden = !presentation;
  if (presentation) $("present-open").href = presentation.url;
}

function structureRow(entry) {
  const { key, name, color, volume_ml: volume } = entry.info;
  const visible = el("input", { type: "checkbox", checked: entry.visible, title: `Show ${name}` });
  visible.addEventListener("change", () => setVisible(key, visible.checked));
  const swatch = el("span", { className: "swatch" });
  swatch.style.background = `rgb(${color.map((value) => Math.round(value * 255)).join(", ")})`;
  const nameButton = el("button", { textContent: name, className: key === state.selected ? "selected" : "" });
  nameButton.addEventListener("click", () => select(key));
  const focusButton = el("button", { textContent: "Focus" });
  focusButton.addEventListener("click", () => focus(key));
  return el(
    "tr",
    {},
    el("td", {}, visible),
    el("td", {}, swatch),
    el("td", {}, nameButton),
    el("td", { className: "volume", textContent: `${volume.toFixed(1)} mL` }),
    el("td", {}, focusButton),
  );
}

function selectionText() {
  const entry = state.structures.get(state.selected);
  if (!entry) return "Click an organ in the 3D view, or a structure name above, to select it.";
  const { name, group, volume_ml: volume, volumes_ml: volumes } = entry.info;
  if (!volumes) return `Selected: ${name} (${group}), ${volume.toFixed(1)} mL`;
  const low = Math.min(...volumes).toFixed(1);
  const high = Math.max(...volumes).toFixed(1);
  return `Selected: ${name} (${group}), ${volumes[state.phase].toFixed(1)} mL in this phase, ${low} to ${high} mL over the cycle`;
}

function renderPlayer() {
  const phases = state.summary?.phases ?? 1;
  $("player").hidden = phases < 2;
  $("phase").max = phases - 1;
  $("play").textContent = state.playing ? "Pause" : "Play";
}

// Backend jobs

async function refresh() {
  try {
    const [gpus, samples, datasets] = await Promise.all([api("/api/gpus"), api("/api/samples"), api("/api/datasets")]);
    const gpu = gpus.gpus[0];
    const gpuText = gpu
      ? `${gpu.name}, ${(gpu.memory_used_mib / 1024).toFixed(1)} of ${(gpu.memory_total_mib / 1024).toFixed(0)} GB in use`
      : "no GPU";
    setStatus(`Connected: ${gpuText}`, "good");
    state.samples = samples;
    state.datasets = datasets;
    if (!currentDataset()) {
      const ready = datasets.filter((dataset) => dataset.scene);
      state.datasetId = (ready.at(-1) ?? datasets.at(-1))?.id ?? null;
    }
  } catch (error) {
    setStatus(error.message, "bad");
  }
  renderSidebar();
  if (state.slice.datasetId !== state.datasetId) openVolume();
}

async function runJob(request, label, sceneFor = null) {
  state.busy = true;
  renderSidebar();
  try {
    const response = await request;
    let job = response.job ?? response; // imports also return the new dataset
    if (response.dataset) state.datasetId = response.dataset.id;
    while (job.status === "queued" || job.status === "running") {
      $("progress").value = job.progress;
      setMessage(`${label}: ${job.message}`);
      await new Promise((resolve) => setTimeout(resolve, 700));
      job = await api(`/api/jobs/${job.id}`);
    }
    $("progress").value = job.progress;
    if (job.status === "failed") throw new Error(`${label} failed: ${job.message}`);
    setMessage(`${label}: done`, "good");
  } finally {
    state.busy = false;
    renderSidebar();
  }
  await refresh();
  if (sceneFor) await loadScene(sceneFor);
}

function guard(promise) {
  promise.catch((error) => setMessage(error.message, "bad"));
}

$("import").addEventListener("click", () =>
  guard(runJob(api(`/api/samples/${$("samples").value}/import`, { method: "POST" }), "Import")),
);
$("segment").addEventListener("click", () => {
  const datasetId = state.datasetId;
  const body = JSON.stringify({ file: $("files").value, phases: $("phases").value });
  guard(runJob(api(`/api/datasets/${datasetId}/segment`, { method: "POST", body }), "AI segmentation", datasetId));
});
$("load").addEventListener("click", () => guard(loadScene(state.datasetId)));
$("present-build").addEventListener("click", () => {
  const datasetId = state.summary.dataset_id;
  guard(runJob(api(`/api/datasets/${datasetId}/presentation`, { method: "POST" }), "Client presentation").then(renderPresentation));
});
$("show-all").addEventListener("click", () => {
  for (const entry of state.structures.values()) entry.visible = true;
  focus(null);
  showPhase(state.phase);
  renderResults();
});
$("clear-focus").addEventListener("click", () => focus(null));
$("front").addEventListener("click", () => frontView());
$("play").addEventListener("click", () => {
  state.playing = !state.playing;
  // Resume from the phase on screen.
  state.clockStart = performance.now() - (state.phase / state.summary.time_codes_per_second) * 1000;
  renderPlayer();
});
$("files").addEventListener("change", () => {
  state.file = $("files").value;
  openVolume();
});
$("views").addEventListener("click", (event) => {
  if (!event.target.dataset.view) return;
  state.slice.view = event.target.dataset.view;
  updateSlice();
});
$("window").addEventListener("change", updateSlice);
$("slice-labels").addEventListener("change", updateSlice);
$("slice-3d").addEventListener("change", placeSlicePlane);
$("slice-index").addEventListener("input", (event) => {
  state.slice.index[state.slice.view] = Number(event.target.value);
  updateSlice();
});
$("slice-figure").addEventListener(
  "wheel",
  (event) => {
    const { volume, view, index } = state.slice;
    if (!volume) return;
    event.preventDefault();
    index[view] = Math.min(volume.slices[view] - 1, Math.max(0, index[view] + Math.sign(event.deltaY)));
    updateSlice();
  },
  { passive: false },
);
$("phase").addEventListener("input", (event) => {
  state.playing = false;
  renderPlayer();
  showPhase(Number(event.target.value));
});

refresh().then(() => {
  const dataset = currentDataset();
  if (dataset?.scene) guard(loadScene(dataset.id));
});
