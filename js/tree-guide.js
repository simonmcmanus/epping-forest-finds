// "How to identify" guide for the tree detail screen (js/inspector.js showTreeDetails).
// Bundled in JS, not fetched, so it works offline. Species resolve by Latin name first, then by an exact
// common name, because the register has null, mis-cased, mismatched and junk values. A tree whose species
// cannot be resolved gets no guide at all (treeGuideHtml returns "").
//
// LINKS: the Woodland Trust addresses were checked over the network on 2026-12-10 and returned HTTP 200. The two Epping Forest Heritage
// Trust pages were opened and read on 2026-12-11 (the pollards page explains pollard, coppice and coppard; the main-trees page profiles
// beech, oak and hornbeam, so only those three guides link it). The Woodland Trust site rejects a trailing slash, so none of these
// addresses may end in "/". Re-check them before adding or changing any address.

const TREE_GUIDE_WOODLAND_TRUST_BASE = "https://www.woodlandtrust.org.uk/trees-woods-and-wildlife/british-trees/a-z-of-british-trees/";
// Epping Forest Heritage Trust pages, each about the Forest's own trees. The old City of London wildlife link was dropped: its
// only tree content was one "What is a pollard?" paragraph, so it did not help a walker standing at a tree.
const TREE_GUIDE_FOREST_TREES_LINK = { label: "Epping Forest Heritage Trust: main trees", url: "https://efht.org.uk/discover-epping-forest/about-the-forest/into-the-trees-dominant-species-and-notable-specimens" };
const TREE_GUIDE_POLLARDS_LINK = { label: "Epping Forest Heritage Trust: pollards and coppards", url: "https://efht.org.uk/ancient-trees-in-epping-forest-pollards-coppices-coppards" };

const treeGuideWoodlandTrustLink = (name, slug) => ({ label: `Woodland Trust: ${name}`, url: `${TREE_GUIDE_WOODLAND_TRUST_BASE}${slug}` });

