"use strict";
// The categories a town page offers ("Nearby in <Town>" count buttons) and the URL each one lives at.
// One definition, shared by the town page generator and the town category pages built on it
// (/towns/<town>/<category>/, the app page itself, pre-filtered), so the two can never disagree about
// which categories exist, what they are called or where they link.
//
// A category is either one filter chip (a "subfilter" in js/categories.js FILTER_GROUPS) or a whole
// filter group. A group counts each place once, under the chip placeLabelFilterKey gives it
// (scripts/lib/towns.js placesByTown groups by that key already), so its number is simply the sum of its
// chips' numbers: a pub that is also listed as historic is in "Pubs" only, never in both.
//
// Slugs come from scripts/lib/category-slug.js, the scheme /nearby/<slug>/ already uses, so
// /towns/loughton/pubs/ and /nearby/pubs/ name the same category the same way.

const { slugFor } = require("./category-slug.js");

// Order is the order of the buttons on the page. `label` is the button's name (shorter than the filter
// chip's: "Pubs", not "Pubs & bars"), `noun` the plural used in sentences (the meta description).
const TOWN_CATEGORY_DEFS = [
  { kind: "subfilter", key: "pubs", label: "Pubs", noun: "pubs" },
  { kind: "subfilter", key: "cafes", label: "Cafés", noun: "cafés" },
  { kind: "subfilter", key: "restaurants", label: "Restaurants", noun: "restaurants" },
  { kind: "subfilter", key: "shops", label: "Shops", noun: "shops" },
  { kind: "group", key: "history", label: "History and plaques", noun: "historic places and plaques" },
];

/**
 * The categories resolved against the app's own filter definitions (rules.FILTER_GROUPS):
 * { key, slug, label, noun, icon, filterKeys, isGroup }. `filterKeys` are the filter chips whose places the
 * category counts. Throws when a definition names a filter that does not exist, so a renamed chip fails the
 * build rather than silently dropping a button.
 */
function townCategories(rules, defs = TOWN_CATEGORY_DEFS) {
  return defs.map((def) => {
    if (def.kind === "group") {
      const group = rules.FILTER_GROUPS.find((candidate) => candidate.key === def.key);
      if (!group) throw new Error(`[town-categories] no filter group "${def.key}" in js/categories.js`);
      return {
        key: def.key, slug: slugFor(def.key), label: def.label, noun: def.noun, icon: group.icon,
        filterKeys: group.subfilters.map((subfilter) => subfilter.key), isGroup: true,
      };
    }
    const subfilter = rules.FILTER_GROUPS.flatMap((group) => group.subfilters).find((candidate) => candidate.key === def.key);
    if (!subfilter) throw new Error(`[town-categories] no filter "${def.key}" in js/categories.js`);
    return {
      key: def.key, slug: slugFor(def.key), label: def.label, noun: def.noun, icon: subfilter.icon,
      filterKeys: [def.key], isGroup: false,
    };
  });
}

/** The path of a town category page: /towns/<town>/<category>/ (trailing slash, as Netlify serves it). */
function townCategoryPath(townSlug, category) {
  return `/towns/${townSlug}/${category.slug}/`;
}

/**
 * The count buttons for one town: only the categories with at least one place in it, in definition order,
 * each { category, count, href }. `byKey` is placesByTown()'s result for the town ({ [filterKey]: place[] }),
 * so a count is the map inventory's own number for that town, never a stored one.
 */
function townCategoryLinks(townSlug, byKey, categories) {
  return categories
    .map((category) => ({
      category,
      count: category.filterKeys.reduce((sum, key) => sum + ((byKey && byKey[key]) ? byKey[key].length : 0), 0),
      href: townCategoryPath(townSlug, category),
    }))
    .filter((link) => link.count > 0);
}

module.exports = { TOWN_CATEGORY_DEFS, townCategories, townCategoryPath, townCategoryLinks };
