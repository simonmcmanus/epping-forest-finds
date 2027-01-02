"use strict";
// The iPhone "Around you" widget's logic (native/ios/App/EFFWidgets/Core): what each state shows. Compiled with swiftc and
// run through native/test-widget/main.swift. Set SWIFTC to a compiler that is not on PATH.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const CORE = path.join(ROOT, "native", "ios", "App", "EFFWidgets", "Core");
const DRIVER = path.join(ROOT, "native", "test-widget");
const FIXTURES = path.join(DRIVER, "fixtures");
const SWIFTC = process.env.SWIFTC || "swiftc";
const missing = !process.env.SWIFTC && spawnSync(SWIFTC, ["--version"]).error;
// CI (GitHub's Ubuntu runners ship Swift) must run these: there a missing compiler fails instead of skipping.
const skip = missing && !process.env.CI ? "no Swift compiler: set SWIFTC or put swiftc on PATH" : false;

const data = JSON.parse(fs.readFileSync(path.join(FIXTURES, "widget-data.json"), "utf8"));

const METRE = 1 / 111195;
const HALL = { lat: 51.645594, lon: 0.053484 };
const CAMP = { lat: 51.6592, lon: 0.0495 };
const north = (point, metres) => ({ lat: point.lat + metres * METRE, lon: point.lon });
const NOW = Date.UTC(2026, 11, 24, 10, 42); // Thursday 10:42 in London
const MINUTE = 60000;
const TUESDAY = Date.UTC(2026, 11, 22, 14, 0);

const visit = (count, lastAt = NOW - MINUTE) => ({ count, lastAt });
const member = (extra = {}) => ({ schema: 1, updatedAt: NOW, filters: ["trees", "pubs", "ponds_streams", "cafes"], walksMember: true, visits: {}, activeWalk: null, wallet: { coins: 12, level: "Woodward", levelCoin: "woodward" }, ...extra });
const fix = (point, extra = {}) => ({ ...point, accuracy: 5, timestamp: NOW, ...extra });

const cases = {};
const add = (name, point, extra = {}) => {
  cases[name] = { name, authorisation: "allowed", now: NOW, state: member(), fix: point && fix(point, extra.fix), ...extra, ...(point ? { fix: fix(point, extra.fix) } : { fix: null }) };
};
// A check-in shows only for a place in the app's filters: the hall is a plaque, the camp a historic site.
const usual = ["trees", "pubs", "ponds_streams", "cafes"];
const atHall = member({ filters: [...usual, "plaques"], visits: { "id:hall": visit(3) } });
const atCamp = member({ filters: [...usual, "historic"], visits: { "id:camp": visit(1) } });
add("checkedIn", HALL, { state: atHall });
add("inTown", north(HALL, 90));
add("atTree", CAMP, { state: atCamp });
add("forest", north(CAMP, 300));
add("onWalk", HALL, { state: member({ activeWalk: { id: "save-the-forest", reached: [0] } }) });
add("nothing", { lat: 51.668, lon: 0.03 }, { state: member({ filters: ["pubs", "cafes"] }) });
add("away", { lat: 51.655 - 8000 * METRE, lon: 0.05 }, { state: member({ visits: { "id:hall": visit(1, TUESDAY), "tree:r1": visit(1, TUESDAY - MINUTE) } }) });
add("far", { lat: 52.95, lon: -1.15 }, { state: member({ filters: ["trees", "pubs", "plaques"], visits: { "id:hall": visit(1, TUESDAY), "id:camp": visit(2, TUESDAY + MINUTE), "id:hobo": visit(1, TUESDAY - MINUTE) } }) });
add("off", null, { authorisation: "denied" });
add("notAsked", null, { authorisation: "notDetermined" });
add("noFix", null);
// Precise Location off: the phone's position is only good to a few kilometres.
add("approximate", null, { authorisation: "approximate" });
// The header and the lock screen follow the app's filters, as the rows do (Lopping Hall is filed under plaques).
add("headerFiltered", north(HALL, 90), { state: member({ filters: ["pubs"] }) });
add("checkInFiltered", HALL, { state: member({ filters: ["pubs"], visits: { "id:hall": visit(3) } }) });
add("oldFiltered", HALL, { state: member({ filters: ["pubs"], visits: { "id:hall": visit(3) } }), fix: { timestamp: NOW - 125 * MINUTE } });
add("old", HALL, { state: atHall, fix: { timestamp: NOW - 125 * MINUTE } });
add("noState", HALL, { state: null });
add("notMember", HALL, { state: member({ filters: [...usual, "plaques"], walksMember: false, visits: { "id:hall": visit(3) } }) });
add("notMemberAtTree", CAMP, { state: member({ walksMember: false }) });
add("memberWithoutWallet", HALL, { state: member({ wallet: null, filters: [...usual, "plaques"] }) });
add("memberWithoutLevelArt", HALL, { state: member({ wallet: { coins: 12, level: "Woodward", levelCoin: null }, filters: [...usual, "plaques"] }) });
add("offNotMember", null, { authorisation: "denied", state: null });

// Thresholds, one case each side.
add("tree10", north(CAMP, -9.5));
add("tree11", north(CAMP, -10.8));
add("verifyFix5", CAMP, { fix: { timestamp: NOW - 5 * MINUTE } });
add("verifyFix6", CAMP, { fix: { timestamp: NOW - 6 * MINUTE } });
add("accuracy25", CAMP, { fix: { accuracy: 25 }, state: atCamp });
add("accuracy26", CAMP, { fix: { accuracy: 26 }, state: atCamp });
add("leave29", north(HALL, -29), { state: atHall });
add("leave31", north(HALL, -31), { state: atHall });
add("nearButNeverRecorded", HALL);
add("visitLongAgo", HALL, { state: member({ filters: [...usual, "plaques"], visits: { "id:hall": visit(3, NOW - 7 * 60 * MINUTE) } }) });
add("age30", HALL, { fix: { timestamp: NOW - 30 * MINUTE } });
add("age31", HALL, { fix: { timestamp: NOW - 31 * MINUTE } });
add("forest450", { lat: 51.655 - 450 * METRE, lon: 0.022 });
add("forest550", { lat: 51.655 - 550 * METRE, lon: 0.022 });
add("km49", { lat: 51.655 - 49000 * METRE, lon: 0.05 });
add("km51", { lat: 51.655 - 51000 * METRE, lon: 0.05 });
add("alreadyVerified", CAMP, { state: member({ verifiedTrees: ["tree:r2"] }) });
// The widget's only switches. Anything else it once offered (saved on an installed widget) no longer narrows or adds to the list.
const switches = (showWalks, showGettingHome) => ({ showWalks, showGettingHome });
add("appFiltersOnly", HALL, { state: member({ filters: ["pubs"] }), settings: { ...switches(false, false), showNearby: false, showStories: true, useAppFilters: false, filters: ["historic"] } });
add("treeKeepsItsRow", HALL, { state: member({ filters: ["trees", "pubs", "historic"] }) });
add("walkElsewhere", { lat: 51.655 - 8000 * METRE, lon: 0.05 }, { state: member({ activeWalk: { id: "save-the-forest", reached: [0] } }) });

