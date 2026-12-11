// "How to identify" guide for the tree detail screen (js/inspector.js showTreeDetails).
// Bundled in JS, not fetched, so it works offline. Species resolve by Latin name first, then by an exact
// common name, because the register has null, mis-cased, mismatched and junk values. A tree whose species
// cannot be resolved gets no guide at all (treeGuideHtml returns "").
//
// LINKS: the Woodland Trust and City of London addresses were checked over the network on 2026-12-10 (the wildlife page on 2026-12-11) and each
// returned HTTP 200. The Woodland Trust site rejects a trailing slash, so none of these addresses may end in "/".
// Re-check them before adding or changing any address.

const TREE_GUIDE_WOODLAND_TRUST_BASE = "https://www.woodlandtrust.org.uk/trees-woods-and-wildlife/british-trees/a-z-of-british-trees/";
const TREE_GUIDE_FOREST_LINK = { label: "City of London: Epping Forest wildlife", url: "https://www.cityoflondon.gov.uk/things-to-do/green-spaces/epping-forest/epping-forest-wildlife" };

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
    links: [treeGuideWoodlandTrustLink("Beech", "common-beech"), TREE_GUIDE_FOREST_LINK],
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
    links: [treeGuideWoodlandTrustLink("English oak", "english-oak"), TREE_GUIDE_FOREST_LINK],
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
    links: [treeGuideWoodlandTrustLink("Hornbeam", "hornbeam"), TREE_GUIDE_FOREST_LINK],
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
    links: [treeGuideWoodlandTrustLink("Holly", "holly"), TREE_GUIDE_FOREST_LINK],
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
    links: [treeGuideWoodlandTrustLink("Wild service tree", "wild-service-tree"), TREE_GUIDE_FOREST_LINK],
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
    links: [treeGuideWoodlandTrustLink("Field maple", "field-maple"), TREE_GUIDE_FOREST_LINK],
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
    links: [treeGuideWoodlandTrustLink("Common ash", "ash"), TREE_GUIDE_FOREST_LINK],
  },
];

// Bark and Leaf photos are bundled under data/trees/guide/ so they work offline (sw.js precaches them).
function treeGuidePhotoFigureHtml(guide, kind) {
  const label = kind === "bark" ? "Bark" : "Leaf";
  return `<figure class="tree-guide-photo-fig" data-photo="${kind}"><img class="tree-guide-photo" src="data/trees/guide/${guide.key}-${kind}.webp" width="320" height="240" alt="${escapeHtml(guide.name)} ${kind}" loading="lazy" decoding="async"><figcaption class="tree-guide-photo-label" aria-hidden="true">${label}</figcaption></figure>`;
}

// The closed card's decorative thumbnail (alt="" so the summary's accessible name stays text only).
function treeGuideThumbHtml(guide, kind) {
  return `<img class="tree-guide-thumb tree-guide-thumb-${kind}" data-photo="${kind}" src="data/trees/guide/${guide.key}-${kind}.webp" width="320" height="240" alt="" aria-hidden="true" loading="lazy" decoding="async">`;
}

const TREE_GUIDE_NEW_TAB = ` target="_blank" rel="noopener noreferrer"`;

function treeGuideCreditItemHtml(guide, kind) {
  const c = TREE_GUIDE_PHOTO_CREDITS[`${guide.key}-${kind}`];
  const title = `<a href="${escapeHtml(c.url)}"${TREE_GUIDE_NEW_TAB} aria-label="${escapeHtml(c.title)}, photo credit (opens in a new tab)">\u201c${escapeHtml(c.title)}\u201d</a>`;
  const licence = c.licenseUrl
    ? `<a href="${escapeHtml(c.licenseUrl)}"${TREE_GUIDE_NEW_TAB} aria-label="${escapeHtml(c.license)} licence (opens in a new tab)">${escapeHtml(c.license)}</a>`
    : escapeHtml(c.license);
  return `<li data-photo="${kind}"><strong>${kind === "bark" ? "Bark" : "Leaf"}:</strong> ${title} by ${escapeHtml(c.author)} (${licence}), from Wikimedia Commons, cropped and resized.</li>`;
}

function treeGuideCreditsHtml(guide) {
  return `<details class="tree-guide-credits"><summary>Photo credits</summary><ul>${treeGuideCreditItemHtml(guide, "bark")}${treeGuideCreditItemHtml(guide, "leaf")}</ul><p>Each photo stays under its own licence.</p></details>`;
}

