import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";

import { setRecording, showToast, useExplorer } from "../state/store";
import { saveFile } from "../ui/save";

const CLIP_SECONDS = 6;
const CLIP_WIDTH = 1920; // video encoders keep up at about this size
const CAPTION = "Heart Explorer · a heart rebuilt by AI from a CT scan · MedVerse XR";

// Set by Capture inside the 3D view; the top bar's buttons call it.
export const capture: { picture: (() => void) | null } = { picture: null };

/** The 3D view on the page's own dark background (the canvas itself is transparent), captioned. */
function compose(source: HTMLCanvasElement, target: HTMLCanvasElement, maxWidth = Infinity): void {
  const scale = Math.min(1, maxWidth / source.width);
  const width = Math.round(source.width * scale);
  const height = Math.round(source.height * scale);
  if (target.width !== width || target.height !== height) {
    target.width = width;
    target.height = height;
  }
  const context = target.getContext("2d")!;
  const glow = context.createRadialGradient(width * 0.58, height * 0.45, 0, width * 0.58, height * 0.45, 0.6 * Math.max(width, height));
  glow.addColorStop(0, "#123236");
  glow.addColorStop(1, "#08171a");
  context.fillStyle = glow;
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  const size = Math.max(12, Math.round(height / 50));
  context.font = `600 ${size}px system-ui, sans-serif`;
  context.fillStyle = "rgba(234, 244, 241, 0.72)";
  context.fillText(CAPTION, size, height - size);
}

/** While a clip records: draws each frame itself, then copies it into the video. */
function Recorder() {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const canvas = useMemo(() => document.createElement("canvas"), []);

  useEffect(() => {
    compose(gl.domElement, canvas, CLIP_WIDTH);
    const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 12_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onstop = async () => {
      setRecording(false);
      const saved = await saveFile("heart-explorer.webm", new Blob(chunks, { type: "video/webm" }));
      showToast(saved ? "Clip saved" : "The clip was not saved");
    };
    recorder.start();
    const timer = setTimeout(() => recorder.state !== "inactive" && recorder.stop(), CLIP_SECONDS * 1000);
    return () => {
      clearTimeout(timer);
      if (recorder.state !== "inactive") recorder.stop();
    };
  }, [gl, canvas]);

  // Priority 1 takes over the drawing from React Three Fiber, so the frame can be copied right after.
  useFrame(() => {
    gl.render(scene, camera);
    compose(gl.domElement, canvas, CLIP_WIDTH);
    invalidate(); // keep frames coming for the whole clip
  }, 1);

  return null;
}

/** Pictures and clips of the 3D view, for the viewer to keep. */
export function Capture() {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const recording = useExplorer((state) => state.recording);

  useEffect(() => {
    capture.picture = () => {
      // The drawing is still there right after a render, in the same task.
      gl.render(scene, camera);
      const canvas = document.createElement("canvas");
      compose(gl.domElement, canvas);
      canvas.toBlob(async (blob) => {
        if (!blob) return;
        const saved = await saveFile("heart-explorer.png", blob);
        showToast(saved ? "Picture saved" : "The picture was not saved");
      }, "image/png");
    };
    return () => {
      capture.picture = null;
    };
  }, [gl, scene, camera]);

  return recording ? <Recorder /> : null;
}