// Tile loading, the town tally and the choice of station.
add("noFixTiles", null);
add("campTiles", CAMP);
// One tree within 5 km, 2 km off: the search has to widen to find it.
add("loneTree", { lat: 51.6773, lon: 0.0495 });
add("farTiles", { lat: 52.95, lon: -1.15 });
add("treeTown", { lat: 52.95, lon: -1.15 }, { state: member({ visits: { "tree:r77": visit(1, TUESDAY) } }) });
add("treeVisitedSince", { lat: 51.655 - 8000 * METRE, lon: 0.05 }, { state: member({ visits: { "id:hall": visit(1, TUESDAY), "tree:r999": visit(1, TUESDAY + MINUTE) } }) });

// A walk in progress goes stale after a day.
const HOUR = 60 * MINUTE;
const walking = (startedAt) => member({ activeWalk: { id: "save-the-forest", reached: [0], startedAt } });
add("walk23h", HALL, { state: walking(NOW - 23 * HOUR) });
add("walk25h", HALL, { state: walking(NOW - 25 * HOUR) });
add("nothingButPonds", HALL, { state: member({ filters: ["ponds_streams"] }) });
add("nothingAtAll", HALL, { state: member({ filters: ["shops"] }) });
// "Nothing within 500 m" is only said of what the widget knows about.
const STATION = { lat: 51.6412266, lon: 0.0553234 };
const EMPTY = { lat: 51.668, lon: 0.03 };
add("besideStation", STATION, { state: member({ filters: ["underground"] }) });
add("besideStationNoGettingHome", STATION, { state: member({ filters: ["underground"] }), settings: switches(false, false) });
// A trains-only filter: the station is about 1.2 km off, or past the 5 km a station is looked for.
const trains = (extra = {}) => member({ filters: ["underground"], ...extra });
add("trainsOnly", north(HALL, 700), { state: trains() });
add("trainsOnlyNoGettingHome", north(HALL, 700), { settings: switches(true, false), state: trains() });
add("trainsOutOfReach", { lat: 51.69, lon: 0.03 }, { state: trains() });
add("noFilters", north(HALL, 90), { state: member({ filters: [] }) });
add("walksSwitchedOff", north(HALL, 700), { settings: switches(false, true), state: trains() });
add("stationFurther", EMPTY, { state: member({ filters: ["underground"] }) });
add("liveOnly", EMPTY, { state: member({ filters: ["cows", "events"] }) });
add("liveAndPubs", EMPTY, { state: member({ filters: ["cows", "pubs"] }) });
add("liveAndMany", EMPTY, { state: member({ filters: ["cows", "events", "pubs", "cafes", "shops", "bus"] }) });

// The place being navigated to in the app (js/widget-state.js "destination").
const picked = (extra = {}) => ({ name: "Loughton Camp", lat: CAMP.lat, lon: CAMP.lon, icon: "historic", path: "/nearby#place=id:camp", at: NOW - 10 * MINUTE, ...extra });
const everything = ["trees", "pubs", "plaques", "historic", "ponds_streams", "cafes"];
const heading = (extra = {}, state = {}) => member({ filters: everything, destination: picked(extra), ...state });
add("sixRows", north(HALL, -15), { state: member({ filters: everything }) });
add("sixRowsFromFilters", north(HALL, -15), { state: member({ filters: everything }), settings: switches(true, false) });
add("heading", HALL, { state: heading() });
add("headingOnWalk", HALL, { state: heading({}, { activeWalk: { id: "save-the-forest", reached: [0] } }) });
add("headingAway", { lat: 51.655 - 8000 * METRE, lon: 0.05 }, { state: heading() });
add("headingArrived", CAMP, { state: heading() });
add("headingAlmost3h", HALL, { state: heading({ at: NOW - 3 * 60 * MINUTE + 1 }) });
add("headingExpired", HALL, { state: heading({ at: NOW - 3 * 60 * MINUTE }) });
add("headingOldFix", HALL, { fix: { timestamp: NOW - 40 * MINUTE }, state: heading() });
add("headingAncientFix", HALL, { fix: { timestamp: NOW - 3 * 60 * MINUTE }, state: heading() });
add("headingNoFix", null, { state: heading() });
add("headingArrivedRough", CAMP, { fix: { accuracy: 26 }, state: heading() });

// What the widget may read of the reader's position, and what it is measuring from.
const withPlaques = () => member({ filters: [...usual, "plaques"] });
add("hallRough", north(HALL, 3), { fix: { accuracy: 60 }, state: withPlaques() });
add("hallPrecise", north(HALL, 3), { state: withPlaques() });
add("hallOutside", north(HALL, -11), { state: member({ filters: ["plaques"] }) });
add("hallStale", HALL, { state: atHall, fix: { timestamp: NOW - 6 * MINUTE } });
add("hallStaleUnvisited", HALL, { state: withPlaques(), fix: { timestamp: NOW - 6 * MINUTE } });
add("hallFiltered", HALL, { state: member({ filters: ["pubs"] }) });
add("oldYesterday", HALL, { state: atHall, fix: { timestamp: NOW - 20 * 60 * MINUTE } });
add("farNoStories", { lat: 52.95, lon: -1.15 }, { state: member({ filters: ["pubs"] }) });

// Folders of their own, written before the driver runs.
const variants = {};
const variant = (name, point, change, extra = {}) => {
  add(name, point, extra);
  variants[name] = change;
};
// A nearer plaque takes the list's row, which leaves the hall to be named in the header.
variant("secondPlaque", north(HALL, 90), (d) => d.items.push({ key: "id:plaque2", kind: "place", name: "Old Forge", lat: north(HALL, 75).lat, lon: HALL.lon,
  filter: "plaques", icon: "icons/blue-plaques.png", path: "/nearby#place=id:plaque2" }), { state: member({ filters: [...usual, "plaques"] }) });