// A photo that cannot load (offline before it was cached, blocked) must not show a broken-image icon: hide its
// figure and its credit line, and when both have failed hide the strip and the whole credits disclosure, leaving the
// text cues. If keyboard focus was inside something that gets hidden it moves to the card's summary instead of
// being lost to the page. "error" does not bubble, so one capture-phase listener on the document covers photos
// drawn later. No inline handler (CSP).
if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("error", (event) => {
    const img = event.target;
    if (img && img.matches && img.matches(".tree-guide-thumb")) {
      img.hidden = true;
      const fan = img.parentElement;
      if (fan && [...fan.children].every((child) => child.hidden)) fan.hidden = true;
      return;
    }
    if (!img || !img.matches || !img.matches(".tree-guide-photo")) return;
    const card = img.closest(".tree-guide");
    const figure = img.closest(".tree-guide-photo-fig");
    if (!card || !figure) return;
    const active = document.activeElement;
    const hidden = [figure];
    figure.hidden = true;
    const credit = card.querySelector(`.tree-guide-credits li[data-photo="${figure.dataset.photo}"]`);
    if (credit) { credit.hidden = true; hidden.push(credit); }
    const strip = figure.parentElement;
    if (strip) {
      strip.classList.add("tree-guide-photos-single");
      // One photo fills the width and nothing scrolls: it is no longer a group worth a tab stop or an announcement.
      // If the strip itself holds focus, move it to the summary first so it is not dropped to the page.
      if (active === strip) { const summary = card.querySelector(".tree-guide-summary"); if (summary && summary.focus) summary.focus(); }
      for (const attr of ["tabindex", "role", "aria-label"]) strip.removeAttribute(attr);
    }
    if (strip && [...strip.children].every((child) => child.hidden)) {
      strip.hidden = true;
      hidden.push(strip);
      const credits = card.querySelector(".tree-guide-credits");
      if (credits) { credits.hidden = true; hidden.push(credits); }
    }
    if (active && hidden.some((node) => node.contains(active))) {
      const summary = card.querySelector(".tree-guide-summary");
      if (summary && summary.focus) summary.focus();
    }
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
  // "Coppard" is deliberately unexplained: what the register means by it is unconfirmed.
  if (/\bcoppard\b/.test(form)) return "";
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
  const cues = guide.cues.map((cue) => `<li class="tree-guide-cue"><span class="tree-guide-part">${escapeHtml(cue.part)}</span><span>${escapeHtml(cue.text)}</span></li>`).join("");
  const form = treeGuideFormNote(tree.treeForm);
  const formHtml = form ? `<p class="tree-guide-form">${escapeHtml(form)}</p>` : "";
  const external = `<svg class="tree-guide-link-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M12 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/></svg>`;
  const links = guide.links.map((link) => `<li><a class="tree-guide-link" href="${escapeHtml(link.url)}"${TREE_GUIDE_NEW_TAB} aria-label="${escapeHtml(link.label)} (opens in a new tab)"><span>${escapeHtml(link.label)}</span>${external}</a></li>`).join("");
  // Native <details>, closed by default: the summary (label, species, one-line hook) is the whole closed card and its
  // text is its accessible name ("How to identify Common Beech ..."). No heading inside: unreliable for screen readers.
  return `<details class="tree-guide"><summary class="tree-guide-summary"><span class="tree-guide-fan" aria-hidden="true">${treeGuideThumbHtml(guide, "bark")}${treeGuideThumbHtml(guide, "leaf")}</span><span class="tree-guide-summary-text"><span class="tree-guide-label">How to identify</span><strong class="tree-guide-name">${escapeHtml(guide.name)}</strong><span class="tree-guide-summary-hook">${escapeHtml(guide.hook)}</span></span></summary><div class="tree-guide-body"><p class="tree-guide-species"><i>${escapeHtml(guide.latin)}</i></p><div class="tree-guide-photos" role="group" aria-label="Bark and leaf photos" tabindex="0">${treeGuidePhotoFigureHtml(guide, "bark")}${treeGuidePhotoFigureHtml(guide, "leaf")}</div>${treeGuideCreditsHtml(guide)}<ul class="tree-guide-cues">${cues}</ul>${formHtml}<ul class="tree-guide-links">${links}</ul></div></details>`;
}
