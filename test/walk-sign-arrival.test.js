"use strict";
// A trail sign's QR code (/sign/<id>, redirected to /walks/<id>?from=sign): which addresses count as arriving from a sign, and what the welcome
// card says. The browser journey is test/e2e/129-walk-sign-arrival.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load() {
  const context = vm.createContext({
    URLSearchParams,
    document: { createElement: () => ({ setAttribute() {}, innerHTML: "" }) },
  });
  for (const file of ["js/shared.js", "js/ui.js", "js/router-rules.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
  }
  return context;
}

test("only a walk address carrying from=sign counts as arriving from a trail sign", () => {
  const app = load();
  assert.equal(app.signArrivalWalkId("/walks/save-the-forest", "?from=sign"), "save-the-forest");
  assert.equal(app.signArrivalWalkId("/walks/save-the-forest/", "?utm=x&from=sign"), "save-the-forest");
  for (const [pathname, search] of [
    ["/walks/save-the-forest", ""],
    ["/walks/save-the-forest", "?from=share"],
    ["/walks", "?from=sign"],
    ["/nearby", "?from=sign"],
  ]) assert.equal(app.signArrivalWalkId(pathname, search), null, `${pathname}${search}`);
});

test("the sign welcome says where the walker is, names the start and has a close button", () => {
  const card = load().signWelcomeBannerEl("King's Oak <hut>");
  assert.match(card.innerHTML, /<strong>You're at the start<\/strong>/);
  assert.match(card.innerHTML, /<span>King(&#0?39;|')s Oak &lt;hut&gt;\. Follow the line to the first stop\.<\/span>/);
  assert.match(card.innerHTML, /aria-label="Close"/);
});

test("a walk's address still opens on a browser without Object.hasOwn (iOS 15.0 to 15.3)", () => {
  const vm = require("node:vm");
  const fs = require("node:fs");
  const path = require("node:path");
  const context = vm.createContext({ URLSearchParams });
  vm.runInContext("delete Object.hasOwn;", context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/router-rules.js"), "utf8"), context);
  assert.equal(vm.runInContext('walkIdFromPath("/walks/boudica")', context), "boudica");
  assert.equal(vm.runInContext('walkIdFromPath("/walks/pollard-trees-trail")', context), "veteran-tree-walk");
});
