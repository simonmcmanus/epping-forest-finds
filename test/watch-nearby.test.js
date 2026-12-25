"use strict";
// The Apple Watch app's nearest tree or place, off a walk (spec/spec-native.md "Apple Watch"): the list the iPhone sends
// (native/ios/App/App/ForestWatchNearby.swift) and the Watch's rules (ForestWatch/NearbyLogic.swift), compiled with swiftc
// and run through native/test-nearby/main.swift. Set SWIFTC to a compiler that is not on PATH.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const SWIFTC = process.env.SWIFTC || "swiftc";
const missing = !process.env.SWIFTC && spawnSync(SWIFTC, ["--version"]).error;
// CI (GitHub's Ubuntu runners ship Swift) must run these: there a missing compiler fails instead of skipping.
const skip = missing && !process.env.CI ? "no Swift compiler: set SWIFTC or put swiftc on PATH" : false;

// Metres north of a tree at 51.65; one degree of latitude is about 111,195 m.
const north = (metres) => 51.65 + metres / 111195;
const tree = (key, metres, extra = {}) => ({ key, name: "Common Beech", tag: "0042", lat: north(metres), lon: 0.05, ...extra });
const at = (metres, extra = {}) => ({ lat: north(metres), lon: 0.05, accuracy: 8, age: 1, ...extra });

const place = (name, metres, extra = {}) => ({ name, lat: north(metres), lon: 0.05, ...extra });
const send = (extra) => ({ since: 1000, lifetimeMs: 500, earnsCoins: true, withinMetres: 800, trees: [], places: [], ...extra });
const some = [tree("a", 0, { coins: 11 }), tree("b", 50, { coins: 0 }), tree("c", 90)];
// More trees than are sent, all out of reach but nearer than the station.
const crowd = Array.from({ length: 150 }, (_, i) => tree(`t${i}`, 900 + i));
const station = place("Loughton station", 2000, { station: true, icon: "underground" });

const sends = {
  earner: send({ trees: some, places: [place("Hunting Lodge", 70)] }),
  other: send({ trees: some, earnsCoins: false }),
  crowded: send({ trees: crowd, places: [station], from: [north(0), 0.05] }),
  noFix: send({ trees: crowd, places: [station] }),
  treesNotKnown: send({ trees: undefined }),
  placesNotKnown: send({ places: undefined }),
  treesNotKnownPlaces: send({ trees: undefined, places: [station] }),
  allOff: send({}),
};

const show = (extra = {}) => ({ list: true, noWalk: true, nowMs: 2000, ...extra });
const shows = {
  noWalk: show(),
  noList: show({ list: false }),
  stopped: show({ nowMs: 10000 }),
  walking: show({ noWalk: false }),
  turnedOnAfterFinishing: show({ noWalk: false, finishedAt: 500 }),
  finishedSince: show({ noWalk: false, finishedAt: 1500 }),
};

const walks = {
  approach: { trees: [tree("far", 500), tree("near", 0, { coins: 11 })], steps: [null, at(235), at(11), at(9), at(14), at(16), at(8)] },
  nearest: { trees: [tree("south", 0), tree("north", 100)], steps: [at(30), at(70)] },
  mixed: { trees: [tree("t", 0)], places: [place("Lodge", 100)], steps: [at(30), at(70)] },
  // Trees filtered off on the iPhone: its list has none, however close one stands.
  treesOff: { trees: [], places: [place("Lodge", 300)], steps: [at(0), at(295)] },
  radius: { trees: [tree("t", 900)], places: [place("Lodge", -850)], steps: [at(0)] },
  station: { places: [station, place("Lodge", 900)], steps: [at(0)] },
  treeBeforePlace: { trees: [tree("t", 8)], places: [place("Lodge", 2)], steps: [at(0)] },
  treeTakesOver: { trees: [tree("t", 14)], places: [place("Lodge", 0)], steps: [at(0), at(6)] },
  atPlace: { places: [place("Lodge", 0)], steps: [at(20), at(6), at(13), at(3)] },
  poorFix: { trees: [tree("a", 0)], steps: [at(5, { accuracy: 40 }), at(5, { age: 20 }), at(5, { accuracy: 80 }), at(5, { age: 130 }), at(5)] },
  noCoins: { trees: [tree("a", 0)], steps: [at(2)] },
  oneCoin: { trees: [tree("a", 0, { coins: 1 })], steps: [at(2)] },
  empty: { steps: [at(0)] },
  // The Watch driver's clock reads 1,800,000,000 s.
  eventOver: { places: [place("Fair", 0, { ends: 1799999999000 }), place("Lodge", 100)], steps: [at(0)] },
  eventOn: { places: [place("Fair", 0, { ends: 1800000001000 }), place("Lodge", 100)], steps: [at(0)] },
  // Only events, all ended: nothing is live, so the Watch shows nothing and turns location on for nothing.
  endedOnly: { places: [place("Fair", 0, { ends: 1799999999000 }), place("Fair 2", 50, { ends: 1799999998000 })], steps: [at(0)] },
};

