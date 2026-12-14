import { Component, type ReactNode } from "react";

/**
 * In place of the page where the browser cannot draw 3D: what is wrong and how to put it right,
 * rather than a black screen.
 */
export function NoGraphics() {
  return (
    <div className="welcome" id="no-graphics" role="alert">
      <div className="welcome-inner">
        <p className="eyebrow">MedVerse XR · interactive demo</p>
        <h1>This browser can't draw the 3D heart</h1>
        <p className="lead">
          The Heart Explorer draws the heart with your computer's graphics (WebGL 2), and they are turned off or not available in this browser.
        </p>
        <ol className="fix-steps">
          <li>
            In Chrome or Edge, open <b>Settings → System</b>, turn on <b>Use graphics acceleration when available</b>, and relaunch the browser.
          </li>
          <li>Or open this link in another up-to-date browser: Chrome, Edge, Firefox or Safari.</li>
        </ol>
        <div className="actions">
          <button className="button primary" id="graphics-retry" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      </div>
    </div>
  );
}

/** Around the 3D view: should it fail to start (no graphics after all, or lost), the page says so. */
export class GraphicsBoundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("The 3D view could not start:", error);
    this.props.onFail();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
