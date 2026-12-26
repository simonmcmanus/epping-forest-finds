// A trial: tilting the phone moves the 3D map a little round what is looked at (spec "3D Places map", "Tilting the phone").
// To take it away: delete this file, its tag in app.html and its line in sw.js, and sway() in places-map/src/map.js and index.js.

// Degrees of the picture: the most it turns and leans, and how much of each for a degree of the phone. `band`: a smaller tilt
// is the sensor's noise. `settle`: the seconds in which the way the phone is held becomes the middle. `jump`: a reading this far
// from the last is the sensor turning over, not the hand. `on`, `off`: how stiffly it follows, and goes back before a move.
const PLACES_MAP_SWAY = { most: [10, 7], gain: [0.5, 0.4], band: 0.4, settle: 3, jump: 40, on: 9, off: 24 };

// The phone's tilt as the screen is being looked at: [to one side, towards or away].
function placesMapSwayAxes(beta, gamma, angle) {
  const turned = ((angle % 360) + 360) % 360;
  if (turned === 90) return [beta, -gamma];
  if (turned === 180) return [-gamma, -beta];
  if (turned === 270) return [-beta, gamma];
  return [gamma, beta];
}

// The neutral place and the follow. `read` takes a tilt, and is true when it is one to act on. `step` takes the seconds since the
// last and 'on', 'hold' (a finger is down) or 'off' (a move), and says [turn, lean, whether it is still moving].
function placesMapSwayer() {
  const { most, gain, band, settle, jump } = PLACES_MAP_SWAY;
  let held = null;
  const neutral = [0, 0];
  const at = [0, 0];
  const speed = [0, 0];
  return {
    reset() { held = null; },
    read(tilt) {
      let news = !held;
      const next = held ? [...held] : [...tilt];
      for (const i of [0, 1]) {
        const by = held ? Math.abs(tilt[i] - held[i]) : 0;
        if (!held || by > jump) neutral[i] = tilt[i] - at[i] / gain[i];
        if (by >= band) { next[i] = tilt[i]; news = true; }
      }
      held = next;
      return news;
    },
    step(dt, how) {
      let busy = false;
      for (const i of [0, 1]) {
        if (how === "hold") {
          speed[i] = 0;
          if (held) neutral[i] = held[i] - at[i] / gain[i];
          continue;
        }
        let to = 0;
        if (held && how === "on") {
          neutral[i] += (held[i] - neutral[i]) * (1 - Math.exp(-dt / settle));
          if (Math.abs(held[i] - neutral[i]) < 0.1) neutral[i] = held[i];
          else busy = true;
          to = Math.max(-most[i], Math.min(most[i], (held[i] - neutral[i]) * gain[i]));
        } else if (held) neutral[i] = held[i];
        // A critically damped spring, solved exactly, so it is the same at any frame rate.
        const w = PLACES_MAP_SWAY[how];
        const gap = at[i] - to;
        const k = speed[i] + w * gap;
        const decay = Math.exp(-w * dt);
        at[i] = to + (gap + k * dt) * decay;
        speed[i] = (speed[i] - w * k * dt) * decay;
        if (Math.abs(at[i] - to) < 0.02 && Math.abs(speed[i]) < 0.2) { at[i] = to; speed[i] = 0; }
        else busy = true;
      }
      return [at[0], at[1], busy];
    },
  };
}

// Listens only while the forest or a town is on the screen, and never asks for motion access.
function placesMapSwayWatch() {
  const stage = document.getElementById("placesMapStage");
  if (!stage || !window.matchMedia) return;
  const swayer = placesMapSwayer();
  const follow = (dt, how) => swayer.step(dt, how);
  const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
  const wanted = () => state.compassPermission === "granted" && !mouse.matches && !prefersReducedMotion()
    && !navigator.connection?.saveData && document.visibilityState === "visible";
  let listening = false;
  const tilted = ({ beta, gamma }) => {
    if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return;
    if (!wanted()) swayer.reset();
    else if (!swayer.read(placesMapSwayAxes(beta, gamma, window.screen.orientation?.angle ?? window.orientation ?? 0))) return;
    placesMap3d.map?.sway?.(follow);
  };
  new MutationObserver(() => {
    const on = /^(forest|town)$/.test(stage.dataset.mode);
    if (on === listening) return;
    listening = on;
    swayer.reset();
    window[on ? "addEventListener" : "removeEventListener"]("deviceorientation", tilted);
  }).observe(stage, { attributes: true, attributeFilter: ["data-mode"] });
  document.addEventListener("visibilitychange", () => swayer.reset());
  // A turned screen has other axes: what is held becomes the middle afresh.
  window.addEventListener("orientationchange", () => swayer.reset());
}
if (typeof document !== "undefined" && document.getElementById) placesMapSwayWatch();
