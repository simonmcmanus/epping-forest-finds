// Shared UI builders, one copy of each pattern the app repeats: the element helper, the banner card, the modal card
// (overlay, card, cross and keyboard behaviour), the Nearby skeleton and confetti. The design-system guide calls these too (spec/spec.md
// "Design system page"). Loaded after shared.js, before every script that draws with them.

/** An element with a class and attributes. */
function uiEl(tag, className, attrs = {}) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

// --- Nearby loading skeleton (.nearby-skeleton) ---------------------------------------------------------------------

/** The skeleton's placeholder rows, one per title width in per cent. Shapes only, so hidden from screen readers. */
function uiNearbySkelListHtml(widths = [74, 58, 66, 52, 70, 60]) {
  const rows = widths.map((w) => `<li><div class="nearby-skel-row"><span class="nearby-skel-icon skel"></span><span class="nearby-skel-lines"><span class="nearby-skel-line skel" style="width:${w}%"></span><span class="nearby-skel-line nearby-skel-line--short skel"></span></span></div></li>`).join("");
  return `<ul class="nearest-list nearby-skel-list" aria-hidden="true">${rows}</ul>`;
}

/**
 * The whole skeleton (nearbySkeletonHtml in js/inspector.js draws it): the rail at rest, one row of seven round group
 * icons and the fold chevron, or, when the reader has folded the rail, the slim bar alone (a summary line and the
 * chevron) in that same row; then the rows.
 */
function uiNearbySkeletonHtml({ folded = false } = {}) {
  const icons = Array.from({ length: 7 }, () => `<span class="nearby-skel-cell"><span class="nearby-skel-ico skel"></span></span>`).join("");
  const bar = `<span class="nearby-skel-line nearby-skel-summary skel"></span>`;
  const chevron = `<span class="nearby-skel-cell nearby-skel-fold"><span class="nearby-skel-chevron"></span></span>`;
  return `<div class="nearby-skeleton"><span class="sr-only">Loading places\u2026</span><div class="nearby-skel-rail${folded ? " is-collapsed" : ""}" aria-hidden="true"><div class="nearby-skel-strip">${folded ? bar : icons}${chevron}</div></div>${uiNearbySkelListHtml()}</div>`;
}

// --- Empty screen (.empty-state) -------------------------------------------------------------------------------------

/**
 * The one "nothing here" layout: the forest sign, a bold title, a muted hint and, where there is somewhere else to go,
 * the actions. `title`, `hintHtml` and `actionsHtml` are already escaped; the *Class names are each screen's own hooks.
 */
function uiEmptyStateHtml({ title, hintHtml, actionsHtml = "", className = "", titleClass = "", hintClass = "", actionsClass = "" }) {
  const icon = typeof appIconHtml === "function" ? appIconHtml("epping-forest-sign", "app-icon") : "";
  const cls = (base, extra) => (extra ? `${base} ${extra}` : base);
  return `<div class="${cls("empty-state", className)}"><span class="empty-state-icon" aria-hidden="true">${icon}</span>` +
    `<p class="${cls("empty-state-title", titleClass)}">${title}</p><p class="${cls("empty-state-hint", hintClass)}">${hintHtml}</p>` +
    `${actionsHtml ? `<p class="${cls("empty-state-actions", actionsClass)}">${actionsHtml}</p>` : ""}</div>`;
}

// --- Banner card (.update-banner) -----------------------------------------------------------------------------------

/**
 * The floating card with a round icon, a title, one line of detail and a button. The caller appends it and adds
 * `is-visible`. `iconPaths` is the drawing inside the 24-unit icon; `title` and `detail` are trusted app copy.
 */
function uiBannerCard({ id, iconPaths, title, detail, textExtraHtml = "", buttonHtml }) {
  const banner = document.createElement("div");
  banner.id = id;
  banner.className = "update-banner";
  banner.setAttribute("role", "status");
  banner.innerHTML = `<span class="update-banner-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${iconPaths}</svg></span>`
    + `<span class="update-banner-text"><strong>${title}</strong><span>${detail}</span>${textExtraHtml}</span>`
    + buttonHtml;
  return banner;
}

// The "Update ready" / "New map data" banner (showUpdateBanner in js/nav.js words and wires it).
function updateBannerEl(title, detail) {
  return uiBannerCard({
    id: "updateBanner", title, detail,
    iconPaths: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>',
    textExtraHtml: '<small id="updateBannerVersions" class="update-banner-versions" aria-hidden="true"></small>',
    buttonHtml: '<button id="updateBannerButton" type="button">Restart</button>',
  });
}

const UI_BANNER_CLOSE_HTML = '<button type="button" class="update-banner-close" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>';

// The welcome card for someone who scanned a trail sign (showSignWelcome in js/walk-screen.js places and removes it).
function signWelcomeBannerEl(startName) {
  return uiBannerCard({
    id: "signWelcomeBanner", title: "You're at the start", detail: `${escapeHtml(startName)}. Follow the line to the first stop.`,
    iconPaths: '<path d="M12 21s-7-5.7-7-11a7 7 0 0 1 14 0c0 5.3-7 11-7 11Z"/><circle cx="12" cy="10" r="2.5"/>',
    buttonHtml: UI_BANNER_CLOSE_HTML,
  });
}

