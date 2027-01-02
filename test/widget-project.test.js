"use strict";
// The iPhone widget extension's project wiring (spec/spec-native.md "iPhone widgets"). Nothing here can build for iOS, so
// these are cross-file invariants: what Xcode and iOS need to agree on for the widget to build, install and read the app's state.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const IOS = path.join(ROOT, "native", "ios", "App");
const read = (...parts) => fs.readFileSync(path.join(IOS, ...parts), "utf8");

// The old-style property list Xcode writes. A repeated key is an error: Xcode would silently keep one of the two objects.
function parsePbxproj(text) {
  const source = text.replace(/^\/\/.*\n/, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens = source.match(/"(?:\\.|[^"\\])*"|[{}()=;,]|[^\s{}()=;,"]+/g);
  let at = 0;
  const next = () => tokens[at++];
  const expect = (token) => assert.equal(next(), token, `pbxproj syntax near token ${at}`);
  const unquote = (token) => (token.startsWith('"') ? token.slice(1, -1).replace(/\\(.)/g, "$1") : token);
  const value = () => {
    const token = next();
    if (token === "{") {
      const out = {};
      while (tokens[at] !== "}") {
        const key = unquote(next());
        assert.ok(!Object.hasOwn(out, key), `duplicate key ${key}`);
        expect("=");
        out[key] = value();
        expect(";");
      }
      at += 1;
      return out;
    }
    if (token === "(") {
      const out = [];
      while (tokens[at] !== ")") {
        out.push(value());
        if (tokens[at] === ",") at += 1;
      }
      at += 1;
      return out;
    }
    return unquote(token);
  };
  const parsed = value();
  assert.equal(at, tokens.length, "pbxproj has trailing text");
  return parsed;
}

const project = parsePbxproj(read("App.xcodeproj", "project.pbxproj"));
const objects = project.objects;
const root = objects[project.rootObject];
const get = (id) => {
  assert.ok(objects[id], `missing object ${id}`);
  return objects[id];
};
const target = (name) => root.targets.map(get).find((t) => t.name === name);
const settings = (name) => get(target(name).buildConfigurationList).buildConfigurations.map((id) => get(id).buildSettings);

// Every file reference's path under native/ios/App, following the group tree.
const filePaths = new Map();
(function walk(id, dir) {
  const node = get(id);
  if (node.sourceTree === "BUILT_PRODUCTS_DIR") return;
  const here = node.sourceTree === "SOURCE_ROOT" ? node.path : path.posix.join(dir, node.path || "");
  if (node.isa === "PBXFileReference") filePaths.set(id, here);
  for (const child of node.children || []) walk(child, here);
})(root.mainGroup, "");

const phaseFiles = (name, isa) =>
  target(name).buildPhases.map(get).filter((phase) => phase.isa === isa).flatMap((phase) => phase.files)
    .map((id) => get(id).fileRef).filter(Boolean).map((ref) => filePaths.get(ref) || get(ref).path);

const swiftUnder = (dir) =>
  fs.readdirSync(path.join(IOS, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "public" || entry.name === "Generated" ? [] : swiftUnder(file);
    return entry.name.endsWith(".swift") ? [file] : [];
  });

test("every object the iOS project points at exists", () => {
  const idLike = /^(?:[0-9A-F]{24})$/;
  const visit = (value) => {
    if (typeof value === "string") {
      if (idLike.test(value)) get(value);
    } else if (value) Object.values(value).forEach(visit);
  };
  visit(objects);
});

test("every file the iOS project lists exists (generated ones aside)", () => {
  // Written by `npm run sync:www` and `cap sync`, all gitignored.
  const generated = new Set(["App/public", "App/capacitor.config.json", "App/config.xml", "EFFWidgets/Generated"]);
  for (const file of filePaths.values()) {
    if (!generated.has(file)) assert.ok(fs.existsSync(path.join(IOS, file)), `${file} is missing`);
  }
});

