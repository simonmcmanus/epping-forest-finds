// Leaf icons for tree species, matched by name. Loaded before categories.js, which reads these two lists.
//
// TREE_LEAF_ICON_ENTRIES is ordered: the first entry with a token that is a whole word in the tree's
// "<common name> <latin name>" text wins. Put the more specific species before its genus fallback
// (for example "wild cherry double gean" before "wild cherry"). The six species with their own older
// icons (beech, oak, hornbeam, holly, ash, wild service) are listed first in categories.js and always win.
// To add a leaf: drop data/icons/trees/<slug>.png (256x256 RGBA) and add one entry with icon "tree-<slug>".
const TREE_LEAF_ICON_ENTRIES = [
  { tokens: ["london plane", "platanus"], icon: "tree-london-plane" },
  { tokens: ["wild cherry double gean", "double gean"], icon: "tree-wild-cherry-double-gean" },
  { tokens: ["wild cherry", "prunus avium", "cherry plum", "prunus cerasifera"], icon: "tree-wild-cherry" },
  { tokens: ["bird cherry", "prunus padus"], icon: "tree-bird-cherry" },
  { tokens: ["field maple", "acer campestre"], icon: "tree-field-maple" },
  { tokens: ["norway maple", "acer platanoides"], icon: "tree-norway-maple" },
  { tokens: ["sugar maple", "acer saccharum"], icon: "tree-sugar-maple" },
  { tokens: ["silver maple", "acer saccharinum"], icon: "tree-silver-maple" },
  { tokens: ["ashleaf maple", "box elder", "acer negundo"], icon: "tree-ashleaf-maple" },
  { tokens: ["sycamore", "acer pseudoplatanus"], icon: "tree-sycamore" },
  { tokens: ["small-leaved lime", "small leaved lime", "tilia cordata"], icon: "tree-small-leaved-lime" },
  { tokens: ["lime", "tilia"], icon: "tree-lime" },
  { tokens: ["turkish hazel", "corylus colurna"], icon: "tree-turkish-hazel" },
  { tokens: ["himalayan birch", "betula utilis"], icon: "tree-himalayan-birch" },
  { tokens: ["paper birch", "betula papyrifera"], icon: "tree-paper-birch" },
  { tokens: ["downy birch", "betula pubescens"], icon: "tree-downy-birch" },
  { tokens: ["silver birch", "betula pendula", "birch", "betula"], icon: "tree-silver-birch" },
  { tokens: ["swedish whitebeam", "sorbus intermedia"], icon: "tree-swedish-whitebeam" },
  { tokens: ["common whitebeam", "whitebeam", "sorbus aria"], icon: "tree-common-whitebeam" },
  { tokens: ["sweet gum", "sweetgum", "liquidambar"], icon: "tree-sweet-gum" },
  { tokens: ["honey locust", "gleditsia"], icon: "tree-honey-locust" },
  { tokens: ["false-acacia", "false acacia", "robinia"], icon: "tree-false-acacia" },
  { tokens: ["rowan", "sorbus aucuparia"], icon: "tree-rowan" },
  { tokens: ["hawthorn", "crataegus"], icon: "tree-hawthorn" },
  { tokens: ["juneberry", "amelanchier"], icon: "tree-juneberry" },
  { tokens: ["italian alder", "alnus cordata"], icon: "tree-italian-alder" },
  { tokens: ["alder", "alnus"], icon: "tree-alder" },
  { tokens: ["crab apple", "malus sylvestris"], icon: "tree-crab-apple" },
  { tokens: ["pear", "pyrus"], icon: "tree-pear" },
  { tokens: ["pride-of-india", "pride of india", "koelreuteria"], icon: "tree-pride-of-india" },
  { tokens: ["horse chestnut", "aesculus"], icon: "tree-horse-chestnut" },
  { tokens: ["tree of heaven", "ailanthus"], icon: "tree-tree-of-heaven" },
];

// slug -> image path, built from the entries (data/icons/trees/<name>.png for slug "tree-<name>").
const TREE_LEAF_ICON_PATHS = Object.fromEntries(
  TREE_LEAF_ICON_ENTRIES.map((e) => [e.icon, `data/icons/trees/${e.icon.slice("tree-".length)}.png`])
);
