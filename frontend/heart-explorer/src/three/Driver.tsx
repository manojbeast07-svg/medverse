import { useThree } from "@react-three/fiber";
import { useEffect } from "react";

import { Rhythm } from "../lib/rhythm";
import { REDUCED_MOTION, rhythmOf, setQuality, setSliceIndex, showToast, useExplorer, type Quality } from "../state/store";

const RATE_FORGOTTEN_S = 3.5; // a paced heart left this long shows no rate

const SWEEP_SECONDS = 6;

// The quality fallback. Over a window of animated frames, most of them slower than STUTTER_S (under
// about 36 a second, where motion visibly stutters) steps quality down: supersampling, then shadows.
// The last step, to a blurry low resolution, needs most frames slower than CRAWL_S. After a step the
// view is left to settle (new buffers, shaders) before it is judged again.
const STUTTER_S = 1 / 36;
const CRAWL_S = 0.06;
const WINDOW_FRAMES = 90;
const SETTLE_S = 2.5;

/** Time in the scene: the heartbeat, the scan-to-model sweep, quiz flashes, and the quality fallback. */
export function Driver() {
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const rhythm = new Rhythm();
    let taps = useExplorer.getState().taps;
    let sweep = { seq: 0, t: 0 };
    const watch = { counted: 0, stutter: 0, crawl: 0, settle: SETTLE_S };

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const state = useExplorer.getState();
      const { model, ct } = state;
      if (model) {
        if (state.playing) {
          const fullest = (state.manifest?.function.left_ventricle?.ed_phase ?? 0) / model.phases;
          const kind = rhythmOf(state);
          if (state.taps !== taps) {
            taps = state.taps;
            rhythm.tap();
          }
          const beat = rhythm.advance(dt, state.bpm, kind, fullest);
          const rate = kind === "paced" && rhythm.quiet > RATE_FORGOTTEN_S ? null : rhythm.rate;
          if (rate !== state.rate) useExplorer.setState({ rate });
          if (model.smooth) {
            model.setMoment(beat * model.phases);
            if (!state.scan3d || ct?.motion) invalidate();
          }
          const phase = Math.floor(rhythm.beat * model.phases) % model.phases;
          if (phase !== state.phase) useExplorer.setState({ phase });
        } else {
          rhythm.beat = (state.phase + 1e-6) / model.phases; // play on from the moment on screen
        }

        if (state.scan.sweep && ct) {
          // An axial slice rises through the body; the anatomy appears below it.
          if (sweep.seq !== state.scan.sweep) sweep = { seq: state.scan.sweep, t: 0 };
          sweep.t += dt;
          const progress = Math.min(1, sweep.t / (REDUCED_MOTION ? 0.01 : SWEEP_SECONDS));
          const count = ct.size[2];
          const index = Math.min(count - 1, Math.floor(progress * count));
          model.sweepPlane.constant = ct.origin_mm[2] + (index + 0.5) * ct.spacing_mm;
          if (progress >= 1) {
            model.sweepPlane.constant = 1e6;
            setSliceIndex(Math.round((0 - ct.origin_mm[2]) / ct.spacing_mm)); // back to the heart
          } else if (index !== state.scan.index.axial) {
            setSliceIndex(index, true);
          }
          invalidate();
        } else if (model.sweepPlane.constant !== 1e6) {
          model.sweepPlane.constant = 1e6;
          invalidate();
        }

        if (state.flash && now > state.flash.until) useExplorer.setState({ flash: null });

        // A laptop busy sharing its screen may struggle: drop supersampling, then shadows, then resolution.
        if (state.playing && state.quality > 0 && !document.hidden) {
          if (watch.settle > 0) watch.settle -= dt;
          else {
            watch.counted += 1;
            if (dt > STUTTER_S) watch.stutter += 1;
            if (dt > CRAWL_S) watch.crawl += 1;
            if (watch.counted >= WINDOW_FRAMES) {
              const slow = (state.quality > 1 ? watch.stutter : watch.crawl) > WINDOW_FRAMES / 2;
              if (slow) {
                setQuality((state.quality - 1) as Quality);
                showToast("Switched to a lighter view for smoother motion");
                watch.settle = SETTLE_S;
              }
              watch.counted = watch.stutter = watch.crawl = 0;
            }
          }
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [invalidate]);

  return null;
}
