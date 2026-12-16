/**
 * Icon inventory ratchet. The Icons section of /design-system/ is built from design-system/icon-catalogue.js (hand-written
 * groups, inline SVG and emoji entries) and design-system/icon-inventory.json (generated from the code). These tests fail when
 * an icon exists that the design system does not show:
 *   a) the committed inventory equals a fresh build
 *   b) every ICON_PATHS slug and every image under data/icons is classified into a group and exists on disk
 *   c) every inline <svg literal in js/*.js (not admin.js) and app.html is catalogued, and every catalogue marker is in its source
 *   d) emoji used as icons never increase (ratchet down only)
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
const REGENERATE = "Run: node scripts/generate-icon-inventory.js (and, for a new icon, add it to ICON_PATHS in js/categories.js and give it a group in design-system/icon-catalogue.js).";

test("icon inventory: the committed design-system/icon-inventory.json matches what the code produces now", () => {
  const committed = fs.readFileSync(generator.OUTPUT, "utf8");
  assert.equal(committed, generator.serialise(generator.build()), `design-system/icon-inventory.json is stale. ${REGENERATE}`);
});

test("icon inventory: every ICON_PATHS slug and every image under data/icons is in a group and exists on disk", () => {
  const registry = generator.readIconPaths().map;
  const files = new Set([...generator.walk("data/icons"), ...Object.values(registry)]);
  const problems = [];
  for (const file of files) {
    if (!fs.existsSync(path.join(root, file))) problems.push(`${file}: registered but missing on disk`);
    const group = generator.classify(file);
    if (!group || !groupIds.has(group)) problems.push(`${file}: no group (add a rule in design-system/icon-catalogue.js)`);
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
  const files = fs.readdirSync(path.join(root, "js")).filter((f) => f.endsWith(".js")).map((f) => `js/${f}`).concat(["app.html"]);
  const catalogued = new Map();
  const problems = [];
  for (const entry of catalogue.inlineSvgs) {
    assert.ok(groupIds.has(entry.group), `${entry.id}: unknown group ${entry.group}`);
    assert.ok(entry.where && entry.name && entry.size && entry.svg, `${entry.id}: needs name, size, svg and where-used text`);
    if (!read(entry.source).includes(entry.marker)) problems.push(`${entry.id}: marker not found in ${entry.source}`);
    catalogued.set(entry.source, (catalogued.get(entry.source) || 0) + (entry.svgLiterals === undefined ? 1 : entry.svgLiterals));
  }
  for (const file of files) {
    if (excluded.has(file)) continue;
    const count = (read(file).match(/<svg\b/g) || []).length;
    if (count > (catalogued.get(file) || 0)) problems.push(`${file}: ${count} <svg literals but only ${catalogued.get(file) || 0} catalogued`);
  }
  const community = read("js/community.js").match(/const COMMUNITY_ICONS = \{\n([\s\S]*?)\n\};/)[1].split("\n").map((l) => l.trim().split(":")[0]);
  for (const name of community) if (!catalogue.inlineSvgs.some((e) => e.id === `community-${name}`)) problems.push(`community glyph ${name}: not catalogued`);
  assert.deepEqual(problems, [], `A new inline icon must be added to inlineSvgs in design-system/icon-catalogue.js.\n${problems.join("\n")}`);
});

test("icon inventory: emoji used as icons never increase", () => {
  const problems = [];
  const files = fs.readdirSync(path.join(root, "js")).filter((f) => f.endsWith(".js") && f !== "admin.js").map((f) => `js/${f}`).concat(["app.html"]);
  for (const file of files) {
    const count = (read(file).match(/\p{Extended_Pictographic}/gu) || []).length;
    const allowed = catalogue.emojiBudget[file] || 0;
    if (count > allowed) problems.push(`${file}: ${count} emoji, budget ${allowed}. Draw an icon instead, or (if unavoidable) catalogue it in design-system/icon-catalogue.js.`);
    if (count < allowed) problems.push(`${file}: ${count} emoji, budget ${allowed}. Lock it in by lowering emojiBudget.`);
  }
  for (const entry of catalogue.emoji) {
    assert.ok(groupIds.has(entry.group) && entry.where && entry.glyph, `${entry.id}: needs a glyph, group and where-used text`);
    if (!read(entry.source).includes(entry.marker)) problems.push(`${entry.id}: marker not found in ${entry.source}`);
  }
  assert.deepEqual(problems, [], problems.join("\n"));
});