test("each target compiles its own folder's Swift files, and the extension and Watch no one else's but the app's shared ones", () => {
  const compiled = (name) => phaseFiles(name, "PBXSourcesBuildPhase").sort();
  assert.deepEqual(compiled("App"), swiftUnder("App").sort());
  // A type both sides need (a Live Activity's attributes, the Watch's nearby list) lives in App/ and is compiled into both.
  for (const name of ["EFFWidgets", "ForestWatch"]) {
    const shared = compiled(name).filter((file) => file.startsWith("App/"));
    assert.deepEqual(shared.filter((file) => !compiled("App").includes(file)), []);
    assert.deepEqual(compiled(name).filter((file) => !shared.includes(file)), swiftUnder(name).sort());
  }
  assert.ok(compiled("ForestWatch").includes("App/ForestWatchNearby.swift"));
});

test("the app and the extension both compile what the walk card shows on iPhone and Watch", () => {
  for (const name of ["App", "EFFWidgets"]) {
    const compiled = phaseFiles(name, "PBXSourcesBuildPhase");
    for (const file of ["App/ForestWalkActivityAttributes.swift", "App/ForestGlance.swift", "App/ForestVerifyTreeIntent.swift"]) assert.ok(compiled.includes(file), `${name} compiles ${file}`);
  }
});

test("the widget bundles its data folder whole, its font and its privacy manifest", () => {
  const resources = phaseFiles("EFFWidgets", "PBXResourcesBuildPhase");
  for (const file of ["EFFWidgets/Generated", "EFFWidgets/PrivacyInfo.xcprivacy", "EFFWidgets/Fonts/RobotoSlab-Bold.ttf"]) {
    assert.ok(resources.includes(file), `${file} is bundled`);
  }
  // A folder reference keeps trees/ and icons/ as folders inside the extension.
  const [folder] = [...filePaths].find(([, file]) => file === "EFFWidgets/Generated");
  assert.equal(get(folder).lastKnownFileType, "folder");
  assert.match(read("EFFWidgets", "Info.plist"), /<string>RobotoSlab-Bold\.ttf<\/string>/);
});

test("the app embeds the widget extension and builds it first", () => {
  const app = target("App");
  const extension = target("EFFWidgets");
  assert.equal(extension.productType, "com.apple.product-type.app-extension");
  const embed = app.buildPhases.map(get).find((phase) => phase.isa === "PBXCopyFilesBuildPhase" && phase.dstSubfolderSpec === "13");
  assert.deepEqual(embed.files.map((id) => get(id).fileRef), [extension.productReference, target("EFFNotification").productReference]);
  assert.deepEqual(app.dependencies.map((id) => get(get(id).target).name).sort(), ["Clip", "EFFNotification", "EFFWidgets", "ForestWatch"]);
});

test("the widget's identifiers and versions follow the app's", () => {
  const [appSettings] = settings("App");
  for (const extension of settings("EFFWidgets")) {
    assert.equal(extension.PRODUCT_BUNDLE_IDENTIFIER, `${appSettings.PRODUCT_BUNDLE_IDENTIFIER}.widgets`);
    assert.equal(extension.IPHONEOS_DEPLOYMENT_TARGET, "17.0");
    assert.equal(extension.MARKETING_VERSION, appSettings.MARKETING_VERSION);
    assert.equal(extension.CURRENT_PROJECT_VERSION, appSettings.CURRENT_PROJECT_VERSION);
    assert.equal(extension.SKIP_INSTALL, "YES");
  }
  for (const app of settings("App")) assert.equal(app.IPHONEOS_DEPLOYMENT_TARGET, "15.0");
  const info = read("EFFWidgets", "Info.plist");
  assert.match(info, /<string>\$\(MARKETING_VERSION\)<\/string>/);
  assert.match(info, /<string>\$\(CURRENT_PROJECT_VERSION\)<\/string>/);
  assert.match(info, /<string>com\.apple\.widgetkit-extension<\/string>/);
  assert.match(info, /<key>NSWidgetWantsLocation<\/key>\s*<true\/>/);
});

