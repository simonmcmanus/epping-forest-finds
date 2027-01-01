#!/usr/bin/env node
"use strict";

/**
 * Writes design-system/icon-inventory.json: every icon image the project ships (the ICON_PATHS registry in js/categories.js and
 * every png/svg under data/icons), its group (design-system/icon-catalogue.js), its pixel size and where the code uses it.
 * Deterministic and sorted, so test/icon-inventory.test.js can compare the committed file with a fresh build.
 *
 *   node scripts/generate-icon-inventory.js          rewrite design-system/icon-inventory.json
 *   node scripts/generate-icon-inventory.js --check  exit 1 if the committed file is stale
 *
 * `usedIn` and `usedInBuilt` are hints refreshed whenever you regenerate; the test compares only the structural fields, so unrelated edits never fail it.
 * Big families (monarchs, walk badges, stop plaques, badge and coin sizes, source art) collapse into one row. `usedIn` is a
 * heuristic aid, not a proof: a file counts when a source file names it (path, file name, or its slug quoted on a line that
 * is about icons). Names built at run time are listed under `usedInBuilt` from the group's dynamicNeedles.
 */

const fs = require("node:fs");
const path = require("node:path");
const webpSize = require("./lib/webp-size.js");

const root = path.join(__dirname, "..");
const catalogue = require("../design-system/icon-catalogue.js");
const OUTPUT = path.join(root, "design-system", "icon-inventory.json");

const IMAGE = /\.(png|svg)$/i;
const SOURCE_DIRS = ["js", "css"];
const SOURCE_FILES = ["app.html", "index.html", "manifest.webmanifest", "scripts/generate-find-pages.js", "assets/home/home.css", "assets/home/home.js"];
const DATA_JSON = ["data/towns.json", "data/walks.json", "data/walks-trails.json", "data/walk-checkpoints.json", "data/events.json", "data/forest-events.json", "data/forest-notices.json"];
const ICON_LINE = /icon|emoji|slug|\bimg\b|src=|url\(/i;

function read(rel) { return fs.readFileSync(path.join(root, rel), "utf8"); }
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

/** { slug: "data/icons/x.png" } from the registry literal in js/categories.js. */
function readIconPaths() {
  const source = read("js/categories.js");
  const start = source.indexOf("const ICON_PATHS = {");
  if (start < 0) throw new Error("ICON_PATHS not found in js/categories.js");
  const end = source.indexOf("\n};", start);
  return { map: new Function(`return ${source.slice(start + "const ICON_PATHS = ".length, end + 2)};`)(), start, end: end + 3 };
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(rel));
    else if (IMAGE.test(entry.name)) out.push(rel);
  }
  return out;
}

/** Pixel size of a PNG or an explicitly catalogued WebP; null for SVG. */
function pngSize(rel) {
  if (/\.webp$/i.test(rel)) return webpSize(fs.readFileSync(path.join(root, rel)));
  if (!/\.png$/i.test(rel)) return null;
  const fd = fs.openSync(path.join(root, rel), "r");
  try {
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    if (buf.toString("latin1", 1, 4) !== "PNG") return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } finally { fs.closeSync(fd); }
}

function classify(file) {
  for (const rule of catalogue.rules) if (new RegExp(rule.test).test(file)) return rule.group;
  return null;
}

function familyOf(file) {
  for (const family of catalogue.families) {
    const m = new RegExp(family.test).exec(file);
    if (!m) continue;
    const fill = (text) => text.replace(/\$(\d)/g, (_, i) => m[i]);
    return { key: fill(family.key), name: fill(family.name), gallery: family.gallery };
  }
  return null;
}

/** The text of every source file the usage scan reads; the registry block is blanked so a slug is not "used" by its own line. */
function loadSources() {
  const files = [];
  for (const dir of SOURCE_DIRS) for (const name of fs.readdirSync(path.join(root, dir)).sort()) if (/\.(js|css)$/.test(name)) files.push(`${dir}/${name}`);
  for (const rel of SOURCE_FILES) if (fs.existsSync(path.join(root, rel))) files.push(rel);
  files.sort();
  const registry = readIconPaths();
  return files.map((rel) => {
    let text = read(rel);
    if (rel === "js/categories.js") text = text.slice(0, registry.start) + text.slice(registry.end);
    return { rel, text, lines: text.split("\n") };
  });
}

/** Strings that name an icon inside a data json file (values under icon, badge, image, sign or shield keys). */
function loadDataIconStrings() {
  const out = new Map();
  for (const rel of DATA_JSON) {
    if (!fs.existsSync(path.join(root, rel))) continue;
    const found = new Set();
    const visit = (node, key) => {
      if (typeof node === "string") { if (/icon|badge|image|sign|shield/i.test(key || "")) found.add(node); return; }
      if (Array.isArray(node)) node.forEach((n) => visit(n, key));
      else if (node && typeof node === "object") Object.keys(node).forEach((k) => visit(node[k], k));
    };
    visit(JSON.parse(read(rel)), "");
    out.set(rel, found);
  }
  return out;
}