const SOUTH = { lat: 51.655 - 8000 * METRE, lon: 0.05 };
const rail = { key: "id:rail", kind: "place", name: "Roding Valley", lat: 51.64, lon: 0.0534, filter: "national_rail", icon: "icons/national-rail.png", path: "/nearby#place=id:rail", station: true };
variant("centralPreferred", SOUTH, (d) => d.items.push(rail));
variant("noCentralWalk", SOUTH, (d) => {
  d.items.find((i) => i.key === "id:station").lat = 51.6;
  d.items.push(rail);
});
// The card for a walk whose coin trees this reader has partly, or wholly, verified already.
const paying = (d) => {
  d.walks[0].coins = 2;
  d.walks[0].checkpoints = ["tree:r60", "tree:r61"].map((key) => ({ key, name: "Holly", lat: HALL.lat, lon: HALL.lon }));
};
variant("walkOneVerified", HALL, paying, { state: member({ verifiedTrees: ["tree:r60"] }) });
variant("walkAllVerified", HALL, paying, { state: member({ verifiedTrees: ["tree:r60", "tree:r61"] }) });

// A place listed under one filter also matches others ("also"), as the app's own list does.
const also = (key, filters) => (d) => { d.items.find((i) => i.key === key).also = filters; };
const stories = (text) => (d) => { for (const item of d.items) if (item.story) item.story = text; };
const LONG_STORY = "A story that says a highwayman hid his horse in a cave by the pond and rode to York in a single night, though it is only a legend.";
variant("farLongStory", { lat: 52.95, lon: -1.15 }, stories(LONG_STORY), { state: withPlaques() });
variant("farShortStory", { lat: 52.95, lon: -1.15 }, stories("A short tale, and only a legend."), { state: withPlaques() });
variant("secondFilter", HALL, also("id:pump", ["churches"]), { state: member({ filters: ["churches"] }) });
variant("secondFilterBeyond", { lat: 51.668, lon: 0.03 }, also("id:kingsoak", ["churches"]), { state: member({ filters: ["churches"] }) });
variant("onePlaceTwoFilters", north(HALL, -15), also("id:hall", ["historic"]), { state: member({ filters: ["historic", "plaques"] }) });

const sweepWallet = (coins, animationRank, animationAccount = "account-a") => member({
  wallet: { coins, level: "Woodward", levelCoin: "woodward", animationRank, animationAccount },
});
const shimmerCases = [
  ["first", 0, sweepWallet(12, 1)],
  ["unchanged", 1, sweepWallet(12, 1)],
  ["earned", 2, sweepWallet(13, 1)],
  ["duplicate", 2, sweepWallet(13, 1)],
  ["rankUp", 3, sweepWallet(13, 2)],
  ["decrease", 4, sweepWallet(11, 1)],
  ["returnedToHigh", 5, sweepWallet(13, 2)],
  ["ordinary", 124, sweepWallet(13, 2)],
  ["quiet", 125, sweepWallet(13, 2)],
  ["quietDuplicate", 125, sweepWallet(13, 2)],
  ["unknown", 126, member({ wallet: null })],
  ["oldClient", 127, member()],
  ["knownAgain", 128, sweepWallet(13, 2)],
  ["anotherAccount", 130, sweepWallet(1000, 6, "account-b")],
  ["noBeta", 131, member({ walksMember: false })],
  ["newBaseline", 132, sweepWallet(1000, 6, "account-b")],
  ["clockBack", 0, sweepWallet(1000, 6, "account-b")],
  ["rewardAfterQuietGap", 300, sweepWallet(1001, 6, "account-b")],
  ["rewardAgain", 301, sweepWallet(1002, 6, "account-b")],
].map(([name, minutes, state]) => ({ name, state, now: NOW + minutes * MINUTE }));
let models;
let loaded;
let real;
let shimmers;
if (!skip) {
  test.before(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "widget-core-"));
    const driver = path.join(dir, "driver");
    const sources = fs.readdirSync(CORE).filter((file) => file.endsWith(".swift")).map((file) => path.join(CORE, file));
    execFileSync(SWIFTC, ["-swift-version", "5", "-o", driver, ...sources, path.join(DRIVER, "main.swift")], { stdio: ["ignore", "pipe", "pipe"] });
    for (const [name, change] of Object.entries(variants)) {
      const folder = path.join(dir, name);
      fs.cpSync(FIXTURES, folder, { recursive: true });
      const copy = structuredClone(data);
      for (const [cell, items] of Object.entries(change(copy) || {})) fs.writeFileSync(path.join(folder, "trees", `${cell}.json`), JSON.stringify({ items }));
      fs.writeFileSync(path.join(folder, "widget-data.json"), JSON.stringify(copy));
      cases[name].folder = folder;
    }
    // The data the app actually ships, built as sync:www builds it.
    const out = path.join(dir, "generated");
    require("../native/scripts/build-widget-data.js").build({ out });
    const built = JSON.parse(fs.readFileSync(path.join(out, "widget-data.json"), "utf8"));
    const hall = built.items.find((entry) => entry.name === "Blue Plaque: Lopping Hall");
    const tiles = built.treeCells.map((cell) => JSON.parse(fs.readFileSync(path.join(out, "trees", `${cell}.json`), "utf8")).items);
    const away = (tree) => Math.hypot(tree.lat - hall.lat, (tree.lon - hall.lon) * 0.62);
    real = { place: "Lopping Hall", path: hall.path, item: tiles.flat().reduce((best, tree) => (away(tree) < away(best) ? tree : best)).key };
    add("realData", { lat: hall.lat, lon: hall.lon }, { folder: out, state: member({ filters: [...usual, "plaques"], visits: { [hall.key]: visit(1) } }) });
    ({ models, trees: loaded, shimmers } = JSON.parse(execFileSync(driver, { input: JSON.stringify({ folder: FIXTURES, cases: Object.values(cases), shimmerCases }), maxBuffer: 16 * 1024 * 1024 })));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

