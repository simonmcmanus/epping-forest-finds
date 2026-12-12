// "How to identify" guide for the tree detail screen (js/inspector.js showTreeDetails).
// Bundled in JS, not fetched, so it works offline. Species resolve by Latin name first, then by an exact
// common name, because the register has null, mis-cased, mismatched and junk values. A tree whose species
// cannot be resolved gets no guide at all (treeGuideHtml returns "").
//
// LINKS: the Woodland Trust addresses were checked over the network on 2026-12-10 and returned HTTP 200. The two Epping Forest Heritage
// Trust pages were opened and read on 2026-12-11. The pollards page explains pollard, coppice and coppard, and is linked only beside the form
// note of a tree recorded as one of those. The main-trees page is the source the "In the Forest" notes are paraphrased from; it is credited in
// the photo credits disclosure and is not a link row. The Woodland Trust site rejects a trailing slash, so none of these addresses may end
// in "/". Re-check them before adding or changing any address.

const TREE_GUIDE_WOODLAND_TRUST_BASE = "https://www.woodlandtrust.org.uk/trees-woods-and-wildlife/british-trees/a-z-of-british-trees/";
// Epping Forest Heritage Trust pages, each about the Forest's own trees. The old City of London wildlife link was dropped: its
// only tree content was one "What is a pollard?" paragraph, so it did not help a walker standing at a tree.
const TREE_GUIDE_FOREST_NOTES_SOURCE = { label: "Epping Forest Heritage Trust", url: "https://efht.org.uk/discover-epping-forest/about-the-forest/into-the-trees-dominant-species-and-notable-specimens" };
const TREE_GUIDE_POLLARDS_LINK = { label: "Epping Forest Heritage Trust: pollards and coppards", url: "https://efht.org.uk/ancient-trees-in-epping-forest-pollards-coppices-coppards" };

const treeGuideWoodlandTrustLink = (name, slug) => ({ label: `Woodland Trust: ${name}`, url: `${TREE_GUIDE_WOODLAND_TRUST_BASE}${slug}` });

