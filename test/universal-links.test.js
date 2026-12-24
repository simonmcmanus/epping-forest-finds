"use strict";
// iOS universal links (spec/spec-native.md): which website addresses open the installed app, as Apple reads
// /.well-known/apple-app-site-association, and that the app claims that domain under the same id.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const ORIGIN = "https://www.eppingforestfinds.uk";
const association = () => JSON.parse(read(".well-known/apple-app-site-association"));

// Apple's "components" semantics: a pattern must match the whole part, "*" is any run of characters and "?" any
// one; a part a component does not name is unconstrained; the first matching component decides, and one marked
// "exclude" decides "no".
function matches(pattern, value) {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${source}$`).test(value);
}
function opensApp(href) {
  const url = new URL(href, ORIGIN);
  for (const detail of association().applinks.details) {
    for (const component of detail.components) {
      const parts = [["/", url.pathname], ["#", url.hash.slice(1)]];
      assert.ok(!("?" in component), "query matching is not modelled here");
      if (parts.every(([key, value]) => !(key in component) || matches(component[key], value))) return !component.exclude;
    }
  }
  return false;
}

// The router's own URL builders, so the addresses below are the ones people actually share.
const router = vm.createContext({ URLSearchParams });
vm.runInContext(read("js/router-rules.js"), router);
const selectionParams = () => {
  const literal = /^const SELECTION_ROUTES = (\[[\s\S]*?^\]);/m.exec(read("js/app.js"))[1];
  return vm.runInNewContext(literal).map((route) => route.param);
};

test("a shared link to a selected tree, place or other map item opens the app", () => {
  const params = selectionParams();
  assert.ok(params.includes("tree") && params.includes("place"));
  for (const param of [...params, "walk"]) {
    const fragment = router.routeParam(param, "r17338 & co");
    for (const href of [`/nearby#${fragment}`, `/nearby/#${fragment}`, `/nearby?show=pubs#${fragment}`]) {
      assert.equal(opensApp(href), true, href);
    }
  }
});

test("a shared place page, plaque page or walk link opens the app", () => {
  const [slug] = Object.values(JSON.parse(read("data/business-slugs.json")));
  const walk = router.walkPagePathFor(JSON.parse(read("data/walks.json")).walks[0].id);
  for (const href of [`/find/${slug}/`, "/find/events-cafe/", "/plaques/john-clare/", walk, `${walk}/`, `${walk}#stop-2`]) {
    assert.equal(opensApp(href), true, href);
  }
});

test("a trail sign's link opens the app", () => {
  assert.equal(opensApp("/sign/x"), true);
  for (const href of ["/sign", "/sign/"]) assert.equal(opensApp(href), false, href);
});

test("lists, sign-in, beta and API addresses stay in the browser", () => {
  for (const href of [
    "/", "/app", "/nearby", "/nearby/", "/nearby/search", "/nearby/plaques/", "/nearby#near=51.6,0.05", "/nearby#report=x",
    "/nearby#tree=", "/find", "/find/", "/find/events", "/find/events/", "/plaques", "/plaques/", "/walks", "/walks/",
    "/places/", "/settings", "/feedback", "/community", "/beta", "/beta/x", "/beta/x#tree=r1",
    "/api/auth/callback", "/api/auth/callback#tree=r1", "/terms.html",
  ]) {
    assert.equal(opensApp(href), false, href);
  }
});

test("an old /find/ address that the website redirects opens the website, not the app", () => {
  const renamed = [...read("netlify.toml").matchAll(/^\s*from = "(\/find\/[^"]+)"/gm)].map((m) => m[1]);
  assert.ok(renamed.length > 0);
  assert.deepEqual(renamed.filter((from) => opensApp(from)), []);
});

test("the association names the iOS app, and the app claims the website's domain", () => {
  const project = read("native/ios/App/App.xcodeproj/project.pbxproj");
  // The Watch app and the extensions have their own ids under the phone app's; links open the phone app only.
  const bundleIds = new Set([...project.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].map((m) => m[1]).filter((id) => !/\.(watchkitapp|widgets|notification|Clip)$/.test(id)));
  assert.equal(bundleIds.size, 1);
  const [bundleId] = bundleIds;
  assert.deepEqual(association().applinks.details.flatMap((d) => d.appIDs), [`CD4APQ3QUT.${bundleId}`]);

  // Debug and Release of the app both sign with the entitlements.
  const signed = [...project.matchAll(/buildSettings = \{([^}]*?PRODUCT_BUNDLE_IDENTIFIER[^}]*?)\};/g)].filter((m) => !/uk\.eppingforestfinds\.app\.(watchkitapp|widgets|notification|Clip)\b/.test(m[1])).map(
    (m) => /CODE_SIGN_ENTITLEMENTS = ([^;]+);/.exec(m[1])?.[1],
  );
  assert.deepEqual(signed, ["App/App.entitlements", "App/App.entitlements"]);
  const entitlements = read("native/ios/App/App/App.entitlements");
  const domains = /<key>com\.apple\.developer\.associated-domains<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(entitlements)[1];
  assert.deepEqual([...domains.matchAll(/<string>([^<]+)<\/string>/g)].map((m) => m[1]), [`applinks:${new URL(ORIGIN).host}`, `appclips:${new URL(ORIGIN).host}`]);
});

test("Netlify serves the association as JSON", () => {
  const block = read("netlify.toml")
    .split(/^\[\[/m)
    .find((part) => /^headers\]\]\s*for = "\/\.well-known\/apple-app-site-association"/.test(part));
  assert.match(block || "", /Content-Type = "application\/json"/);
});