const check = (name, body) => test(name, { skip }, () => body());
check("small coin shimmer advances only on new highs or a quiet natural refresh", () => {
  const phase = (name) => shimmers[name].sweep?.right;
  const identity = (name) => shimmers[name].sweep?.identity;
  for (const [name, right] of [["first", false], ["unchanged", false], ["earned", true], ["duplicate", true],
    ["rankUp", false], ["decrease", false], ["returnedToHigh", false], ["ordinary", false], ["quiet", true],
    ["quietDuplicate", true], ["knownAgain", true], ["anotherAccount", false], ["newBaseline", false],
    ["clockBack", false], ["rewardAfterQuietGap", true], ["rewardAgain", false]]) assert.equal(phase(name), right, name);
  assert.equal(shimmers.decrease.record.highestCoins, 13);
  assert.equal(shimmers.decrease.record.highestRank, 2);
  for (const name of ["unchanged", "earned", "duplicate", "rankUp", "decrease", "returnedToHigh", "ordinary", "quiet", "quietDuplicate", "knownAgain"]) {
    assert.equal(identity(name), identity("first"), name);
  }
  assert.equal(shimmers.unknown.sweep ?? null, null);
  assert.equal(shimmers.oldClient.sweep ?? null, null);
  assert.deepEqual(shimmers.unknown.record, shimmers.quietDuplicate.record);
  assert.deepEqual(shimmers.oldClient.record, shimmers.unknown.record);
  assert.notEqual(identity("anotherAccount"), identity("first"));
  assert.equal(shimmers.noBeta.record ?? null, null);
  assert.equal(shimmers.noBeta.sweep ?? null, null);
  assert.notEqual(identity("newBaseline"), identity("anotherAccount"));
  assert.equal(shimmers.clockBack.record.lastShimmerAt, shimmers.newBaseline.record.lastShimmerAt);
  assert.equal(shimmers.rewardAfterQuietGap.record.lastShimmerAt, NOW + 300 * MINUTE);
});
// The last of each: whether the row shows a coin. It never says how many.
const texts = (rows) => rows.map((row) => [row.title, row.detail, row.coin]);
const open = (p) => `eppingforestfinds://open${p}`;

check("a member's coins and level show in every state; signed out, nothing", () => {
  for (const [name, m] of Object.entries(models)) {
    if (name === "memberWithoutWallet" || !m.signedIn) assert.equal(m.wallet ?? null, null, name);
    else if (name === "memberWithoutLevelArt") assert.deepEqual(m.wallet, { coins: 12, level: "Woodward" }, name);
    else assert.deepEqual(m.wallet, { coins: 12, level: "Woodward", levelIcon: "icons/level-woodward.png" }, name);
  }
});

check("small: beta level coin is the main image; signed-out readers have the town badge", () => {
  assert.deepEqual(models.checkedIn.small.hero, { icon: "icons/level-woodward.png", title: "Lopping Hall", caption: "You're at" });
  assert.deepEqual(models.hallPrecise.small.hero, { icon: "icons/level-woodward.png", title: "Lopping Hall", caption: "You're at" });
  assert.deepEqual(models.inTown.small.hero, { icon: "icons/level-woodward.png", title: "Loughton" });
  assert.deepEqual(models.notMember.small.hero, { icon: "icons/town-loughton-badge.png", title: "Lopping Hall", caption: "You're at" });
  assert.equal(models.notMember.wallet ?? null, null);
  for (const name of ["memberWithoutWallet", "memberWithoutLevelArt"]) {
    assert.deepEqual(models[name].small.hero, { icon: "icons/coin.png", title: "Lopping Hall", caption: "You're at" }, name);
  }
  assert.equal(models.memberWithoutWallet.wallet ?? null, null, "no invented zero balance");
  assert.equal(models.memberWithoutLevelArt.wallet.coins, 12);
  assert.equal(models.notMember.url, open("/nearby#place=id:hall"), "the widget still opens the check-in");
});

check("small: names the reader's physical location, not the route destination or next stop", () => {
  assert.deepEqual(models.heading.small.hero, { icon: "icons/level-woodward.png", title: "Lopping Hall", caption: "You're at" });
  assert.deepEqual(models.headingArrived.small.hero, { icon: "icons/level-woodward.png", title: "Loughton Camp", caption: "You're at" });
  assert.equal(models.onWalk.small.hero.title, "Loughton");
  assert.notEqual(models.onWalk.small.hero.title, models.onWalk.large.guide.name);
  assert.equal(models.heading.url, open("/nearby#place=id:camp"));
  assert.equal(models.onWalk.url, open("/walks/save-the-forest"));
  assert.equal(models.heading.nextRefresh, NOW + 5 * MINUTE, "fresh location label expires while heading to another place");
  assert.equal(models.headingOldFix.small.hero.title, "Last seen in Loughton");
  assert.notEqual(models.headingArrivedRough.small.hero.caption, "You're at");
  assert.equal(models.headingAway.small.hero.detail, "Away");
});

check("small: no fresh location claim when denied, approximate, stale or waiting", () => {
  assert.equal(models.off.small.hero.detail, "Turn on in iPhone Settings");
  assert.equal(models.offNotMember.small.hero.icon, "icons/tree.png");
  assert.equal(models.noFix.small.hero.detail, "Waiting for your location");
  assert.equal(models.approximate.small.hero.detail, "Precise Location is off");
  assert.match(models.old.small.hero.title, /^Last seen in Loughton/);
  assert.equal(models.hallStale.small.hero.caption, "Checked in");
  for (const name of ["hallRough", "hallOutside", "hallStaleUnvisited", "hallFiltered", "old"]) {
    assert.notEqual(models[name].small.hero.caption, "You're at", name);
  }
});

check("guide footers have the update time, and the medium walk keeps its progress label", () => {
  for (const name of ["heading", "onWalk"]) {
    const m = models[name];
    assert.equal(m.large.header.asOf, "Last updated 10:42", name);
    assert.equal(m.medium.header.asOf, "Last updated 10:42", name);
  }
  assert.equal(models.onWalk.medium.guide.footerSuffix, "stop 2 of 3");
  assert.equal(models.heading.medium.guide.footerSuffix ?? null, null);
});

check("the nearby list is headed Nearby; other lists are not", () => {
  assert.equal(models.hallPrecise.large.listHeading, "Nearby");
  assert.equal(models.forest.large.listHeading, "Nearby");
  assert.equal(models.away.large.listHeading ?? null, null);
});

check("in town, checked in: title, check-in, stamp, rows and the walk", () => {
  const m = models.checkedIn;
  assert.equal(m.kind, "inTownCheckedIn");
  const { header, rows, walk, card } = m.large;
  assert.deepEqual([header.title, header.subtitle, header.asOf, header.subtitleStrong], ["Lopping Hall", "✓ Checked in", "Last updated 10:42", true]);
  assert.deepEqual(header.stamp, { count: "3", label: "VISITS" });
  assert.equal(header.icon, "icons/blue-plaques.png");
  assert.equal(header.url, open("/nearby#place=id:hall"));
  assert.equal(m.medium.header.title, "Lopping Hall");
  assert.equal(m.medium.header.url, header.url);
  assert.equal(m.medium.header.icon, header.icon);
  assert.equal(m.small.icon, header.icon);
  assert.deepEqual(texts(rows), [["The Hobo Club", "15 m · < 1 min", false], ["English Oak, tag 15606", "470 m · 6 min", true], ["Lost Pond", "1.5 km · 18 min", false], ["Kings Oak Cafe", "2.6 km · 31 min", false], ["Loughton station", "502 m · 6 min", false]]);
  assert.equal(m.large.compact, true);
  assert.equal(rows[0].url, open("/nearby#place=id:hobo"));
  assert.equal(card ?? null, null);
  assert.deepEqual([walk.title, walk.detail, walk.coins, walk.button.title, walk.url], ["Save the forest walk", "3.1 km · 37 min", 2, "Start", open("/walks/save-the-forest")]);
  // The offer is one line: no stops drawn under it.
  assert.deepEqual(walk.stops, []);
  assert.deepEqual([m.small.title, m.small.subtitle, m.small.stamp.count], ["Lopping Hall", "✓ Checked in", "3"]);
  assert.deepEqual(m.lockScreen, { caption: "You're at", headline: "Lopping Hall", detail: "3 visits", icon: "icons/blue-plaques.png" });
  assert.equal(m.nextRefresh, NOW + 5 * MINUTE);
});

