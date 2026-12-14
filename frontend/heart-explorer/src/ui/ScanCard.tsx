import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";

import { plainName, tissueWord } from "../data/content";
import type { CtVolume } from "../data/loader";
import { pixelOf, SLICE_VIEWS, sliceCanvas, sliceSize, sourceVoxel, voxelOf } from "../lib/slices";
import { closeScan, pickOnScan, setScanPoint, setSliceIndex, setSliceView, sliceCount, useExplorer, type SliceView } from "../state/store";
import { CloseIcon } from "./icons";

const EDGES = ["left", "right", "top", "bottom"] as const;

type Voxel = [number, number, number];

/** What the scan shows at a voxel, at a moment of the beat: the part the AI outlined there, if any, and its CT value. */
function probe(ct: CtVolume, voxel: Voxel, phase: number | null): { key: string | null; hu: number } {
  const [i, j, k] = sourceVoxel(ct, phase, voxel);
  const at = i + ct.size[0] * (j + ct.size[1] * k);
  const label = ct.labelData[at];
  return { key: label ? (ct.label_keys[label - 1] ?? null) : null, hu: ct.hu_min + ct.data[at] * ct.hu_step };
}

/** The CT scan with the AI's outlines; the same slice also shows as a plane in the 3D view. */
export function ScanCard() {
  const open = useExplorer((state) => state.scan.open);
  const view = useExplorer((state) => state.scan.view);
  const index = useExplorer((state) => state.scan.index[state.scan.view]);
  const point = useExplorer((state) => state.scan.point);
  const ct = useExplorer((state) => state.ct);
  const moment = useExplorer((state) => (state.ct?.motion ? state.phase : null));
  const error = useExplorer((state) => state.ctError);
  // During the tour the caption holds the bottom left, so the scan moves to the right.
  const right = useExplorer((state) => state.mode === "tour");
  const image = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<Voxel | null>(null);

  useEffect(() => {
    const holder = image.current;
    if (!open || !holder) return;
    const canvas = sliceCanvas();
    holder.prepend(canvas);
    return () => canvas.remove();
  }, [open]);

  // Scrolling over the image moves through the body, as in a radiologist's viewer.
  useEffect(() => {
    const holder = image.current;
    if (!open || !holder) return;
    const onWheel = (event: WheelEvent) => {
      const { ct: volume, scan } = useExplorer.getState();
      if (!volume || !event.deltaY) return;
      event.preventDefault();
      const last = sliceCount(volume, scan.view) - 1;
      setSliceIndex(Math.max(0, Math.min(last, scan.index[scan.view] + Math.sign(event.deltaY))));
    };
    holder.addEventListener("wheel", onWheel, { passive: false });
    return () => holder.removeEventListener("wheel", onWheel);
  }, [open]);

  if (!open) return null;
  const count = ct ? sliceCount(ct, view) : 1;
  const edges = SLICE_VIEWS[view].edges;

  const voxelAt = (event: MouseEvent<HTMLDivElement>): Voxel | null => {
    const canvas = sliceCanvas();
    const box = canvas.getBoundingClientRect();
    const column = Math.floor(((event.clientX - box.left) / box.width) * canvas.width);
    const row = Math.floor(((event.clientY - box.top) / box.height) * canvas.height);
    if (!ct || column < 0 || row < 0 || column >= canvas.width || row >= canvas.height) return null;
    return voxelOf(view, ct.size, index, column, row);
  };

  // What the pointer is over, or else the point picked last.
  const shown = ct && (hovered ?? point);
  const found = shown && ct ? probe(ct, shown, moment) : null;
  let cross: CSSProperties | null = null;
  let onSlice = false;
  if (ct && point) {
    const [width, height] = sliceSize(view, ct.size);
    const pixel = pixelOf(view, ct.size, point);
    cross = { "--x": `${((pixel.column + 0.5) / width) * 100}%`, "--y": `${((pixel.row + 0.5) / height) * 100}%` } as CSSProperties;
    onSlice = pixel.slice === index;
  }

  return (
    <section className={`scan panel${right ? " right" : ""}`} id="scan">
      <header>
        <p className="eyebrow">CT scan · AI outlines</p>
        <button className="close" id="scan-close" aria-label="Close the CT scan" onClick={closeScan}>
          <CloseIcon />
        </button>
      </header>
      <div
        className="scan-image"
        ref={image}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse") setHovered(voxelAt(event));
        }}
        onPointerLeave={() => setHovered(null)}
        onClick={(event) => {
          const voxel = voxelAt(event);
          if (!voxel || !ct) return;
          setScanPoint(voxel);
          pickOnScan(probe(ct, voxel, moment).key);
        }}
      >
        {cross && (
          <div className={`crosshair${onSlice ? "" : " away"}`} style={cross} aria-hidden="true">
            <span className="cross-h" />
            <span className="cross-v" />
            <span className="cross-dot" />
          </div>
        )}
        {EDGES.map((side, i) => (
          <span key={side} className={`edge ${side}`}>
            {edges[i]}
          </span>
        ))}
      </div>
      <p className="probe" id="scan-probe" aria-live="polite">
        {found ? (
          <>
            <strong id="scan-probe-name">{found.key ? plainName(found.key) : "Nothing outlined"}</strong>
            {` · ${tissueWord(found.hu, found.key)}`}
          </>
        ) : ct ? (
          "Point at the scan, or tap it, to see what the AI found there."
        ) : (
          ""
        )}
      </p>
      <div className="segmented" role="group" aria-label="Slice direction">
        {(Object.keys(SLICE_VIEWS) as SliceView[]).map((name) => (
          <button key={name} data-view={name} aria-pressed={view === name} title={SLICE_VIEWS[name].medical} onClick={() => setSliceView(name)}>
            {SLICE_VIEWS[name].label}
          </button>
        ))}
      </div>
      <label className="slider" htmlFor="slice-pos">
        <span>
          Move through the body <output className="data" id="slice-out">{ct ? `${index + 1} of ${count}` : ""}</output>
        </span>
        <input
          id="slice-pos"
          type="range"
          min={0}
          max={count - 1}
          value={index}
          disabled={!ct}
          onChange={(event) => setSliceIndex(Number(event.target.value))}
        />
      </label>
      <p id="scan-text">
        {error ??
          (ct
            ? point
              ? "The other two directions now go through this point, and it shows in 3D. Scroll over the image to move."
              : "Each colored line is where the AI outlined a structure on this slice. Scroll over the image to move."
            : "Loading the CT scan...")}
      </p>
    </section>
  );
}
