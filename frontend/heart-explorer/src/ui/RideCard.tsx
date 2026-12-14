import { RIDE_STOPS } from "../data/content";
import { setPlaying, setRide, useExplorer } from "../state/store";
import { oxygenAt } from "../three/blood";
import { PlayPauseIcon } from "./icons";

/** Riding along with a blood cell: where it is on its loop and what happens to it there. */
export function RideCard() {
  const shown = useExplorer((state) => state.ride && state.mode === "explore");
  const stop = useExplorer((state) => state.rideStop);
  const playing = useExplorer((state) => state.playing);
  if (!shown) return null;
  const here = RIDE_STOPS[stop];
  // Oxygen-rich from the lungs to the body: the stretches after the lungs' half-way point.
  const rich = stop >= 0 && oxygenAt((stop + 0.5) / RIDE_STOPS.length) > 0.5;
  const lungs = here?.part === "lungs";
  return (
    <section className="story ride panel" id="ride" aria-live="polite">
      <p className="eyebrow story-eyebrow">
        <span>
          Riding with a blood cell{stop >= 0 && <> · stop <span className="data" id="ride-stop">{stop + 1}</span> of {RIDE_STOPS.length}</>}
        </span>
        <span className={`oxygen ${rich || lungs ? "rich" : "poor"}`} id="ride-oxygen">
          {lungs ? "Picking up oxygen" : rich ? "Oxygen-rich" : "Oxygen-poor"}
        </span>
      </p>
      <h2 id="ride-title">{here?.title ?? "Setting off"}</h2>
      <p id="ride-text">{here?.text ?? "The camera follows one red blood cell, slowed down, all the way round its loop."}</p>
      <div className="story-nav">
        <div className="dots" aria-hidden="true">
          {RIDE_STOPS.map((_, index) => (
            <span key={index} className={index === stop ? "on" : ""} />
          ))}
        </div>
        <button className="button play-tour" id="ride-pause" aria-pressed={playing} onClick={() => setPlaying(!playing)}>
          <PlayPauseIcon playing={playing} />
          {playing ? "Pause" : "Play"}
        </button>
        <button className="button primary" id="ride-stop-button" onClick={() => setRide(false)}>
          Stop the ride
        </button>
      </div>
    </section>
  );
}