check("a small widget showing a tree to verify, or a check-in, opens that tree or place", () => {
  assert.match(models.atTree.url, /tree:r2$/);
  assert.equal(models.checkedIn.url, open("/nearby#place=id:hall"));
  assert.equal(models.inTown.url, open("/nearby"));
});

check("in town, not at a place: names the place and its distance", () => {
  const m = models.secondPlaque;
  assert.equal(m.kind, "inTown");
  assert.deepEqual([m.large.header.title, m.large.header.subtitle, m.large.header.chevron], ["Loughton", "Where the Forest fight was won", true]);
  // The town line is the place's name, and a tap opens the town page.
  assert.equal(m.large.header.stamp ?? null, null);
  assert.equal(m.large.header.url, "eppingforestfinds://open/places/loughton/");
});

check("at a tree: Verify, a coin with no number and 'Verify this beech' on every size", () => {
  const m = models.atTree;
  assert.equal(m.kind, "forestAtTree");
  assert.deepEqual([m.large.header.title, m.large.header.subtitle], ["Loughton Camp", "✓ Checked in"]);
  assert.deepEqual(m.large.header.stamp, { count: "1", label: "VISIT" });
  const tree = m.large.rows[0];
  assert.deepEqual([tree.title, tree.detail, tree.coin, tree.button.title], ["Beech, tag 9931", "Here", true, "Verify"]);
  assert.equal(m.large.rows[1].title, "Lost Pond");
  assert.equal(m.medium.rows.find((r) => r.button).button.title, "Verify");
  assert.deepEqual([m.small.title, m.small.subtitle, m.small.coin, m.small.walker], ["Verify this beech", "Here", true, false]);
  assert.deepEqual(m.lockScreen, { caption: "You're at a tree", headline: "Verify this beech", detail: "Earn a coin" });
  assert.equal(m.large.walk.title, "Boudica and the hillforts walk");
  assert.equal(m.large.walk.coins, 4);
  assert.equal(m.nextRefresh, NOW + 5 * MINUTE);
});

check("in the Forest between places", () => {
  const m = models.forest;
  assert.equal(m.kind, "forestBetween");
  assert.deepEqual([m.large.header.title, m.large.header.subtitle, m.large.header.icon], ["Epping Forest", "Lost Pond is 340 m away", "icons/tree.png"]);
  assert.deepEqual(texts(m.large.rows).slice(0, 2), [["Beech, tag 9930", "40 m · < 1 min", true], ["Blackweir Pond", "250 m · 3 min", false]]);
  assert.equal(m.large.rows[0].button ?? null, null);
});

check("on a walk: the next stop big, progress, Continue the walk and what else is near", () => {
  const m = models.onWalk;
  assert.equal(m.kind, "onWalk");
  const { guide, rows, walk } = m.large;
  assert.deepEqual([guide.caption, guide.suffix, guide.name], ["Save the forest walk", "as of 10:42", "Willingale plaque"]);
  assert.match(guide.detail, /^\d.* m · \d+ min · Stop 2 of 3$/);
  assert.deepEqual(guide.progress, ["done", "next", "todo"]);
  assert.deepEqual([guide.button.title, guide.button.url], ["Continue the walk", open("/walks/save-the-forest")]);
  assert.equal(walk ?? null, null);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => !r.title.startsWith("Next:")));
  assert.deepEqual([m.medium.guide.suffix, m.medium.guide.name], ["stop 2 of 3 · 10:42", "Willingale plaque"]);
  assert.match(m.medium.row.title, /^Also near: /);
  assert.equal(m.url, open("/walks/save-the-forest"));
  assert.deepEqual([m.lockScreen.caption, m.lockScreen.headline], ["Save the forest", "Next: Willingale plaque"]);
  assert.match(m.lockScreen.detail, / · as of 10:42$/);
  assert.equal(models.walkElsewhere.kind, "away");
});

check("a place picked in the app keeps its guidance and link, with the time of its distance", () => {
  const m = models.heading;
  assert.equal(m.kind, "headingTo");
  const { guide, rows, walk, card, badges } = m.large;
  assert.deepEqual([guide.caption, guide.suffix, guide.name, guide.icon], ["Heading to", "as of 10:42", "Loughton Camp", "icons/historic.png"]);
  assert.match(guide.detail, /^1\.5 km · 18 min$/);
  assert.equal(guide.progress ?? null, null);
  assert.deepEqual([guide.button.title, guide.button.url], ["Open the map", open("/nearby#place=id:camp")]);
  assert.deepEqual([walk ?? null, card ?? null, badges ?? null], [null, null, null]);
  // What else is near follows the filters, four at most, never the place itself.
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.title !== "Loughton Camp"));
  assert.deepEqual([m.medium.guide.caption, m.medium.guide.suffix], ["Heading to", "10:42"]);
  assert.equal(guide.walker, true);
  assert.match(m.medium.row.title, /^Also near: /);
  assert.deepEqual([m.small.caption, m.small.title, m.small.subtitle], ["Heading to · 10:42", "Loughton Camp", "1.5 km · 18 min"]);
  assert.deepEqual(m.lockScreen, { caption: "Heading to · as of 10:42", headline: "Loughton Camp", detail: "1.5 km · 18 min" });
  assert.equal(m.url, open("/nearby#place=id:camp"));
  assert.equal(m.nextRefresh, NOW + 5 * MINUTE, "the small widget's arrived-at label must expire");
});

