// The walk share dialog, and the inert lock it puts on the page behind it. Loaded before js/app.js.

// While a modal sheet (the walk share sheet) is open the page behind it is inert (no focus, no taps, hidden from assistive tech), restored on close.
// Each sheet restores only what it made inert itself, so closing one never undoes the lock of another still open.
const pageBehindInerted = new Map();
function inertPageBehind(overlay) {
  const mine = [];
  Array.from(document.body.children).forEach((child) => {
    if (child === overlay || child.inert || child.tagName === "SCRIPT") return;
    child.inert = true;
    mine.push(child);
  });
  pageBehindInerted.set(overlay, mine);
}
function restorePageBehind(overlay) {
  const mine = pageBehindInerted.get(overlay);
  pageBehindInerted.delete(overlay);
  (mine || []).forEach((child) => { child.inert = false; });
}

// --- Sharing a walk or a stop's fact ------------------------------------------------------------------------------------
// A small sheet over the app: the card (route, fact, where it is from), then Messages, WhatsApp, Copy link and, where the device
// has a share sheet of its own, More. The link is the walk's address; the card and the words carry no coins.
const walkShareState = { overlay: null, opener: null };

function walkShareUrl(walk) {
  return Native.websiteUrl(walkSharePath(walk));
}

function closeWalkShare() {
  const { overlay, opener } = walkShareState;
  if (!overlay) return;
  overlay.remove();
  walkShareState.overlay = null;
  walkShareState.opener = null;
  restorePageBehind(overlay);
  // The opener may have been replaced by a re-render meanwhile: fall back to the screen's main action or its heading.
  const target = opener && opener.isConnected ? opener : (els.inspectorBody && els.inspectorBody.querySelector(".walk-btn-primary")) || els.inspectorTitle;
  if (target && typeof target.focus === "function") {
    if (!target.matches("button, a[href]")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }
}

function openWalkShare(opener) {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk || walkShareState.overlay) return;
  if (typeof trackGaScreenView === "function") trackGaScreenView("Walk share");
  const stopIndex = Number.isInteger(screen.stopIndex) ? screen.stopIndex : null;
  const title = stopIndex == null ? "Share this walk" : "Share this fact";
  const url = walkShareUrl(walk);
  const text = walkShareText(walk, stopIndex, walkJourneyFor(walk, { fetch: false }));
  const message = encodeURIComponent(`${text} ${url}`);
  const overlay = document.createElement("div");
  overlay.className = "walk-share";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "walkShareTitle");
  const canMore = typeof navigator !== "undefined" && (typeof navigator.share === "function" || Native.isNative);
  overlay.innerHTML = `<div class="walk-share-backdrop" data-walk-share-close></div><div class="walk-share-panel">` +
    walkShareCardMarkup({ walk, stopIndex, townName: walkTownName(walk), iconHtml: appIconHtml(loadedTownBySlug(walk.town)?.icon || walk.icon, "app-icon walk-share-icon"), summary: walkSummaryText(walk, distanceMetres, walkingDistanceToMetres(1), walkJourneyCount(walk)), journey: walkJourneyFor(walk, { fetch: false }) }, escapeHtml) +
    `<div class="walk-share-sheet"><h2 id="walkShareTitle">${escapeHtml(title)}</h2><div class="walk-share-actions">` +
    `<a class="button button-ghost walk-share-action" href="sms:?&body=${message}">Messages</a>` +
    `<a class="button button-ghost walk-share-action" href="https://wa.me/?text=${message}" target="_blank" rel="noreferrer">WhatsApp</a>` +
    `<button class="button button-ghost walk-share-action" type="button" data-walk-share-copy>Copy link</button>` +
    `${canMore ? `<button class="button button-ghost walk-share-action" type="button" data-walk-share-more>More</button>` : ""}` +
    `<button class="button button-ghost walk-share-action walk-share-close" type="button" data-walk-share-close>Close</button></div></div></div>`;
  document.body.appendChild(overlay);
  walkShareState.overlay = overlay;
  walkShareState.opener = opener || document.activeElement;
  inertPageBehind(overlay);
  overlay.addEventListener("click", async (event) => {
    if (event.target.closest("[data-walk-share-close]")) { closeWalkShare(); return; }
    const copy = event.target.closest("[data-walk-share-copy]");
    if (copy) {
      let copied = false;
      try { await navigator.clipboard.writeText(url); copied = true; } catch { copied = false; }
      copy.textContent = copied ? "Copied" : "Copy link";
      const shown = overlay.querySelector("[data-walk-share-url]");
      if (!copied && !shown) {
        // Nothing could be copied (clipboard refused): show the address, selected, to copy by hand.
        const field = document.createElement("input");
        field.className = "walk-share-url";
        field.setAttribute("data-walk-share-url", "");
        field.setAttribute("readonly", "");
        field.setAttribute("aria-label", "Link to copy");
        field.value = url;
        copy.insertAdjacentElement("afterend", field);
        field.focus();
        field.select();
      }
      return;
    }
    if (event.target.closest("[data-walk-share-more]")) await Native.share({ title: walk.title, text, url });
  });
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); closeWalkShare(); return; }
    if (event.key !== "Tab") return;
    const focusable = Array.from(overlay.querySelectorAll("a[href], button:not([disabled])"));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  overlay.querySelector(".walk-share-action").focus({ preventScroll: true });
}
