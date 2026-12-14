import { OXYGEN_COLORS } from "../data/content";
import { setOxygen, useExplorer } from "../state/store";
import { CloseIcon } from "./icons";

const swatch = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

/** The key to the oxygen view: which color is which blood, and where each goes. */
export function OxygenCard() {
  const oxygen = useExplorer((state) => state.oxygen);
  const shown = useExplorer((state) => state.oxygen !== null && state.mode === "explore" && !state.whatIf && !state.ride);
  if (!shown || !oxygen) return null;
  const colors = OXYGEN_COLORS[oxygen];
  return (
    <aside className="oxygen-card panel" id="oxygen-card" aria-live="polite">
      <button className="close" id="oxygen-close" aria-label="Stop showing oxygen" onClick={() => setOxygen(null)}>
        <CloseIcon />
      </button>
      <p className="eyebrow">Oxygen in the blood</p>
      <div className="oxygen-key">
        <span className="swatch" style={{ background: swatch(colors.rich) }} />
        <p id="oxygen-rich">
          <strong>Oxygen-rich</strong>: fresh from the lungs. The left side pumps it out through the aorta to the body.
        </p>
        <span className="swatch" style={{ background: swatch(colors.poor) }} />
        <p id="oxygen-poor">
          <strong>Oxygen-poor</strong>: back from the body, its oxygen used. The right side pumps it to the lungs, through the
          one artery that carries oxygen-poor blood.
        </p>
      </div>
      <div className="segmented" role="group" aria-label="Colors">
        <button id="oxygen-teaching" aria-pressed={oxygen === "teaching"} onClick={() => setOxygen("teaching")}>
          Red and blue
        </button>
        <button id="oxygen-true" aria-pressed={oxygen === "true"} onClick={() => setOxygen("true")}>
          True colors
        </button>
      </div>
      <p className="note">
        {oxygen === "true"
          ? "Real blood is never blue: oxygen-poor blood is dark red, and turns bright red in the lungs."
          : "Blue is how doctors draw it. True colors shows how it really looks."}
      </p>
    </aside>
  );
}
