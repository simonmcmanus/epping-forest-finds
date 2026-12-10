// "How to identify" guide for the tree detail screen (js/inspector.js showTreeDetails).
// Bundled in JS, not fetched, so it works offline. Species resolve by Latin name first, then by an exact
// common name, because the register has null, mis-cased, mismatched and junk values. A tree whose species
// cannot be resolved gets no guide at all (treeGuideHtml returns "").
//
// LINKS: the Woodland Trust and City of London addresses were checked over the network on 2026-12-10 and each
// returned HTTP 200. The Woodland Trust site rejects a trailing slash, so none of these addresses may end in "/".
// Re-check them before adding or changing any address.

const TREE_GUIDE_WOODLAND_TRUST_BASE = "https://www.woodlandtrust.org.uk/trees-woods-and-wildlife/british-trees/a-z-of-british-trees/";
const TREE_GUIDE_FOREST_LINK = { label: "Epping Forest, City of London", url: "https://www.cityoflondon.gov.uk/things-to-do/green-spaces/epping-forest" };

const treeGuideWoodlandTrustLink = (name, slug) => ({ label: `Woodland Trust: ${name}`, url: `${TREE_GUIDE_WOODLAND_TRUST_BASE}${slug}` });

// Photo credits, keyed "<guide.key>-<bark|leaf>". All from Wikimedia Commons, cropped to 4:3 and resized to 400x300.
const TREE_GUIDE_PHOTO_CREDITS = {
  "beech-bark": { author: "Rosser1954", license: "CC BY-SA 4.0", url: "https://commons.wikimedia.org/wiki/File:Old_tree_bark_patterns,_Beech_(Fagus_sylvatica),_Anderson%27s_Mount,_Stewarton.jpg" },
  "beech-leaf": { author: "Dominicus Johannes Bergsma", license: "CC BY-SA 3.0", url: "https://commons.wikimedia.org/wiki/File:Blad_van_beuk_(Fagus_sylvatica)_02.JPG" },
  "oak-bark": { author: "Acabashi", license: "CC BY-SA 4.0", url: "https://commons.wikimedia.org/wiki/File:Oak_tree_Quercus_robur_bark_at_High_Beach,_Essex,_England.jpg", alt: "Oak bark at High Beach" },
  "oak-leaf": { author: "Mannivu", license: "CC BY-SA 4.0", url: "https://commons.wikimedia.org/wiki/File:Quercus_robur_acorns_and_leaves.jpg" },
  "hornbeam-bark": { author: "Nefronus", license: "CC0", url: "https://commons.wikimedia.org/wiki/File:Carpinus_betulus_bark_K%C5%99ivokl%C3%A1tsko.jpg" },
  "hornbeam-leaf": { author: "Kieran Roy Powell", license: "CC BY 4.0", url: "https://commons.wikimedia.org/wiki/File:Carpinus_betulus_Aberystwyth_2024.jpg" },
  "holly-bark": { author: "Hubi47", license: "CC BY 3.0", url: "https://commons.wikimedia.org/wiki/File:Ilex_aquifolium_bark_Hochr%C3%BCti.jpg" },
  "holly-leaf": { author: "Balise42", license: "CC BY-SA 4.0", url: "https://commons.wikimedia.org/wiki/File:Holly_berries_and_leaves.jpg" },
  "wild-service-bark": { author: "E Wusk", license: "CC BY-SA 4.0", url: "https://commons.wikimedia.org/wiki/File:Sorbus_torminalis_bark.jpg" },
  "wild-service-leaf": { author: "Kenraiz", license: "Public domain", url: "https://commons.wikimedia.org/wiki/File:Sorbus_torminalis_leaves_kz.jpg" },
  "field-maple-bark": { author: "Spiritia", license: "CC BY 4.0", url: "https://commons.wikimedia.org/wiki/File:Acer_campestre_bark_1.jpg" },
  "field-maple-leaf": { author: "Liné1", license: "CC BY-SA 3.0", url: "https://commons.wikimedia.org/wiki/File:Acer_campestre_leaves_01_by_Line1.jpg" },
  "ash-bark": { author: "Krzysztof Ziarnek, Kenraiz", license: "CC BY-SA 4.0", url: "https://commons.wikimedia.org/wiki/File:Kalus_Fraxinus_kz1.JPG" },
  "ash-leaf": { author: "Kieran Roy Powell", license: "CC BY 4.0", url: "https://commons.wikimedia.org/wiki/File:Fraxinus_excelsior_Lincolnshire_2026_Leaf.jpg" },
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

// Tiny flat pictures for the cues that have no photo (Buds & fruit, Shape), decorative only: every cue states the
// same thing in words. Drawn on a 40x40 grid in currentColor.
const TREE_GUIDE_ART = {
  fruit: `<g fill="currentColor" stroke="none"><circle cx="14" cy="24" r="7"/><circle cx="28" cy="19" r="6"/></g><path d="M14 17l4-9M28 13l-2-7"/>`,
  shape: `<g fill="currentColor" stroke="none"><circle cx="20" cy="15" r="11"/><rect x="18" y="24" width="4" height="13" rx="1"/></g>`,
};

function treeGuideTileHtml(part) {
  const art = part === "Shape" ? TREE_GUIDE_ART.shape : TREE_GUIDE_ART.fruit;
  return `<span class="tree-guide-tile" aria-hidden="true"><svg viewBox="0 0 40 40" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false">${art}</svg></span>`;
}

// Bark and Leaf cues show a real photo, bundled under data/trees/guide/ so it works offline (sw.js precaches them).
const TREE_GUIDE_PHOTO_PARTS = { Bark: "bark", Leaf: "leaf" };

function treeGuidePhotoHtml(guide, part) {
  const kind = TREE_GUIDE_PHOTO_PARTS[part];
  const credit = TREE_GUIDE_PHOTO_CREDITS[`${guide.key}-${kind}`];
  const alt = credit.alt || `${guide.name} ${kind}`;
  return `<img class="tree-guide-photo" src="data/trees/guide/${guide.key}-${kind}.webp" width="400" height="300" alt="${escapeHtml(alt)}" loading="lazy" decoding="async">`;
}

// One muted line under the cues. CC BY and CC BY-SA require the author, licence and a note of changes.
function treeGuideCreditHtml(guide) {
  const parts = ["bark", "leaf"].map((kind) => {
    const c = TREE_GUIDE_PHOTO_CREDITS[`${guide.key}-${kind}`];
    const link = `<a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(c.author)}, photo credit (opens in a new tab)">${escapeHtml(c.author)}</a>`;
    return `${kind === "bark" ? "Bark" : "Leaf"}: ${link} (${escapeHtml(c.license)})`;
  });
  return `<p class="tree-guide-credit">Photos: ${parts.join(", ")}. Cropped and resized.</p>`;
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
  const cues = guide.cues.map((cue) => `<li class="tree-guide-cue${TREE_GUIDE_PHOTO_PARTS[cue.part] ? " has-photo" : ""}">${TREE_GUIDE_PHOTO_PARTS[cue.part] ? treeGuidePhotoHtml(guide, cue.part) : treeGuideTileHtml(cue.part)}<div class="tree-guide-cue-text"><span class="tree-guide-part">${escapeHtml(cue.part)}</span><span>${escapeHtml(cue.text)}</span></div></li>`).join("");
  const form = treeGuideFormNote(tree.treeForm);
  const formHtml = form ? `<p class="tree-guide-form">${escapeHtml(form)}</p>` : "";
  const external = `<svg class="tree-guide-link-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M12 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/></svg>`;
  const links = guide.links.map((link) => `<li><a class="tree-guide-link" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(link.label)} (opens in a new tab)"><span>${escapeHtml(link.label)}</span>${external}</a></li>`).join("");
  const chevron = `<svg class="tree-guide-chevron" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 6l4 4 4-4"/></svg>`;
  // Native <details>, closed by default: the summary (label, species, one-line hook) is the whole closed card and its
  // text is its accessible name ("How to identify Common Beech ...").
  return `<details class="tree-guide"><summary class="tree-guide-summary"><span class="tree-guide-summary-text"><span class="tree-guide-label">How to identify</span><strong class="tree-guide-name">${escapeHtml(guide.name)}</strong><span class="tree-guide-summary-hook">${escapeHtml(guide.hook)}</span></span>${chevron}</summary><div class="tree-guide-body"><p class="tree-guide-species"><i>${escapeHtml(guide.latin)}</i></p><ul class="tree-guide-cues">${cues}</ul>${treeGuideCreditHtml(guide)}${formHtml}<ul class="tree-guide-links">${links}</ul></div></details>`;
}
