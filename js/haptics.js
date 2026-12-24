// One small haptic helper for the whole app. Each named tick is a short vibration on the web
// (navigator.vibrate, where the browser has it) and the matching feedback in the native shell
// (Native.haptics, js/native.js). A tick with no `ms` is native only. Where neither exists it does nothing,
// and it never throws.
//
//   rail    8 ms     the filter rail's own tap (unchanged feel)
//   select  light    picking a pin or a Nearby row
//   tap     light, app only: any other tappable control (wireTapHaptics)
//   verify  celebration, app only: a tree verified
//   checkin celebration (web: one short tick): a walk stop reached
//   arrive  double   arriving at the find you walked to
//   reward  one tick a coin reward landing on the points total
//   checkpoint  celebration, app only: walking ticked off a walk checkpoint
//
// The celebration is a longer run of strong pulses. Ticks asked for while it is playing are dropped, and so is the
// coin tick that follows as the coins land, so it is felt as one thing.
//
// Every tick plays under reduced motion: a tick is not motion. Only the arrival's animated settle ring is skipped
// there (js/arrival.js).
const HAPTIC_TICKS = {
  rail: { ms: 8, native: "rail" },
  select: { ms: 6, native: "select" },
  arrive: { ms: [14, 60, 14], native: "arrive" },
  reward: { ms: 12, native: "reward" },
  tap: { native: "tap" },
  verify: { native: "celebrate", celebration: true },
  checkin: { ms: 12, native: "celebrate", celebration: true },
  checkpoint: { native: "celebrate", celebration: true },
};
// How long a celebration silences other ticks: just past the end of the native one (js/native.js), and for the coin
// tick long enough to cover the coins' flight to the total (js/points-hud.js).
const HAPTIC_CELEBRATION_MS = 700;
const HAPTIC_COIN_QUIET_MS = 2500;
// What a tap can land on. A label counts when it works a checkbox, radio or file picker, not a text field.
const HAPTIC_CONTROLS = 'button, a[href], summary, label, input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"], input[type="file"], select, [role="button"], [role="tab"], [role="option"], [role="menuitem"], [role="switch"], [role="checkbox"], [role="radio"]';
let hapticAsked = 0;
let hapticCelebratedAt = 0;

function appHaptic(name) {
  try {
    const tick = HAPTIC_TICKS[name];
    if (!tick) return false;
    hapticAsked += 1;
    const quietMs = name === "reward" ? HAPTIC_COIN_QUIET_MS : HAPTIC_CELEBRATION_MS;
    if (hapticCelebratedAt && Date.now() - hapticCelebratedAt < quietMs) return false;
    if (typeof Native !== "undefined" && Native && Native.isNative && Native.haptics) {
      if (tick.native && typeof Native.haptics[tick.native] === "function") {
        Native.haptics[tick.native]();
        if (tick.celebration) hapticCelebratedAt = Date.now();
        return true;
      }
      // A shell wrapper without this method: fall through to the web vibration.
    }
    if (tick.ms === undefined || typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return false;
    navigator.vibrate(tick.ms);
    return true;
  } catch {
    return false;
  }
}

// iPhone app: every tap on a control is felt, from this one listener. A control with a tick of its own keeps just
// that one: the light tap waits for the click's handlers and plays only if none of them asked for a haptic. Wired by
// js/app.js.
function wireTapHaptics() {
  if (typeof Native === "undefined" || !Native.isNative) return;
  let pending = false;
  document.addEventListener("click", (event) => {
    // A label's tap clicks its input too, and a script's .click() is nobody's tap.
    if (pending || event.isTrusted === false) return;
    const control = event.target && event.target.closest ? event.target.closest(HAPTIC_CONTROLS) : null;
    if (!control || (control.tagName === "LABEL" && !(control.control && /^(checkbox|radio|file)$/.test(control.control.type)))) return;
    const asked = hapticAsked;
    pending = true;
    setTimeout(() => { pending = false; if (hapticAsked === asked) appHaptic("tap"); }, 0);
  }, true);
}
