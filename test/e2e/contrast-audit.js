// @ts-check
// A reusable contrast audit for the rendered app (WCAG 2.x text contrast), used by 74-contrast-audit.spec.js.
//
// auditPageContrast(page) walks every visible text node and resolves, in the browser, the colour the text really paints
// and the background it sits on: ancestor backgrounds are composited from the root down (alpha included), ancestor
// opacity multiplies the text alpha, and a gradient background is SAMPLED at each of its colour stops with the worst
// stop kept (so a gradient never hides a failure; it can only be stricter than the pixel under the glyph).
// Not judged, each for a stated reason: disabled controls (WCAG exempts inactive components), text in a 1px
// visually-hidden box or parked off the top/left of the page, display:none / visibility:hidden / near-zero opacity text, and text under a url() image background
// (no colour to resolve). Text scrolled out of view inside a sheet is still judged: it is real content.
// The map canvas is not DOM text: its palette is audited by "Map canvas palette contrast" in 74-contrast-audit.spec.js.
//
// Thresholds: 4.5:1 for normal text; 3:1 for large text (>= 24px, or >= 18.66px at weight 700 or more).

/** Runs in the page. Returns { failures: string[], judged: number, skipped: Record<string, number> }. */
function auditInPage({ scopeSelector, grounds }) {
  const parse = (c) => {
    const hex = /^#([0-9a-f]{6})$/i.exec(c.trim());
    if (hex) { const n = parseInt(hex[1], 16); return [n >> 16, (n >> 8) & 255, n & 255, 1]; }
    const m = c.match(/-?[\d.]+/g);
    if (!m || m.length < 3) return null;
    // color-mix() and friends resolve to color(srgb r g b / a) with 0..1 channels.
    const k = /^color\(srgb/.test(c) ? 255 : 1;
    const rest = /^color\(srgb/.test(c) ? m.slice(0) : m;
    return [Number(rest[0]) * k, Number(rest[1]) * k, Number(rest[2]) * k, rest[3] === undefined ? 1 : Number(rest[3])];
  };
  const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
  const lum = (c) => {
    const l = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  };
  const ratioOf = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const skipped = {};
  const skip = (why) => { skipped[why] = (skipped[why] || 0) + 1; };
  const describe = (el) => {
    const id = el.id ? `#${el.id}` : "";
    const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    return `${el.tagName.toLowerCase()}${id}${cls}`;
  };
  // Candidate backgrounds for an element: a list of opaque colours (more than one when a gradient is sampled).
  const backgroundsOf = (el) => {
    const chain = [];
    for (let e = el; e; e = e.parentElement) chain.push(e);
    chain.reverse();
    let layers = grounds.map(parse);
    for (const e of chain) {
      const cs = getComputedStyle(e);
      const image = cs.backgroundImage;
      if (image && image !== "none") {
        if (/url\(/.test(image) && !/gradient/.test(image)) return null;
        // getComputedStyle serialises every gradient stop as rgb()/rgba()/color(srgb ...) (hex and named colours never
        // survive), so those are the forms read; a gradient with none readable is reported as skipped, not ignored.
        const stops = (image.match(/(?:rgba?|color)\([^)]*\)/g) || []).map(parse).filter(Boolean);
        if (/gradient/.test(image) && !stops.length) return "unparsed";
        if (stops.length) {
          const base = parse(cs.backgroundColor);
          layers = layers.flatMap((under) => {
            const floor = base && base[3] > 0 ? over(base, under) : under;
            return stops.map((s) => over(s, floor));
          });
          continue;
        }
      }
      const c = parse(cs.backgroundColor);
      if (c && c[3] > 0) layers = layers.map((under) => over(c, under));
      // The selected nav tab's fill is a shared sibling layer (.nav-highlight) sliding behind the tabs, not a background
      // of the tab itself: text in the selected tab is judged on that layer.
      if (e.classList.contains("nav-has-highlight") && el.closest(".screen-active")) {
        const highlight = e.querySelector(":scope > .nav-highlight");
        const hc = highlight && getComputedStyle(highlight).opacity !== "0" ? parse(getComputedStyle(highlight).backgroundColor) : null;
        if (hc && hc[3] > 0) {
          // Only credit the highlight when it really sits under this tab (centre inside it, about the same size); a shifted
          // or stale highlight would otherwise vouch for text that is really on the bar.
          const tab = el.closest(".screen-active").getBoundingClientRect();
          const box = highlight.getBoundingClientRect();
          const centred = tab.left + tab.width / 2 >= box.left && tab.left + tab.width / 2 <= box.right
            && tab.top + tab.height / 2 >= box.top && tab.top + tab.height / 2 <= box.bottom;
          const sized = Math.abs(box.width - tab.width) <= 4 && Math.abs(box.height - tab.height) <= 4;
          if (centred && sized) layers = layers.map((under) => over(hc, under));
          else misplaced.add(`nav highlight not under the selected tab: tab ${Math.round(tab.left)},${Math.round(tab.top)} ${Math.round(tab.width)}x${Math.round(tab.height)} vs highlight ${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}x${Math.round(box.height)}`);
        }
      }
    }
    return layers;
  };
  const failures = [];
  const misplaced = new Set();
  let judged = 0;
  const root = scopeSelector ? document.querySelector(scopeSelector) : document.body;
  if (!root) return { failures: [`scope ${scopeSelector} not found`], judged, skipped };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const el = node.parentElement;
    if (!el || seen.has(el) || /^(SCRIPT|STYLE|NOSCRIPT|OPTION)$/.test(el.tagName)) continue;
    seen.add(el);
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) { skip("zero-size or visually hidden"); continue; }
    // Parked off the top/left of the page (the off-screen visually-hidden technique): not on screen, so not judged.
    if (rect.bottom < 0 || rect.right < 0) { skip("parked off-screen (visually hidden)"); continue; }
    let hidden = false, opacity = 1;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") hidden = true;
      opacity *= Number(cs.opacity);
      if (e.hasAttribute("hidden") || e.getAttribute("aria-hidden") === "true" && !e.textContent.trim()) hidden = true;
    }
    if (hidden || opacity < 0.05) { skip("not visible"); continue; }
    const control = el.closest("button, input, select, textarea, [aria-disabled='true']");
    if (control && (control.disabled || control.getAttribute("aria-disabled") === "true")) { skip("disabled control (exempt)"); continue; }
    const cs = getComputedStyle(el);
    if (cs.webkitTextFillColor && cs.webkitTextFillColor !== cs.color && /rgba?\(/.test(cs.webkitTextFillColor) && parse(cs.webkitTextFillColor)[3] === 0) { skip("transparent text fill (gradient text)"); continue; }
    const backs = backgroundsOf(el);
    if (backs === "unparsed") { skip("gradient with no readable colour stop"); continue; }
    if (!backs) { skip("text over an image background"); continue; }
    const fg = parse(cs.color);
    if (!fg) continue;
    fg[3] *= opacity;
    const size = parseFloat(cs.fontSize);
    const weight = Number(cs.fontWeight) || 400;
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const need = large ? 3 : 4.5;
    let worst = Infinity, worstBack = null;
    for (const back of backs) {
      const r = ratioOf(over(fg, back), back);
      if (r < worst) { worst = r; worstBack = back; }
    }
    judged += 1;
    if (worst < need) {
      failures.push(`${describe(el)} "${text.slice(0, 32)}" ${worst.toFixed(2)}:1 < ${need} (${large ? "large" : "normal"} ${size}px/${weight}) text ${cs.color} on rgb(${worstBack.slice(0, 3).map(Math.round)})`);
    }
  }
  for (const line of misplaced) failures.push(line);
  return { failures, judged, skipped };
}

