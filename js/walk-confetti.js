// The tap point the walk check-in confetti (walkConfettiBurst, js/ui.js) bursts from. Loaded before js/app.js.

// Where the reader last touched or clicked: a check-in's confetti bursts from there.
let lastPointerPoint = null;

// Remembers that point (wired by js/app.js).
function wireWalkConfettiPoint() {
  document.addEventListener("pointerdown", (event) => { lastPointerPoint = { x: event.clientX, y: event.clientY }; }, true);
}
