"use strict";
// The iOS App Clip a trail sign opens (spec/spec-native.md "App Clip"), as far as it can be checked without Xcode:
// the files Apple and Netlify read, the Xcode project pointing at real files, and the script that opens the page's
// beta gate. The Swift itself is not compiled or tested here.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const IOS = path.join(ROOT, "native", "ios", "App");
const read = (...parts) => fs.readFileSync(path.join(...parts), "utf8");
const project = read(IOS, "App.xcodeproj", "project.pbxproj");
const APP_ID = "uk.eppingforestfinds.app";

// A plist's strings listed under one key, or ["true"] / ["false"].
function plistValues(file, key) {
  const after = read(IOS, file).split(`<key>${key}</key>`)[1];
  assert.ok(after, `${file} has ${key}`);
  const value = /^\s*(<array>[\s\S]*?<\/array>|<string>[^<]*<\/string>|<true\/>|<false\/>)/.exec(after)[1];
  if (/^<(true|false)\/>$/.test(value)) return [value.slice(1, -2)];
  return [...value.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]);
}

test("the site tells Apple the App Clip may open its links, as JSON", () => {
  const association = JSON.parse(read(ROOT, ".well-known", "apple-app-site-association"));
  assert.deepEqual(association.appclips.apps, [`CD4APQ3QUT.${APP_ID}.Clip`]);
  const headers = read(ROOT, "netlify.toml").split("[[headers]]").find((block) => block.includes('for = "/.well-known/apple-app-site-association"'));
  assert.match(headers, /Content-Type = "application\/json"/);
});

test("the app and the App Clip name each other, and the Clip claims the sign's domain", () => {
  assert.deepEqual(plistValues("Clip/Clip.entitlements", "com.apple.developer.parent-application-identifiers"), [`$(AppIdentifierPrefix)${APP_ID}`]);
  assert.deepEqual(plistValues("Clip/Clip.entitlements", "com.apple.developer.on-demand-install-capable"), ["true"]);
  assert.deepEqual(plistValues("App/App.entitlements", "com.apple.developer.associated-appclip-app-identifiers"), [`$(AppIdentifierPrefix)${APP_ID}.Clip`]);
  assert.ok(plistValues("Clip/Clip.entitlements", "com.apple.developer.associated-domains").includes("appclips:www.eppingforestfinds.uk"));
});

// With the app installed a sign's address opens the app, not the Clip, so the app claims it (js/native.js opens the walk).
test("the installed app claims the sign's address, never the whole site", () => {
  const association = JSON.parse(read(ROOT, ".well-known", "apple-app-site-association"));
  const claimed = association.applinks.details.flatMap((detail) => detail.components.map((component) => component["/"]));
  assert.deepEqual(claimed.filter((path) => path.startsWith("/sign") || path === "*" || path === "/*"), ["/sign/?*"]);
});

test("the Clip asks for when-in-use location only and registers no URL scheme", () => {
  assert.equal(plistValues("Clip/Info.plist", "NSLocationWhenInUseUsageDescription").length, 1);
  const info = read(IOS, "Clip", "Info.plist");
  assert.doesNotMatch(info, /CFBundleURLTypes|NSLocationAlways|NSMotionUsageDescription|UIBackgroundModes/);
});

