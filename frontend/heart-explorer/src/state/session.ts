import { loadAnatomyScene, loadCt, loadManifest, loadPatients } from "../data/loader";
import type { Patient } from "../data/types";
import { AnatomyModel } from "../three/anatomy";
import {
  REDUCED_MOTION,
  SCAN_START,
  goToStep,
  requestView,
  resetScene,
  setExplode,
  setMode,
  showToast,
  chooseOperation,
  startBuild,
  startQuiz,
  useExplorer,
} from "./store";

const setLoad = (progress: number, text: string, failed = false) => useExplorer.setState({ load: { progress, text, failed } });

/** Load a patient's presentation and show it in place of the current one, which stays until then. */
export async function openPatient(patient: Patient): Promise<void> {
  const { model: shown, patient: before } = useExplorer.getState();
  useExplorer.setState({ patient, switching: Boolean(shown) });
  const name = patient.title || "the 3D heart";
  setLoad(0.02, `Loading ${name}...`);
  try {
    const manifest = await loadManifest(patient.base);
    const scene = await loadAnatomyScene(patient.base, manifest, (fraction) => setLoad(0.05 + 0.85 * fraction, `Loading ${name}...`));
    if (useExplorer.getState().patient !== patient) return; // another patient was chosen meanwhile
    setLoad(0.92, "Preparing the model...");
    const model = new AnatomyModel(scene, manifest);
    useExplorer.setState({
      manifest,
      model,
      switching: false,
      ct: null,
      ctError: null,
      scan: SCAN_START,
      scan3d: false,
      flow: false,
      selected: null,
      hovered: null,
      phase: 0,
    });
    setLoad(1, "Ready.");
    // Free the previous patient's GPU memory once the new one is on screen.
    if (shown) setTimeout(() => shown.dispose(), 1000);
    requestView("front", false);
    const { mode } = useExplorer.getState();
    if (mode === "tour") goToStep(0);
    else if (mode === "quiz") startQuiz();
    else if (mode === "explore") resetScene();
    else if (mode === "build") startBuild();
    else if (mode === "operate") chooseOperation(null);
    else if (!REDUCED_MOTION) {
      // On the opening screen the heart assembles itself.
      setExplode(0.9);
      setTimeout(() => setExplode(0, true), 500);
    }
    // Fetch the CT in the background so the scan views open instantly later.
    setTimeout(() => loadCt(patient.base, manifest).catch(() => undefined), 1500);
  } catch (error) {
    if (useExplorer.getState().patient !== patient) return;
    const message = `${name[0].toUpperCase()}${name.slice(1)} could not load. ${(error as Error).message}`;
    if (shown) {
      // Keep showing the patient that was on screen.
      useExplorer.setState({ patient: before, switching: false });
      setLoad(1, "Ready.");
      showToast(message);
    } else {
      setLoad(0, message, true);
    }
  }
}

/** Start the page: find its patients, open the first, and follow a #tour, #explore or #quiz link. */
export async function startExplorer(): Promise<void> {
  if (typeof DecompressionStream === "undefined") {
    setLoad(0, "This browser is too old to show the 3D heart. Please open the page in a current Chrome, Edge, Firefox or Safari.", true);
    return;
  }
  const patients = await loadPatients();
  useExplorer.setState({ patients });
  // Served by the MedVerse backend, the page can show the Omniverse app's RTX view beside its own.
  fetch("/api/live/status")
    .then((response) => (response.ok ? response.json() : null))
    .then((status) => useExplorer.setState({ rtxAvailable: Boolean(status && "omniverse" in status) }))
    .catch(() => undefined);
  await openPatient(patients[0]);
  if (!useExplorer.getState().model) return;
  const route = location.hash.slice(1);
  if (route === "tour" || route === "explore" || route === "quiz" || route === "build" || route === "operate") setMode(route);
}
