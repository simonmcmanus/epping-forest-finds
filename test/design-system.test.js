/**
 * Design-system ratchet. App CSS is built from the shared tokens and components showcased on
 * /design-system/ (tokens at the top of css/base.css). This scans css/*.css (not admin.css, which has its
 * own palette), and the homepage's story (assets/home/story.css, with its own copy of the tokens), for three kinds of hard-coded value and compares the counts with the committed
 * test/design-system-baseline.json. Counts may only go DOWN: a new violation fails the test, and a fix
 * must lower the baseline (run with UPDATE_DESIGN_BASELINE=1 to rewrite it; it refuses to raise a count).
 *
 *   colour:  hex / rgb() / rgba() / hsl() in a declaration (token definitions, i.e. `--name: ...`, are exempt)
 *   spacing: a px value in padding / margin / gap that is not on the scale 0, 4, 8, 12, 16, 20 (--space-1..5)
 *   motion:  a literal duration in transition / animation instead of --motion-* tokens
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const cssDir = path.join(root, "css");
const baselinePath = path.join(__dirname, "design-system-baseline.json");
const SCALE = new Set([0, 4, 8, 12, 16, 20]);
const CATEGORIES = ["colour", "spacing", "motion"];

function declarations(source) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const re = /(?:^|[;{}])\s*([a-zA-Z-]+)\s*:\s*([^;{}]+)/g;
  let m;
  while ((m = re.exec(css))) out.push({ prop: m[1].toLowerCase(), value: m[2] });
  return out;
}

function countFile(source) {
  const counts = { colour: 0, spacing: 0, motion: 0 };
  for (const { prop, value } of declarations(source)) {
    if (prop.startsWith("--")) continue;
    counts.colour += (value.match(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/g) || []).length;
    if (/^(padding|margin|gap|row-gap|column-gap)(-|$)/.test(prop)) {
      const px = value.replace(/var\([^)]*\)/g, "").match(/-?\d*\.?\d+px/g) || [];
      counts.spacing += px.filter((v) => !SCALE.has(Math.abs(parseFloat(v)))).length;
    }
    if (/^(transition|animation)(-duration)?$/.test(prop)) {
      const bare = value.replace(/var\([^)]*\)/g, "").replace(/cubic-bezier\([^)]*\)/g, "");
      counts.motion += (bare.match(/(?<![\w.-])\d*\.?\d+m?s\b/g) || []).filter((t) => parseFloat(t) !== 0).length;
    }
  }
  return counts;
}

function scan() {
  const result = {};
  for (const file of fs.readdirSync(cssDir).filter((f) => f.endsWith(".css") && f !== "admin.css").sort()) {
    result[file] = countFile(fs.readFileSync(path.join(cssDir, file), "utf8"));
  }
  result["assets/home/story.css"] = countFile(fs.readFileSync(path.join(root, "assets/home/story.css"), "utf8"));
  return result;
}

const HINT = "Use a design-system token (--space-1..5, colour, radius or --motion-* tokens at the top of css/base.css) or an existing /design-system/ component. "
  + "If it is a genuinely new shared token or component, add it to design-system/index.html and design-system/design-system.js in the same change.";

test("design system: CSS hard-coded colours, off-scale spacing and raw motion never increase", () => {
  const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  const current = scan();

  if (process.env.UPDATE_DESIGN_BASELINE) {
    for (const file of Object.keys(current)) for (const c of CATEGORIES) {
      const was = baseline[file] ? baseline[file][c] : 0;
      assert.ok(current[file][c] <= was, `Refusing to raise the baseline: ${file} ${c} ${was} -> ${current[file][c]}. ${HINT}`);
    }
    fs.writeFileSync(baselinePath, JSON.stringify(current, null, 2) + "\n");
    return;
  }

  const problems = [];
  for (const file of Object.keys(current)) for (const c of CATEGORIES) {
    const allowed = baseline[file] ? baseline[file][c] : 0;
    if (current[file][c] > allowed) problems.push(`${file}: ${c} ${current[file][c]} > baseline ${allowed}`);
  }
  assert.deepEqual(problems, [], `New hard-coded design values. ${HINT}\n${problems.join("\n")}`);
});

test("design system: the baseline is tight, so fixes are locked in", () => {
  const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  const current = scan();
  const slack = [];
  for (const file of Object.keys(baseline)) for (const c of CATEGORIES) {
    const now = current[file] ? current[file][c] : 0;
    if (now < baseline[file][c]) slack.push(`${file}: ${c} is ${now}, baseline ${baseline[file][c]}`);
  }
  assert.deepEqual(slack, [], `Counts went down. Lock it in: UPDATE_DESIGN_BASELINE=1 node --test test/design-system.test.js\n${slack.join("\n")}`);
});

test("design system: the walker (.walk-icon) is one shared size and artwork", () => {
  const cssDir = path.join(__dirname, "..", "css");
  const sizeRules = [];
  for (const file of fs.readdirSync(cssDir).filter((f) => f.endsWith(".css"))) {
    const css = fs.readFileSync(path.join(cssDir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}]*\.walk-icon\b[^{}]*)\{([^}]*)\}/g)) {
      if (/(^|;|\s)(width|height)\s*:/.test(m[2]) && !/var\(--walker-size\)/.test(m[2])) sizeRules.push(`${file}: ${m[1].trim()}`);
    }
  }
  assert.deepEqual(sizeRules, [], "size .walk-icon only with var(--walker-size)");
  const jsDir = path.join(__dirname, "..", "js");
  const offenders = [];
  for (const file of fs.readdirSync(jsDir).filter((f) => f.endsWith(".js"))) {
    const src = fs.readFileSync(path.join(jsDir, file), "utf8");
    if (/appIconHtml\("walking(?:-small)?", "app-icon walk-icon"\)/.test(src)) offenders.push(file);
  }
  for (const rel of ["scripts/lib/static-nearest-tile.js", "design-system/design-system.js"]) {
    const src = fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
    if (/"walking(?:-small)?", "app-icon walk-icon"/.test(src)) offenders.push(rel);
  }
  assert.deepEqual(offenders, [], "a .walk-icon uses the walking-large artwork");
});

test("every component demo has a section on the design system page and a link in its contents", () => {
  const dir = path.join(root, "design-system");
  const script = fs.readFileSync(path.join(dir, "design-system.js"), "utf8");
  const page = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const code = script.replace(/^\s*\/\/.*$/gm, "");
  const ids = [...new Set([...code.matchAll(/\b(?:demo|placeholder)\("([a-z-]+)"/g)].map((m) => m[1]))];
  assert.ok(ids.length > 0);
  assert.deepEqual(ids.filter((id) => !page.includes(`data-ds="${id}"`)), [], "a demo with no data-ds host is never drawn");
  assert.deepEqual(ids.filter((id) => !page.includes(`href="#${id}"`)), [], "a demo missing from the contents");
});
