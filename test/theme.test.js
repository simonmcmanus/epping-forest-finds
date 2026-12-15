// Behaviour of js/theme.js (the Auto / Light / Dark appearance), executed against a fake phone:
// a settable prefers-color-scheme, an in-memory localStorage and a minimal document. Asserts what the
// page ends up showing (the resolved theme on <html>, the browser bar colour, what listeners are told),
// never the source text.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "theme.js"), "utf8");

function loadTheme({ stored, systemDark = false, brokenStorage = false } = {}) {
  const storage = new Map(stored === undefined ? [] : [["ff-theme", stored]]);
  const listeners = new Set();
  const query = {
    matches: systemDark,
    addEventListener: (type, fn) => { if (type === "change") listeners.add(fn); },
  };
  const meta = { content: "#24382f", setAttribute(name, value) { if (name === "content") this.content = value; } };
  const root = { dataset: {}, style: {} };
  const window = {
    matchMedia: (q) => (q === "(prefers-color-scheme: dark)" ? query : { matches: false, addEventListener() {} }),
    localStorage: brokenStorage
      ? { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } }
      : { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
  };
  const document = { documentElement: root, querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? meta : null) };
  vm.runInNewContext(source, { window, document });
  return {
    api: window.ForestFindsTheme,
    root,
    meta,
    storage,
    setSystemDark(value) { query.matches = value; for (const fn of [...listeners]) fn({ matches: value }); },
  };
}

test("with nothing stored the app follows a light phone", () => {
  const t = loadTheme();
  assert.equal(t.api.choice(), "auto");
  assert.equal(t.api.resolved(), "light");
  assert.equal(t.root.dataset.theme, "light");
  assert.equal(t.meta.content, "#24382f", "the browser bar keeps its light colour");
});

test("with nothing stored the app follows a dark phone", () => {
  const t = loadTheme({ systemDark: true });
  assert.equal(t.root.dataset.theme, "dark");
  assert.equal(t.root.style.colorScheme, "dark");
  assert.notEqual(t.meta.content, "#24382f", "the browser bar is darkened too");
});

test("a stored Dark or Light choice beats the phone's setting", () => {
  assert.equal(loadTheme({ stored: "dark", systemDark: false }).root.dataset.theme, "dark");
  assert.equal(loadTheme({ stored: "light", systemDark: true }).root.dataset.theme, "light");
});

test("a stored value that is not a choice counts as Auto", () => {
  const t = loadTheme({ stored: "purple", systemDark: true });
  assert.equal(t.api.choice(), "auto");
  assert.equal(t.root.dataset.theme, "dark");
});

test("storage that is blocked still gives a working theme", () => {
  const t = loadTheme({ brokenStorage: true, systemDark: true });
  assert.equal(t.root.dataset.theme, "dark");
  assert.doesNotThrow(() => t.api.set("light"));
  assert.equal(t.api.resolved(), "light", "the choice applies for this visit even though it cannot be saved");
});

test("choosing a theme applies it, remembers it, and tells listeners once", () => {
  const t = loadTheme({ systemDark: false });
  const told = [];
  t.api.onChange((resolved) => told.push(resolved));
  t.api.set("dark");
  assert.equal(t.root.dataset.theme, "dark");
  assert.equal(t.storage.get("ff-theme"), "dark");
  assert.deepEqual(told, ["dark"]);
  t.api.set("dark");
  assert.deepEqual(told, ["dark"], "choosing what is already shown tells nobody");
});

test("Auto follows the phone as it switches, but a fixed choice does not", () => {
  const t = loadTheme({ systemDark: false });
  const told = [];
  t.api.onChange((resolved) => told.push(resolved));
  t.setSystemDark(true);
  assert.equal(t.root.dataset.theme, "dark");
  t.api.set("light");
  t.setSystemDark(false);
  t.setSystemDark(true);
  assert.equal(t.root.dataset.theme, "light");
  t.api.set("auto");
  assert.equal(t.root.dataset.theme, "dark", "back on Auto, the phone's current setting wins");
  assert.deepEqual(told, ["dark", "light", "dark"]);
});
