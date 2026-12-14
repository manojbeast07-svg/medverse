/**
 * Whether this browser can draw the 3D heart: three.js needs WebGL 2, which is missing where a
 * browser's graphics acceleration is turned off, blocked by a policy, or has no graphics driver
 * (a remote desktop without a GPU, for one). Checked once, before the 3D view is made.
 */
export function canDraw3d(): boolean {
  try {
    const context = document.createElement("canvas").getContext("webgl2");
    if (!context) return false;
    context.getExtension("WEBGL_lose_context")?.loseContext(); // give it back: browsers allow only so many
    return true;
  } catch {
    return false;
  }
}