// Photo credits, keyed "<guide.key>-<bark|leaf|fruit>". All from Wikimedia Commons, cropped to 4:3 and resized to 320x240. Every licence was
// checked against Commons' own file metadata (LicenseShortName, Copyrighted) on 2026-12-11.
// CC BY and CC BY-SA need the title, author, licence (linked) and a note of changes; the credit disclosure prints them. A CC0 or public
// domain photo carries `attribution: false`: it still has its entry in the credits disclosure, but the photo viewer shows no credit line under it.
const TREE_GUIDE_PHOTO_CREDITS = {
  "beech-bark": { title: "Old tree bark patterns, Beech (Fagus sylvatica), Anderson's Mount, Stewarton", author: "Rosser1954", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:Old_tree_bark_patterns,_Beech_(Fagus_sylvatica),_Anderson%27s_Mount,_Stewarton.jpg" },
  "beech-leaf": { title: "Blad van beuk (Fagus sylvatica) 02", author: "Dominicus Johannes Bergsma", license: "CC BY-SA 3.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/", url: "https://commons.wikimedia.org/wiki/File:Blad_van_beuk_(Fagus_sylvatica)_02.JPG" },
  "beech-fruit": { title: "Ricci o capsule di faggio", author: "Maurizio", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", attribution: false, url: "https://commons.wikimedia.org/wiki/File:Ricci_o_capsule_di_faggio.JPG" },
  "oak-bark": { title: "Oak tree Quercus robur bark at High Beach, Essex, England", author: "Acabashi", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:Oak_tree_Quercus_robur_bark_at_High_Beach,_Essex,_England.jpg" },
  "oak-leaf": { title: "Quercus robur acorns and leaves", author: "Mannivu", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:Quercus_robur_acorns_and_leaves.jpg" },
  "oak-fruit": { title: "Chêne glands", author: "Jebulon", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", attribution: false, url: "https://commons.wikimedia.org/wiki/File:Ch%C3%AAne_glands.jpg" },
  "hornbeam-bark": { title: "Carpinus betulus bark Křivoklátsko", author: "Nefronus", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", attribution: false, url: "https://commons.wikimedia.org/wiki/File:Carpinus_betulus_bark_K%C5%99ivokl%C3%A1tsko.jpg" },
  "hornbeam-leaf": { title: "Carpinus betulus Aberystwyth 2024", author: "Kieran Roy Powell", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", url: "https://commons.wikimedia.org/wiki/File:Carpinus_betulus_Aberystwyth_2024.jpg" },
  "hornbeam-fruit": { title: "20160831Carpinus betulus4", author: "AnRo0002", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", attribution: false, url: "https://commons.wikimedia.org/wiki/File:20160831Carpinus_betulus4.jpg" },
  "holly-bark": { title: "Ilex aquifolium bark Hochrüti", author: "Hubi47", license: "CC BY 3.0", licenseUrl: "https://creativecommons.org/licenses/by/3.0/", url: "https://commons.wikimedia.org/wiki/File:Ilex_aquifolium_bark_Hochr%C3%BCti.jpg" },
  "holly-leaf": { title: "Holly berries and leaves", author: "Balise42", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:Holly_berries_and_leaves.jpg" },
  "holly-fruit": { title: "Holly berries, Nienburg", author: "Gerda Arendt", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", attribution: false, url: "https://commons.wikimedia.org/wiki/File:Holly_berries,_Nienburg.jpg" },
  "wild-service-bark": { title: "Sorbus torminalis bark", author: "E Wusk", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:Sorbus_torminalis_bark.jpg" },
  "wild-service-leaf": { title: "Sorbus torminalis leaves kz", author: "Kenraiz", license: "Public domain", licenseUrl: null, attribution: false, url: "https://commons.wikimedia.org/wiki/File:Sorbus_torminalis_leaves_kz.jpg" },
  "wild-service-fruit": { title: "Sorbus torminalis fruits-001", author: "Amada44", license: "Public domain", licenseUrl: null, attribution: false, url: "https://commons.wikimedia.org/wiki/File:Sorbus_torminalis_fruits-001.jpg" },
  "field-maple-bark": { title: "Acer campestre bark 1", author: "Spiritia", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", url: "https://commons.wikimedia.org/wiki/File:Acer_campestre_bark_1.jpg" },
  "field-maple-leaf": { title: "Acer campestre leaves 01 by Line1", author: "Liné1", license: "CC BY-SA 3.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/", url: "https://commons.wikimedia.org/wiki/File:Acer_campestre_leaves_01_by_Line1.jpg" },
  "field-maple-fruit": { title: "20160830Acer campestre1", author: "AnRo0002", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", attribution: false, url: "https://commons.wikimedia.org/wiki/File:20160830Acer_campestre1.jpg" },
  "ash-bark": { title: "Pörtschach Hans-Pruscha-Weg Park Esche Borke 03032022 2252", author: "Johann Jaritz", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", url: "https://commons.wikimedia.org/wiki/File:P%C3%B6rtschach_Hans-Pruscha-Weg_Park_Esche_Borke_03032022_2252.jpg" },
  "ash-leaf": { title: "Fraxinus excelsior Lincolnshire 2026 Leaf", author: "Kieran Roy Powell", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", url: "https://commons.wikimedia.org/wiki/File:Fraxinus_excelsior_Lincolnshire_2026_Leaf.jpg" },
  "ash-fruit": { title: "Lamiales - Fraxinus excelsior 1", author: "Dénes Emőke", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", attribution: false, url: "https://commons.wikimedia.org/wiki/File:Lamiales_-_Fraxinus_excelsior_1.jpg" },
};

const TREE_GUIDES = [
  {
    key: "beech",
    name: "Common Beech",
    latin: "Fagus sylvatica",
    latinNames: ["fagus sylvatica"],
    commonNames: ["common beech", "beech", "european beech"],
    hook: "Smooth, silver-grey bark, like an elephant's skin.",
    forest: "Takes over on the drier, better-drained, hillier ground in the north of the Forest, where it grows very tall with a large domed crown.",
    details: { bark: "Beech bark stays smooth and thin even on very old trees, with a silvery sheen and the odd crease or scar. Hornbeam looks similar at a glance, but its trunk is fluted with muscular ridges, where beech is round and smooth. Many old beeches in Epping Forest are pollards, with a gnarled crown on a smooth trunk.",
      leaf: "Beech leaves are 4 to 9 cm long, oval and pointed at the tip, with a wavy edge that is not toothed. Young leaves are lime green and hairy along the edge, then darken and lose the hairs. Hornbeam leaves are a similar shape but have a finely toothed edge and a pleated look. Many dead beech leaves cling on through the winter, especially on young trees.",
      fruit: "Beech fruit is a prickly, four-lobed husk that splits open in autumn to release two or three triangular nuts, called beechnuts. The winter buds are long, slender and sharply pointed, copper-brown and angled away from the twig, longer than a hornbeam's. Beech sets a heavy crop of nuts only every few years." },
    cues: [
      { part: "Bark", text: "Smooth, silver-grey 'elephant-skin' bark, often with faint horizontal creases like eyebrows." },
      { part: "Leaf", text: "Oval leaves with a wavy edge, fringed with silky hairs when young." },
      { part: "Buds & fruit", text: "Long, slender, pointed copper-coloured buds. Spiky husks hold the beechnuts." },
    ],
    links: [treeGuideWoodlandTrustLink("Beech", "common-beech")],
  },
  {
    key: "oak",
    name: "English Oak",
    latin: "Quercus robur",
    latinNames: ["quercus robur"],
    commonNames: ["english oak", "oak", "common oak", "pedunculate oak"],
    hook: "Acorns on long stalks, leaves on almost none: the English oak giveaway.",
    forest: "With hornbeam and a holly understorey, it tends to dominate the London clay in the south of the Forest. Some live for over a thousand years.",
    details: { bark: "Old English oak bark is grey-brown with deep, rough fissures and ridges, and gets more gnarled with age. Sweet chestnut can look similar, but its ridges often spiral around the trunk, where an oak's run more or less straight up and down.",
      leaf: "English oak leaves are around 10 cm long, with four or five deep, rounded lobes, and come out in April or May. They have a pair of small, ear-like lobes at the base, where they meet an almost non-existent stalk. Sweet chestnut leaves are long and glossy with sharp, saw-like teeth and no lobes. Sessile oak, a close relative, has a clear stalk on its leaves.",
      fruit: "English oak acorns sit in a scaly cup on a stalk several centimetres long, and ripen from green to brown in autumn. Sessile oak is the reverse, with almost stalkless acorns and leaves on clear stalks. The buds are small and rounded, and cluster together at the tip of the twig." },
    cues: [
      { part: "Bark", text: "Deeply fissured, grey-brown bark." },
      { part: "Leaf", text: "Lobed leaves on very short stalks, so they sit almost against the twig." },
      { part: "Buds & fruit", text: "Acorns hang on long stalks, which is why it is also called pedunculate oak." },
      { part: "Shape", text: "Many in the forest are pollards, with a knobbly crown." },
    ],
    links: [treeGuideWoodlandTrustLink("English oak", "english-oak")],
  },
  {
    key: "hornbeam",
    name: "Hornbeam",
    latin: "Carpinus betulus",
    latinNames: ["carpinus betulus"],
    commonNames: ["hornbeam", "common hornbeam"],
    hook: "A muscular, fluted trunk and pleated leaves. Often mistaken for beech.",
    forest: "Grows with oak on the London clay in the south of the Forest, often with holly beneath. It is prized for the strength of its timber.",
    details: { bark: "Hornbeam bark is pale grey with a wavy, vertical pattern, and with age the trunk can become twisted and ridged. It looks like beech at a glance, but the trunk is fluted, with muscular, sinewy ridges. A beech trunk is round and smooth. Many of the hornbeams in Epping Forest are old pollards, with a knobbly crown.",
      leaf: "Hornbeam leaves are oval with a pointed tip, a finely toothed edge and a pleated look, rather like folded paper. Beech leaves are a similar shape but have a smooth, wavy edge with no teeth. In autumn hornbeam leaves turn yellow before they fall.",
      fruit: "Hornbeam fruit is a small, ribbed nutlet, each held by a papery, three-lobed bract that works like a wing. The bracts hang in long, drooping clusters that turn from green to brown in autumn. Beech has a prickly husk instead, nothing like these." },
    cues: [
      { part: "Bark", text: "Grey bark with vertical, sinewy ridges, often twisted." },
      { part: "Leaf", text: "Oval leaves with sharply double-toothed edges and pleated, parallel veins. Beech leaves are smooth-edged." },
      { part: "Buds & fruit", text: "Papery, three-lobed bracts hold the small nutlets." },
    ],
    links: [treeGuideWoodlandTrustLink("Hornbeam", "hornbeam")],
  },
  {
    key: "holly",
    name: "Holly",
    latin: "Ilex aquifolium",
    latinNames: ["ilex aquifolium"],
    commonNames: ["holly", "common holly", "english holly"],
    hook: "Glossy, spiny leaves, green all year.",
    forest: "Forms the understorey beneath hornbeam and oak on the London clay in the south of the Forest.",
    details: { bark: "Holly bark is smooth and grey, even on old trees, often with small bumps and patches of lichen. Because few other native trees keep glossy, spiny leaves through the winter, the leaves are the easiest way to be sure.",
      leaf: "Holly leaves are glossy, dark green and leathery, with a wavy, spiny edge. Leaves higher up on an older tree are often smooth-edged with few or no spines, so a spineless leaf can still be holly. It stays green all winter, when most trees are bare.",
      fruit: "Holly berries are bright red, ripen in autumn and often last into winter unless birds take them first. Only female trees bear berries, and only where a male tree grows nearby, so many hollies never fruit. The berries are poisonous to people." },
    cues: [
      { part: "Bark", text: "Smooth, grey bark." },
      { part: "Leaf", text: "Glossy, dark leaves with spiny edges." },
      { part: "Buds & fruit", text: "Red berries, on female trees only." },
    ],
    links: [treeGuideWoodlandTrustLink("Holly", "holly")],
  },
  {
    key: "wild-service",
    name: "Wild Service Tree",
    latin: "Sorbus torminalis",
    latinNames: ["sorbus torminalis"],
    commonNames: ["wild service tree", "wild service"],
    hook: "Looks like a maple, but isn't: pointed lobes and flaking bark.",
    forest: "A native tree of the Forest, where it is rare.",
    details: { bark: "Wild service tree bark is dark grey-brown and scaly, breaking into small plates as the tree ages. It is an uncommon tree, and a sign of old woodland, so a find is worth noting.",
      leaf: "Wild service leaves have pointed, toothed lobes and grow alternately along the twig, while maple leaves, including field maple, grow in opposite pairs. They turn red and brown in autumn.",
      fruit: "Wild service fruits are small, oval berries in loose clusters, green at first and brown with pale speckles when ripe in autumn. They were once eaten when soft and overripe, and are sometimes called chequers. The tree is rare in the Forest, so a find is worth noting." },
    cues: [
      { part: "Bark", text: "Dark, scaly bark that flakes off in small plates." },
      { part: "Leaf", text: "Maple-like leaves with pointed lobes, turning red-brown in autumn." },
      { part: "Buds & fruit", text: "Small brown berries with pale speckles." },
    ],
    links: [treeGuideWoodlandTrustLink("Wild service tree", "wild-service-tree")],
  },
  {
    key: "field-maple",
    name: "Field Maple",
    latin: "Acer campestre",
    latinNames: ["acer campestre"],
    commonNames: ["field maple"],
    hook: "Small, rounded-lobed leaves and corky bark.",
    forest: "One of the wide range of native trees growing among the Forest's dominant oak, hornbeam and beech.",
    details: { bark: "Field maple bark is greyish-brown with fine fissures and often looks ridged or corky, and young twigs can have corky ridges too. It is often a small tree, found in hedges and at the edge of woodland.",
      leaf: "Field maple leaves are small, with three to five rounded lobes, and grow in opposite pairs along the twig. Wild service leaves have pointed lobes and sit alternately. Field maple turns a clear golden yellow in autumn.",
      fruit: "Field maple fruits are pairs of winged seeds, called keys, held out flat in a straight line, often tinged pink or red before they ripen to brown. Sycamore keys form a narrow V instead. The buds are small and brown, in opposite pairs along the twig." },
    cues: [
      { part: "Bark", text: "Corky, fissured bark." },
      { part: "Leaf", text: "Small leaves with three to five rounded lobes." },
      { part: "Buds & fruit", text: "Paired, winged seeds that spread out flat, in a straight line." },
    ],
    links: [treeGuideWoodlandTrustLink("Field maple", "field-maple")],
  },
  {
    key: "ash",
    name: "Ash",
    latin: "Fraxinus excelsior",
    latinNames: ["fraxinus excelsior"],
    commonNames: ["ash", "common ash"],
    hook: "Feathery leaves made of many leaflets, and black buds.",
    forest: "One of the wide range of native trees growing among the Forest's dominant oak, hornbeam and beech.",
    details: { bark: "Young ash bark is smooth and pale grey-green. With age it becomes pale grey with a network of shallow, diamond-patterned fissures.",
      leaf: "Ash leaves are made of 7 to 13 leaflets in opposite pairs, with a single leaflet at the tip. Ash is late into leaf in spring and its leaves usually fall while still green. Its black buds sit in opposite pairs along the twig.",
      fruit: "Ash keys are single-winged seeds that hang in bunches from late summer and often stay on the tree into winter. The buds are black and pointed, in opposite pairs along the twig with a larger one at the tip, which makes ash easy to spot when bare." },
    cues: [
      { part: "Bark", text: "Pale grey bark with shallow, diamond-shaped ridges." },
      { part: "Leaf", text: "Compound leaves of 7 to 13 leaflets." },
      { part: "Buds & fruit", text: "Black, velvety buds, and bunches of winged 'keys'. Many ash trees are affected by ash dieback." },
    ],
    links: [treeGuideWoodlandTrustLink("Common ash", "ash")],
  },
];

// Bark, Leaf and Buds & fruit photos are bundled under data/trees/guide/ so they work offline (sw.js precaches them). The closed card's
// stack shows only the first two (TREE_GUIDE_STACK_KINDS); the third is a row thumbnail in the open card and a photo in the viewer.
const TREE_GUIDE_KINDS = ["bark", "leaf", "fruit"];
const TREE_GUIDE_STACK_KINDS = ["bark", "leaf"];
const TREE_GUIDE_KIND_PARTS = { bark: "Bark", leaf: "Leaf", fruit: "Buds & fruit" }; // photo kind -> the cue's `part`
const treeGuideKindLabel = (kind) => TREE_GUIDE_KIND_PARTS[kind];
const treeGuideKindName = (kind) => treeGuideKindLabel(kind).toLowerCase(); // "bark", "leaf", "buds & fruit": the title, alt text and "See ..." button
const treeGuidePhotoSrc = (guide, kind) => `data/trees/guide/${guide.key}-${kind}.webp`;
const TREE_GUIDE_NEW_TAB = ` target="_blank" rel="noopener noreferrer"`;

const treeGuideEnlargeIcon = `<svg class="tree-guide-enlarge" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9.5 2.5h4v4M13.5 2.5l-4.5 4.5M6.5 13.5h-4v-4M2.5 13.5l4.5-4.5"/></svg>`;

// The closed card's decorative stack: two overlapping, slightly tilted photos. aria-hidden with alt="", so the summary's
// accessible name stays text only. It is part of the summary, so tapping a photo toggles the card like tapping anywhere else on it: it is
// not a control, has no enlarge glyph (that would promise a viewer) and the photo viewer is only reachable from the open card's row thumbnails.
function treeGuideStackHtml(guide) {
  return `<span class="tree-guide-stack" aria-hidden="true">${TREE_GUIDE_STACK_KINDS.map((kind) => `<img class="tree-guide-stack-photo" data-photo="${kind}" src="${treeGuidePhotoSrc(guide, kind)}" width="320" height="240" alt="" loading="lazy" decoding="async">`).join("")}</span>`;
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

// The credits disclosure: the photo credits (they go together when every photo has failed) and the plain-text attribution for the
// "In the Forest" notes, which stays as long as those notes are shown.
function treeGuideCreditsHtml(guide) {
  const source = TREE_GUIDE_FOREST_NOTES_SOURCE;
  const attribution = `<p class="tree-guide-forest-credit">Forest notes adapted from the <a href="${escapeHtml(source.url)}"${TREE_GUIDE_NEW_TAB} aria-label="${escapeHtml(source.label)}, source of the Forest notes (opens in a new tab)">${escapeHtml(source.label)}</a>.</p>`;
  return `<details class="tree-guide-credits"><summary>Photo credits</summary><div class="tree-guide-photo-credits"><ul>${TREE_GUIDE_KINDS.map((kind) => treeGuideCreditItemHtml(guide, kind)).join("")}</ul><p>Each photo stays under its own licence.</p></div>${attribution}</details>`;
}

const treeGuideCardFailed = (card, kind) => card.classList.contains(`tree-guide-no-${kind}`);

// A photo that cannot load (offline before it was cached, blocked) must not show a broken-image icon. Its stack photo, its row
// button, its credit line and the viewer's photo go, but its description row stays as text. With both stack photos gone the stack goes
// too, and with all three gone so do the photo credits (the disclosure stays for the Forest notes' attribution and is just called "Credits").
// If keyboard focus was inside something that gets hidden it moves to the card's summary. "error" does not
// bubble, so one capture-phase listener on the document covers photos drawn later. No inline handler (CSP).
function treeGuidePhotoFailed(img) {
  const card = img.closest(".tree-guide") || (img.closest(".tree-guide-viewer") && treeGuideViewerCards.get(img.closest(".tree-guide-viewer")));
  const kind = img.dataset.photo;
  if (!card || !TREE_GUIDE_KINDS.includes(kind)) return;
  const active = document.activeElement;
  card.classList.add(`tree-guide-no-${kind}`);
  const hidden = [];
  for (const node of card.querySelectorAll(`.tree-guide-stack-photo[data-photo="${kind}"], .tree-guide-row-btn[data-photo="${kind}"], .tree-guide-credits li[data-photo="${kind}"]`)) { node.hidden = true; hidden.push(node); }
  const stack = card.querySelector(".tree-guide-stack");
  if (stack && TREE_GUIDE_STACK_KINDS.includes(kind)) {
    if (TREE_GUIDE_STACK_KINDS.every((k) => treeGuideCardFailed(card, k))) { stack.hidden = true; hidden.push(stack); } else stack.classList.add("tree-guide-stack-single");
  }
  const photoCredits = card.querySelector(".tree-guide-photo-credits");
  if (photoCredits && TREE_GUIDE_KINDS.every((k) => treeGuideCardFailed(card, k))) {
    photoCredits.hidden = true; hidden.push(photoCredits);
    const creditsLabel = card.querySelector(".tree-guide-credits > summary");
    if (creditsLabel) creditsLabel.textContent = "Credits";
  }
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
// credit, and a button for each of the other two photos to swap to in place.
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
  const name = treeGuideKindName(kind);
  const cue = guide.cues.find((c) => c.part === treeGuideKindLabel(kind));
  const img = dialog.querySelector(".tree-guide-viewer-photo");
  const failed = treeGuideCardFailed(card, kind);
  img.hidden = failed;
  dialog.querySelector(".tree-guide-viewer-unavailable").hidden = !failed;
  img.dataset.photo = kind;
  if (!failed) { img.setAttribute("src", treeGuidePhotoSrc(guide, kind)); img.setAttribute("alt", `${guide.name} ${name}`); }
  dialog.querySelector(".tree-guide-viewer-title").textContent = `${guide.name} ${name}`;
  dialog.querySelector(".tree-guide-viewer-text").textContent = cue ? cue.text : "";
  const detail = guide.details && guide.details[kind] ? guide.details[kind] : "";
  dialog.querySelector(".tree-guide-viewer-detail").textContent = detail;
  const credit = dialog.querySelector(".tree-guide-viewer-credit");
  const credited = !failed && TREE_GUIDE_PHOTO_CREDITS[`${guide.key}-${kind}`].attribution !== false;
  credit.hidden = !credited;
  credit.innerHTML = !credited ? "" : `<span class="tree-guide-viewer-credit-label">Photo credit</span> ${treeGuideCreditTextHtml(guide, kind)}`;
  // One "See ..." button for each of the other two photos, in the usual order, so a button keeps its place (and focus) when it swaps.
  const others = TREE_GUIDE_KINDS.filter((k) => k !== kind);
  dialog.querySelectorAll(".tree-guide-viewer-other").forEach((button, index) => {
    const other = others[index];
    button.hidden = treeGuideCardFailed(card, other);
    button.dataset.photo = other;
    button.textContent = `See ${treeGuideKindName(other)}`;
  });
  // Announce a swap once (the dialog's own name does the announcing on first open, so the region starts empty). A photo that fails
  // while its viewer is open is announced as "Photo unavailable." so a screen reader user learns it is missing.
  const live = announce ? `${guide.name} ${name}. ${failed ? "Photo unavailable. " : ""}${cue ? cue.text : ""} ${detail}`.trim() : (failed ? `${guide.name} ${name}. Photo unavailable.` : "");
  dialog.querySelector(".tree-guide-viewer-live").textContent = live;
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
    dialog.innerHTML = `<div class="tree-guide-viewer-inner"><div class="tree-guide-viewer-head"><p class="tree-guide-viewer-title" id="${id}"></p><button type="button" class="tree-guide-viewer-close">Close</button></div><img class="tree-guide-viewer-photo" width="320" height="240" alt="" decoding="async"><p class="tree-guide-viewer-unavailable" hidden>Photo unavailable.</p><p class="tree-guide-viewer-text"></p><p class="tree-guide-viewer-detail"></p><p class="tree-guide-viewer-credit"></p><button type="button" class="tree-guide-viewer-other"></button><button type="button" class="tree-guide-viewer-other"></button><p class="tree-guide-viewer-live" aria-live="polite" aria-atomic="true"></p></div>`;
    (card.closest(".tree-detail") || card.parentElement || document.body).appendChild(dialog);
    treeGuideViewers.set(card, dialog);
    treeGuideViewerCards.set(dialog, card);
  }
  dialog.dataset.photo = kind;
  dialog.treeGuideOpener = opener;
  treeGuideViewerSync(dialog, card);
  if (!dialog.open && dialog.showModal) dialog.showModal();
}

// Open/close is one continuous move inside one box, and the title row never moves: the card (border, radius, shadow) grows as the body's
// height animates, the two stack photos "unstack" into the row thumbnails (a FLIP move: each thumbnail starts at its stack photo's place and
// tilt and springs to rest), the hook fades out as the bark description wipes in outward from its photo, and the leaf and Buds & fruit rows
// follow below. Close is the quicker reverse with no overshoot.
// The lead strip (stack and hook) is the first row's place: open, the first cue row sits exactly where the strip was, so the body is pulled
// up by the strip's height (inline margin-top, for the move only) and its height animates from the strip's height, which keeps the card the
// same size at the first frame. At rest, open, CSS collapses the strip and the body sits below the title row with no margin, which is the
// same picture; the instant (reduced-motion) toggle is only that CSS.
// Everything is measured once, then animated with the Web Animations API: transform for the photos, opacity/clip/translate for the
// descriptions and row cards, box-shadow and border for the photo's look in flight, height for the space (and the scroll-hold spacer).
// Returns false when the browser should toggle natively and instantly (reduced motion, or no Element.animate).
const TREE_GUIDE_KINDS_ORDER = ["bark", "leaf"];
const TREE_GUIDE_OPEN_MOVE = { space: 340, spaceEase: "cubic-bezier(0.22, 1, 0.36, 1)", photo: 420, photoEase: "cubic-bezier(0.34, 1.08, 0.64, 1)", stagger: 60, text: 260, textDelay: 200, textEase: "cubic-bezier(0.22, 1, 0.36, 1)", hook: 220, hookDelay: 0 };
const TREE_GUIDE_CLOSE_MOVE = { space: 220, spaceEase: "cubic-bezier(0.4, 0, 0.2, 1)", photo: 240, photoEase: "cubic-bezier(0.4, 0, 0.2, 1)", stagger: 40, text: 110, textDelay: 0, textEase: "cubic-bezier(0.4, 0, 1, 1)", hook: 160, hookDelay: 70 };

// The nearest ancestor that scrolls (the inspector body). A move must never change its scroll position.
function treeGuideScroller(card) {
  for (let el = card.parentElement; el && el !== document.body; el = el.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
}

// One scroll hold per scroller, shared by every move that touches it (a tap during the settle, a reversal, two cards). While any move runs
// it (1) turns scroll anchoring off, because anchoring "keeps" a node below the card still by changing scrollTop as the card's height
// changes, and (2) keeps the scroller's scroll extent constant with a spacer at its end (padding would also grow the scroller's own box,
// which has a max-height). The spacer is animated in step with the body on the same timeline (spacer = start height + body outer height -
// body's current outer height, clamped at 0), so it needs no per-frame script, survives a reversal because it reverses with the body, and
// works the same for open and close. One card per scroller is a precondition (a tree detail shows one .tree-guide): two moves on one spacer
// would not compose, because each computes its own start and end height. When the last move ends, if the scroller must now end sooner (the card sat at the very end), one
// deliberate eased scroll settles it, and only then is the spacer removed.
const treeGuideHolds = new WeakMap();

function treeGuideHoldBegin(el) {
  let hold = treeGuideHolds.get(el);
  if (!hold) {
    hold = { el, owners: new Set(), anchor: el.style.overflowAnchor, spacer: null, frame: null, settle: null };
    treeGuideHolds.set(el, hold);
    el.style.overflowAnchor = "none";
  }
  treeGuideHoldCancelSettle(hold);
  if (!hold.spacer || !hold.spacer.isConnected) {
    hold.spacer = hold.spacer || document.createElement("div");
    hold.spacer.setAttribute("aria-hidden", "true");
    hold.spacer.className = "tree-guide-scroll-hold";
    el.appendChild(hold.spacer);
  }
  return hold;
}

// Only a connectivity watch (no layout reads): a move whose card was replaced (navigation, refresh, another place) is dropped.
function treeGuideHoldWatch(hold) {
  if (hold.frame !== null) return;
  const tick = () => {
    hold.frame = null;
    for (const owner of [...hold.owners]) if (!owner.card.isConnected) owner.abort();
    if (hold.owners.size) hold.frame = requestAnimationFrame(tick);
  };
  hold.frame = requestAnimationFrame(tick);
}

function treeGuideHoldCancelSettle(hold) {
  if (!hold.settle) return;
  hold.settle.cancel();
  hold.settle = null;
}

function treeGuideHoldFinish(hold) {
  treeGuideHoldCancelSettle(hold);
  if (hold.frame !== null) { cancelAnimationFrame(hold.frame); hold.frame = null; }
  if (hold.spacer) hold.spacer.remove();
  hold.el.style.overflowAnchor = hold.anchor;
  treeGuideHolds.delete(hold.el);
}

function treeGuideHoldEnd(hold, owner) {
  hold.owners.delete(owner);
  if (hold.owners.size) return;
  if (hold.frame !== null) { cancelAnimationFrame(hold.frame); hold.frame = null; }
  if (!hold.el.isConnected || !hold.spacer.isConnected) { treeGuideHoldFinish(hold); return; }
  hold.spacer.style.height = `${owner.spacerEnd}px`;
  treeGuideHoldSettle(hold);
}

// One eased scroll to where the scroller must now end (nothing when it already ends beyond the scroll position). Done when it has arrived,
// never on a timer that could outlast or undercut a long glide. When the reader takes the scroller over (wheel, touch, press, key), the glide
// is cancelled in place and the spacer stays; the hold is only given back once the reader's own scrolling has stopped, and then settles again
// if the reader left the scroller past its new end. A press or Enter/Space inside a card's summary is about to start a move, so it is not a takeover (a wheel, touch or other key there is):
// the click that follows reuses this hold.
const TREE_GUIDE_TAKEOVER = ["wheel", "touchstart", "pointerdown", "keydown"];
const TREE_GUIDE_FINGER = ["touchstart", "touchend", "touchcancel", "pointerdown", "pointerup", "pointercancel"];
// A finger whose end never reaches the scroller (its target was removed, or the browser lost the touch) stops holding the release back once
// the scroller has not moved for this many frames (about two seconds).
const TREE_GUIDE_FINGER_HOLD_FRAMES = 120;
// Only a press (pointerdown) or Enter/Space inside a summary is about to start a toggle. A wheel, touch or any other key there (arrows,
// PageUp/PageDown) is the reader scrolling, and takes over like anywhere else.
function treeGuidePendingToggle(event) {
  if (!event.target || !event.target.closest || !event.target.closest(".tree-guide-summary")) return false;
  if (event.type === "pointerdown") return true;
  return event.type === "keydown" && (event.key === "Enter" || event.key === " " || event.key === "Spacebar");
}
function treeGuideHoldSettle(hold) {
  const el = hold.el;
  const content = el.scrollHeight - hold.spacer.offsetHeight;
  const target = Math.max(0, content - el.clientHeight);
  if (el.scrollTop <= target + 0.5) { treeGuideHoldFinish(hold); return; }
  let frame = null;
  let last = el.scrollTop;
  let still = 0;
  let phase = "glide";
  let held = 0;
  // Only fingers that began inside this scroller count (a finger resting elsewhere on the screen never blocks the release).
  const touchIds = new Set();
  const touchPointers = new Set();
  const fingerDown = () => touchIds.size > 0 || touchPointers.size > 0;
  const stop = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    for (const type of TREE_GUIDE_TAKEOVER) el.removeEventListener(type, takeOver);
    for (const type of TREE_GUIDE_FINGER) el.removeEventListener(type, trackFinger, true);
  };
  const trackFinger = (event) => {
    if (event.type.startsWith("touch")) {
      const changed = event.changedTouches || [];
      for (let i = 0; i < changed.length; i += 1) { if (event.type === "touchstart") touchIds.add(changed[i].identifier); else touchIds.delete(changed[i].identifier); }
    } else if (event.pointerType === "touch") {
      if (event.type === "pointerdown") touchPointers.add(event.pointerId); else touchPointers.delete(event.pointerId);
    }
  };
  const takeOver = (event) => {
    if (event && treeGuidePendingToggle(event)) return;
    if (phase !== "glide") return;
    phase = "reader";
    el.scrollTo({ top: el.scrollTop, behavior: "instant" });
    still = 0;
    last = el.scrollTop;
  };
  hold.settle = { cancel: () => { stop(); if (phase === "glide") el.scrollTo({ top: el.scrollTop, behavior: "instant" }); } };
  for (const type of TREE_GUIDE_FINGER) el.addEventListener(type, trackFinger, { passive: true, capture: true });
  for (const type of TREE_GUIDE_TAKEOVER) el.addEventListener(type, takeOver, { passive: true });
  el.scrollTo({ top: target, behavior: "smooth" });
  const watch = () => {
    frame = null;
    if (!el.isConnected) { stop(); hold.settle = null; treeGuideHoldFinish(hold); return; }
    const moved = Math.abs(el.scrollTop - last) >= 0.1;
    held = moved || !fingerDown() ? 0 : held + 1;
    if (held > TREE_GUIDE_FINGER_HOLD_FRAMES) { touchIds.clear(); touchPointers.clear(); held = 0; }
    still = !moved && !fingerDown() ? still + 1 : 0;
    last = el.scrollTop;
    if (phase === "glide" && (Math.abs(el.scrollTop - target) <= 1 || still > 30)) { stop(); hold.settle = null; treeGuideHoldFinish(hold); return; }
    if (phase === "reader" && still >= 8) { stop(); hold.settle = null; if (!hold.owners.size) treeGuideHoldSettle(hold); return; }
    frame = requestAnimationFrame(watch);
  };
  frame = requestAnimationFrame(watch);
}

// The instant toggle (reduced motion, no Web Animations): the browser flips `open` right after the click, so scroll anchoring is held off
// across it, through the same registry, until the layout it causes has been drawn.
function treeGuideHoldInstant(card) {
  const scroller = treeGuideScroller(card);
  if (!scroller) return;
  const hold = treeGuideHoldBegin(scroller);
  const owner = { card, spacerEnd: parseFloat(hold.spacer.style.height) || 0, abort() {} };
  hold.owners.add(owner);
  requestAnimationFrame(() => requestAnimationFrame(() => treeGuideHoldEnd(hold, owner)));
}

// While a card closes, `open` stays true until the animation settles, so the body is hidden from assistive tech and focus (inert) and the
// summary reports collapsed from the first frame; a re-open mid-close restores both. Focus inside the body moves to the summary.
function treeGuideSetClosing(card, closing) {
  const body = card.querySelector(":scope > .tree-guide-body");
  const summary = card.querySelector(":scope > summary");
  if (body) {
    if (closing && body.contains(document.activeElement) && summary) summary.focus({ preventScroll: true });
    body.inert = closing;
  }
  if (summary) { if (closing) summary.setAttribute("aria-expanded", "false"); else summary.removeAttribute("aria-expanded"); }
}

// Finishes a running open/close move at once, so what is drawn (and cloned, for the screen slide) is the settled end state.
function treeGuideSettle(root) {
  if (!root || !root.querySelectorAll) return;
  for (const card of root.querySelectorAll(".tree-guide")) if (card.treeGuideMove && card.treeGuideMove.settle) card.treeGuideMove.settle();
}

function treeGuideToggleAnimated(card) {
  if (!card || !card.matches || !card.matches(".tree-guide")) return false;
  const body = card.querySelector(":scope > .tree-guide-body");
  if (!body || typeof body.animate !== "function") return false;
  const running = card.treeGuideMove;
  if (!running && typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  if (running) {
    // A click mid-move reverses every animation from where it is, so nothing snaps and open stays in step with what is drawn.
    running.target = !running.target;
    card.classList.toggle("tree-guide-closing", !running.target);
    treeGuideSetClosing(card, !running.target);
    running.pending = running.anims.length;
    for (const animation of running.anims) animation.reverse();
    return true;
  }
  const opening = !card.open;
  const cfg = opening ? TREE_GUIDE_OPEN_MOVE : TREE_GUIDE_CLOSE_MOVE;
  // `moving` keeps the lead strip laid out at its closed size for the whole move (CSS collapses it only at rest, open).
  card.classList.add("tree-guide-moving");
  card.classList.toggle("tree-guide-closing", !opening);
  if (opening) card.open = true;
  else treeGuideSetClosing(card, true);
  // A first-visit entrance animation still running on the stack photos would give a tilted, offset start: finish it before reading.
  const entrance = card.querySelector(":scope > summary .tree-guide-stack");
  if (entrance && entrance.getAnimations) for (const running of entrance.getAnimations({ subtree: true })) running.finish();
  // Read everything once, with the lead strip at its closed size and the body at its natural height.
  const summary = card.querySelector(":scope > summary");
  const stack = summary && summary.querySelector(".tree-guide-stack");
  const lead = summary && summary.querySelector(".tree-guide-lead");
  const hook = summary && summary.querySelector(".tree-guide-summary-hook");
  const leadHeight = lead ? lead.getBoundingClientRect().height : 0;
  if (lead) lead.style.height = `${leadHeight}px`; // held, so a photo failing mid-move cannot change the strip
  body.style.marginTop = `${-leadHeight}px`; // the first row takes the strip's place
  const bodyStyle = getComputedStyle(body);
  const rest = { height: bodyStyle.height, paddingBottom: bodyStyle.paddingBottom };
  const flights = [];
  if (stack && !stack.hidden) {
    for (const kind of TREE_GUIDE_KINDS_ORDER) {
      const photo = stack.querySelector(`.tree-guide-stack-photo[data-photo="${kind}"]`);
      const thumb = card.querySelector(`.tree-guide-row-btn[data-photo="${kind}"]`);
      if (!photo || !thumb || photo.hidden || thumb.hidden) continue;
      const from = photo.getBoundingClientRect();
      const to = thumb.getBoundingClientRect();
      if (!to.width) continue;
      const tilt = parseFloat(getComputedStyle(photo).getPropertyValue("--tilt")) || 0;
      const dx = from.left + from.width / 2 - (to.left + to.width / 2);
      const dy = from.top + from.height / 2 - (to.top + to.height / 2);
      const scale = photo.offsetWidth / thumb.offsetWidth;
      const photoLook = getComputedStyle(photo);
      const thumbLook = getComputedStyle(thumb);
      // The stack photo's frame (2px border in --tree-guide-frame, 8px corners) is drawn on the thumbnail as 1px of border plus animated padding over a
      // fill of the same colour: a border width only changes in whole pixels, which showed as a step, where padding eases. The thumbnail is drawn at `scale`, so
      // the numbers are divided by it and the frame lands exactly as wide as the stack photo's.
      const restBorder = parseFloat(thumbLook.borderTopWidth) || 0;
      const frame = (parseFloat(photoLook.borderTopWidth) || 0) / scale;
      const radius = (parseFloat(photoLook.borderTopLeftRadius) || 0) / scale;
      const photoRadius = Math.max(0, radius - frame);
      flights.push({ kind, thumb, text: thumb.closest(".tree-guide-cue") && thumb.closest(".tree-guide-cue").querySelector(".tree-guide-cue-text"),
        glyph: thumb.querySelector(".tree-guide-enlarge"), image: thumb.querySelector(".tree-guide-row-photo"),
        look: { padding: `${Math.max(0, frame - restBorder)}px`, borderColor: photoLook.borderTopColor, backgroundColor: photoLook.borderTopColor, borderRadius: `${radius}px`, boxShadow: photoLook.boxShadow, photoRadius: `${photoRadius}px` },
        restLook: { padding: "0px", borderColor: thumbLook.borderTopColor, backgroundColor: thumbLook.backgroundColor, borderRadius: thumbLook.borderTopLeftRadius, boxShadow: thumbLook.boxShadow, photoRadius: "0px" },
        from: `translate(${dx}px, ${dy}px) rotate(${tilt}deg) scale(${scale})`, to: "translate(0px, 0px) rotate(0deg) scale(1)" });
    }
  }
  // The lifted shadow is a token so dark can use black; the resting and starting shadows are read from the photo and the thumbnail themselves.
  const liftShadow = getComputedStyle(card).getPropertyValue("--tree-guide-lift-shadow").trim() || "0 14px 26px rgba(27, 65, 43, 0.3)";
  const anims = [];
  let longest = null;
  let longestEnd = -1;
  // keyframes are written open-ward (closed state first); a close plays them reversed with the close timings.
  const play = (element, frames, timing) => {
    const ordered = opening ? frames : frames.slice().reverse();
    const animation = element.animate(ordered, { fill: "both", ...timing });
    anims.push(animation);
    const end = (timing.delay || 0) + timing.duration;
    if (end > longestEnd) { longestEnd = end; longest = animation; }
    return animation;
  };
  body.style.clipPath = "inset(-200px -16px 0 -16px)"; // clip the bottom edge only, so the flying photos are not cut at the top
  play(body, [{ height: `${leadHeight}px`, paddingBottom: "0px" }, { height: rest.height, paddingBottom: rest.paddingBottom }], { duration: cfg.space, easing: cfg.spaceEase });
  // the hook gives way to the bark description, which wipes in over the same place
  if (hook) play(hook, [{ opacity: 1 }, { opacity: 0 }], { duration: cfg.hook, delay: cfg.hookDelay, easing: cfg.textEase });
  // the rest of the body (links, form note, credits) fades with the space; the cue rows reveal with it and their text has its own fade
  for (const child of body.children) {
    if (child.matches(".tree-guide-cues")) continue;
    play(child, [{ opacity: 0 }, { opacity: 1 }], { duration: cfg.space, easing: cfg.spaceEase });
  }
  // the description reveals outward from its photo: wiped in from the thumbnail side, sliding a few pixels and fading
  const reveal = [{ opacity: 0, transform: "translateX(-14px)", clipPath: "inset(0 100% 0 0)" }, { opacity: 1, transform: "translateX(0px)", clipPath: "inset(0 0 0 0)" }];
  const order = opening ? flights : flights.slice().reverse();
  order.forEach((flight, index) => {
    const delay = index * cfg.stagger;
    // the thumbnail wears the stack photo's frame, corners and shadow while it travels, so nothing pops at either handover
    play(flight.thumb, [{ transform: flight.from, padding: flight.look.padding, borderColor: flight.look.borderColor, backgroundColor: flight.look.backgroundColor, borderRadius: flight.look.borderRadius }, { transform: flight.to, padding: flight.restLook.padding, borderColor: flight.restLook.borderColor, backgroundColor: flight.restLook.backgroundColor, borderRadius: flight.restLook.borderRadius }], { duration: cfg.photo, delay, easing: cfg.photoEase });
    if (flight.image) play(flight.image, [{ borderRadius: flight.look.photoRadius }, { borderRadius: flight.restLook.photoRadius }], { duration: cfg.photo, delay, easing: cfg.photoEase });
    // the shadow lifts while the photo is in the air and settles back as it lands (its own animation: a keyframe in the middle of the
    // transform's would restart that curve)
    play(flight.thumb, [{ boxShadow: flight.look.boxShadow }, { boxShadow: liftShadow, offset: 0.45 }, { boxShadow: flight.restLook.boxShadow }], { duration: cfg.photo, delay, easing: "ease-in-out" });
    // the closed stack has no glyph, so each thumbnail's enlarge glyph fades in as it lands
    if (flight.glyph) play(flight.glyph, [{ opacity: 0 }, { opacity: 1, offset: 0.45 }, { opacity: 1 }], { duration: cfg.photo, delay, easing: "ease-in-out" });
    if (flight.text) play(flight.text, reveal, { duration: cfg.text, delay: opening ? cfg.textDelay + delay : delay, easing: cfg.textEase });
  });
  // a row thumbnail with no stack photo to travel from (Buds & fruit) fades in with its description
  for (const thumb of card.querySelectorAll(".tree-guide-row-btn")) {
    if (thumb.hidden || flights.some((flight) => flight.thumb === thumb)) continue;
    play(thumb, [{ opacity: 0 }, { opacity: 1 }], { duration: cfg.text, delay: opening ? cfg.textDelay : 0, easing: cfg.textEase });
  }
  for (const row of card.querySelectorAll(".tree-guide-cue-text")) {
    if (flights.some((flight) => flight.text === row)) continue;
    play(row, reveal, { duration: cfg.text, delay: opening ? cfg.textDelay : 0, easing: cfg.textEase });
  }
  // the row cards (fill and outline) fade in as the space opens; their text and thumbnails are separate, so nothing travelling fades
  for (const rowCard of card.querySelectorAll(".tree-guide-cue")) {
    const look = getComputedStyle(rowCard);
    play(rowCard, [{ backgroundColor: "rgba(255, 255, 255, 0)", borderColor: "rgba(255, 255, 255, 0)" }, { backgroundColor: look.backgroundColor, borderColor: look.borderTopColor }], { duration: cfg.space, easing: cfg.spaceEase });
  }
  const scroller = treeGuideScroller(card);
  const hold = scroller ? treeGuideHoldBegin(scroller) : null;
  const spacerStart = hold ? parseFloat(hold.spacer.style.height) || 0 : 0;
  const outer = parseFloat(rest.height) || 0; // border-box: the computed height already includes the bottom padding
  const grow = Math.max(0, outer - leadHeight); // the body starts as tall as the strip it replaces, so the card only grows by this much
  if (hold) play(hold.spacer, [{ height: `${spacerStart + grow}px` }, { height: `${spacerStart}px` }], { duration: cfg.space, easing: cfg.spaceEase });
  const move = { anims, target: opening, pending: anims.length, done: false, hold, card, spacerEnd: spacerStart };
  card.treeGuideMove = move;
  if (hold) { hold.owners.add(move); treeGuideHoldWatch(hold); }
  const settle = () => {
    if (move.done) return;
    move.done = true;
    if (!move.target) card.open = false;
    treeGuideSetClosing(card, false);
    move.spacerEnd = move.target ? spacerStart : spacerStart + grow; // a close keeps the extent until the settle scroll has landed
    for (const animation of anims) animation.cancel();
    card.classList.remove("tree-guide-moving", "tree-guide-closing");
    body.style.clipPath = "";
    body.style.marginTop = "";
    if (lead) lead.style.height = "";
    card.treeGuideMove = null;
    if (move.hold) treeGuideHoldEnd(move.hold, move);
  };
  // The inspector body was replaced mid-move (another place, a refresh): drop the animations and give the scroller back.
  move.abort = () => {
    if (move.done) return;
    move.done = true;
    treeGuideSetClosing(card, false);
    for (const animation of anims) animation.cancel();
    body.style.marginTop = "";
    if (lead) lead.style.height = "";
    card.treeGuideMove = null;
    if (move.hold) treeGuideHoldEnd(move.hold, move);
  };
  move.settle = settle;
  for (const animation of anims) animation.onfinish = () => { move.pending -= 1; if (move.pending <= 0) settle(); };
  return true;
}

if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("error", (event) => {
    const img = event.target;
    if (img && img.matches && img.matches(".tree-guide-stack-photo, .tree-guide-row-photo, .tree-guide-viewer-photo")) treeGuidePhotoFailed(img);
  }, true);

  // Capture phase, so the card's toggle runs before the summary's native one. A tap anywhere on the summary, the closed stack's photos
  // included, toggles the card; only a row thumbnail of the open card opens the viewer. No inline handlers (CSP).
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!target || !target.closest) return;
    const summary = target.closest(".tree-guide-summary");
    if (summary && treeGuideToggleAnimated(summary.parentElement)) { event.preventDefault(); return; }
    if (summary) treeGuideHoldInstant(summary.parentElement);
    const rowButton = target.closest(".tree-guide-row-btn");
    if (rowButton) {
      const card = rowButton.closest(".tree-guide");
      // Only a card at rest, open: `open` stays true through a close until it settles, so a card that is moving (opening or closing) is not.
      if (card && card.open && !card.classList.contains("tree-guide-moving")) treeGuideOpenViewer(card, rowButton.dataset.photo, rowButton);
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

  // A keyboard-only focus ring: a press on the summary marks it as pointer-focused until the next key press or blur, so a tap never leaves the
  // ring behind on an engine that treats a tapped summary as :focus-visible. Keyboard focus (Tab, Enter, Space) shows it.
  document.addEventListener("pointerdown", (event) => {
    const summary = event.target && event.target.closest && event.target.closest(".tree-guide-summary");
    if (summary) summary.setAttribute("data-pointer", "");
  }, true);
  document.addEventListener("keydown", () => {
    for (const summary of document.querySelectorAll(".tree-guide-summary[data-pointer]")) summary.removeAttribute("data-pointer");
  }, true);
  document.addEventListener("focusout", (event) => {
    if (event.target && event.target.removeAttribute && event.target.matches && event.target.matches(".tree-guide-summary")) event.target.removeAttribute("data-pointer");
  }, true);

  // Remember whether a press started on the backdrop (the dialog element itself), for the backdrop-close rule above.
  document.addEventListener("pointerdown", (event) => {
    const target = event.target;
    if (target && target.matches && target.matches(".tree-guide-viewer")) target.treeGuidePressedBackdrop = true;
    else if (target && target.closest) { const d = target.closest(".tree-guide-viewer"); if (d) d.treeGuidePressedBackdrop = false; }
  }, true);

  // "close" does not bubble. Focus returns to whatever opened the viewer (a row thumbnail), or the card's summary when that thumbnail is gone.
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

function treeGuideByKey(key) {
  return TREE_GUIDES.find((g) => g.key === key) || null;
}

// Every tree of one species, resolved exactly as the card resolves it (treeGuideFor: Latin name first, so a null or differently
// cased common name still counts, then an exact common name), so "Find other beech trees" and the card agree. Cached per trees array.
let treeGuideSpeciesCache = null;
function treeGuideSpeciesTrees(key) {
  const trees = typeof state !== "undefined" && state && Array.isArray(state.trees) ? state.trees : [];
  if (!treeGuideSpeciesCache || treeGuideSpeciesCache.source !== trees || treeGuideSpeciesCache.length !== trees.length) {
    // One pass buckets every tree by species, so all seven lists share a single scan of the register.
    const byKey = new Map(TREE_GUIDES.map((g) => [g.key, []]));
    for (const tree of trees) {
      const guide = treeGuideFor(tree.commonName, tree.latinName);
      if (guide) byKey.get(guide.key).push(tree);
    }
    treeGuideSpeciesCache = { source: trees, length: trees.length, byKey };
  }
  return treeGuideSpeciesCache.byKey.get(key) || [];
}

// One line on what the recorded form means, only for forms we can explain.
function treeGuideFormNote(treeForm) {
  const form = treeGuideNormalise(treeForm).replace(/_/g, " ");
  // Coppard, as the Epping Forest Heritage Trust explains it (its pollards page is linked under the note, see treeGuideHtml).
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
    const kind = TREE_GUIDE_KINDS.find((k) => TREE_GUIDE_KIND_PARTS[k] === cue.part) || "";
    const text = `<span class="tree-guide-cue-text"><span class="tree-guide-part">${escapeHtml(cue.part)}</span><span>${escapeHtml(cue.text)}</span></span>`;
    if (!kind) return `<li class="tree-guide-cue">${text}</li>`;
    // Eager: a lazy image inside the closed <details> would not start loading until the card opens, so the Buds & fruit thumbnail (which has no stack photo to share
    // a cache entry with) would pop in after its row had faded in on a cold cache.
    const button = `<button type="button" class="tree-guide-row-btn" data-photo="${kind}" aria-label="${escapeHtml(cue.part)} photo of ${escapeHtml(guide.name)}, enlarge"><img class="tree-guide-row-photo" data-photo="${kind}" src="${treeGuidePhotoSrc(guide, kind)}" width="320" height="240" alt="" loading="eager" decoding="async">${treeGuideEnlargeIcon}</button>`;
    return `<li class="tree-guide-cue tree-guide-cue-photo" data-part="${kind}">${button}${text}</li>`;
  };
  // The "In the Forest" note is one more row in the same list, with no photo.
  const cues = guide.cues.concat(guide.forest ? [{ part: "In the Forest", text: guide.forest }] : []).map(photoCue).join("");
  const form = treeGuideFormNote(tree.treeForm);
  const external = `<svg class="tree-guide-link-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M12 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/></svg>`;
  const outbound = (link, extra = "") => `<a class="tree-guide-link${extra}" href="${escapeHtml(link.url)}"${TREE_GUIDE_NEW_TAB} aria-label="${escapeHtml(link.label)} (opens in a new tab)"><span>${escapeHtml(link.label)}</span>${external}</a>`;
  // The pollards page is relevant only where the register records a pollard, coppard or coppice, so its link sits under the form note as a quiet text link on its own row.
  const pollardsLink = `<a class="tree-guide-form-link" href="${escapeHtml(TREE_GUIDE_POLLARDS_LINK.url)}"${TREE_GUIDE_NEW_TAB} aria-label="${escapeHtml(TREE_GUIDE_POLLARDS_LINK.label)} (opens in a new tab)">${escapeHtml(TREE_GUIDE_POLLARDS_LINK.label)}</a>`;
  const formHtml = form ? `<div class="tree-guide-form"><p class="tree-guide-form-note">${escapeHtml(form)}</p>${pollardsLink}</div>` : "";
  const plural = guide.name.toLowerCase().replace(/^(common|english) /, "").replace(/ tree$/, "");
  const chevron = `<svg class="tree-guide-link-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 3l5 5-5 5"/></svg>`;
  const findOthers = `<li><a class="tree-guide-link tree-guide-link-find" href="/nearby/search?species=${encodeURIComponent(guide.key)}"><span>Find other ${escapeHtml(plural)} trees</span>${chevron}</a></li>`;
  const links = findOthers + guide.links.map((link) => `<li>${outbound(link)}</li>`).join("");
  // Native <details>, closed by default. The summary is the title row (label, species, the Explore/Close pill) over a lead strip (the photo
  // stack and the one-line hook), and its text is its accessible name ("How to identify Common Beech Explore ..."): the pill's visible word is in the name (label in name, WCAG 2.5.3), and only the visible one, because CSS hides the other with visibility. No heading inside: unreliable for
  // screen readers. Open, the lead strip is collapsed and the first cue row takes its place (see treeGuideToggleAnimated).
  return `<details class="tree-guide" data-guide="${guide.key}"><summary class="tree-guide-summary"><span class="tree-guide-summary-head"><span class="tree-guide-summary-text"><span class="tree-guide-label">How to identify</span><strong class="tree-guide-name">${escapeHtml(guide.name)}</strong></span><span class="tree-guide-toggle"><span class="tree-guide-toggle-open">Explore</span><span class="tree-guide-toggle-close">Close</span></span></span><span class="tree-guide-lead">${treeGuideStackHtml(guide)}<span class="tree-guide-summary-hook">${escapeHtml(guide.hook)}</span></span></summary><div class="tree-guide-body"><ul class="tree-guide-cues">${cues}</ul><p class="tree-guide-species"><i>${escapeHtml(guide.latin)}</i></p>${formHtml}${treeGuideCreditsHtml(guide)}<ul class="tree-guide-links">${links}</ul></div></details>`;
}

// Larger text (any root font over the usual 16px): the header's hook is not clamped, so the words are never cut off (the clamp is sized for
// 16px: at 18px to 21px the longest hook already needs more lines than it allows). From 24px (150%) words may also break anywhere.
function treeGuideSyncLargeText() {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return;
  const size = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  document.documentElement.classList.toggle("tree-guide-large-text", size > 16);
  document.documentElement.classList.toggle("tree-guide-huge-text", size >= 24);
}
if (typeof window !== "undefined" && window.addEventListener) {
  treeGuideSyncLargeText();
  // At most one style read per frame, however many resize events arrive; also re-checked on rotation and when a page is restored.
  let largeTextFrame = null;
  const queueLargeTextCheck = () => {
    if (largeTextFrame !== null || typeof requestAnimationFrame !== "function") { if (largeTextFrame === null) treeGuideSyncLargeText(); return; }
    largeTextFrame = requestAnimationFrame(() => { largeTextFrame = null; treeGuideSyncLargeText(); });
  };
  for (const name of ["resize", "orientationchange", "pageshow"]) window.addEventListener(name, queueLargeTextCheck);
}
