/**
 * Icon inventory ratchet. The Icons section of /design-system/ is built from design-system/icon-catalogue.js (hand-written
 * groups, inline SVG and emoji entries) and design-system/icon-inventory.json (generated from the code). These tests fail when
 * an icon exists that the design system does not show:
 *   a) the committed inventory has the structure a fresh build produces (usedIn hints excluded)
 *   b) every ICON_PATHS slug and every image under data/icons is classified into a group and exists on disk
 *   c) every inline <svg literal in js/*.js (not admin.js) and app.html is catalogued, and every catalogue marker is in its source
 *   d) emoji used as icons never increase (a decrease is allowed)
 * To add an icon: drop the file, add it to ICON_PATHS in js/categories.js, then run `node scripts/generate-icon-inventory.js`.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const catalogue = require("../design-system/icon-catalogue.js");
const generator = require("../scripts/generate-icon-inventory.js");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const groupIds = new Set(catalogue.groups.map((g) => g.id));
// js (recursive, admin.js is data charts, not icons), app.html and, when withCss, css/*.css.
function sourceFiles(withCss) {
  const walkJs = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkJs(`${dir}/${e.name}`) : e.name.endsWith(".js") && `${dir}/${e.name}` !== "js/admin.js" ? [`${dir}/${e.name}`] : []));
  const css = withCss ? fs.readdirSync(path.join(root, "css")).filter((f) => f.endsWith(".css")).map((f) => `css/${f}`) : [];
  return [...walkJs("js"), "app.html", ...css];
}
const REGENERATE = "Run: node scripts/generate-icon-inventory.js (and, for a new icon, add it to ICON_PATHS in js/categories.js and give it a group in design-system/icon-catalogue.js).";

/** The inventory without the code-usage hints, which change whenever unrelated code is edited. Everything left is structural. */
function structural(inventory) {
  return { ...inventory, icons: inventory.icons.map(({ usedIn, usedInBuilt, ...rest }) => rest) };
}

test("icon inventory: the committed design-system/icon-inventory.json has the structure the code produces now", () => {
  const committed = JSON.parse(fs.readFileSync(generator.OUTPUT, "utf8"));
  const fresh = JSON.parse(generator.serialise(generator.build()));
  assert.deepEqual(structural(committed), structural(fresh), `design-system/icon-inventory.json is stale (files, slugs, groups, sizes or families changed). ${REGENERATE}`);
  // usedIn is a refreshed-on-regenerate hint (regenerating rewrites it): it may lag, but must never point at a file that is gone.
  const missing = [];
  for (const row of committed.icons) for (const rel of [...(row.usedIn || []), ...(row.usedInBuilt || [])]) if (!fs.existsSync(path.join(root, rel))) missing.push(`${row.id}: usedIn ${rel} no longer exists`);
  assert.deepEqual(missing, [], `${missing.join("\n")}\n${REGENERATE}`);
});

test("icon inventory: every ICON_PATHS slug and every image under data/icons is in a group and exists on disk", () => {
  const registry = generator.readIconPaths().map;
  const files = new Set([...generator.walk("data/icons"), ...Object.values(registry)]);
  const problems = [];
  for (const file of files) {
    if (!fs.existsSync(path.join(root, file))) problems.push(`${file}: registered but missing on disk`);
    const group = generator.classify(file);
    if (!group || !groupIds.has(group)) problems.push(`${file}: matches no classification rule. Add it to a rule (or a new group, with purpose and where-used text) in design-system/icon-catalogue.js so the design system shows it.`);
  }
  const inventory = JSON.parse(fs.readFileSync(generator.OUTPUT, "utf8"));
  const listed = new Set();
  for (const row of inventory.icons) {
    assert.ok(groupIds.has(row.group), `${row.id}: unknown group ${row.group}`);
    if (row.kind === "family") (row.members || []).forEach((m) => listed.add(m.file));
    else listed.add(row.file);
    for (const slug of row.slugs) listed.add(registry[slug]);
  }
  for (const slug of Object.keys(registry)) {
    const row = inventory.icons.find((r) => r.slugs.includes(slug));
    if (!row) problems.push(`slug ${slug}: not in the inventory`);
  }
  assert.deepEqual(problems, [], `Unclassified icons. ${REGENERATE}\n${problems.join("\n")}`);
});