test("the Around you widget is offered, with the app and the widget signed into one App Group", () => {
  assert.match(read("EFFWidgets", "EFFWidgetBundle.swift"), /^\s*AroundYouWidget\(\)/m);
  const groups = ["App", "EFFWidgets"].map((name) => {
    const [file, ...others] = [...new Set(settings(name).map((s) => s.CODE_SIGN_ENTITLEMENTS))];
    assert.equal(others.length, 0);
    return [...read(file).matchAll(/<string>(group\.[^<]+)<\/string>/g)].map((m) => m[1]);
  });
  assert.deepEqual(groups[0], ["group.uk.eppingforestfinds.app"]);
  assert.deepEqual(groups[1], groups[0]);
});

// Apple can refuse to start a Live Activity whose images are larger than the space it is shown in.
test("the lock screen tree card draws small images, so iOS will start it", () => {
  for (const [name, pixels] of [["Tree", 132], ["Walker", 48], ["Coin", 64]]) {
    const dir = path.join(IOS, "EFFWidgets", "Assets.xcassets", `${name}.imageset`);
    const [image] = JSON.parse(fs.readFileSync(path.join(dir, "Contents.json"), "utf8")).images;
    assert.equal(image.scale, "3x", name);
    const png = fs.readFileSync(path.join(dir, image.filename));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [pixels, pixels], name);
  }
});

// The expanded tree alert (spec/spec-native.md "Tree alerts") is its own extension. iOS only shows it for the category
// its Info.plist names, so that has to be the one the plugin puts on the beside alert.
test("pressing and holding the beside alert opens the app's own view, and the walk alert keeps the system's", () => {
  const extension = target("EFFNotification");
  assert.ok(extension, "the notification content extension target exists");
  assert.equal(extension.productType, "com.apple.product-type.app-extension");

  const info = read("EFFNotification", "Info.plist");
  const plugin = read("App", "ForestAlertsPlugin.swift");
  const [, beside] = /besideCategory = "([^"]+)"/.exec(plugin);
  assert.match(info, new RegExp(`<key>UNNotificationExtensionCategory</key>\\s*<string>${beside.replace(/\./g, "\\.")}</string>`));
  assert.equal([...plugin.matchAll(/content\.categoryIdentifier =/g)].length, 1, "only one stage has a category");
  assert.match(info, /<string>com\.apple\.usernotifications\.content-extension<\/string>/);
  for (const key of ["UNNotificationExtensionDefaultContentHidden", "UNNotificationExtensionUserInteractionEnabled"]) {
    assert.match(info, new RegExp(`<key>${key}</key>\\s*<true/>`));
  }
});

test("the expanded tree alert is built with the widget's colours, font and the app's coin, and versioned like the app", () => {
  assert.deepEqual(phaseFiles("EFFNotification", "PBXSourcesBuildPhase").sort(),
    [...swiftUnder("EFFNotification"), "EFFWidgets/Theme.swift"].sort());
  assert.deepEqual(phaseFiles("EFFNotification", "PBXResourcesBuildPhase").sort(),
    ["../../../data/icons/coin/coin-front-128.png", "EFFWidgets/Fonts/RobotoSlab-Bold.ttf"]);
  const info = read("EFFNotification", "Info.plist");
  assert.match(info, /<string>RobotoSlab-Bold\.ttf<\/string>/);
  assert.match(info, /<string>\$\(MARKETING_VERSION\)<\/string>/);
  assert.match(info, /<string>\$\(CURRENT_PROJECT_VERSION\)<\/string>/);

  const [appSettings] = settings("App");
  for (const extension of settings("EFFNotification")) {
    assert.equal(extension.PRODUCT_BUNDLE_IDENTIFIER, `${appSettings.PRODUCT_BUNDLE_IDENTIFIER}.notification`);
    assert.equal(extension.IPHONEOS_DEPLOYMENT_TARGET, settings("EFFWidgets")[0].IPHONEOS_DEPLOYMENT_TARGET);
    assert.equal(extension.MARKETING_VERSION, appSettings.MARKETING_VERSION);
    assert.equal(extension.CURRENT_PROJECT_VERSION, appSettings.CURRENT_PROJECT_VERSION);
    assert.equal(extension.CODE_SIGN_STYLE, "Automatic");
    assert.equal(extension.CODE_SIGN_ENTITLEMENTS, undefined);
    assert.equal(extension.SKIP_INSTALL, "YES");
  }
});