check("a picked place comes before a walk, wherever the reader is, until it is three hours old", () => {
  for (const name of ["headingOnWalk", "headingAway", "headingAlmost3h", "headingOldFix"]) assert.equal(models[name].kind, "headingTo", name);
  assert.equal(models.headingOldFix.large.guide.suffix, "as of 10:02");
  assert.equal(models.headingAlmost3h.nextRefresh, NOW + 1);
  assert.equal(models.headingArrived.large.guide.detail, "Here");
  // Once there, no walking figure; with a rough fix, the distance rather than "Here".
  assert.equal(models.headingArrived.large.guide.walker, false);
  assert.notEqual(models.headingArrivedRough.large.guide.detail, "Here");
  assert.notEqual(models.headingExpired.kind, "headingTo");
  // A position as old as that says nothing about the way there.
  assert.equal(models.headingAncientFix.kind, "locationOld");
  assert.equal(models.headingNoFix.kind, "noFix");
});

check("nearby lists up to eight places on the large size, seven or more when there are that many, and three on the medium", () => {
  assert.equal(models.sixRows.large.rows.length, 7, "sixRows");
  assert.equal(models.sixRowsFromFilters.large.rows.length, 6, "sixRowsFromFilters");
  for (const name of ["sixRows", "sixRowsFromFilters"]) assert.equal(models[name].medium.rows.length, 3, name);
  assert.ok(models.sixRows.large.rows.some((r) => r.title === "Loughton station"), "getting home keeps a row");
  const { header, time, rows } = models.sixRows.medium;
  assert.deepEqual([header.title, time], ["Loughton", "10:42"]);
  assert.ok(rows.some((r) => r.title === "English Oak, tag 15606" && r.coin));
});

check("nothing matches the filters: the nearest beyond and Change filters", () => {
  const m = models.nothing;
  assert.equal(m.kind, "nothingMatches");
  assert.deepEqual([m.large.header.title, m.large.header.subtitle, m.large.header.asOf], ["High Beach", "No pubs or cafés within 500 m", "Last updated 10:42 · showing your filters"]);
  assert.deepEqual(texts(m.large.rows), [["Nearest café: Kings Oak Cafe", "840 m · 10 min", false]]);
  assert.deepEqual(m.large.card, { title: "Nothing else matches", text: "Listing pubs and cafés.", button: { title: "Change filters", url: open("/nearby/filter") } });
  assert.equal(m.large.walk.title, "Boudica and the hillforts walk");
});

check("with no filters on, the card sends the reader to the app's filters", () => {
  assert.deepEqual(models.noFilters.large.card, { title: "Nothing matches", text: "Choose your filters in the app.", button: { title: "Change filters", url: open("/nearby/filter") } });
});

check("away: distance, Central line, station, last visit, View and the towns", () => {
  const m = models.away;
  assert.equal(m.kind, "away");
  // No area name: naming one would mean sending the position off the device.
  assert.deepEqual([m.large.header.title, m.large.header.asOf], ["Epping Forest is 8 km away", "Last updated 10:42"]);
  // No Central line station anywhere near this person, so no claim of a direct train.
  assert.equal(m.large.header.subtitle ?? null, null);
  assert.deepEqual(m.large.rows.map((r) => [r.title, r.detail]), [["Loughton station", "A walk starts 6 min from here"], ["Lopping Hall", "Your last visit · Tuesday"]]);
  assert.equal(m.large.walk.button.title, "View");
  assert.deepEqual([m.large.badges.count, m.large.badges.caption, m.large.badges.towns.length], ["1 of 9", "towns", 6]);
  assert.deepEqual(m.large.badges.towns.slice(0, 2).map((t) => t.visited), [true, false]);
  assert.deepEqual([m.medium.header.title, m.medium.row.title, m.small.title], ["Forest is 8 km away", "Loughton station", "Forest 8 km"]);
  assert.deepEqual([m.lockScreen.caption, m.lockScreen.headline], ["Epping Forest", "8 km away"]);
  assert.equal(m.nextRefresh, NOW + 30 * MINUTE);
});

check("far away: story, plan a visit and the tally", () => {
  const m = models.far;
  assert.equal(m.kind, "farAway");
  assert.deepEqual([m.large.header.title, m.large.header.subtitle], ["Epping Forest", "Over 50 km away"]);
  assert.deepEqual(m.large.rows.map((r) => r.title), ["A story from the Forest", "Plan a visit"]);
  assert.equal(m.large.rows[1].detail, "Walks from Forest stations");
  assert.deepEqual([m.large.card.title, m.large.card.text], ["Your Forest so far", "Loughton Camp, Lopping Hall and 1 other place."]);
  assert.equal(m.large.walk ?? null, null);
});

check("location not allowed: what to do about it, in iPhone Settings or the app", () => {
  for (const m of [models.off, models.notAsked]) {
    assert.equal(m.kind, "locationOff");
    assert.deepEqual([m.large.header.title, m.large.header.subtitle, m.large.cardFirst], ["Nearby", "Location is off for this widget", true]);
    assert.deepEqual(m.large.rows.map((r) => [r.title, r.detail]), [["Walks", "Browse all walks"], ["Stories", "Browse the Forest's stories"]]);
    assert.deepEqual([m.small.title, m.lockScreen.caption], ["Nearby", "Nearby"]);
  }
  // Refused: opening the app cannot change that, so there is no button that does nothing.
  assert.deepEqual(models.off.large.card, { title: "See what's near you", text: "In iPhone Settings, open Epping Forest Finds, then Location, and choose While Using the App or Widgets." });
  assert.equal(models.off.small.subtitle, "Turn on in iPhone Settings");
  // Never asked: the app can.
  assert.deepEqual(models.notAsked.large.card, { title: "See what's near you", text: "Open the app and allow location to get places, coins and walks around you.", button: { title: "Open the app", url: open("/nearby") } });
  assert.equal(models.noFix.kind, "noFix");
  assert.equal(models.noFix.large.card ?? null, null);
  assert.deepEqual(models.offNotMember.large.rows.map((r) => r.title), ["Stories"]);
});

check("a fresh, accurate fix at an unvisited place names it in every widget size, without claiming a check-in", () => {
  const m = models.hallPrecise;
  for (const size of [m.large, m.medium]) {
    assert.equal(size.header.title, "Lopping Hall");
    assert.equal(size.header.icon, "icons/blue-plaques.png");
    assert.equal(size.header.url, open("/nearby#place=id:hall"));
    assert.equal(size.header.stamp ?? null, null);
    assert.ok(!size.rows.some((row) => row.url === size.header.url), "the header's place is not repeated in the list");
  }
  assert.equal(m.large.header.subtitle, "You're here");
  assert.equal(m.medium.label, "You're here");
  assert.equal(m.small.icon, "icons/blue-plaques.png");
  assert.deepEqual([m.small.caption, m.small.title, m.small.subtitle], ["You're at", "Lopping Hall", "Here"]);
  assert.deepEqual(m.lockScreen, { caption: "You're at", headline: "Lopping Hall", detail: "Here", icon: "icons/blue-plaques.png" });
  assert.equal(m.url, open("/nearby#place=id:hall"));
  assert.equal(m.nextRefresh, NOW + 5 * MINUTE);
});