function usageFinder(sources, dataStrings) {
  return function usedIn({ files, slugs, extra }) {
    const names = new Set();
    const paths = new Set();
    for (const file of files) { names.add(path.basename(file)); paths.add(file); }
    // The full path anywhere, or the bare file name where nothing precedes it (a path built from a folder variable).
    const nameRe = [...paths].map((p) => new RegExp(`${escapeRe(p)}(?![\\w-])`)).concat([...names].map((n) => new RegExp(`(?<![\\w./-])${escapeRe(n)}(?![\\w-])`)));
    // A hyphenated slug is specific enough to match on any line; a plain word (gate, tree, home) only on a line about icons.
    const slugRe = slugs.map((s) => ({ re: new RegExp(`(["'\`])${escapeRe(s)}\\1`), any: s.includes("-") }));
    const extraRe = (extra || []).map((s) => new RegExp(s));
    const hits = new Set();
    for (const source of sources) {
      if (nameRe.some((re) => re.test(source.text)) || extraRe.some((re) => re.test(source.text))
        || slugRe.some(({ re, any }) => (any ? re.test(source.text) : source.lines.some((line) => ICON_LINE.test(line) && re.test(line))))) hits.add(source.rel);
    }
    for (const [rel, strings] of dataStrings) {
      if ([...strings].some((value) => slugs.includes(value) || [...paths].some((p) => value === p || value.endsWith(`/${path.basename(p)}`)))) hits.add(rel);
    }
    return [...hits].sort();
  };
}

function dynamicFinder(sources) {
  const byGroup = new Map();
  return function builtIn(group) {
    if (byGroup.has(group)) return byGroup.get(group);
    const def = catalogue.groups.find((g) => g.id === group);
    const res = (def && def.dynamicNeedles ? def.dynamicNeedles : []).map((s) => new RegExp(s));
    const hits = sources.filter((s) => res.some((re) => re.test(s.text))).map((s) => s.rel).sort();
    byGroup.set(group, hits);
    return hits;
  };
}

function build() {
  const registry = readIconPaths().map;
  const slugsByFile = new Map();
  for (const [slug, file] of Object.entries(registry)) {
    if (!slugsByFile.has(file)) slugsByFile.set(file, []);
    slugsByFile.get(file).push(slug);
  }
  const allFiles = [...new Set([...walk("data/icons"), ...catalogue.extraFiles.filter((f) => fs.existsSync(path.join(root, f))), ...Object.values(registry)])].sort();
  const sources = loadSources();
  const usage = usageFinder(sources, loadDataIconStrings());
  const builtIn = dynamicFinder(sources);

  const singles = [];
  const familyMap = new Map();
  for (const file of allFiles) {
    const family = familyOf(file);
    if (family) {
      if (!familyMap.has(family.key)) familyMap.set(family.key, { ...family, files: [] });
      familyMap.get(family.key).files.push(file);
    } else singles.push(file);
  }

  const icons = [];
  for (const file of singles) {
    const slugs = (slugsByFile.get(file) || []).slice().sort();
    const size = pngSize(file);
    const group = classify(file);
    const direct = usage({ files: [file], slugs, extra: needleExtra(file) });
    const row = {
      id: file, kind: "icon", name: slugs[0] || path.basename(file, path.extname(file)), group, file, slugs,
      width: size ? size.width : null, height: size ? size.height : null,
      usedIn: direct,
    };
    if (!direct.length) { const built = builtIn(group); if (built.length) row.usedInBuilt = built; }
    icons.push(row);
  }
  for (const family of familyMap.values()) {
    const members = family.files.map((file) => {
      const size = pngSize(file);
      return { file, slug: (slugsByFile.get(file) || [])[0] || null, width: size ? size.width : null, height: size ? size.height : null };
    });
    const slugs = members.map((m) => m.slug).filter(Boolean).sort();
    const sizes = [...new Set(members.map((m) => (m.width ? `${m.width}x${m.height}` : "svg")))].sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : 1));
    const direct = usage({ files: family.files.slice(0, 1), slugs: [], extra: familyNeedles(family.key) });
    const viaSlugs = slugs.length ? usage({ files: [], slugs, extra: [] }) : [];
    const usedInList = [...new Set([...direct, ...viaSlugs])].sort();
    const preview = members.slice().sort((a, b) => Math.abs((a.width || 0) - 128) - Math.abs((b.width || 0) - 128) || (a.file < b.file ? -1 : 1))[0];
    const group = classify(family.files[0]);
    const row = {
      id: family.key, kind: "family", name: family.name, group, file: family.key, slugs, sizes, count: members.length,
      gallery: family.gallery, preview: preview.file, usedIn: usedInList,
    };
    if (family.gallery) row.members = members;
    icons.push(row);
  }
  icons.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    note: "Generated by scripts/generate-icon-inventory.js. Do not edit by hand: run `node scripts/generate-icon-inventory.js`.",
    registrySlugs: Object.keys(registry).length,
    icons,
  };
}

function familyNeedles(key) {
  const out = [];
  for (const [prefix, list] of Object.entries(catalogue.needles)) if (`${key}/`.startsWith(prefix) || key.startsWith(prefix)) out.push(...list.map(escapeRe));
  return out;
}

function needleExtra() { return []; }

function serialise(inventory) { return `${JSON.stringify(inventory, null, 2)}\n`; }

module.exports = { build, serialise, classify, readIconPaths, walk, OUTPUT };

if (require.main === module) {
  const next = serialise(build());
  if (process.argv.includes("--check")) {
    const current = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, "utf8") : "";
    if (current !== next) { console.error("design-system/icon-inventory.json is stale. Run: node scripts/generate-icon-inventory.js"); process.exit(1); }
    console.log("icon inventory is up to date");
  } else {
    fs.writeFileSync(OUTPUT, next);
    console.log(`wrote ${path.relative(root, OUTPUT)}`);
  }
}
