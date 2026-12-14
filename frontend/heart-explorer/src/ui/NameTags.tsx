import { useMemo } from "react";

import { oxygenOf, plainName } from "../data/content";
import { pick, useExplorer } from "../state/store";

/**
 * Name tags on the parts: all of them with Names on, those a tour step points at, the selected
 * one, the hovered one. The one the caption just named pops up (again, if it was up already). The
 * 3D view's LabelTracker moves each tag over its part.
 */
export function NameTags() {
  const model = useExplorer((state) => state.model);
  const names = useExplorer((state) => state.names);
  const labelKeys = useExplorer((state) => state.labelKeys);
  const selected = useExplorer((state) => state.selected);
  const hovered = useExplorer((state) => state.hovered);
  const named = useExplorer((state) => state.named);
  const quiz = useExplorer((state) => state.mode === "quiz");
  const look = useExplorer((state) => state.look);
  const layers = useExplorer((state) => state.layers);
  const focus = useExplorer((state) => state.focus);
  const explode = useExplorer((state) => state.explode.value);
  const scan3d = useExplorer((state) => state.scan3d);
  const oxygen = useExplorer((state) => state.oxygen !== null);
  const puzzle = useExplorer((state) => state.mode === "build");
  const building = useExplorer((state) => state.mode === "build" && state.build.time === null);

  // Which parts are on screen depends on the look, layers, focus and how far apart they are.
  const onScreen = useMemo(
    () => new Set(model ? [...model.parts.keys()].filter((key) => model.labelVisible(key, { look, layers, focus }, explode, building)) : []),
    [model, look, layers, focus, explode, building],
  );

  if (!model || scan3d) return null;
  // Hover names would give the quiz answers away.
  const shown = [...model.parts.values()].filter(
    (part) =>
      onScreen.has(part.key) && (names || labelKeys?.includes(part.key) || part.key === selected || (part.key === hovered && !quiz)),
  );
  return (
    // In the puzzle a press on a tag goes through to the piece under it.
    <div className={`tags${puzzle ? " passive" : ""}`} id="tags">
      {shown.map((part) => {
        // Showing oxygen, each part with blood says which blood it carries.
        const carries = oxygen ? oxygenOf(part.key) : null;
        const justNamed = named?.key === part.key;
        return (
          <button
            key={justNamed ? `${part.key}:${named.seq}` : part.key}
            type="button"
            data-key={part.key}
            className={`tag${part.key === selected ? " selected" : ""}${carries ? ` oxygen-${carries}` : ""}${justNamed ? " named" : ""}`}
            onClick={() => pick(part.key)}
          >
            {plainName(part.key, part.info.name)}
            {carries && <small>{carries === "rich" ? "oxygen-rich" : "oxygen-poor"}</small>}
          </button>
        );
      })}
    </div>
  );
}
