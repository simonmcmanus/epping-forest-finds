// Tilting the phone on the 3D map (spec "3D Places map", "Tilting the phone"). Laid flat it looks nearly straight down, and lifted it
// leans back to the usual view, as the Nearby map does (js/tilt.js). Turned to one side it also turns the view a little (a trial).
// Degrees of that turn: the most, and how much for a degree of the phone. `band`: a smaller turn is the sensor's noise. `settle`:
// the seconds in which the way the phone is held becomes the middle. `jump`: a reading this far from the last is the sensor turning
// over, not the hand. `on`, `off`: how stiffly it follows, and goes back before a move.
const PLACES_MAP_SWAY = { most: 10, gain: 0.5, band: 0.4, settle: 3, jump: 40, on: 9, off: 24 };

// The phone's tilt as the screen is being looked at: [to one side, towards or away].
function placesMapSwayAxes(beta, gamma, angle) {
  const turned = ((angle % 360) + 360) % 360;
  if (turned === 90) return [beta, -gamma];
  if (turned === 180) return [-gamma, -beta];
  if (turned === 270) return [-beta, gamma];
  return [gamma, beta];
}

// `read` takes the sideways tilt, and the phone's pitch (null: it is not to lean the view), and is true when there is something to
// act on. `step` takes the seconds since the last and 'on', 'hold' (a finger is down) or 'off' (a move), and says [turn, how far the
// phone is lifted (0 flat to 1, null: as if lifted), whether it is still moving].
function placesMapSwayer() {
  const { most, gain, band, settle, jump } = PLACES_MAP_SWAY;
  let held = null;
  let neutral = 0;
  let at = 0;
  let speed = 0;
  // The pitch: where it is heading, and where the Nearby map's own spring has it by now.
  let aim = null;
  const pitch = { position: null, velocity: 0 };
  const still = () => Math.abs(aim - pitch.position) < TILT_BETA_REST_GAP_DEG && Math.abs(pitch.velocity) < TILT_BETA_REST_SPEED_DEG;
  return {
    reset() { held = null; aim = null; pitch.position = null; pitch.velocity = 0; },
    read(side, beta) {
      let news = !held && held !== 0;
      const by = news ? 0 : Math.abs(side - held);
      if (news || by > jump) neutral = side - at / gain;
      if (news || by >= band) { held = side; news = true; }
      if ((beta === null) !== (aim === null)) news = true;
      aim = beta;
      if (aim === null) pitch.position = null;
      // It starts from the usual view, and eases to where the phone is.
      else if (pitch.position === null) Object.assign(pitch, { position: tiltBetaMaxDeg(), velocity: 0 });
      return news || (aim !== null && !still());
    },
    step(dt, how) {
      let busy = false;
      if (how === "hold") {
        speed = 0;
        pitch.velocity = 0;
        if (held !== null) neutral = held - at / gain;
      } else {
        let to = 0;
        if (held !== null && how === "on") {
          neutral += (held - neutral) * (1 - Math.exp(-dt / settle));
          if (Math.abs(held - neutral) < 0.1) neutral = held;
          else busy = true;
          to = Math.max(-most, Math.min(most, (held - neutral) * gain));
        } else if (held !== null) neutral = held;
        // A critically damped spring, solved exactly, so it is the same at any frame rate.
        const w = PLACES_MAP_SWAY[how];
        const gap = at - to;
        const k = speed + w * gap;
        const decay = Math.exp(-w * dt);
        at = to + (gap + k * dt) * decay;
        speed = (speed - w * k * dt) * decay;
        if (Math.abs(at - to) < 0.02 && Math.abs(speed) < 0.2) { at = to; speed = 0; }
        else busy = true;
        if (aim !== null) {
          Object.assign(pitch, tiltBetaSpringStep(pitch.position, pitch.velocity, aim, dt, tiltBetaSpringOmega()));
          if (still()) Object.assign(pitch, { position: aim, velocity: 0 });
          else busy = true;
        }
      }
      return [at, aim === null ? null : tiltLiftShare(pitch.position), busy];
    },
  };
}

// Listens only while the 3D map is on the screen, and never asks for motion access: a browser that needs it asked sends
// nothing until it has been given. The pitch is the one the app keeps for the Nearby map (onDeviceOrientation, js/app.js).
function placesMapSwayWatch() {
  const stage = document.getElementById("placesMapStage");
  if (!stage || !window.matchMedia) return;
  const swayer = placesMapSwayer();
  const follow = (dt, how) => swayer.step(dt, how);
  const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
  const wanted = () => !mouse.matches && !prefersReducedMotion() && !navigator.connection?.saveData && document.visibilityState === "visible";
  let listening = false;
  const tilted = ({ beta, gamma }) => {
    if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return;
    if (!wanted()) swayer.reset();
    else {
      const [side] = placesMapSwayAxes(beta, gamma, window.screen.orientation?.angle ?? window.orientation ?? 0);
      // The app's own listener has had this reading first (it captures).
      if (!swayer.read(side, state.orientationReadingAt && map3dPreferenceOn() ? state.tiltBetaSensor : null)) return;
    }
    placesMap3d.map?.sway?.(follow);
  };
  new MutationObserver(() => {
    const on = /^(forest|town|place)$/.test(stage.dataset.mode);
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
