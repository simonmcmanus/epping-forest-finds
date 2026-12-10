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

// Tiny flat pictures, decorative only: every cue states the same thing in words. Drawn on a 40x40 grid in
// currentColor. Bark is stroked, leaves are filled with their veins cut out in the card colour.
const TREE_GUIDE_ART = {
  bark: {
    beech: `<path d="M7 11q5-3 10 0M23 11q5-3 10 0M9 21q5-3 11 0M25 21q4-3 7 0M7 31q5-3 10 0M23 31q5-3 10 0"/>`,
    oak: `<path d="M10 4v11l-3 8 3 13M20 4l3 13-3 10 3 9M30 4v12l-3 9 3 11"/>`,
    hornbeam: `<path d="M9 3c4 9-4 15 0 34M16 3c4 9-4 15 0 34M23 3c4 9-4 15 0 34M30 3c4 9-4 15 0 34"/>`,
    holly: `<g fill="currentColor" stroke="none"><circle cx="11" cy="11" r="1.8"/><circle cx="26" cy="9" r="1.8"/><circle cx="19" cy="20" r="1.8"/><circle cx="31" cy="25" r="1.8"/><circle cx="9" cy="30" r="1.8"/><circle cx="23" cy="33" r="1.8"/></g>`,
    "wild-service": `<path d="M5 6h13v9H5zM21 6h14v9H21zM11 18h13v9H11zM27 18h9v9h-9zM4 18h4v9H4zM6 30h13v7H6zM22 30h13v7H22z"/>`,
    "field-maple": `<path d="M8 5v9M8 19v11M16 9v10M16 25v9M24 5v9M24 18v9M32 11v11M32 28v7"/>`,
    ash: `<path d="M0 8L32 40M0 22L18 40M0 36L4 40M8 0L40 32M22 0L40 18M36 0L40 4M40 8L8 40M40 22L22 40M26 0L0 26M12 0L0 12M40 -4L-4 40"/>`,
  },
  leaf: {
    beech: `<path fill="currentColor" stroke="none" d="M20 3c7 2 7 3 11 8 2 3 3 6 1 10-1 3-2 4-1 7-3 5-6 9-11 11-5-2-8-6-11-11 1-3 0-4-1-7-2-4-1-7 1-10 4-5 4-6 11-8z"/><path d="M20 6v31M20 14l-6-4M20 14l6-4M20 22l-8-5M20 22l8-5M20 30l-7-4M20 30l7-4"/>`,
    oak: `<path fill="currentColor" stroke="none" d="M20 2c3 0 4 3 6 5 3-1 5 1 5 4 0 2 1 3 3 5-1 3-3 3-3 5 2 2 3 4 1 7-2 1-4 0-5 2 0 4-2 7-6 7s-6-3-6-7c-1-2-3-1-5-2-2-3-1-5 1-7 0-2-2-2-3-5 2-2 3-3 3-5 0-3 2-5 5-4 2-2 3-5 4-5z"/><path d="M20 6v32M20 14l-6-3M20 14l6-3M20 22l-7-3M20 22l7-3M20 30l-5-2M20 30l5-2"/>`,
    hornbeam: `<path fill="currentColor" stroke="none" d="M20 2l3 4 3-1 2 4 3-1 1 4 3 1-1 4 2 3-2 3 1 4-3 2-1 4-4 1-2 4-4-1-3 4-3-4-4 1-2-4-4-1-1-4-3-2 1-4-2-3 2-3-1-4 3-1 1-4 3 1 2-4 3 1z"/><path d="M20 6v32M20 12l-6-3M20 12l6-3M20 19l-8-4M20 19l8-4M20 26l-8-4M20 26l8-4M20 33l-6-3M20 33l6-3"/>`,
    holly: `<path fill="currentColor" stroke="none" d="M20 1l3 5 5-1 1 5 5 2-3 4 3 4-5 2-1 5-5-1-3 5-3-5-5 1-1-5-5-2 3-4-3-4 5-2 1-5 5 1z"/><path d="M20 6v27"/>`,
    "wild-service": `<path fill="currentColor" stroke="none" d="M20 2l4 8 9-3-4 9 8 3-8 4 3 8-8-2-4 9-4-9-8 2 3-8-8-4 8-3-4-9 9 3z"/><path d="M20 8v26M20 20l-9-9M20 20l9-9M20 26l-8 3M20 26l8 3"/>`,
    "field-maple": `<g fill="currentColor" stroke="none"><circle cx="20" cy="9" r="7"/><circle cx="9" cy="17" r="6"/><circle cx="31" cy="17" r="6"/><circle cx="14" cy="29" r="6"/><circle cx="26" cy="29" r="6"/><circle cx="20" cy="20" r="9"/></g><path d="M20 20v18M20 20L20 6M20 20L9 17M20 20l11-3M20 20l-6 9M20 20l6 9"/>`,
    ash: `<g fill="currentColor" stroke="none"><ellipse cx="20" cy="6" rx="2.6" ry="5"/><ellipse cx="12" cy="13" rx="3" ry="6" transform="rotate(-50 12 13)"/><ellipse cx="28" cy="13" rx="3" ry="6" transform="rotate(50 28 13)"/><ellipse cx="11" cy="23" rx="3" ry="6" transform="rotate(-50 11 23)"/><ellipse cx="29" cy="23" rx="3" ry="6" transform="rotate(50 29 23)"/><ellipse cx="12" cy="33" rx="3" ry="5.5" transform="rotate(-50 12 33)"/><ellipse cx="28" cy="33" rx="3" ry="5.5" transform="rotate(50 28 33)"/></g><path d="M20 4v34"/>`,
  },
  fruit: `<g fill="currentColor" stroke="none"><circle cx="14" cy="24" r="7"/><circle cx="28" cy="19" r="6"/></g><path d="M14 17l4-9M28 13l-2-7"/>`,
  shape: `<g fill="currentColor" stroke="none"><circle cx="20" cy="15" r="11"/><rect x="18" y="24" width="4" height="13" rx="1"/></g>`,
};