// Photo credits, keyed "<guide.key>-<bark|leaf>". All from Wikimedia Commons, cropped to 4:3 and resized to 320x240.
// CC BY and CC BY-SA need the title, author, licence (linked) and a note of changes; the credit disclosure prints them.
const TREE_GUIDE_PHOTO_CREDITS = {
  "beech-bark": { title: "Old tree bark patterns, Beech (Fagus sylvatica), Anderson's Mount, Stewarton", author: "Rosser1954", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:Old_tree_bark_patterns,_Beech_(Fagus_sylvatica),_Anderson%27s_Mount,_Stewarton.jpg" },
  "beech-leaf": { title: "Blad van beuk (Fagus sylvatica) 02", author: "Dominicus Johannes Bergsma", license: "CC BY-SA 3.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/", url: "https://commons.wikimedia.org/wiki/File:Blad_van_beuk_(Fagus_sylvatica)_02.JPG" },
  "oak-bark": { title: "Oak tree Quercus robur bark at High Beach, Essex, England", author: "Acabashi", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:Oak_tree_Quercus_robur_bark_at_High_Beach,_Essex,_England.jpg" },
  "oak-leaf": { title: "Quercus robur acorns and leaves", author: "Mannivu", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:Quercus_robur_acorns_and_leaves.jpg" },
  "hornbeam-bark": { title: "Carpinus betulus bark Křivoklátsko", author: "Nefronus", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", url: "https://commons.wikimedia.org/wiki/File:Carpinus_betulus_bark_K%C5%99ivokl%C3%A1tsko.jpg" },
  "hornbeam-leaf": { title: "Carpinus betulus Aberystwyth 2024", author: "Kieran Roy Powell", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", url: "https://commons.wikimedia.org/wiki/File:Carpinus_betulus_Aberystwyth_2024.jpg" },
  "holly-bark": { title: "Ilex aquifolium bark Hochrüti", author: "Hubi47", license: "CC BY 3.0", licenseUrl: "https://creativecommons.org/licenses/by/3.0/", url: "https://commons.wikimedia.org/wiki/File:Ilex_aquifolium_bark_Hochr%C3%BCti.jpg" },
  "holly-leaf": { title: "Holly berries and leaves", author: "Balise42", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:Holly_berries_and_leaves.jpg" },
  "wild-service-bark": { title: "Sorbus torminalis bark", author: "E Wusk", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:Sorbus_torminalis_bark.jpg" },
  "wild-service-leaf": { title: "Sorbus torminalis leaves kz", author: "Kenraiz", license: "Public domain", licenseUrl: null, url: "https://commons.wikimedia.org/wiki/File:Sorbus_torminalis_leaves_kz.jpg" },
  "field-maple-bark": { title: "Acer campestre bark 1", author: "Spiritia", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", url: "https://commons.wikimedia.org/wiki/File:Acer_campestre_bark_1.jpg" },
  "field-maple-leaf": { title: "Acer campestre leaves 01 by Line1", author: "Liné1", license: "CC BY-SA 3.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/", url: "https://commons.wikimedia.org/wiki/File:Acer_campestre_leaves_01_by_Line1.jpg" },
  "ash-bark": { title: "Pörtschach Hans-Pruscha-Weg Park Esche Borke 03032022 2252", author: "Johann Jaritz", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:P%C3%B6rtschach_Hans-Pruscha-Weg_Park_Esche_Borke_03032022_2252.jpg" },
  "ash-leaf": { title: "Fraxinus excelsior Lincolnshire 2026 Leaf", author: "Kieran Roy Powell", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", url: "https://commons.wikimedia.org/wiki/File:Fraxinus_excelsior_Lincolnshire_2026_Leaf.jpg" },
};

const TREE_GUIDES = [
  {
    key: "beech",
    name: "Common Beech",
    latin: "Fagus sylvatica",
    latinNames: ["fagus sylvatica"],
    commonNames: ["common beech", "beech", "european beech"],
    hook: "Smooth, silver-grey bark, like an elephant's skin.",
    cues: [
      { part: "Bark", text: "Smooth, silver-grey 'elephant-skin' bark, often with faint horizontal creases like eyebrows." },
      { part: "Leaf", text: "Oval leaves with a wavy edge, fringed with silky hairs when young." },
      { part: "Buds & fruit", text: "Long, slender, pointed copper-coloured buds. Spiky husks hold the beechnuts." },
    ],
    links: [treeGuideWoodlandTrustLink("Beech", "common-beech"), TREE_GUIDE_FOREST_TREES_LINK, TREE_GUIDE_POLLARDS_LINK],
  },
  {
    key: "oak",
    name: "English Oak",
    latin: "Quercus robur",
    latinNames: ["quercus robur"],
    commonNames: ["english oak", "oak", "common oak", "pedunculate oak"],
    hook: "Acorns on long stalks, leaves on almost none: the English oak giveaway.",
    cues: [
      { part: "Bark", text: "Deeply fissured, grey-brown bark." },
      { part: "Leaf", text: "Lobed leaves on very short stalks, so they sit almost against the twig." },
      { part: "Buds & fruit", text: "Acorns hang on long stalks, which is why it is also called pedunculate oak." },
      { part: "Shape", text: "Many in the forest are pollards, with a knobbly crown." },
    ],
    links: [treeGuideWoodlandTrustLink("English oak", "english-oak"), TREE_GUIDE_FOREST_TREES_LINK, TREE_GUIDE_POLLARDS_LINK],
  },
  {
    key: "hornbeam",
    name: "Hornbeam",
    latin: "Carpinus betulus",
    latinNames: ["carpinus betulus"],
    commonNames: ["hornbeam", "common hornbeam"],
    hook: "A muscular, fluted trunk and pleated leaves. Often mistaken for beech.",
    cues: [
      { part: "Bark", text: "Grey bark with vertical, sinewy ridges, often twisted." },
      { part: "Leaf", text: "Oval leaves with sharply double-toothed edges and pleated, parallel veins. Beech leaves are smooth-edged." },
      { part: "Buds & fruit", text: "Papery, three-lobed bracts hold the small nutlets." },
    ],
    links: [treeGuideWoodlandTrustLink("Hornbeam", "hornbeam"), TREE_GUIDE_FOREST_TREES_LINK, TREE_GUIDE_POLLARDS_LINK],
  },
  {
    key: "holly",
    name: "Holly",
    latin: "Ilex aquifolium",
    latinNames: ["ilex aquifolium"],
    commonNames: ["holly", "common holly", "english holly"],
    hook: "Glossy, spiny leaves, green all year.",
    cues: [
      { part: "Bark", text: "Smooth, grey bark." },
      { part: "Leaf", text: "Glossy, dark leaves with spiny edges." },
      { part: "Buds & fruit", text: "Red berries, on female trees only." },
    ],
    links: [treeGuideWoodlandTrustLink("Holly", "holly"), TREE_GUIDE_POLLARDS_LINK],
  },
  {
    key: "wild-service",
    name: "Wild Service Tree",
    latin: "Sorbus torminalis",
    latinNames: ["sorbus torminalis"],
    commonNames: ["wild service tree", "wild service"],
    hook: "Looks like a maple, but isn't: pointed lobes and flaking bark.",
    cues: [
      { part: "Bark", text: "Dark, scaly bark that flakes off in small plates." },
      { part: "Leaf", text: "Maple-like leaves with pointed lobes, turning red-brown in autumn." },
      { part: "Buds & fruit", text: "Small brown berries with pale speckles." },
    ],
    links: [treeGuideWoodlandTrustLink("Wild service tree", "wild-service-tree"), TREE_GUIDE_POLLARDS_LINK],
  },
  {
    key: "field-maple",
    name: "Field Maple",
    latin: "Acer campestre",
    latinNames: ["acer campestre"],
    commonNames: ["field maple"],
    hook: "Small, rounded-lobed leaves and corky bark.",
    cues: [
      { part: "Bark", text: "Corky, fissured bark." },
      { part: "Leaf", text: "Small leaves with three to five rounded lobes." },
      { part: "Buds & fruit", text: "Paired, winged seeds that spread out flat, in a straight line." },
    ],
    links: [treeGuideWoodlandTrustLink("Field maple", "field-maple"), TREE_GUIDE_POLLARDS_LINK],
  },
  {
    key: "ash",
    name: "Ash",
    latin: "Fraxinus excelsior",
    latinNames: ["fraxinus excelsior"],
    commonNames: ["ash", "common ash"],
    hook: "Feathery leaves made of many leaflets, and black buds.",
    cues: [
      { part: "Bark", text: "Pale grey bark with shallow, diamond-shaped ridges." },
      { part: "Leaf", text: "Compound leaves of 7 to 13 leaflets." },
      { part: "Buds & fruit", text: "Black, velvety buds, and bunches of winged 'keys'. Many ash trees are affected by ash dieback." },
    ],
    links: [treeGuideWoodlandTrustLink("Common ash", "ash"), TREE_GUIDE_POLLARDS_LINK],
  },
];

// Bark and Leaf photos are bundled under data/trees/guide/ so they work offline (sw.js precaches them).
const TREE_GUIDE_KINDS = ["bark", "leaf"];
const treeGuideKindLabel = (kind) => (kind === "bark" ? "Bark" : "Leaf");
const treeGuidePhotoSrc = (guide, kind) => `data/trees/guide/${guide.key}-${kind}.webp`;
const TREE_GUIDE_NEW_TAB = ` target="_blank" rel="noopener noreferrer"`;

const treeGuideEnlargeIcon = `<svg class="tree-guide-enlarge" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9.5 2.5h4v4M13.5 2.5l-4.5 4.5M6.5 13.5h-4v-4M2.5 13.5l4.5-4.5"/></svg>`;

// The closed card's decorative stack: two overlapping, slightly tilted photos. aria-hidden with alt="", so the summary's
// accessible name stays text only. Tapping one opens the photo viewer (see the click listener below). A small enlarge glyph on the
// front (bark) photo says so; it is purely visual (aria-hidden, pointer-events none in CSS), so the stack stays unfocusable.
function treeGuideStackHtml(guide) {
  return `<span class="tree-guide-stack" aria-hidden="true">${TREE_GUIDE_KINDS.map((kind) => `<img class="tree-guide-stack-photo" data-photo="${kind}" src="${treeGuidePhotoSrc(guide, kind)}" width="320" height="240" alt="" loading="lazy" decoding="async">`).join("")}${treeGuideEnlargeIcon.replace("tree-guide-enlarge", "tree-guide-enlarge tree-guide-stack-glyph")}</span>`;
}


// The credit sentence for one photo (title, author, linked licence, what was done to it), shared by the credits disclosure and the viewer.
function treeGuideCreditTextHtml(guide, kind) {
  const c = TREE_GUIDE_PHOTO_CREDITS[`${guide.key}-${kind}`];
  const title = `<a href="${escapeHtml(c.url)}"${TREE_GUIDE_NEW_TAB} aria-label="${escapeHtml(c.title)}, photo credit (opens in a new tab)">“${escapeHtml(c.title)}”</a>`;
  const licence = c.licenseUrl
    ? `<a href="${escapeHtml(c.licenseUrl)}"${TREE_GUIDE_NEW_TAB} aria-label="${escapeHtml(c.license)} licence (opens in a new tab)">${escapeHtml(c.license)}</a>`
    : escapeHtml(c.license);
  return `${title} by ${escapeHtml(c.author)} (${licence}), from Wikimedia Commons, cropped and resized.`;
}

function treeGuideCreditItemHtml(guide, kind) {
  return `<li data-photo="${kind}"><strong>${treeGuideKindLabel(kind)}:</strong> ${treeGuideCreditTextHtml(guide, kind)}</li>`;
}

function treeGuideCreditsHtml(guide) {
  return `<details class="tree-guide-credits"><summary>Photo credits</summary><ul>${TREE_GUIDE_KINDS.map((kind) => treeGuideCreditItemHtml(guide, kind)).join("")}</ul><p>Each photo stays under its own licence.</p></details>`;
}

const treeGuideCardFailed = (card, kind) => card.classList.contains(`tree-guide-no-${kind}`);

// A photo that cannot load (offline before it was cached, blocked) must not show a broken-image icon. Its stack photo, its row
// button, its credit line and the viewer's photo go, but its description row stays as text. With both gone the stack and the
// credits disclosure go too. If keyboard focus was inside something that gets hidden it moves to the card's summary. "error" does not
// bubble, so one capture-phase listener on the document covers photos drawn later. No inline handler (CSP).
function treeGuidePhotoFailed(img) {
  const card = img.closest(".tree-guide") || (img.closest(".tree-guide-viewer") && treeGuideViewerCards.get(img.closest(".tree-guide-viewer")));
  const kind = img.dataset.photo;
  if (!card || !TREE_GUIDE_KINDS.includes(kind)) return;
  const active = document.activeElement;
  card.classList.add(`tree-guide-no-${kind}`);
  const hidden = [];
  for (const node of card.querySelectorAll(`.tree-guide-stack-photo[data-photo="${kind}"], .tree-guide-row-btn[data-photo="${kind}"], .tree-guide-credits li[data-photo="${kind}"]`)) { node.hidden = true; hidden.push(node); }
  const bothFailed = TREE_GUIDE_KINDS.every((k) => treeGuideCardFailed(card, k));
  const stack = card.querySelector(".tree-guide-stack");
  if (stack) {
    if (bothFailed) { stack.hidden = true; hidden.push(stack); } else stack.classList.add("tree-guide-stack-single");
  }
  const credits = card.querySelector(".tree-guide-credits");
  if (credits && bothFailed) { credits.hidden = true; hidden.push(credits); }
  const viewer = treeGuideViewers.get(card);
  if (viewer) treeGuideViewerSync(viewer, card);
  if (active && hidden.some((node) => node.contains(active))) {
    const summary = card.querySelector(".tree-guide-summary");
    if (summary && summary.focus) summary.focus();
  } else if (viewer && active && viewer.contains(active) && active.hidden) {
    // The open viewer's "See ..." button went with the other photo: keep focus inside the dialog, on its Close button.
    const close = viewer.querySelector(".tree-guide-viewer-close");
    if (close) close.focus();
  }
}

// The photo viewer: one native modal <dialog> per card, built on first use and placed inside the tree detail (so it keeps the
// detail's styling tokens; being in the top layer it needs no z-index). It shows one photo large with its own description and
// credit, and a button to swap to the other photo in place.
const treeGuideViewers = new WeakMap(); // card -> dialog
const treeGuideViewerCards = new WeakMap(); // dialog -> card
let treeGuideViewerCount = 0;

function treeGuideGuideOf(card) {
  return TREE_GUIDES.find((g) => g.key === card.dataset.guide) || null;
}

function treeGuideViewerSync(dialog, card, announce = false) {
  const guide = treeGuideGuideOf(card);
  if (!guide) return;
  const kind = dialog.dataset.photo;
  const other = kind === "bark" ? "leaf" : "bark";
  const cue = guide.cues.find((c) => c.part === treeGuideKindLabel(kind));
  const img = dialog.querySelector(".tree-guide-viewer-photo");
  const failed = treeGuideCardFailed(card, kind);
  img.hidden = failed;
  dialog.querySelector(".tree-guide-viewer-unavailable").hidden = !failed;
  img.dataset.photo = kind;
  if (!failed) { img.setAttribute("src", treeGuidePhotoSrc(guide, kind)); img.setAttribute("alt", `${guide.name} ${kind}`); }
  dialog.querySelector(".tree-guide-viewer-title").textContent = `${guide.name} ${kind}`;
  dialog.querySelector(".tree-guide-viewer-text").textContent = cue ? cue.text : "";
  const credit = dialog.querySelector(".tree-guide-viewer-credit");
  credit.hidden = failed;
  credit.innerHTML = failed ? "" : `<span class="tree-guide-viewer-credit-label">Photo credit</span> ${treeGuideCreditTextHtml(guide, kind)}`;
  const button = dialog.querySelector(".tree-guide-viewer-other");
  button.hidden = treeGuideCardFailed(card, other);
  button.dataset.photo = other;
  button.textContent = `See ${other}`;
  // Announce a swap once (the dialog's own name does the announcing on first open). Cleared on every open.
  dialog.querySelector(".tree-guide-viewer-live").textContent = announce ? `${guide.name} ${kind}. ${cue ? cue.text : ""}` : "";
}

function treeGuideOpenViewer(card, kind, opener) {
  const guide = treeGuideGuideOf(card);
  if (!guide || treeGuideCardFailed(card, kind)) return;
  let dialog = treeGuideViewers.get(card);
  if (!dialog || !dialog.isConnected) {
    dialog = document.createElement("dialog");
    dialog.className = "tree-guide-viewer";
    const id = `tree-guide-viewer-title-${++treeGuideViewerCount}`;
    dialog.setAttribute("aria-labelledby", id);
    dialog.innerHTML = `<div class="tree-guide-viewer-inner"><div class="tree-guide-viewer-head"><p class="tree-guide-viewer-title" id="${id}"></p><button type="button" class="tree-guide-viewer-close">Close</button></div><img class="tree-guide-viewer-photo" width="320" height="240" alt="" decoding="async"><p class="tree-guide-viewer-unavailable" hidden>Photo unavailable.</p><p class="tree-guide-viewer-text"></p><p class="tree-guide-viewer-credit"></p><button type="button" class="tree-guide-viewer-other"></button><p class="tree-guide-viewer-live" aria-live="polite" aria-atomic="true"></p></div>`;
    (card.closest(".tree-detail") || card.parentElement || document.body).appendChild(dialog);
    treeGuideViewers.set(card, dialog);
    treeGuideViewerCards.set(dialog, card);
  }
  dialog.dataset.photo = kind;
  dialog.treeGuideOpener = opener || card.querySelector(".tree-guide-summary");
  treeGuideViewerSync(dialog, card);
  // The closed stack has had its entrance by the time someone taps it.
  card.classList.add("tree-guide-seen");
  if (!dialog.open && dialog.showModal) dialog.showModal();
}

// Open/close is one continuous move: the body's height and opacity animate (Web Animations) while the summary row stays put.
// Returns false when the browser should toggle natively and instantly (reduced motion, or no Element.animate).
const TREE_GUIDE_MOVE_MS = 240;
function treeGuideToggleAnimated(card) {
  if (!card || !card.matches || !card.matches(".tree-guide")) return false;
  const body = card.querySelector(":scope > .tree-guide-body");
  if (!body || typeof body.animate !== "function") return false;
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  const running = card.treeGuideMove;
  const opening = running ? running.closing : !card.open;
  const style = getComputedStyle(body);
  // Resume from wherever an interrupted move had got to.
  const from = running ? { height: style.height, opacity: style.opacity, paddingBottom: style.paddingBottom } : null;
  if (running) { running.settled = true; running.animation.cancel(); }
  body.style.overflow = "hidden";
  if (opening) card.open = true;
  const natural = getComputedStyle(body);
  const rest = { height: natural.height, opacity: "1", paddingBottom: natural.paddingBottom };
  const shut = { height: "0px", opacity: "0", paddingBottom: "0px" };
  const start = from || (opening ? shut : rest);
  const end = opening ? rest : shut;
  // The natural height is measured once, at the start: the rows' thumbnails are fixed 96x72 boxes and text is already laid out, so
  // nothing late changes it, and a stale value could at worst leave a sub-pixel step that the finishing cancel() shows as no jump.
  // A reversal scales the time by the share of the distance left, so one from near the end is not a slow full replay.
  const full = parseFloat(rest.height) || 1;
  const now = from ? parseFloat(from.height) || 0 : opening ? 0 : full;
  const left = opening ? (full - now) / full : now / full;
  const duration = from ? Math.max(80, Math.round(TREE_GUIDE_MOVE_MS * Math.min(1, Math.max(0, left)))) : TREE_GUIDE_MOVE_MS;
  // fill "forwards" holds the end frame until settle() cancels it, so a closing card never flashes a full-height body before `open` goes.
  const animation = body.animate([start, end], { duration, easing: "ease", fill: "forwards" });
  const move = { animation, closing: !opening, settled: false };
  card.treeGuideMove = move;
  const settle = () => {
    if (move.settled) return;
    move.settled = true;
    if (move.closing) card.open = false;
    animation.cancel();
    body.style.overflow = "";
    card.treeGuideMove = null;
  };
  animation.onfinish = settle;
  animation.oncancel = () => { if (!move.settled) { move.settled = true; body.style.overflow = ""; if (card.treeGuideMove === move) card.treeGuideMove = null; } };
  return true;
}

if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("error", (event) => {
    const img = event.target;
    if (img && img.matches && img.matches(".tree-guide-stack-photo, .tree-guide-row-photo, .tree-guide-viewer-photo")) treeGuidePhotoFailed(img);
  }, true);

  // Capture phase, so a tap on a closed-stack photo can stop the summary from toggling the card. No inline handlers (CSP).
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!target || !target.closest) return;
    const stackPhoto = target.closest(".tree-guide-stack-photo");
    if (stackPhoto) {
      const card = stackPhoto.closest(".tree-guide");
      if (card) { event.preventDefault(); treeGuideOpenViewer(card, stackPhoto.dataset.photo, null); }
      return;
    }
    const summary = target.closest(".tree-guide-summary");
    if (summary && treeGuideToggleAnimated(summary.parentElement)) { event.preventDefault(); return; }
    const rowButton = target.closest(".tree-guide-row-btn");
    if (rowButton) {
      const card = rowButton.closest(".tree-guide");
      if (card) treeGuideOpenViewer(card, rowButton.dataset.photo, rowButton);
      return;
    }
    const dialog = target.closest(".tree-guide-viewer");
    if (!dialog) return;
    if (target.closest(".tree-guide-viewer-close")) { dialog.close(); return; }
    if (target === dialog) {
      // A backdrop tap closes only when the press AND the release both landed on the backdrop, outside the dialog's box: not a scrollbar
      // click, and not a text-selection or drag that started inside and ended outside.
      const r = dialog.getBoundingClientRect();
      const outside = event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
      if (dialog.treeGuidePressedBackdrop && outside) dialog.close();
      dialog.treeGuidePressedBackdrop = false;
      return;
    }
    const other = target.closest(".tree-guide-viewer-other");
    const card = treeGuideViewerCards.get(dialog);
    if (other && card) { dialog.dataset.photo = other.dataset.photo; treeGuideViewerSync(dialog, card, true); }
  }, true);

  // Remember whether a press started on the backdrop (the dialog element itself), for the backdrop-close rule above.
  document.addEventListener("pointerdown", (event) => {
    const target = event.target;
    if (target && target.matches && target.matches(".tree-guide-viewer")) target.treeGuidePressedBackdrop = true;
    else if (target && target.closest) { const d = target.closest(".tree-guide-viewer"); if (d) d.treeGuidePressedBackdrop = false; }
  }, true);

  // "close" does not bubble. Focus returns to whatever opened the viewer (the summary, for a closed-stack photo).
  document.addEventListener("close", (event) => {
    const dialog = event.target;
    if (!dialog || !dialog.matches || !dialog.matches(".tree-guide-viewer")) return;
    const opener = dialog.treeGuideOpener;
    const target = opener && opener.isConnected && !opener.hidden ? opener : (treeGuideViewerCards.get(dialog) || document).querySelector?.(".tree-guide-summary");
    if (target && target.focus) target.focus();
  }, true);

  // Once opened, the closed card's photos have had their entrance; it does not replay each time the card is closed again.
  document.addEventListener("toggle", (event) => {
    const card = event.target;
    if (card && card.matches && card.matches(".tree-guide") && card.open) card.classList.add("tree-guide-seen");
  }, true);
}

function treeGuideNormalise(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

// Latin name first (a leading binomial match, so a trailing cultivar or authority does not matter), then an exact
// common name. Junk such as "beech = 13,*", "Other" or null resolves to nothing. When the two disagree the
// Latin name wins, and the card only ever shows the guide's own names, never the register's.
function treeGuideFor(commonName, latinName) {
  const latin = treeGuideNormalise(latinName);
  const byLatin = latin && TREE_GUIDES.find((g) => g.latinNames.some((n) => latin === n || latin.startsWith(`${n} `)));
  if (byLatin) return byLatin;
  const common = treeGuideNormalise(commonName);
  return (common && TREE_GUIDES.find((g) => g.commonNames.includes(common))) || null;
}

// One line on what the recorded form means, only for forms we can explain.
function treeGuideFormNote(treeForm) {
  const form = treeGuideNormalise(treeForm).replace(/_/g, " ");
  // Coppard, as the Epping Forest Heritage Trust explains it (the pollards page linked from every card).
  if (/\bcoppard\b/.test(form)) return "Coppard: several trunks, each cut back like a pollard, growing from one old stump. Together they count as one tree.";
  if (/\bcoppice\b/.test(form)) return "Coppice: cut near ground level so many stems regrow.";
  if (/\bpollard\b/.test(form)) {
    return /\bmultistem\b/.test(form)
      ? "Multistem pollard: cut back to head height repeatedly for wood, leaving a knobbly crown with several stems."
      : "Pollard: cut back to head height repeatedly for wood, leaving a knobbly crown.";
  }
  return "";
}

function treeGuideHtml(tree) {
  if (!tree) return "";
  const guide = treeGuideFor(tree.commonName, tree.latinName);
  if (!guide) return "";
  const photoCue = (cue) => {
    const kind = cue.part === "Bark" ? "bark" : cue.part === "Leaf" ? "leaf" : "";
    const text = `<span class="tree-guide-cue-text"><span class="tree-guide-part">${escapeHtml(cue.part)}</span><span>${escapeHtml(cue.text)}</span></span>`;
    if (!kind) return `<li class="tree-guide-cue">${text}</li>`;
    const button = `<button type="button" class="tree-guide-row-btn" data-photo="${kind}" aria-label="${escapeHtml(cue.part)} photo of ${escapeHtml(guide.name)}, enlarge"><img class="tree-guide-row-photo" data-photo="${kind}" src="${treeGuidePhotoSrc(guide, kind)}" width="320" height="240" alt="" loading="lazy" decoding="async">${treeGuideEnlargeIcon}</button>`;
    return `<li class="tree-guide-cue tree-guide-cue-photo" data-part="${kind}">${button}${text}</li>`;
  };
  const cues = guide.cues.map(photoCue).join("");
  const form = treeGuideFormNote(tree.treeForm);
  const formHtml = form ? `<p class="tree-guide-form">${escapeHtml(form)}</p>` : "";
  const external = `<svg class="tree-guide-link-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M12 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/></svg>`;
  const links = guide.links.map((link) => `<li><a class="tree-guide-link" href="${escapeHtml(link.url)}"${TREE_GUIDE_NEW_TAB} aria-label="${escapeHtml(link.label)} (opens in a new tab)"><span>${escapeHtml(link.label)}</span>${external}</a></li>`).join("");
  // Native <details>, closed by default: the summary (label, species, one-line hook) is the whole closed card and its
  // text is its accessible name ("How to identify Common Beech ..."). No heading inside: unreliable for screen readers.
  // The photo stack comes after the text in the markup (so the summary's text starts "How to identify <species>") and is
  // moved to the left with CSS order.
  return `<details class="tree-guide" data-guide="${guide.key}"><summary class="tree-guide-summary"><span class="tree-guide-summary-row"><span class="tree-guide-summary-text"><span class="tree-guide-label">How to identify</span><strong class="tree-guide-name">${escapeHtml(guide.name)}</strong><span class="tree-guide-summary-hook">${escapeHtml(guide.hook)}</span></span><span class="tree-guide-toggle" aria-hidden="true"><span class="tree-guide-toggle-open">Explore</span><span class="tree-guide-toggle-close">Close</span></span></span>${treeGuideStackHtml(guide)}</summary><div class="tree-guide-body"><p class="tree-guide-species"><i>${escapeHtml(guide.latin)}</i></p><ul class="tree-guide-cues">${cues}</ul>${formHtml}${treeGuideCreditsHtml(guide)}<ul class="tree-guide-links">${links}</ul></div></details>`;
}
