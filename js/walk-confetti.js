// The walk check-in confetti burst and the tap point it bursts from. Loaded before js/app.js.

// Where the reader last touched or clicked: a check-in's confetti bursts from there.
let lastPointerPoint = null;

// Remembers that point (wired by js/app.js).
function wireWalkConfettiPoint() {
  document.addEventListener("pointerdown", (event) => { lastPointerPoint = { x: event.clientX, y: event.clientY }; }, true);
}

// A simple confetti burst from a screen point on a canvas of its own (removed when it ends). Nothing is drawn with reduced motion.
function walkConfettiBurst(point) {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // One burst at a time: a quick second check-in replaces the first rather than stacking full-screen canvases.
  document.querySelectorAll("canvas.walk-confetti").forEach((old) => old.remove());
  const canvas = document.createElement("canvas");
  canvas.className = "walk-confetti";
  canvas.setAttribute("aria-hidden", "true");
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(window.innerWidth * ratio);
  canvas.height = Math.round(window.innerHeight * ratio);
  document.body.appendChild(canvas);
  const context = canvas.getContext("2d");
  const origin = point || { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  const colours = ["#f0c85a", "#206a45", "#e4572e", "#2e86de", "#fff"];
  const pieces = Array.from({ length: 70 }, (_, index) => {
    const angle = (-Math.PI / 2) + (Math.random() - 0.5) * Math.PI * 1.4;
    const speed = 4 + Math.random() * 7;
    return { x: origin.x, y: origin.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, size: 4 + Math.random() * 4, spin: Math.random() * 6, colour: colours[index % colours.length] };
  });
  const started = performance.now();
  const frame = (now) => {
    if (!canvas.isConnected) return;
    const t = now - started;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const piece of pieces) {
      piece.vy += 0.22; piece.vx *= 0.99;
      piece.x += piece.vx; piece.y += piece.vy; piece.spin += 0.2;
      context.save();
      context.globalAlpha = Math.max(0, 1 - t / 1400);
      context.translate(piece.x, piece.y); context.rotate(piece.spin);
      context.fillStyle = piece.colour;
      context.fillRect(-piece.size / 2, -piece.size / 4, piece.size, piece.size / 2);
      context.restore();
    }
    if (t < 1400) requestAnimationFrame(frame); else canvas.remove();
  };
  requestAnimationFrame(frame);
}