function treeGuideTileHtml(guide, part) {
  const art = part === "Bark" ? TREE_GUIDE_ART.bark[guide.key]
    : part === "Leaf" ? TREE_GUIDE_ART.leaf[guide.key]
      : part === "Shape" ? TREE_GUIDE_ART.shape : TREE_GUIDE_ART.fruit;
  // Leaf veins are cut out in the card colour; bark patterns are the stroke itself.
  const stroke = part === "Leaf" ? "var(--tree-card, #f6f5f2)" : "currentColor";
  return `<span class="tree-guide-tile" aria-hidden="true"><svg viewBox="0 0 40 40" width="32" height="32" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false">${art}</svg></span>`;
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
  const cues = guide.cues.map((cue) => `<li class="tree-guide-cue">${treeGuideTileHtml(guide, cue.part)}<div class="tree-guide-cue-text"><span class="tree-guide-part">${escapeHtml(cue.part)}</span><span>${escapeHtml(cue.text)}</span></div></li>`).join("");
  const form = treeGuideFormNote(tree.treeForm);
  const formHtml = form ? `<p class="tree-guide-form">${escapeHtml(form)}</p>` : "";
  const external = `<svg class="tree-guide-link-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M12 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/></svg>`;
  const links = guide.links.map((link) => `<li><a class="tree-guide-link" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(link.label)} (opens in a new tab)"><span>${escapeHtml(link.label)}</span>${external}</a></li>`).join("");
  const chevron = `<svg class="tree-guide-chevron" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 6l4 4 4-4"/></svg>`;
  // Native <details>, closed by default: the summary (label, species, one-line hook) is the whole closed card and its
  // text is its accessible name ("How to identify Common Beech ...").
  return `<details class="tree-guide"><summary class="tree-guide-summary"><span class="tree-guide-summary-text"><span class="tree-guide-label">How to identify</span><strong class="tree-guide-name">${escapeHtml(guide.name)}</strong><span class="tree-guide-summary-hook">${escapeHtml(guide.hook)}</span></span>${chevron}</summary><div class="tree-guide-body"><p class="tree-guide-species"><i>${escapeHtml(guide.latin)}</i></p><ul class="tree-guide-cues">${cues}</ul>${formHtml}<ul class="tree-guide-links">${links}</ul></div></details>`;
}