test("icon inventory: every inline <svg in js/*.js and app.html is catalogued, and each marker is in its source", () => {
  const excluded = new Set(catalogue.excluded.map((e) => e.source));
  for (const e of catalogue.excluded) assert.ok(e.reason && e.reason.length > 10, `${e.source}: an excluded file needs a reason`);
  const files = sourceFiles(true);
  const catalogued = new Map();
  const problems = [];
  for (const entry of catalogue.inlineSvgs) {
    assert.ok(groupIds.has(entry.group), `${entry.id}: unknown group ${entry.group}`);
    assert.ok(entry.where && entry.name && entry.size && entry.svg, `${entry.id}: needs name, size, svg and where-used text`);
    const source = read(entry.source);
    if (!source.includes(entry.marker)) problems.push(`${entry.id}: marker not found in ${entry.source}`);
    // Drift: every path d / points string drawn on the page must still be in the real source (static samples are exempt).
    if (!entry.sample) for (const m of entry.svg.matchAll(/\b(?:d|points)=(["'])(.*?)\1/g)) if (!source.includes(m[2])) problems.push(`${entry.id}: drawing "${m[2].slice(0, 40)}" is no longer in ${entry.source}; update the catalogue svg`);
    catalogued.set(entry.source, (catalogued.get(entry.source) || 0) + (entry.svgLiterals === undefined ? 1 : entry.svgLiterals));
  }
  for (const file of files) {
    if (excluded.has(file)) continue;
    const count = (read(file).match(/<svg\b|data:image\/svg/g) || []).length;
    if (count > (catalogued.get(file) || 0)) problems.push(`${file}: ${count} <svg literals but only ${catalogued.get(file) || 0} catalogued`);
  }
  // An svg file a stylesheet loads must be a catalogued icon file.
  const inventory = JSON.parse(fs.readFileSync(generator.OUTPUT, "utf8"));
  const known = new Set(inventory.icons.flatMap((r) => (r.kind === "family" ? (r.members || []).map((m) => m.file).concat(r.file) : [r.file])));
  for (const file of files.filter((f) => f.endsWith(".css"))) {
    for (const m of read(file).matchAll(/url\(\s*["']?([^"')]+\.svg)["']?\s*\)/gi)) {
      const rel = m[1].replace(/^\.\.\//, "").replace(/^\//, "");
      if (!known.has(rel)) problems.push(`${file}: loads ${m[1]} which is not in the icon inventory`);
    }
  }
  const community = read("js/community.js").match(/const COMMUNITY_ICONS = \{\n([\s\S]*?)\n\};/)[1].split("\n").map((l) => l.trim().split(":")[0]);
  for (const name of community) if (!catalogue.inlineSvgs.some((e) => e.id === `community-${name}`)) problems.push(`community glyph ${name}: not catalogued`);
  assert.deepEqual(problems, [], `A new inline icon must be added to inlineSvgs in design-system/icon-catalogue.js.\n${problems.join("\n")}`);
});

test("icon inventory: emoji used as icons never increase (a decrease is allowed; UPDATE_ICON_BUDGET=1 locks it in)", () => {
  const problems = [];
  const counts = {};
  for (const file of sourceFiles(false)) counts[file] = (read(file).match(/\p{Extended_Pictographic}/gu) || []).length;
  for (const file of Object.keys(counts)) {
    const allowed = catalogue.emojiBudget[file] || 0;
    if (counts[file] > allowed) problems.push(`${file}: ${counts[file]} emoji, budget ${allowed}. Draw an icon instead, or (if unavoidable) catalogue it in design-system/icon-catalogue.js.`);
  }
  if (process.env.UPDATE_ICON_BUDGET && !problems.length) {
    const next = {};
    for (const file of Object.keys(counts).sort()) if (counts[file]) next[file] = counts[file];
    const file = path.join(root, "design-system", "icon-catalogue.js");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/const emojiBudget = \{[^}]*\};/, `const emojiBudget = ${JSON.stringify(next).replace(/"([^"]+)":/g, '"$1": ').replace(/,/g, ", ").replace("{", "{ ").replace("}", " }")};`));
  }
  for (const entry of catalogue.emoji) {
    assert.ok(groupIds.has(entry.group) && entry.where && entry.glyph, `${entry.id}: needs a glyph, group and where-used text`);
    if (!read(entry.source).includes(entry.marker)) problems.push(`${entry.id}: marker not found in ${entry.source}`);
  }
  assert.deepEqual(problems, [], problems.join("\n"));
});
