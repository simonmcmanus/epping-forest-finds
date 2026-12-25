"use strict";

// A walker standing beside a tree whose listed position is wrong can say so from anywhere, without opening
// "Something not right?". The correction submits the existing MOVED report at the walker's own accurate fix.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const LISTED = { recordNumber: 4242, latitude: 51.6500, longitude: 0.0400 };
const WALKER = { latitude: 51.6700, longitude: 0.0700 }; // a couple of km from the listed spot

function loadCommunity({ fix, at = WALKER }) {
  const storage = new Map([["ff-features-v1", JSON.stringify({ community: true })]]);
  const outbox = [];
  const noop = () => {};
  const document = {
    body: null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener: noop,
    createElement: () => ({ setAttribute: noop, appendChild: noop }),
    activeElement: null,
  };
  const context = {
    console,
    crypto: require("node:crypto").webcrypto,
    document,
    window: { addEventListener: noop, matchMedia: () => ({ matches: true }) },
    navigator: { onLine: false },
    localStorage: {
      getItem: (key) => storage.get(String(key)) ?? null,
      setItem: (key, value) => storage.set(String(key), String(value)),
      removeItem: (key) => storage.delete(String(key)),
    },
    state: fix ? { userLocation: { ...at, accuracy: fix.accuracy, isDefault: false } } : { userLocation: { latitude: 51.65, longitude: 0.04, isDefault: true } },
    outboxAdd: async (item) => { outbox.push(item); },
    outboxFlush: noop,
    setTimeout: () => 0,
    clearTimeout: noop,
    AbortSignal,
    Date, Math, Number, String, JSON, Map, Set, Promise, Object, Array, Boolean, Error,
  };
  context.hasRealLocation = () => Boolean(context.state.userLocation) && !context.state.userLocation.isDefault;
  context.globalThis = context;
  vm.createContext(context);
  for (const file of ["js/shared.js", "js/normalize.js", "js/points-currency.js", "js/community.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
  }
  vm.runInContext("globalThis.__api = { communitySectionHtml, communityHandleChoice, communityReadLocal, communitySubmitReport, communityRangeNoteHtml, communityFindPoints, COMMUNITY_STATUS_TEXT };", context);
  return { api: context.__api, outbox };
}

// Splits the card at the "Something not right?" disclosure: what a walker sees folded, and what is inside it.
function visibleWithoutDisclosure(html) {
  const folded = html.indexOf('<div class="community-choices"');
  assert.ok(folded > 0, "the card keeps its folded alternatives");
  return { open: html.slice(0, folded), folded: html.slice(folded) };
}

function text(html) {
  return html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#039;/g, "'").replace(/\s+/g, " ");
}

test("the standing-next-to-it correction lives inside the collapsed Something not right? disclosure, not beside Verify", () => {
  const { api } = loadCommunity({ fix: { accuracy: 8 } });
  const { open, folded } = visibleWithoutDisclosure(api.communitySectionHtml(LISTED));
  assert.ok(!/standing next to this tree/.test(text(open)), "nothing about it is visible while the disclosure is folded");
  assert.ok(!/MOVED/.test(open), "and it is not a separate always-visible chip");
  assert.match(open, /aria-expanded="false"[^>]*><span>Something not right\?<\/span>/, "the disclosure is a closed toggle");
  assert.match(open, /<button[^>]*class="community-or community-more"/, "a real button opens it");
  assert.match(text(folded), /I'm standing next to this tree \(log my position\)/);
  assert.match(text(folded), /The tree isn't where the map says/, "opened, the card says this is how to log the real position");
  assert.match(text(folded), /Use this if the map has it in the wrong place/);
  assert.match(folded, /<button[^>]*data-status="MOVED"[^>]*data-community-correct/, "the correction is a real button");
  assert.ok(!/aria-disabled/.test(folded), "an accurate fix leaves the action ready");
  assert.match(folded, /DIFFERENT_TREE/, "the other alternatives sit beside it in the disclosure");
});

test("the correction explains what to do when there is no usable location, inside the disclosure", () => {
  const none = loadCommunity({ fix: null });
  assert.match(text(visibleWithoutDisclosure(none.api.communitySectionHtml(LISTED)).folded), /Turn on location, then stand next to the tree/);
  const poor = loadCommunity({ fix: { accuracy: 90 } });
  const folded = visibleWithoutDisclosure(poor.api.communitySectionHtml(LISTED)).folded;
  assert.match(text(folded), /I'm standing next to this tree/);
  assert.match(text(folded), /Waiting for a more accurate GPS fix/);
  assert.match(folded, /aria-disabled="true"/);
});

function fakeButton(html) {
  const status = { textContent: "" };
  const section = {
    dataset: { communityTarget: "tree:4242", lat: String(LISTED.latitude), lon: String(LISTED.longitude) },
    contains: () => false,
    querySelector: (selector) => (selector === ".community-status" ? status : null),
  };
  return { status, button: { closest: () => section, dataset: { status: "MOVED", needsPosition: "1" } } };
}

test("tapping the correction with an accurate fix reports the tree as moved to where the walker stands", async () => {
  const { api, outbox } = loadCommunity({ fix: { accuracy: 8 } });
  const { button } = fakeButton();
  await api.communityHandleChoice(button);
  assert.equal(outbox.length, 1);
  const payload = outbox[0].payload;
  assert.equal(payload.status, "MOVED");
  assert.equal(payload.target, "tree:4242");
  assert.equal(payload.newLat, WALKER.latitude);
  assert.equal(payload.newLon, WALKER.longitude);
  assert.equal(payload.targetLat, LISTED.latitude);
  assert.equal(payload.targetLon, LISTED.longitude);
  assert.equal(api.communityReadLocal()["tree:4242"].status, "MOVED");
  assert.equal(api.COMMUNITY_STATUS_TEXT.MOVED, "Listed spot looks wrong");
});

test("tapping the correction without an accurate fix sends nothing and says what to do", async () => {
  for (const fix of [null, { accuracy: 90 }]) {
    const { api, outbox } = loadCommunity({ fix });
    const { button, status } = fakeButton();
    await api.communityHandleChoice(button);
    assert.equal(outbox.length, 0);
    assert.match(status.textContent, /Turn on location|more accurate GPS fix/);
  }
});

test("a moved correction made far from the listed spot with an accurate fix is pending review, not far", async () => {
  const { api, outbox } = loadCommunity({ fix: { accuracy: 8 } });
  const { button } = fakeButton();
  await api.communityHandleChoice(button);
  const entry = api.communityReadLocal()["tree:4242"];
  assert.equal(entry.status, "MOVED");
  assert.ok(!entry.far, "the correction counts from where the walker stands, so the log does not say far");
  assert.equal(outbox.length, 1);
  const note = text(api.communityRangeNoteHtml(LISTED.latitude, LISTED.longitude, "MOVED"));
  assert.ok(!/0 coins|outside/.test(note), note);
  assert.match(note, /\+2/, "the chip shows the coins as +2");
  assert.match(api.communityRangeNoteHtml(LISTED.latitude, LISTED.longitude, "MOVED"), /aria-label="up to 2 coins"/, "screen readers hear the up-to wording");
  assert.match(text(api.communityRangeNoteHtml(LISTED.latitude, LISTED.longitude, "NOT_HERE")), /Worth \+2 when you.re within 10m/, "other answers still need the listed spot");
});

test("a moved correction is far unless the accurate fix is within 30 m of the claimed spot", async () => {
  const claim = (offset) => ({ kind: "tree", target: "tree:4242", status: "MOVED", targetLat: LISTED.latitude, targetLon: LISTED.longitude, newLat: WALKER.latitude + offset, newLon: WALKER.longitude, accuracy: 8 });
  const near = loadCommunity({ fix: { accuracy: 8 } });
  assert.ok(!(await near.api.communitySubmitReport(claim(0.0001))).far, "11 m from the fix counts");
  const away = loadCommunity({ fix: { accuracy: 8 } });
  assert.equal((await away.api.communitySubmitReport(claim(0.001))).far, true, "111 m from the fix does not count");
});

// The server pays the adventure reward only within 10 m of the listed position, so a "Pin a bit off" from 10 to 30 m
// is a plain verify and nothing on the card may say otherwise.
test("a pin-off check from more than 10 m on the adventure tree promises no adventure reward", async () => {
  for (const [metres, paid] of [[5, true], [18, false]]) {
    const at = { latitude: LISTED.latitude + metres / 111195, longitude: LISTED.longitude };
    const { api, outbox } = loadCommunity({ fix: { accuracy: 8 }, at });
    const note = text(api.communityRangeNoteHtml(LISTED.latitude, LISTED.longitude, "VERIFIED_OFFSET", true));
    assert.equal(/from this adventure/.test(note), paid, `${metres} m note: ${note}`);
    await api.communitySubmitReport({ kind: "tree", target: "tree:4242", status: "VERIFIED_OFFSET", targetLat: LISTED.latitude, targetLon: LISTED.longitude, newLat: at.latitude, newLon: at.longitude, accuracy: 8, adventure: true });
    assert.equal(Boolean(outbox[0].payload.adventure), paid, `${metres} m payload`);
    assert.equal(/Adventure complete/.test(text(api.communitySectionHtml(LISTED))), paid, `${metres} m summary`);
  }
});

// A pin-off check can be made from up to 30 m, so its Your Finds line must not claim the 10 m of an ordinary verify.
test("Your Finds words a pin-off check by the 30 m it can be made from, and an ordinary verify by 10 m", () => {
  const { api } = loadCommunity({ fix: { accuracy: 8 } });
  const line = (status) => api.communityFindPoints({ id: "report-0001", kind: "tree", status }, "pending").earned[0][0];
  assert.equal(line("VERIFIED_OFFSET"), "Verified a tree within 30m of its pin");
  assert.equal(line("VERIFIED"), "Verified a tree you stood next to within 10m");
});