// What the Watch may find under "nearby" in the application context; "" is how the iPhone says off.
const reads = {
  off: "",
  list: JSON.stringify({ v: 2, since: 1000, until: 1500, withinMetres: 800, items: [] }),
};

// What else the Watch lists under the find on screen ("shown"), or under the place being walked to ("target").
const around = [tree("oak", 40, { coins: 1 })];
const town = [place("Tavern", 300, { icon: "beer" }), place("Loughton station", 700, { station: true }), place("Lodge", 500)];
const camp = { name: "Loughton Camp", lat: north(420), lon: 0.05 };
const beside = (extra) => ({ trees: around, places: town, fix: at(0), ...extra });
const besides = {
  then: beside({ shown: "oak" }),
  thenAfterAPlace: beside({ shown: "Tavern" }),
  thenReach: beside({ shown: "oak", places: [place("Far lodge", 900), place("Loughton station", 2000, { station: true })] }),
  thenEnded: beside({ shown: "oak", places: [place("Fair", 20, { ends: 1799999999000 }), place("Lodge", 500)] }),
  alsoNear: beside({ target: camp }),
  alsoNearSkipsTheTarget: beside({ target: camp, fix: at(420), trees: [], places: [place("Loughton Camp", 420), place("Tavern", 300)] }),
  // A walk stop's own name for a plaque: the same spot, or the same name a few metres off, is still the target.
  alsoNearSameSpot: beside({ target: camp, fix: at(420), places: [place("Iron Age hillfort", 421), place("Tavern", 300)], trees: [] }),
  alsoNearRenamed: beside({ target: camp, fix: at(420), places: [place("Blue Plaque: Loughton Camp", 432), place("Tavern", 300)], trees: [] }),
  alsoNearNamesake: beside({ target: camp, fix: at(420), places: [place("Loughton Camp", 480)], trees: [] }),
  alsoNearSameSpecies: beside({ target: { name: "Common Beech", lat: north(0), lon: 0.05 }, trees: [tree("target", 0), tree("next", 12)], places: [] }),
  alsoNearReach: beside({ target: camp, trees: [tree("far", 900)], places: [] }),
  noList: beside({ target: camp, trees: undefined, places: undefined }),
  listOver: beside({ target: camp, expired: true }),
  noFix: beside({ target: camp, fix: null }),
  poorFix: beside({ target: camp, fix: at(0, { accuracy: 80 }) }),
  oldFix: beside({ shown: "oak", fix: at(0, { age: 130 }) }),
};

let out;
if (!skip) {
  test.before(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "watch-nearby-"));
    const driver = path.join(dir, "driver");
    const app = path.join(ROOT, "native", "ios", "App");
    const sources = [path.join(app, "App", "ForestWatchNearby.swift"), path.join(app, "ForestWatch", "WalkLogic.swift"),
      path.join(app, "ForestWatch", "CoinMoment.swift"), path.join(app, "ForestWatch", "NearbyLogic.swift"),
      path.join(ROOT, "native", "test-nearby", "main.swift")];
    execFileSync(SWIFTC, ["-swift-version", "5", "-o", driver, ...sources], { stdio: ["ignore", "pipe", "pipe"] });
    out = JSON.parse(execFileSync(driver, { input: JSON.stringify({ sends, shows, walks, reads, besides }) }));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}
const check = (name, body) => test(name, { skip }, () => body());

const sent = (name) => JSON.parse(out.sent[name]);
const called = (item) => item.key ?? item.name;
const sights = (name) => out.walks[name].map((s) => [s.sight, s.name ?? null]);

check("the Watch is sent the card's trees and places with its end time and radius, and never a position", () => {
  const list = sent("earner");
  assert.deepEqual(Object.keys(list).sort(), ["items", "since", "until", "v", "withinMetres"]);
  assert.deepEqual([list.v, list.since, list.until, list.withinMetres], [2, 1000, 1500, 800]);
  assert.deepEqual(list.items.map(called), ["a", "Hunting Lodge", "b", "c"]);
  assert.deepEqual(Object.keys(sent("crowded")).sort(), ["items", "since", "until", "v", "withinMetres"]);
});

check("a coin is sent only for a tree whose verify pays this person", () => {
  const coins = (name) => Object.fromEntries(sent(name).items.filter((i) => i.coins !== undefined).map((i) => [called(i), i.coins]));
  assert.deepEqual(coins("earner"), { a: 11 });
  assert.deepEqual(coins("other"), {});
});

check("only 100 are sent, and nearer trees out of reach do not crowd out a station in reach", () => {
  const near = sent("crowded").items.map(called);
  assert.equal(near.length, 100);
  assert.deepEqual(near.slice(0, 3), ["Loughton station", "t0", "t1"]);
  const unplaced = sent("noFix").items.map(called);
  assert.equal(unplaced.length, 100);
  assert.deepEqual(unplaced.slice(0, 3), ["t0", "Loughton station", "t1"]);
});

check("nothing is sent while the iPhone's card would not yet know what is near", () => {
  assert.equal(out.sent.treesNotKnown, "");
  assert.equal(out.sent.placesNotKnown, "");
  assert.deepEqual(sent("treesNotKnownPlaces").items.map(called), ["Loughton station"]);
  assert.deepEqual(sent("allOff").items, []);
});

