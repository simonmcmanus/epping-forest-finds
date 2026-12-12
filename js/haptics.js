// One small haptic helper for the whole app. Each named tick is a short vibration on the web
// (navigator.vibrate, where the browser has it) and the matching impact in the native shell
// (Native.haptics, js/native.js). Where neither exists it does nothing, and it never throws.
//
//   rail    8 ms     the filter rail's own tap (unchanged feel)
//   select  light    picking a pin or a Nearby row
//   arrive  double   arriving at the find you walked to
//   reward  one tick a star reward landing on the points total
//
// A haptic tick is not on-screen motion, so every tick plays under prefers-reduced-motion too; only the animated
// things (the arrival settle ring, confetti) are skipped, by their own code.
const HAPTIC_TICKS = {
  rail: { ms: 8 },
  select: { ms: 6, native: "select" },
  arrive: { ms: [14, 60, 14], native: "arrive" },
  reward: { ms: 12 },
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
      // No native impact for this tick (rail, reward): fall through to the web vibration.
    }
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return false;
    navigator.vibrate(tick.ms);
    return true;
  } catch {
    return false;
  }
}
