import type { PointerEvent } from "react";

import { showMoment } from "../state/store";

/**
 * Pointer handlers for a chart of one heartbeat drawn across `width` units with `left` and
 * `right` margins: pressing or dragging on it stops the beat at the moment under the pointer.
 */
export function scrubHandlers(count: number, { left, right, width }: { left: number; right: number; width: number }) {
  const at = (event: PointerEvent<Element>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * width;
    const moment = Math.round(((x - left) / (width - left - right)) * (count - 1));
    showMoment(Math.max(0, Math.min(count - 1, moment)));
  };
  return {
    onPointerDown: (event: PointerEvent<Element>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      at(event);
    },
    onPointerMove: (event: PointerEvent<Element>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) at(event);
    },
  };
}
