import { useState } from "react";

import { canDraw3d } from "./lib/webgl";
import { useBootstrap, useKeyboard } from "./state/hooks";
import { useExplorer } from "./state/store";
import { Stage } from "./three/Stage";
import { BuildCard } from "./ui/BuildCard";
import { QuizCard, TourCard } from "./ui/Captions";
import { Dock } from "./ui/Dock";
import { ExploreHints } from "./ui/ExploreHints";
import { OrganCard } from "./ui/OrganCard";
import { NameTags } from "./ui/NameTags";
import { Monitor } from "./ui/Monitor";
import { GraphicsBoundary, NoGraphics } from "./ui/NoGraphics";
import { KeysHelp, SwitchingNote, Toast, Welcome } from "./ui/Overlays";
import { OxygenCard } from "./ui/OxygenCard";
import { OperateCard, XrayHud } from "./ui/OperateCard";
import { Pen } from "./ui/Pen";
import { RideCard } from "./ui/RideCard";
import { RtxView } from "./ui/RtxView";
import { ScanCard } from "./ui/ScanCard";
import { ShockFlash } from "./ui/ShockFlash";
import { TopBar } from "./ui/TopBar";
import { WhatIf } from "./ui/WhatIf";

/** The page, or, where the browser cannot draw 3D, how to put that right instead of a black screen. */
export function App() {
  const [drawable] = useState(canDraw3d);
  const [failed, setFailed] = useState(false);
  if (!drawable || failed) return <NoGraphics />;
  return <Explorer onGraphicsFailed={() => setFailed(true)} />;
}

function Explorer({ onGraphicsFailed }: { onGraphicsFailed: () => void }) {
  useBootstrap();
  useKeyboard();
  const mode = useExplorer((state) => state.mode);
  const rtx = useExplorer((state) => state.rtx !== "off");
  const xray = useExplorer((state) => state.mode === "operate" && state.xray);
  return (
    <>
      <div className={`stage${xray ? " xray" : ""}`} id="stage">
        <GraphicsBoundary onFail={onGraphicsFailed}>
          <Stage />
        </GraphicsBoundary>
        <NameTags />
        {xray && <XrayHud />}
      </div>
      <div className="ui">
        <TopBar />
        <Monitor />
        {!rtx && <OrganCard />}
        <RtxView />
        {mode === "tour" && <TourCard />}
        {mode === "quiz" && <QuizCard />}
        {mode === "build" && <BuildCard />}
        {mode === "operate" && <OperateCard />}
        <ExploreHints />
        <WhatIf />
        <RideCard />
        <OxygenCard />
        <ScanCard />
        {/* The tour plays as a film: its controls are its own card's, and the heart gets the screen. */}
        {mode !== "build" && mode !== "welcome" && mode !== "operate" && mode !== "tour" && <Dock />}
        <KeysHelp />
        {mode === "welcome" && <Welcome />}
        <SwitchingNote />
        <Toast />
        <Pen />
        <ShockFlash />
      </div>
    </>
  );
}
