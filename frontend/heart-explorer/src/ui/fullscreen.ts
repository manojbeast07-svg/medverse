import { showToast } from "../state/store";

export function toggleFullscreen() {
  const request = document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.();
  Promise.resolve(request).catch(() => showToast("Full screen is not available here"));
}