// What iOS shows when it first asks for location. Both wordings say the lock screen card and the widget may use it.
test("both location prompts say location is used for what is near you on the lock screen", () => {
  const info = read("App", "Info.plist");
  for (const key of ["NSLocationWhenInUseUsageDescription", "NSLocationAlwaysAndWhenInUseUsageDescription"]) {
    const [, text] = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`).exec(info);
    assert.match(text, /near you on your lock screen/, key);
  }
});

// The widget reads a position while the app is closed, so the prompts have to say so.
test("both location prompts say the widget uses location to show what is near you", () => {
  const info = read("App", "Info.plist");
  for (const key of ["NSLocationWhenInUseUsageDescription", "NSLocationAlwaysAndWhenInUseUsageDescription"]) {
    const [, text] = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`).exec(info);
    assert.match(text, /If you add the widget, .*location.*near you.*app is closed/, key);
  }
});

// These are source-wiring checks, not a substitute for a native WidgetKit layout/device test.
test("home-screen widget separates rank artwork, balance, location and filters", () => {
  const views = read("EFFWidgets", "AroundYouView.swift");
  const components = read("EFFWidgets", "Components.swift");
  const section = (source, name, next) => source.slice(source.indexOf(`struct ${name}:`), source.indexOf(`struct ${next}:`));
  const small = section(views, "SmallView", "LockScreenView");
  const medium = section(views, "MediumView", "SmallView");
  const large = section(views, "LargeView", "MediumView");
  const level = section(components, "WalletLevel", "WalletCount");
  const footer = section(components, "WidgetFooter", "NearbyListHeading");
  assert.match(views, /\.widgetURL\(link\(model\.url\)\)/, "the default tap remains the place or journey");
  assert.match(small, /if signedIn/);
  assert.match(small, /Picture\(path: hero\.icon\)/);
  assert.match(small, /Text\(hero\.title\)/);
  assert.doesNotMatch(small, /VisitStamp\(/);
  assert.match(small, /Link\(destination: link\(AroundYou\.url\("\/community"\)\)\)/);
  assert.match(medium, /NearbyListHeading\(title: "Nearby", filterHeight: 28\)/);
  assert.match(medium, /HeaderView\(header: medium\.header, compact: true\)/);
  assert.match(medium, /header\(filters: rows == 0 \|\| medium\.rows\.isEmpty\)[\s\S]*?NearbyListHeading[\s\S]*?LineRows/);
  assert.doesNotMatch(medium, /withLevel/);
  assert.match(small, /VStack\(spacing: 1\) \{\s*Text\("\\\(wallet\.coins\)"\)[\s\S]*?Picture\(path: "icons\/coin\.png"\)\s*\.frame\(width: 14, height: 14\)\s*\.accessibilityHidden\(true\)/);
  for (const view of [medium, large]) {
    assert.match(view, /WalletLevel\(/);
    assert.match(view, /WidgetFooter\(updated:/);
    assert.doesNotMatch(view, /WalletCount\(/);
  }
  assert.doesNotMatch(level, /wallet\.coins/);
  assert.match(footer, /UpdatedLine\(text: updated\)/);
  assert.match(footer, /if let wallet = wallet \{ WalletCount\(wallet: wallet\) \}/);
});

test("the compact wallet count sits in the top corner and the larger headers need no arrow", () => {
  const views = read("EFFWidgets", "AroundYouView.swift");
  const components = read("EFFWidgets", "Components.swift");
  const section = (source, name, next) => source.slice(source.indexOf(`struct ${name}:`), source.indexOf(`struct ${next}:`));
  const small = section(views, "SmallView", "LockScreenView");
  const header = section(components, "HeaderView", "RowView");
  const row = section(components, "RowView", "LineRow");
  assert.match(small, /if signedIn \{[\s\S]*?artwork\s*\.overlay\(alignment: \.topTrailing\) \{\s*if let wallet = wallet \{/);
  assert.doesNotMatch(small, /\.overlay\(alignment: \.bottomTrailing\)/);
  assert.match(small, /Picture\(path: hero\.icon\)\s*\.frame\(maxWidth: \.infinity, maxHeight: \.infinity\)/);
  assert.match(small, /\} else \{\s*artwork\s*\}/, "signed-out readers have artwork only");
  for (const [name, next] of [["LargeView", "MediumView"], ["MediumView", "SmallView"]]) {
    assert.match(section(views, name, next), /HeaderView\(/, `${name} uses the shared header`);
  }
  assert.doesNotMatch(header, /Chevron\(|header\.chevron/);
  assert.match(header, /Link\(destination: link\(header\.url\)\)/);
  assert.match(header, /if let stamp = header\.stamp \{\s*VisitStamp\(/);
  assert.match(header, /\.contentShape\(Rectangle\(\)\)\s*\.accessibilityElement\(children: \.combine\)/);
  assert.match(row, /Chevron\(/, "row arrows are unaffected");
});

test("small widget shimmer is a masked, accessible timeline animation, not a timer or a separate tap", () => {
  const views = read("EFFWidgets", "AroundYouView.swift");
  const provider = read("EFFWidgets", "AroundYouProvider.swift");
  const store = read("EFFWidgets", "SharedStore.swift");
  const small = views.slice(views.indexOf("struct SmallView:"), views.indexOf("struct LockScreenView:"));
  assert.match(views, /case \.systemSmall: SmallView\([^\n]*coinSweep: entry\.coinSweep\)/);
  assert.match(small, /if signedIn, wallet != nil, let sweep = coinSweep, !reduceMotion, !luminanceReduced, renderingMode == \.fullColor/);
  assert.match(small, /CoinShimmer\(path: hero\.icon, sweep: sweep\)\s*\.id\(sweep\.identity\)\s*\.transition\(\.identity\)\s*\.accessibilityHidden\(true\)\s*\.allowsHitTesting\(false\)/);
  assert.match(small, /\.offset\(x: sweep\.right \? travel : -travel\)[\s\S]*?\.mask \{ Picture\(path: path\)[\s\S]*?\.animation\(\.easeInOut\(duration: 1\.1\), value: sweep\.right\)/);
  assert.match(small, /Link\(destination: link\(AroundYou\.url\("\/community"\)\)\)/);
  assert.doesNotMatch(small, /Timer\(|TimelineView\(|repeatForever|onAppear|onTapGesture|Task\.sleep/);
  assert.match(provider, /entries\(configuration, shimmer: context\.family == \.systemSmall && !context\.isPreview\)/);
  assert.match(provider, /snapshot\([\s\S]*?return await entries\(configuration\)/);
  assert.match(provider, /dates\.sorted\(\)\.map[\s\S]*?coinSweep: coinSweep/);
  assert.match(store, /shimmerLock\.lock\(\)\s*defer \{ shimmerLock\.unlock\(\) \}[\s\S]*?WalletShimmerState\.update/);
  assert.doesNotMatch(store, /reloadTimelines|reloadAllTimelines/);
  assert.doesNotMatch(provider, /reloadTimelines|reloadAllTimelines/);
});