check("outside arrival distance, a rough or stale fix, or a filter-hidden place cannot claim you're there", () => {
  for (const name of ["hallRough", "hallOutside", "hallStaleUnvisited", "hallFiltered"]) {
    const m = models[name];
    assert.equal(m.large.header.title, "Loughton", name);
    assert.equal(m.medium.header.title, "Loughton", name);
    assert.notEqual(m.small.caption, "You're at", name);
    assert.notEqual(m.lockScreen.caption, "You're at", name);
    assert.equal(m.lockScreen.icon ?? null, null, name);
  }
  assert.equal(models.hallRough.small.subtitle, "Where the Forest fight was won");
  assert.equal(models.hallRough.lockScreen.detail, "3 m away");
  // A valid recorded check-in stays named even after the fix ages. It is not a fresh "You're at" claim.
  const stale = models.hallStale;
  for (const size of [stale.large, stale.medium]) {
    assert.equal(size.header.title, "Lopping Hall");
    assert.equal(size.header.subtitle, "✓ Checked in");
    assert.equal(size.header.url, open("/nearby#place=id:hall"));
  }
  assert.equal(stale.small.title, "Lopping Hall");
  assert.notEqual(stale.small.caption, "You're at");
  assert.deepEqual(stale.lockScreen, { caption: "Checked in", headline: "Lopping Hall", detail: "3 visits", icon: "icons/blue-plaques.png" });
  assert.equal(stale.large.header.stamp.count, "3", "recorded visit is not lost when the fix ages");
});

check("a story from far away follows the app's filters", () => {
  assert.deepEqual(models.farNoStories.large.rows.map((r) => r.title), ["Plan a visit"]);
});

check("a story is shown whole or not at all", () => {
  const large = models.farLongStory.large.rows[0];
  assert.deepEqual([large.title, large.whole], ["A story from the Forest", true]);
  assert.match(large.detail, /only a legend\.$/);
  // Two lines are all the medium size has, so a long story gives way.
  assert.equal(models.farLongStory.medium.row.title, "Plan a visit");
  assert.equal(models.farShortStory.medium.row.title, "A story from the Forest");
});

check("with Precise Location off the widget says so and gives no distance", () => {
  const m = models.approximate;
  assert.equal(m.kind, "approximateLocation");
  assert.equal(m.large.header.subtitle, "Precise Location is off");
  assert.deepEqual([m.small.subtitle, m.lockScreen.headline], ["Precise Location is off", "Precise Location is off"]);
  assert.match(m.large.card.text, /iPhone Settings/);
  assert.ok(!JSON.stringify(m).match(/\d+ (m|km)\b/));
});

check("the header and the lock screen never name a place the app's filters leave out", () => {
  for (const name of ["headerFiltered", "checkInFiltered", "oldFiltered"]) {
    const m = models[name];
    const said = JSON.stringify([m.large.header, m.medium.header, m.small, m.lockScreen]);
    assert.ok(!said.includes("Lopping Hall"), `${name}: ${said}`);
    assert.equal(m.large.header.stamp ?? null, null, name);
  }
  // With nothing else to name, the lock screen says the closest thing the filters do list.
  assert.equal(models.headerFiltered.lockScreen.headline, "The Hobo Club");
});

check("an old location says so, and offers no Verify or walk", () => {
  const m = models.old;
  assert.equal(m.kind, "locationOld");
  const h = m.large.header;
  // A time of day, which stays true however long iOS leaves the widget drawn.
  assert.deepEqual([h.title, h.subtitle, h.asOf], ["Last seen in Loughton", "Lopping Hall", "Last updated 08:37 · opening the app refreshes it"]);
  assert.deepEqual([m.small.subtitle, m.lockScreen.detail], ["as of 08:37", "as of 08:37"]);
  assert.equal(models.oldYesterday.small.subtitle, "as of yesterday, 14:42");
  assert.equal(h.stamp.count, "3");
  assert.deepEqual(m.large.card, { title: "Distances may be out", text: "Tap anywhere to update." });
  assert.equal(m.large.walk ?? null, null);
  assert.ok(m.large.rows.every((r) => !r.button));
});

check("not signed in to the beta: no walks, no coins, a Sign in card", () => {
  for (const m of [models.noState, models.notMember, models.notMemberAtTree]) {
    assert.equal(m.signedIn, false);
    assert.equal(m.large.walk ?? null, null);
    assert.deepEqual(m.large.card, { title: "Walks and coins", text: "Sign in to the beta to see walks and earn coins.", button: { title: "Sign in", url: open("/community") } });
    assert.ok(m.large.rows.every((r) => !r.coin && !r.button));
    assert.ok(!JSON.stringify(m).includes('"coins":') && !JSON.stringify(m).includes('"coin":true'));
    assert.ok(!JSON.stringify(m.lockScreen).includes("coin"));
  }
});

check("Verify is offered within 10 m and not beyond", () => {
  const button = (name) => models[name].large.rows.find((r) => r.title === "Beech, tag 9931").button;
  assert.equal(button("tree10").title, "Verify");
  assert.equal(button("tree11") ?? null, null);
  assert.equal(button("verifyFix5").title, "Verify");
  assert.equal(button("verifyFix6") ?? null, null);
  assert.equal(button("alreadyVerified") ?? null, null);
});

check("a check-in needs an accurate fix, a recorded visit and being within 30 m", () => {
  const checked = (name) => Boolean(models[name].large.header.stamp);
  assert.deepEqual(["accuracy25", "accuracy26", "leave29", "leave31", "nearButNeverRecorded", "visitLongAgo"].map(checked), [true, false, true, false, false, false]);
  assert.doesNotMatch(models.nearButNeverRecorded.lockScreen.headline, /Checked in/);
});

check("old after 30 minutes, away beyond 500 m, far beyond 50 km", () => {
  assert.notEqual(models.age30.kind, "locationOld");
  assert.equal(models.age31.kind, "locationOld");
  assert.equal(models.forest450.large.header.title, "You're near the Forest");
  assert.equal(models.forest550.kind, "away");
  assert.equal(models.km49.kind, "away");
  assert.equal(models.km51.kind, "farAway");
});

