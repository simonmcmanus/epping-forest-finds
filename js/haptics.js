// One small haptic helper for the whole app. Each named tick is a short vibration on the web
// (navigator.vibrate, where the browser has it) and the matching feedback in the native shell
// (Native.haptics, js/native.js). A tick with no `ms` is native only. Where neither exists it does nothing,
// and it never throws.
//
//   rail    8 ms     the filter rail's own tap (unchanged feel)
//   select  light    picking a pin or a Nearby row
//   arrive  double   arriving at the find you walked to
//   reward  one tick a coin reward landing on the points total
//   checkpoint  success, native only: walking ticked off a walk checkpoint
//
// Every tick plays under reduced motion: a tick is not motion. Only the arrival's animated settle ring is skipped
// there (js/arrival.js).
const HAPTIC_TICKS = {
  rail: { ms: 8, native: "rail" },
  select: { ms: 6, native: "select" },
  arrive: { ms: [14, 60, 14], native: "arrive" },
  reward: { ms: 12, native: "reward" },
  checkpoint: { native: "checkpoint" },
};

function appHaptic(name) {
  try {
    const tick = HAPTIC_TICKS[name];
    if (!tick) return false;
    if (typeof Native !== "undefined" && Native && Native.isNative && Native.haptics) {
      if (tick.native && typeof Native.haptics[tick.native] === "function") {
        Native.haptics[tick.native]();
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