// The "Saved for offline" tick (showOfflineSavedToastOnce in js/nav.js shows it once): a check mark in a small disc,
// with the words for screen readers only. Nothing to press.
function offlineSavedBannerEl() {
  const tick = uiEl("div", "corner-tick update-banner-icon", { id: "offlineSavedBanner", role: "status", "aria-live": "polite" });
  tick.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>'
    + '<span class="sr-only">Saved for offline</span>';
  return tick;
}

// --- Modal card (.onboarding-overlay + .onboarding-card) ------------------------------------------------------------

/** The dialog overlay, its card and its cross. The caller fills the card and appends card to overlay. */
function uiModalCard({ id, overlayClass, cardClass, labelledBy, describedBy, closeLabel = "Close" }) {
  const overlay = uiEl("div", `onboarding-overlay ${overlayClass}`, {
    id, role: "dialog", "aria-modal": "true", "aria-labelledby": labelledBy, "aria-describedby": describedBy,
  });
  const card = uiEl("div", `onboarding-card ${cardClass}`);
  const close = uiEl("button", "onboarding-close", { type: "button", "aria-label": closeLabel });
  close.textContent = "×";
  return { overlay, card, close };
}

/**
 * The keyboard and pointer behaviour of a modal card: Escape and a tap on the backdrop dismiss it, Tab wraps between
 * the first and last stop, and focus that lands outside is brought back to `home()`.
 * `stops()` lists the tab stops (every button by default). With `wrapStray`, Tab from anything that is not a stop also
 * goes to an end; without it the browser moves focus as usual (a scroller inside the card stays reachable).
 * `open()` appends the overlay to the page and `close()` removes it and every listener it added.
 */
function uiModalBehaviour(overlay, { dismiss, home, stops = () => [...overlay.querySelectorAll("button")], wrapStray = false }) {
  const onKeydown = (event) => {
    if (event.key === "Escape") { event.preventDefault(); dismiss(); return; }
    if (event.key !== "Tab") return;
    const list = stops();
    const first = list[0];
    const last = list[list.length - 1];
    const stray = wrapStray && !list.includes(document.activeElement);
    if (event.shiftKey && (stray || document.activeElement === first)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (stray || document.activeElement === last)) { event.preventDefault(); first.focus(); }
  };
  const onFocusIn = (event) => { if (!overlay.contains(event.target)) home().focus(); };
  overlay.addEventListener("keydown", onKeydown);
  overlay.addEventListener("click", (event) => { if (event.target === overlay) dismiss(); });
  return {
    open() {
      document.body.append(overlay);
      document.addEventListener("focusin", onFocusIn);
    },
    close() {
      overlay.removeEventListener("keydown", onKeydown);
      document.removeEventListener("focusin", onFocusIn);
      overlay.remove();
    },
  };
}

// A tap that closes a layer can be the first of a double tap: the second would land on whatever is underneath, pressing
// it or taking focus. Call with the closing click: an invisible catcher covers that spot for the length of a double tap,
// so the second tap never reaches the page. It sits on <html>, outside whatever the closing layer made inert.
const UI_SECOND_TAP_MS = 500;
const UI_SECOND_TAP_PX = 30;
function uiSwallowSecondTap(first) {
  if (!first.detail) return; // a keyboard or scripted press has no second tap
  const catcher = uiEl("div", "ui-tap-catcher", { "aria-hidden": "true" });
  const size = UI_SECOND_TAP_PX * 2;
  Object.assign(catcher.style, {
    position: "fixed", left: `${first.clientX - UI_SECOND_TAP_PX}px`, top: `${first.clientY - UI_SECOND_TAP_PX}px`,
    width: `${size}px`, height: `${size}px`, borderRadius: "50%", zIndex: "2147483647", touchAction: "none",
  });
  for (const type of ["pointerdown", "pointerup", "touchstart", "touchend", "mousedown", "mouseup", "click", "dblclick"]) {
    catcher.addEventListener(type, (event) => {
      if (type === "mousedown") event.preventDefault(); // keeps focus where the closing layer put it
      event.stopPropagation();
    });
  }
  document.documentElement.append(catcher);
  setTimeout(() => catcher.remove(), UI_SECOND_TAP_MS);
}

// --- Confetti -------------------------------------------------------------------------------------------------------

/** One confetti piece of the points HUD and the achievement card (.nav-points-piece), placed by its animation. */
function confettiPieceEl(piece) {
  const node = document.createElement("i");
  node.className = "nav-points-piece";
  node.setAttribute("data-shape", piece.shape);
  node.setAttribute("data-tone", piece.tone);
  node.style.width = `${piece.width}px`;
  node.style.height = `${piece.height}px`;
  return node;
}

/** The walk confetti's colours: the brand tones of the coin and badge confetti, with white (--on-fill, light in both themes) as the pale piece. */
function confettiColours() {
  const styles = getComputedStyle(document.documentElement);
  return ["--c-reward", "--forest", "--verified-green", "--on-fill"].map((name) => styles.getPropertyValue(name).trim());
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
  const colours = confettiColours();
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
