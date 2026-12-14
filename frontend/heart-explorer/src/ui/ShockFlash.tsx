import { useEffect, useState } from "react";

import { REDUCED_MOTION, useExplorer } from "../state/store";

/** The defibrillator's shock: the screen flashes white for a moment. */
export function ShockFlash() {
  const shocks = useExplorer((state) => state.shocks);
  const [flashing, setFlashing] = useState(false);
  useEffect(() => {
    if (!shocks || REDUCED_MOTION) return;
    setFlashing(true);
    const timer = window.setTimeout(() => setFlashing(false), 450);
    return () => window.clearTimeout(timer);
  }, [shocks]);
  return flashing ? <div className="shock-flash" aria-hidden="true" /> : null;
}