/**
 * Audit the current screen of `page`. `theme` picks which map palette's ground gradient sits behind translucent panels.
 * @returns {Promise<{ failures: string[], judged: number, skipped: Record<string, number> }>}
 */
async function auditPageContrast(page, { scopeSelector = "", theme = "light" } = {}) {
  // Judge the resting state: let entrance fades and transitions finish (looping animations never end, so they are not awaited).
  await page.evaluate(async () => {
    const finite = () => document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime));
    for (let i = 0; i < 5 && finite().length; i += 1) await Promise.all(finite().map((a) => a.finished.catch(() => {})));
  });
  // The ground behind translucent panels is the map canvas's gradient: both stops are judged, read from the live palette.
  const grounds = await page.evaluate((t) => { const p = t === "dark" ? MAP_PALETTE_DARK : MAP_PALETTE_LIGHT; return [p.baseFrom, p.baseTo]; }, theme);
  return page.evaluate(`(${auditInPage.toString()})(${JSON.stringify({ scopeSelector, grounds })})`);
}

/** WCAG ratio between two "r, g, b" / css colour strings, in node (for assertions on values read from the page). */
function parseColour(c) {
  const hex = /^#([0-9a-f]{6})$/i.exec(c);
  if (hex) { const n = parseInt(hex[1], 16); return [n >> 16, (n >> 8) & 255, n & 255, 1]; }
  const m = c.match(/-?[\d.]+/g).map(Number);
  const k = /^color\(srgb/.test(c) ? 255 : 1;
  return [m[0] * k, m[1] * k, m[2] * k, m[3] === undefined ? 1 : m[3]];
}
function compositeOver(front, back) { return [0, 1, 2].map((i) => front[i] * front[3] + back[i] * (1 - front[3])).concat(1); }
function luminance(c) {
  const l = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
}
/** Contrast of `front` (may be translucent) painted over the opaque `back`. */
function contrastOver(front, back) {
  const b = parseColour(back), f = compositeOver(parseColour(front), b);
  const x = luminance(f), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * Contrast of a palette entry stored as an "r, g, b" triplet with its own alpha (the map palette's glow and shade entries)
 * painted over the opaque `back`.
 */
function contrastOfTriplet(triplet, alpha, back) {
  // parseColour reads the numbers in order, so "r, g, b, alpha" is a translucent colour.
  return contrastOver(`${triplet}, ${alpha}`, back);
}

module.exports = { auditPageContrast, contrastOver, contrastOfTriplet, parseColour };