check("the Watch holds no list once the iPhone says the card is off", () => {
  assert.deepEqual(out.reads, { off: false, list: true, absent: false });
});

check("a walk comes first: nearby shows with none, or after a finished one when the card was turned on since", () => {
  assert.deepEqual(out.shows, {
    noWalk: true, noList: false, stopped: false, walking: false, turnedOnAfterFinishing: true, finishedSince: false,
  });
});

check("the wrist is tapped once on arriving within 10 m, and the arrival holds until more than 15 m away", () => {
  assert.deepEqual(out.walks.approach.map((s) => [s.sight, s.tap]), [
    ["locating", false], ["away", false], ["away", false], ["at", true], ["at", false], ["away", false], ["at", false],
  ]);
  assert.equal(out.walks.approach[1].name, "near");
  assert.equal(out.walks.approach[1].metres, 235);
  assert.deepEqual(out.walks.atPlace.map((s) => [s.sight, s.tap]), [["away", false], ["at", true], ["at", false], ["at", false]]);
});

check("the Watch points to the nearest find as the wearer moves, tree or place", () => {
  assert.deepEqual(sights("nearest"), [["away", "south"], ["away", "north"]]);
  assert.deepEqual(sights("mixed"), [["away", "t"], ["away", "Lodge"]]);
});

check("with Trees filtered off on the iPhone the Watch shows places only", () => {
  assert.deepEqual(sights("treesOff"), [["away", "Lodge"], ["at", "Lodge"]]);
  assert.equal(out.walks.treesOff[1].text ?? null, null);
});

check("finds beyond the walking radius are not shown, but a station is up to 5 km", () => {
  assert.deepEqual(sights("radius"), [["nothing", null]]);
  assert.deepEqual(sights("station"), [["away", "Loughton station"]]);
  assert.deepEqual(sights("empty"), [["nothing", null]]);
});

check("a tree at hand comes before a closer place, also after arriving at the place", () => {
  assert.deepEqual(sights("treeBeforePlace"), [["at", "t"]]);
  assert.deepEqual(out.walks.treeTakesOver.map((s) => [s.sight, s.name, s.tap]), [["at", "Lodge", true], ["at", "t", true]]);
});

check("only a recent, accurate fix gives a distance or says the walker has arrived", () => {
  assert.deepEqual(out.walks.poorFix.map((s) => s.sight), ["away", "away", "locating", "locating", "at"]);
});

check("at a tree the Watch says which tag to look for, and what a verify pays where it pays", () => {
  assert.equal(out.walks.noCoins[0].text, "Look for tag 0042");
  assert.equal(out.walks.oneCoin[0].text, "Look for tag 0042. Verify it on your iPhone to earn a coin");
  assert.equal(out.walks.approach[3].text, "Look for tag 0042. Verify it on your iPhone to earn 11 coins");
});

check("the Watch drops an event that has ended since the iPhone sent it", () => {
  assert.deepEqual(sights("eventOver"), [["away", "Lodge"]]);
  assert.deepEqual(sights("eventOn"), [["at", "Fair"]]);
});

check("for a list whose events have all ended, the shared current() filter counts no live items, so the Watch shows nothing (WalkModel location gating is not run on Linux)", () => {
  assert.deepEqual(sights("endedOnly"), [["nothing", null]]);
  assert.deepEqual([out.live.endedOnly, out.live.eventOver, out.live.eventOn], [0, 1, 2]);
});

const listed = (name) => out.besides[name].map((o) => [o.name, o.metres]);

check("under the closest find the Watch lists the next two, nearest first", () => {
  assert.deepEqual(listed("then"), [["Tavern", 300], ["Lodge", 500]]);
  assert.deepEqual(listed("thenAfterAPlace"), [["oak", 40], ["Lodge", 500]]);
});

check("the next finds keep to the card's reach and leave out ended events", () => {
  assert.deepEqual(listed("thenReach"), [["Loughton station", 2000]]);
  assert.deepEqual(listed("thenEnded"), [["Lodge", 500]]);
});

check("on the way somewhere the Watch lists the nearest other find, with its coin where a verify pays", () => {
  assert.deepEqual(out.besides.alsoNear, [{ name: "oak", metres: 40, coins: 1 }]);
  assert.deepEqual(listed("alsoNearReach"), []);
});

check("the place being walked to is never listed as also near", () => {
  for (const name of ["alsoNearSkipsTheTarget", "alsoNearSameSpot", "alsoNearRenamed"]) {
    assert.deepEqual(listed(name), [["Tavern", 120]], name);
  }
  assert.deepEqual(listed("alsoNearSameSpecies"), [["next", 12]]);
  assert.deepEqual(listed("alsoNearNamesake"), [["Loughton Camp", 60]]);
});

check("nothing extra is listed without a current list and a fix good enough for a distance", () => {
  for (const name of ["noList", "listOver", "noFix", "poorFix", "oldFix"]) assert.deepEqual(listed(name), [], name);
});