check("the widget lists what the app's filters say, with only Walks and Getting home to switch off", () => {
  const m = models.appFiltersOnly;
  // Stories are not added above the list, and a widget's old filters and Nearby switch do nothing.
  assert.deepEqual(texts(m.large.rows).map((r) => r[0]), ["The Hobo Club"]);
  assert.equal(m.large.walk ?? null, null);
});

check("a tree keeps its row when two other places are nearer", () => {
  assert.deepEqual(models.treeKeepsItsRow.large.rows.map((r) => r.title), ["The Hobo Club", "Old Pump", "English Oak, tag 15606", "Loughton station"]);
});

check("every link opens the app", () => {
  const urls = [];
  const walk = (value, key) => {
    if (key === "url") urls.push(value);
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, k);
  };
  walk(models);
  assert.ok(urls.length > 100);
  for (const url of urls) assert.match(url, /^eppingforestfinds:\/\/open\//);
});

check("no fix reads no trees; a fix reads the tiles round it, and a listed tile that is missing is no error", () => {
  assert.deepEqual(loaded.noFixTiles, []);
  assert.deepEqual(loaded.farTiles, []);
  assert.deepEqual(loaded.campTiles, ["tree:r2", "tree:r3"]);
  // Two trees are within 1.5 km of Lopping Hall, so the cell starting further out than that is not read.
  assert.deepEqual(loaded.checkedIn, ["tree:r1", "tree:r2"]);
});

check("the search widens until it finds a tree", () => {
  assert.ok(loaded.loneTree.includes("tree:r3"));
});

check("a visited tree counts its town without its tile", () => {
  assert.deepEqual(loaded.treeTown, []);
  const { badges } = models.treeTown.large;
  assert.equal(badges.count, "1 of 9");
  assert.deepEqual(badges.towns[0], { icon: "icons/town-theydon-bois-badge.png", name: "Theydon Bois", visited: true });
});

check("an older place is not called the last visit when a tree was visited since", () => {
  assert.deepEqual(models.treeVisitedSince.large.rows.map((r) => r.title), ["Loughton station"]);
});

check("away prefers a Central line station with a walk, else the nearest with one", () => {
  assert.equal(models.centralPreferred.large.rows[0].title, "Loughton station");
  assert.equal(models.noCentralWalk.large.rows[0].title, "Roding Valley station");
});

check("a walk card offers only the coins still to be earned", () => {
  assert.equal(models.walkOneVerified.large.walk.coins, 1);
  assert.equal(models.walkAllVerified.large.walk.coins ?? null, null);
});

check("a walk started more than a day ago is no longer under way", () => {
  assert.equal(models.walk23h.kind, "onWalk");
  assert.notEqual(models.walk25h.kind, "onWalk");
});

check("nothing matches: the small and lock screen sizes still say what is nearest", () => {
  const m = models.nothingButPonds;
  assert.equal(m.kind, "nothingMatches");
  assert.deepEqual(m.large.rows.map((r) => r.title), ["Nearest pond or stream: Lost Pond"]);
  assert.equal(m.small.subtitle, "Nearest pond or stream 1.5 km");
  assert.deepEqual(m.lockScreen, { caption: "Loughton", headline: "Nearest pond or stream: Lost Pond", detail: "1.5 km · 18 min" });

  const none = models.nothingAtAll;
  assert.equal(none.kind, "nothingMatches");
  assert.deepEqual(none.large.rows, []);
  assert.equal(none.small.subtitle, none.large.header.subtitle);
  assert.match(none.small.subtitle, /within 500 m$/);
  assert.deepEqual(none.lockScreen, { caption: "Loughton", headline: "Nothing matches" });
});

check("nothing within 500 m is never claimed of a station beside you, or of cows and events", () => {
  for (const name of ["besideStation", "besideStationNoGettingHome", "liveOnly"]) {
    assert.notEqual(models[name].kind, "nothingMatches", name);
    assert.doesNotMatch(JSON.stringify(models[name]), /within 500 m|Nothing matches/, name);
  }
  for (const name of ["besideStation", "besideStationNoGettingHome"]) {
    const m = models[name];
    assert.equal(m.large.header.title, "Loughton station");
    assert.equal(m.large.header.subtitle, "You're here");
    assert.equal(m.url, open("/nearby#place=id:station"));
    assert.ok(!m.large.rows.some((row) => row.url === m.url), "the station is not duplicated");
  }
  // A selected station within 5 km is listed, not called missing.
  assert.notEqual(models.stationFurther.kind, "nothingMatches");
  assert.equal(models.stationFurther.large.rows[0].title, "Loughton station");
  assert.equal(models.liveAndPubs.large.header.subtitle, "No pubs within 500 m");
  assert.equal(models.liveAndMany.large.header.subtitle, "No places in your filters within 500 m");
});

check("with only trains on, the widget lists the station, once", () => {
  for (const name of ["trainsOnly", "trainsOnlyNoGettingHome"]) {
    const m = models[name];
    assert.notEqual(m.kind, "nothingMatches", name);
    assert.deepEqual(m.large.rows.map((r) => r.title), ["Loughton station"], name);
    assert.deepEqual(m.medium.rows.map((r) => r.title), ["Loughton station"], name);
  }
  assert.equal(models.trainsOutOfReach.kind, "nothingMatches");
});

check("the walk offer stays on the large size whatever the filters, and only for those who see walks", () => {
  assert.ok(models.noFilters.large.walk && models.trainsOnly.large.walk);
  for (const name of ["notMember", "walksSwitchedOff", "noState"]) assert.equal(models[name].large.walk ?? null, null, name);
});

check("the generator's real output decodes and draws", () => {
  const { item, place, path } = real;
  assert.equal(models.realData.kind, "inTownCheckedIn");
  assert.equal(models.realData.large.header.title, place);
  assert.equal(models.realData.large.header.url, open(path));
  assert.ok(models.realData.large.rows.length > 0 && models.realData.large.walk);
  assert.ok(loaded.realData.includes(item), "a tree tile was read");
});

check("a place is listed for any filter it matches, not only the one it is filed under", () => {
  const m = models.secondFilter;
  assert.notEqual(m.kind, "nothingMatches");
  assert.equal(m.large.rows[0].title, "Old Pump");
  const beyond = models.secondFilterBeyond;
  assert.deepEqual(beyond.large.rows.map((r) => r.title), ["Nearest church: Kings Oak Cafe"]);
});

check("the nearest place for two filters is listed once and answers both", () => {
  const titles = models.onePlaceTwoFilters.large.rows.map((r) => r.title);
  assert.equal(titles.filter((title) => title === "Lopping Hall").length, 1);
  assert.ok(!titles.includes("Old Pump"), `a further historic place is not listed too: ${titles}`);
});