test("every file the Xcode project lists for the Clip exists, and every Swift file is compiled", () => {
  const group = /\/\* Clip \*\/ = \{\s*isa = PBXGroup;\s*children = \(([\s\S]*?)\);/.exec(project)[1];
  const listed = [...group.matchAll(/\/\* (.+?) \*\//g)].map((m) => m[1]);
  assert.ok(listed.length > 0);
  for (const name of listed) assert.ok(fs.existsSync(path.join(IOS, "Clip", name)), name);
  const onDisk = fs.readdirSync(path.join(IOS, "Clip"));
  assert.deepEqual(onDisk.filter((name) => !listed.includes(name)), []);
  for (const name of onDisk.filter((file) => file.endsWith(".swift"))) assert.ok(project.includes(`/* ${name} in Sources */,`), `${name} is compiled`);
  for (const name of ["beta-gate.js", "Assets.xcassets"]) assert.ok(project.includes(`/* ${name} in Resources */,`), `${name} is bundled`);
  assert.ok(fs.existsSync(path.join(IOS, "App", "App.entitlements")));
  const icon = JSON.parse(read(IOS, "Clip", "Assets.xcassets", "AppIcon.appiconset", "Contents.json")).images[0].filename;
  assert.ok(fs.existsSync(path.join(IOS, "Clip", "Assets.xcassets", "AppIcon.appiconset", icon)));
});

test("the app target builds and embeds the Clip", () => {
  const appTarget = /\/\* App \*\/ = \{\s*isa = PBXNativeTarget;[\s\S]*?productType[^\n]*/.exec(project)[0];
  assert.match(appTarget, /\/\* Embed App Clips \*\//);
  assert.match(appTarget, /\/\* PBXTargetDependency \*\//);
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER = uk\.eppingforestfinds\.app\.Clip;/);
  assert.match(project, /dstPath = "\$\(CONTENTS_FOLDER_PATH\)\/AppClips";/);
});

test("the App Clip is built with the app's colours, not iOS blue: the website's accent, light and dark", () => {
  const css = read(ROOT, "css", "base.css");
  const [light, dark] = [...css.matchAll(/^\s*--accent: #([0-9a-f]{6});/gm)].map((m) => m[1]);
  const { colors } = JSON.parse(read(IOS, "Clip", "Assets.xcassets", "AccentColor.colorset", "Contents.json"));
  const hex = ({ color }) => ["red", "green", "blue"].map((c) => color.components[c].slice(2)).join("").toLowerCase();
  assert.equal(hex(colors.find((c) => !c.appearances)), light);
  assert.equal(hex(colors.find((c) => c.appearances?.some((a) => a.value === "dark"))), dark);
  assert.equal([...project.matchAll(/ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME = AccentColor;/g)].length, 2);
  // The primary button's gold and black come from the widgets' Theme.swift.
  const id = /C11F000000040000C11F0000 \/\* Clip \*\/ = \{[\s\S]*?buildPhases = \(\s*([0-9A-F]{24}) \/\* Sources/.exec(project)[1];
  const sources = new RegExp(`${id} /\\* Sources \\*/ = \\{[\\s\\S]*?files = \\(([\\s\\S]*?)\\);`).exec(project)[1];
  assert.match(sources, /Theme\.swift in Sources/);
});

// The script runs in the Clip's web view before the page, once Swift has confirmed membership.
function runGate(href = "https://www.eppingforestfinds.uk/walks/x?from=sign") {
  const stored = new Map();
  const requests = [];
  const window = { location: new URL(href), fetch: (input) => { requests.push(String(input)); return Promise.resolve("network"); } };
  vm.runInNewContext(read(IOS, "Clip", "beta-gate.js"), {
    window, URL, Response, localStorage: { setItem: (key, value) => stored.set(key, value) },
  });
  return { window, stored, requests };
}

test("in the Clip's web view the page's beta check answers member and never reaches the network", async () => {
  const { window, stored, requests } = runGate();
  const saved = JSON.parse(stored.get("ff-features-v1"));
  assert.equal(saved.community, true);
  assert.equal(saved.v, 2);
  const response = await window.fetch("/api/features", { cache: "no-store" });
  assert.deepEqual(await response.json(), { community: true });
  assert.deepEqual(requests, []);
});

test("the Clip's gate script leaves every other request alone", async () => {
  const { window, requests } = runGate();
  for (const url of ["/api/cows", "/data/walks.json", "https://other.example/api/features"]) assert.equal(await window.fetch(url), "network");
  assert.equal(requests.length, 3);
});
