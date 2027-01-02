// @ts-check
// The Community tab's face, the points total in the nav, and the celebration when points are earned
// (spec/spec-community.md, "Nav avatar and points total"). Functional journeys first, then the screen-state
// snapshots; their baselines are written by CI, never by hand. Everything the page asks the network for is
// mocked at the boundary, and nothing here waits with a timer: the recorder below watches the nav from inside
// the page, frame by frame, and the specs wait on what it saw.
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, denyGeolocationUnlessGranted, gotoAndWaitForMap, FIXTURE_TREE, waitForFrames, waitForUiToSettle, settleMapIconsAndDraw, openMapSetup } = require("./helpers");

const OVERLAY = "**/api/community/overlay**";
const ME = "**/api/auth/me";
const LINK = "**/api/auth/link";
const REPORT = "**/api/community/report";
const FEATURES = "**/api/features**";
const PICTURES = "**/pictures.example.test/**";
const PICTURE = "https://pictures.example.test/sam.png";
const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
const TREE_PATH = `/nearby#tree=${FIXTURE_TREE.hashKey}`;
const VERIFY = "[data-action='community-report'][data-status='VERIFIED']";
const CARD = "#inspectorBody .community-check";
const PILL_COIN = "#navPoints .nav-points-coin-slot img.nav-points-coin";
const TABS = ["nearbyToggle", "exploreToggle", "searchToggle", "reportToggle", "settingsToggle"];

// A small face (head and shoulders on blue), 32px square: what the provider's picture URL answers with.
const FACE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAc0lEQVR42u3VWw0AIQxE0dGFJkShYhUgCAe7BlheoR1I5qPf9ySEFiE+L3MggADXAUpOzTEF9OIrCOyOzyJgEZ9BCCCAAHcA6IvoiFV8xDGin2PaE1B/wWp8FAHL+AgC1vEeAh7xFgJe8T+EAPCM1xB0wAc9lew3r+93rgAAAABJRU5ErkJggg==",
  "base64",
);

const SAM = { signedIn: true, name: "Sam Walker", account: "acct-sam", picture: PICTURE };

const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const scoreOf = (points, extra = {}) => ({ generatedAt: 1, points, reports: 0, verified: points, confirmed: 0, validated: 0, fixed: 0, keptRank: 0, ...extra });

// An earn of two coins counts up one at a time, and the pill may be seen at the middle number or not, so the digits are
// required to start and end where they should and only ever climb, not to show every step. That the model really
// passes through the middle number (6, 7, 8) is proven by the unit test "a two-coin count-up steps through the middle number".
function expectCountsUp(numbers, from, to) {
  const climbed = numbers.map(Number);
  expect(climbed[0]).toBe(from);
  expect(climbed[climbed.length - 1]).toBe(to);
  expect(climbed).toEqual([...climbed].sort((a, b) => a - b));
  expect(climbed.every((n) => n >= from && n <= to)).toBe(true);
}

// --- Setting the page up -------------------------------------------------------------------------------------

// What the server answers: the feature gate, who is signed in, the score, and where reports land.
// `score` is an object, or a function of the device id the page asked about. `me` can be held (the identity
// answer waits for `releaseMe`), refused (500) or dropped (abort); the link request can be held too.
async function mockServer(page, { points = 0, me = { signedIn: false }, community = true, picture = "face", holdMe = false, holdLink = false, meMode = "answer", linkMode = "ok" } = {}) {
  const server = {
    me,
    meMode,
    linkMode,
    community,
    score: scoreOf(points),
    posted: [],
    links: [],
    meRequests: 0,
    holdMe: null,
    releaseMe: () => {},
    holdLink: null,
    releaseLink: () => {},
    refuseLinkFor: new Set(),
    pictureRequests: [],
    picture,
    onReport: null,
  };
  if (holdMe) server.holdMe = new Promise((resolve) => { server.releaseMe = resolve; });
  if (holdLink) server.holdLink = new Promise((resolve) => { server.releaseLink = resolve; });
  await page.route(FEATURES, (route) => route.fulfill(json({ community: server.community })));
  await page.route(OVERLAY, (route) => {
    const url = new URL(route.request().url());
    const device = url.searchParams.get("me");
    if (!device) return route.fulfill(json({ generatedAt: 1, entries: {} }));
    if (url.searchParams.get("list")) return route.fulfill(json({ generatedAt: 1, reports: [] }));
    return route.fulfill(json(typeof server.score === "function" ? server.score(device) : server.score));
  });
  await page.route(ME, async (route) => {
    server.meRequests += 1;
    if (server.holdMe) await server.holdMe;
    // (A question the page has already given up on cannot be answered; that is not an error here.)
    try {
      if (server.meMode === "abort") return await route.abort();
      if (server.meMode === "500") return await route.fulfill(json({ error: "down" }, 500));
      return await route.fulfill(json(server.me));
    } catch {}
  });
  await page.route(LINK, async (route) => {
    const { deviceId } = route.request().postDataJSON();
    server.links.push(deviceId);
    if (server.holdLink) await server.holdLink;
    if (server.linkMode === "abort") return route.abort();
    if (server.linkMode === "full") return route.fulfill(json({ error: "This account already has the most devices it can link." }, 409));
    if (server.linkMode === "503") return route.fulfill(json({ error: "Service unavailable" }, 503));
    return server.refuseLinkFor.has(deviceId)
      ? route.fulfill(json({ error: "This device is already linked to another account." }, 409))
      : route.fulfill(json({ ok: true }));
  });
  await page.route(REPORT, (route) => {
    const report = route.request().postDataJSON();
    server.posted.push(report);
    if (server.onReport) server.onReport(report);
    return route.fulfill(json({ ok: true }));
  });
  await page.route(PICTURES, (route) => {
    server.pictureRequests.push({ url: route.request().url(), referer: route.request().headers().referer || "" });
    if (server.picture === "fail") return route.abort();
    if (server.picture === "hang") return new Promise(() => {});
    return route.fulfill({ status: 200, contentType: "image/png", body: FACE });
  });
  return server;
}

// Local storage as it is when the page opens, written once (a reload keeps whatever the app has stored since).
// Unless a test wants the page's own score refresh at load + 1 s, the stored score is marked fresh so that
// refresh stays away: a test then controls exactly when the score moves.
async function seed(page, entries, { freshScore = true } = {}) {
  await page.addInitScript(({ entries, freshScore }) => {
    if (localStorage.getItem("seeded-points-hud")) return;
    localStorage.setItem("seeded-points-hud", "1");
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
    if (freshScore) localStorage.setItem("ff-community-score-at-v1", String(Date.now()));
  }, { entries, freshScore });
}

// The app, ready (map and data loaded). With `quick` only the page's load is waited for: for the journeys about
// the moments before the identity answer, which a held request must not outlast (the page gives up on it after 6 s).
async function openApp(page, { path = "/nearby", points = 7, serverPoints = points, community = true, account = null, me = { signedIn: false }, stored = {}, freshScore = true, picture = "face", holdMe = false, holdLink = false, quick = false, linked = true, meMode = "answer", linkMode = "ok" } = {}) {
  const server = await mockServer(page, { points: serverPoints ?? 0, me, community, picture, holdMe, holdLink, meMode, linkMode });
  await seed(page, {
    "ff-features-v1": { community },
    ...(points === null ? {} : { "ff-community-score-v1": scoreOf(points) }),
    ...(account ? { "ff-community-account-v1": account } : {}),
    // A remembered signed-in account is one whose device was linked here: that link saved its device record.
    ...(account && account.signedIn && account.account && linked ? { "ff-community-device-v1": "primary".padEnd(24, "0"), "ff-community-account-devices-v1": { [account.account]: "primary".padEnd(24, "0") } } : {}),
    ...stored,
  }, { freshScore });
  if (quick) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await denyGeolocationUnlessGranted(page);
    await page.goto(path);
    await page.waitForFunction(() => document.readyState === "complete" && typeof pointsHudState !== "undefined" && pointsHudState.wired);
  } else {
    await setup(page, path);
  }
  return server;
}

// Before the page loads: from inside it, note everything the nav's points total does. The page is watched for
// changes (so nothing between two frames is missed) and, once a celebration starts, frame by frame.
async function watchPoints(page) {
  await page.addInitScript(() => {
    const rec = {
      numbers: [], // each different number the visible pill showed, in order
      avatarSrcs: [], // each different picture address the Community tab had on an image
      firstShown: null, // what the nav looked like the first time the pill was visible
      pairs: [], // each different "total|picture" the visible pill and the Community tab showed together
      firstShownAt: null, // when (performance.now) the pill was first visible
      meStartedAt: null, // when (performance.now) the page first asked who is signed in
      sawChip: false,
      sawPiece: false, // any leaf of the leaf pop or treasure
      maxCoins: 0, // most coins seen in the flight layer at once
      coinOrigins: [], // where each big coin first appeared (its centre, in viewport pixels), and which layer held it
      sawPulse: false, // the score digits were animating (pulsing) at some frame
      sawCelebrating: false,
      sawReward: false,
      chipOrigins: [], // the text of each "+N" chip as it first appeared, and which layer held it
      announced: { points: [], community: [] },
      announceLog: [], // { region, text, t } for every different message, with when it was written
      frames: [],
      started: false,
      finished: false,
      stop: false,
    };
    window.__pointsRec = rec;
    // When the page asks who is signed in (the network boundary, noted and passed on untouched).
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input && input.url;
      if (url && /\/api\/auth\/me/.test(url) && rec.meStartedAt === null) rec.meStartedAt = performance.now();
      return realFetch(input, init);
    };
    document.addEventListener("click", (event) => {
      const button = event.target && event.target.closest ? event.target.closest("button") : null;
      if (button) window.__pressedButton = button;
    }, true);
    const seenChips = new WeakSet();
    const note = () => {
      const root = document.getElementById("navPoints");
      const img = document.querySelector("#reportToggle img.nav-avatar");
      if (img && img.getAttribute("src") && rec.avatarSrcs[rec.avatarSrcs.length - 1] !== img.getAttribute("src")) rec.avatarSrcs.push(img.getAttribute("src"));
      if (root && !root.hidden) {
        const num = root.querySelector(".nav-points-num");
        if (num && rec.numbers[rec.numbers.length - 1] !== num.textContent) rec.numbers.push(num.textContent);
        if (!rec.firstShown) {
          rec.firstShown = { number: num ? num.textContent : null, avatarSrc: img ? img.getAttribute("src") : null };
          rec.firstShownAt = performance.now();
        }
        const pair = `${num ? num.textContent : ""}|${img ? img.getAttribute("src") || "" : ""}`;
        if (rec.pairs[rec.pairs.length - 1] !== pair) rec.pairs.push(pair);
        if (root.dataset.celebrating) rec.sawCelebrating = true;
        if (root.classList.contains("is-reward")) rec.sawReward = true;
              }
      rec.maxCoins = Math.max(rec.maxCoins, document.querySelectorAll("#pointsHudLayer .points-hud-coin").length);
      if (document.querySelector(".points-hud-leaf")) rec.sawPiece = true;
      for (const chip of document.querySelectorAll(".points-hud-chip")) {
        rec.sawChip = true;
        if (seenChips.has(chip)) continue;
        seenChips.add(chip);
        rec.chipOrigins.push({ text: chip.textContent, layer: chip.parentElement ? chip.parentElement.id : "" });
      }
      for (const coin of document.querySelectorAll(".points-hud-hero")) {
        if (seenChips.has(coin)) continue;
        seenChips.add(coin);
        const box = coin.getBoundingClientRect();
        // Where the pressed button is at this very moment (the check card re-flows as the check is saved, so its
        // position before the press is not where the coin is put).
        const pressed = window.__pressedButton && window.__pressedButton.isConnected ? window.__pressedButton.getBoundingClientRect() : null;
        rec.coinOrigins.push({
          x: box.left + box.width / 2,
          y: box.top + box.height / 2,
          layer: coin.parentElement ? coin.parentElement.id : "",
          pressed: pressed ? { x: pressed.left + pressed.width / 2, y: pressed.top + pressed.height / 2 } : null,
        });
        // A test can ask for the coin to be held at the start of its flight, to look at it at chosen moments.
        if (window.__holdCoin && !window.__heldCoin) {
          const animation = coin.getAnimations()[0];
          if (animation) { animation.pause(); window.__heldCoin = { coin, animation }; rec.held = true; }
        }
      }
      for (const [key, id] of [["points", "pointsHudAnnounce"], ["community", "communityAnnounce"]]) {
        const el = document.getElementById(id);
        const text = el ? el.textContent || "" : "";
        if (text && rec.announced[key][rec.announced[key].length - 1] !== text) {
          rec.announced[key].push(text);
          rec.announceLog.push({ region: key, text, t: performance.now() });
        }
      }
      if (rec.sawChip || rec.sawCelebrating || rec.sawReward) rec.started = true;
    };
    new MutationObserver(note).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    const centre = (el) => { const box = el.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; };
    const frame = () => {
      if (rec.stop || rec.finished) return;
      note();
      if (rec.started) {
        const root = document.getElementById("navPoints");
        const body = root && root.querySelector(".nav-points-body");
        const num = root && root.querySelector(".nav-points-num");
        const nav = document.querySelector("nav.inspector-actions");
        const scroller = document.querySelector(".inspector-scroll");
        if (num && num.getAnimations().length) rec.sawPulse = true;
        const f = {
          number: num ? num.textContent : null,
          total: root ? root.dataset.total || null : null,
          celebrating: Boolean(root && root.dataset.celebrating),
          navCelebrating: Boolean(nav && nav.classList.contains("is-celebrating")),
          reward: Boolean(root && root.classList.contains("is-reward")),
          pieces: document.querySelectorAll(".points-hud-leaf").length,
          tones: [...new Set([...document.querySelectorAll(".points-hud-leaf")].map((p) => p.dataset.tone))],
          chips: [...document.querySelectorAll(".points-hud-chip")].map((chip) => ({ text: chip.textContent, ...centre(chip) })),
          pill: body ? centre(body) : null,
          focusInHud: Boolean(document.activeElement && document.activeElement.closest && document.activeElement.closest("#navPoints, #pointsHudLayer, #pointsHudAnnounce")),
          scroll: scroller ? scroller.scrollTop : null,
        };
        rec.frames.push(f);
        f.coins = document.querySelectorAll("#pointsHudLayer .points-hud-coin").length;
        if (!f.celebrating && !f.reward && !f.chips.length && !f.pieces && !f.coins) rec.finished = true;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    // A second celebration in the same page starts the record afresh.
    window.__pointsRecReset = () => {
      rec.frames = [];
      rec.chipOrigins = [];
      rec.coinOrigins = [];
      rec.announced = { points: [], community: [] };
      rec.announceLog = [];
      rec.sawChip = false;
      rec.sawPiece = false;
      rec.maxCoins = 0;
      rec.sawPulse = false;
      rec.sawCelebrating = false;
      rec.sawReward = false;
      rec.started = false;
      rec.finished = false;
      rec.numbers = rec.numbers.slice(-1);
      requestAnimationFrame(frame);
    };
  });
}

const readRecord = (page) => page.evaluate(() => window.__pointsRec);
const resetRecord = (page) => page.evaluate(() => window.__pointsRecReset());

// The celebration ran and is over: the coin landed, the leaves are gone, nothing is left celebrating.
async function celebrationFinished(page) {
  await page.waitForFunction(() => window.__pointsRec.finished);
  return readRecord(page);
}

// "Nothing should happen": the page gets some real frames to do the wrong thing, then the record is read.
async function celebrationNeverStarted(page) {
  await waitForFrames(page, 40);
  return page.evaluate(() => { window.__pointsRec.stop = true; return window.__pointsRec; });
}

// The earn's announcement is written once the Community region's "Verified. Thanks" has been read, a few seconds
// after the check; wait for `count` of them to have been made (the page's own timing, not a number here).
async function announcementsMade(page, count) {
  await page.waitForFunction((n) => window.__pointsRec.announced.points.length >= n, count);
  return readRecord(page);
}

// The pill as it is settled: the visible digits, the number's data, and what a screen reader hears.
async function expectPoints(page, digits, spoken) {
  const pill = page.locator("#navPoints");
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute("data-total", digits.replace(/,/g, ""));
  await expect(pill.locator(".nav-points-num")).toHaveText(digits);
  await expect(pill).toMatchAriaSnapshot(`- text: ${spoken}`);
}

async function expectCelebrationOver(page) {
  await expect(page.locator("#navPoints")).not.toHaveAttribute("data-celebrating", /.*/);
  await expect(page.locator("nav.inspector-actions")).not.toHaveClass(/is-celebrating/);
  await expect(page.locator("#pointsHudLayer > *")).toHaveCount(0);
}

// The nav before the pill and the face are (or are not) there: the tabs' boxes and the highlight behind the current one.
function navLayout(page) {
  return page.evaluate((ids) => {
    const box = (el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100); };
    const nav = document.querySelector("nav.inspector-actions");
    const style = getComputedStyle(nav);
    return {
      tabs: Object.fromEntries(ids.map((id) => [id, box(document.getElementById(id))])),
      highlight: box(document.querySelector(".nav-highlight")),
      vars: ["--nav-highlight-x", "--nav-highlight-y", "--nav-highlight-width", "--nav-highlight-height"].map((name) => style.getPropertyValue(name).trim()),
      nav: box(nav),
    };
  }, TABS);
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Lets the held identity answer through. The page gives up on a question after 6 s; if it already has, coming back
// online makes it ask again, and that second question is answered at once.
async function answerIdentity(page, server) {
  server.releaseMe();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
}

// The pill floats above the Community tab, in the nav bar's space: horizontally centred over the tab, straddling the nav card's
// top edge, never over the icon's centre (the face) or the labels, nor the Settings update dot, and fully on screen.
// A tap at its centre lands on the pill itself (it opens Community, like the tab); its ring and confetti take no taps.
async function expectBadgeOnFace(page, label, { dot = false, dialog = false } = {}) {
  const g = await page.evaluate(() => {
    const rect = (el) => el.getBoundingClientRect();
    const badge = rect(document.querySelector("#navPoints .nav-points-body"));
    const tabEl = document.getElementById("reportToggle");
    const nav = rect(document.querySelector("nav.inspector-actions"));
    const meets = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const shown = [...tabEl.querySelectorAll(".nav-icon")].find((el) => getComputedStyle(el).display !== "none");
    const icon = rect(shown);
    const tab = rect(tabEl);
    const settings = document.getElementById("settingsToggle");
    const st = rect(settings);
    const dotBox = { left: st.left + 4.5, top: st.top + 4.5, right: st.left + 12.5, bottom: st.top + 12.5 };
    const coin = document.querySelector("#navPoints .nav-points-coin");
    const hit = document.elementFromPoint(badge.left + badge.width / 2, badge.top + badge.height / 2);
    return {
      inViewport: badge.left >= 0 && badge.top >= 0 && badge.right <= innerWidth && badge.bottom <= innerHeight,
      centreOffset: Math.abs(badge.left + badge.width / 2 - (tab.left + tab.width / 2)),
      above: badge.top < nav.top,
      overIcon: meets(badge, icon),
      coversCentre: icon.left + icon.width / 2 >= badge.left && icon.left + icon.width / 2 <= badge.right && icon.top + icon.height / 2 >= badge.top && icon.top + icon.height / 2 <= badge.bottom,
      meetsLabel: meets(badge, rect(tabEl.querySelector(".nav-label"))),
      meetsSettingsLabel: meets(badge, rect(settings.querySelector(".nav-label"))),
      meetsDot: meets(badge, dotBox),
      takesTap: Boolean(hit && hit.closest("#navPoints")),
      hitInDialog: Boolean(hit && hit.closest("[role=dialog]")),
      coin: coin ? { hidden: coin.getAttribute("aria-hidden"), before: Boolean(coin.compareDocumentPosition(document.querySelector("#navPoints .nav-points-num")) & Node.DOCUMENT_POSITION_FOLLOWING), width: rect(coin).width } : null,
    };
  });
  expect(g.inViewport, `${label}: fully on screen`).toBe(true);
  expect(g.above, `${label}: rises above the nav card's top edge`).toBe(true);
  expect(g.centreOffset, `${label}: centred over the Community tab`).toBeLessThanOrEqual(1.5);
  expect(g.overIcon, `${label}: over the icon`).toBe(false);
  expect(g.coversCentre, `${label}: covers the icon centre`).toBe(false);
  expect(g.meetsLabel, `${label}: meets the Community label`).toBe(false);
  expect(g.meetsSettingsLabel, `${label}: meets the Settings label`).toBe(false);
  expect(g.takesTap, dialog ? `${label}: a tap at the pill's centre is blocked by the open dialog` : `${label}: a tap at the pill's centre lands on the pill`).toBe(!dialog);
  if (dialog) expect(g.hitInDialog, `${label}: the dialog covers the pill's centre`).toBe(true);
  expect(g.coin, `${label}: has a coin`).not.toBeNull();
  expect(g.coin.hidden, `${label}: the coin is decorative`).toBe("true");
  expect(g.coin.before, `${label}: the coin comes before the number`).toBe(true);
  expect(g.coin.width, `${label}: the coin is small`).toBeGreaterThan(9);
  expect(g.coin.width, `${label}: the coin is small`).toBeLessThanOrEqual(16);
  if (dot) expect(g.meetsDot, `${label}: covers the Settings update dot`).toBe(false);
}

// --- Getting to a check ---------------------------------------------------------------------------------------

// Far from the thing (or with no location) the check is the quiet row. Unfold it first, as a walker would;
// a no-op once the card is open or answered.
async function openCheck(page) {
  await page.locator(`${CARD}`).first().waitFor({ state: "attached" });
  const toggle = page.locator("#inspectorBody .community-quiet-toggle");
  if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
}

async function standNextToTree(page) {
  await page.evaluate((recordNumber) => {
    const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === recordNumber);
    state.userLocation = { latitude: tree.latitude, longitude: tree.longitude, accuracy: 5, isDefault: false, point: projectLonLat(tree.longitude, tree.latitude) };
    // A real GPS fix presents the card for the new distance; do the same, rather than leave it to whichever
    // presentation pass happens to run next.
    communityUpdatePresentation();
  }, FIXTURE_TREE.recordNumber);
  // Standing at the tree promotes the folded quiet row to the full card. Wait for that to finish, so no helper
  // reads the card (or presses its toggle) while it is still turning over. The "You're at the tree" cue is hidden
  // once the tree is already reported, and that card carries no tier, so wait on either.
  await expect(page.locator(`${CARD}[data-tier="near"], ${CARD} .community-head-reported`).first()).toBeAttached();
  await expect(page.locator("#inspectorBody .community-quiet-toggle")).toBeHidden();
  await waitForUiToSettle(page);
}

// The walker at the fixture tree with its check open: the Verify button, scrolled into view and settled.
async function readyToVerify(page) {
  await standNextToTree(page);
  await openCheck(page);
  const verify = page.locator(VERIFY);
  await expect(verify).toBeVisible();
  // Mid-sheet and clear of the nav, so pressing it does not scroll it away from where it was measured.
  await verify.evaluate((el) => el.scrollIntoView({ block: "center" }));
  return verify;
}

// Moves the mocked GPS to `metres` due north of the open location and waits for the app to take the fix.
async function walkTo(page, context, metres, accuracy = 5) {
  const spot = await page.evaluate(([m, acc]) => ({
    latitude: state.selected.item.latitude + m / 111320,
    longitude: state.selected.item.longitude,
    accuracy: acc,
  }), [metres, accuracy]);
  await context.setGeolocation(spot);
  await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6 && state.userLocation.accuracy === s.accuracy, spot);
}

// ============================================================================================================
// The face on the Community tab, and the pill that shows the points total
// ============================================================================================================

test.describe("Community tab face and points total", () => {
  test("signed out with Community on, the tab keeps its standard icon and the nav shows the points total", async ({ page }) => {
    await openApp(page, { points: 7 });
    const tab = page.locator("#reportToggle");
    await expect(tab).toHaveAccessibleName("Community");
    await expect(tab.locator("svg.nav-icon")).toBeVisible();
    await expect(tab.locator("img")).toHaveCount(0);
    await expectPoints(page, "7", "7 coins");
    await expect(page.locator("#navPoints .nav-points-body")).not.toHaveClass(/is-zero/);
  });

  for (const [stored, digits, spoken] of [[1, "1", "1 coin"], [12345, "12,345", "12,345 coins"]]) {
    test(`a stored total of ${stored === null ? "nothing" : stored} reads ${spoken} on the pill`, async ({ page }) => {
      await openApp(page, { points: stored });
      await expectPoints(page, digits, spoken);
      // Nothing earned yet rests in the muted look; gold means a reward.
      const body = page.locator("#navPoints .nav-points-body");
      await expect(body).not.toHaveClass(/is-zero/);
    });
  }

  test("signing in puts the person's face on the Community tab, and signing out puts the standard icon back", async ({ page }) => {
    const server = await openApp(page, { me: SAM });
    const tab = page.locator("#reportToggle");
    const face = tab.locator("img.nav-avatar");
    await expect(face).toBeVisible();
    await expect(tab.locator("svg.nav-icon")).toBeHidden();
    await expect(tab).toHaveAccessibleName("Community");
    await expect(face).toHaveAttribute("alt", "");
    // The face is the size of the other tabs' icons, give or take the ring around it, and it was fetched without
    // telling the provider where from.
    const faceBox = await face.boundingBox();
    const iconBox = await page.locator("#searchToggle svg.nav-icon").boundingBox();
    expect(faceBox.width).toBe(faceBox.height);
    expect(Math.abs(faceBox.width - iconBox.width)).toBeLessThanOrEqual(3);
    expect(server.pictureRequests).toHaveLength(1);

    // Signed out elsewhere: opening Community asks who is signed in, and the face goes with the answer.
    server.me = { signedIn: false };
    await tab.click();
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your coins with you");
    await expect(tab.locator("img")).toHaveCount(0);
    await expect(tab.locator("svg.nav-icon")).toBeVisible();
    await expect(tab).toHaveAccessibleName("Community");

    // And it stays gone: a cold load afterwards does not bring the last person's face back.
    await page.reload();
    await expect(page.locator("#navPoints")).toBeVisible();
    await expect(tab.locator("svg.nav-icon")).toBeVisible();
    await waitForFrames(page, 10);
    await expect(tab.locator("img")).toHaveCount(0);
  });

  test("the picture is requested without telling the provider which page asked", async ({ page }) => {
    const server = await openApp(page, { me: SAM });
    await expect(page.locator("#reportToggle img.nav-avatar")).toBeVisible();
    expect(server.pictureRequests.map((r) => r.referer)).toEqual([""]);
  });

  test("a picture that fails to load leaves the standard icon, never a broken image", async ({ page }) => {
    const server = await openApp(page, { account: SAM, me: SAM, picture: "fail" });
    await expect.poll(() => server.pictureRequests.length).toBeGreaterThan(0);
    const tab = page.locator("#reportToggle");
    await expect(tab.locator("img")).toHaveCount(0);
    await expect(tab.locator("svg.nav-icon")).toBeVisible();
    await expect(tab).toHaveAccessibleName("Community");
  });

  for (const [what, picture] of [
    ["a plain http address", "http://pictures.example.test/sam.png"],
    ["a javascript: address", "javascript:alert(1)"],
    ["an https address over 300 characters", `https://pictures.example.test/${"a".repeat(300)}.png`],
  ]) {
    test(`a signed-in person whose picture is ${what} keeps the standard icon`, async ({ page }) => {
      const server = await openApp(page, { account: { ...SAM, picture }, me: { ...SAM, picture } });
      // The device is linked once the answer about who is signed in has been taken in; then any picture has had its chance.
      await expect.poll(() => server.links.length).toBeGreaterThan(0);
      await waitForFrames(page, 20);
      const tab = page.locator("#reportToggle");
      await expect(tab.locator("img")).toHaveCount(0);
      await expect(tab.locator("svg.nav-icon")).toBeVisible();
      expect(server.pictureRequests).toEqual([]);
    });
  }

  test("a new person has no points badge on the Community tab until their first coin", async ({ page }) => {
    await openApp(page, { points: 0 });
    await expect(page.locator("#reportToggle .nav-label")).toHaveText("Community");
    await expect(page.locator("#navPoints")).toBeHidden();
    await expect(page.locator("#reportToggle")).not.toHaveAttribute("aria-describedby", /.+/);
  });

  test("the points badge says what it counts when hovered", { tag: "@desktop" }, async ({ page }) => {
    await openApp(page, { points: 7 });
    await expectPoints(page, "7", "7 coins");
    await expect(page.locator("#navPoints")).toHaveAttribute("title", "7 coins earned from checking trees and places");
  });

  test("with Community off there is no face and no points total, and the tab is Feedback with its own icon", async ({ page }) => {
    await openApp(page, { community: false, account: SAM, me: SAM, points: 7 });
    const tab = page.locator("#reportToggle");
    await expect(tab.locator(".nav-label")).toHaveText("Feedback");
    await expect(tab).toHaveAccessibleName("Feedback");
    await expect(page.locator("#navPoints")).toBeHidden();
    await expect(tab.locator("img")).toHaveCount(0);
    await expect(tab.locator("svg.nav-icon")).toBeVisible();
  });

  for (const width of [320, 390, 1280]) {
    test(`at ${width} px the points pill is on every screen, above the Community tab with a coin, clear of the icon and the labels, and centred on it`, { tag: width === 1280 ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 700 ? 700 : 720 });
      await openApp(page, { points: 7 });
      const check = async (label, options = {}) => {
        await expectPoints(page, "7", "7 coins");
        // Pre-existing, not the badge's: focusing something can scroll the shell (.map-stage) by its 105 px of overflow
        // under touch emulation and carry the whole nav off the top, with or without the badge (same on main). It is
        // noted and put back, so the badge is measured where the nav belongs; an issue tracks the scroll itself.
        const scrolled = await page.evaluate(() => { const stage = document.querySelector(".map-stage"); const was = stage.scrollTop; stage.scrollTop = 0; return was; });
        if (scrolled) test.info().annotations.push({ type: "pre-existing shell scroll", description: `${label}: .map-stage scrollTop was ${scrolled}` });
        await expectBadgeOnFace(page, label, options);
      };

      await check("Nearby");
      await page.click("#searchToggle");
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      await check("Search");
      await page.fill("#mapSearchInput", FIXTURE_TREE.tagNumber);
      await page.locator("#mapSearchResults .nearest-item").first().click();
      await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
      await check("a tree's detail");
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "Railway Bell");
      await page.locator("#mapSearchResults .nearest-item").first().click();
      await expect(page.locator(".community-check-place")).toBeVisible();
      await check("a place");
      await page.click("#nearbyToggle");
      await openMapSetup(page);
      await expect(page.getByRole("dialog", { name: "Map setup" })).toBeVisible();
      await check("Filters (the map setup dialog)", { dialog: true });
      await page.getByRole("button", { name: "Close map setup" }).click();
      await expect(page.getByRole("dialog", { name: "Map setup" })).toBeHidden();
      await page.click("#settingsToggle");
      await expect(page.locator("#settingsAccount")).toBeVisible();
      await check("Settings");
      // Tapping the pill opens Community, the same as the tab; here the test clicks the tab.
      await page.locator("#reportToggle").click();
      await expect(page.locator(".community-contributions")).toBeVisible();
      await expect(page.locator("#reportToggle")).toHaveClass(/screen-active/);
      await check("Community");
    });
  }

  test("with a six-digit total the Community tab still shows keyboard focus, and the badge does not take it", async ({ page }) => {
    await openApp(page, { points: 123456 });
    await expectPoints(page, "123,456", "123,456 coins");
    await page.locator("#settingsToggle").focus();
    await page.keyboard.press("Tab");
    const tab = page.locator("#reportToggle");
    await expect(tab).toBeFocused();
    expect(await tab.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
  });

  test("the points pill sits above the Community tab with a decorative coin, which keeps its name and is described by the total", async ({ page }) => {
    await openApp(page, { points: 7 });
    const tab = page.locator("#reportToggle");
    await expect(tab.locator("#navPoints")).toHaveCount(0);
    await expect(tab).toHaveAccessibleName("Community");
    await expect(tab).toHaveAccessibleDescription("7 coins");
    await expect(page.locator("#navPoints img.nav-points-coin")).toHaveCount(1);
    await expect(page.locator("#navPoints svg")).toHaveCount(0);
    await expect(page.locator("#navPoints img.nav-points-coin")).toHaveAttribute("aria-hidden", "true");
    await expect(page.locator("#navPoints img.nav-points-coin")).toHaveAttribute("alt", "");
    await expect(page.locator("#navPoints .nav-points-num")).toHaveText("7");
    await expect(page.locator("#navPoints .nav-points-text")).toHaveText("7 coins");
    await expectBadgeOnFace(page, "7 coins");
  });

  test("tapping the points pill opens Community, like the tab", async ({ page }) => {
    await openApp(page, { points: 7 });
    const tab = page.locator("#reportToggle");
    await expect(tab).not.toHaveClass(/screen-active/);
    const box = await page.locator("#navPoints .nav-points-body").boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(tab).toHaveClass(/screen-active/);
  });

  test("the points badge appears gold with the first point, and is not there at zero", async ({ page }) => {
    await openApp(page, { points: 0 });
    await expect(page.locator("#navPoints")).toBeHidden();
    await page.evaluate((score) => { localStorage.setItem("ff-community-score-v1", JSON.stringify(score)); pointsHudSync(); }, scoreOf(1));
    await expectPoints(page, "1", "1 coin");
    await expect(page.locator("#navPoints .nav-points-body")).not.toHaveClass(/is-zero/);
  });
});

// ============================================================================================================
// Geometry: the pill never meets a tab, whatever it says and however big the text is
// ============================================================================================================

test.describe("Points total geometry", () => {
  const TOTALS = [[1, "1", "1 coin"], [7, "7", "7 coins"], [12345, "12,345", "12,345 coins"], [123456, "123,456", "123,456 coins"], [1234567, "1,234,567", "1,234,567 coins"]];

  for (const zoomed of [false, true]) {
    for (const width of [320, 390, 1280]) {
      test(`at ${width} px${zoomed ? " with the text at 200%" : ""} the pill stays on screen above the Community tab, clear of the icon, the labels and the update dot, for totals from 1 to 1,234,567`, { tag: width === 1280 ? "@desktop" : [] }, async ({ page }) => {
        await page.setViewportSize({ width, height: width < 700 ? 700 : 720 });
        await openApp(page, { points: 1 });
        if (zoomed) await page.addStyleTag({ content: "html { font-size: 200%; }" });
        // An update is waiting, so the Settings tab carries its dot.
        await page.evaluate(() => document.getElementById("settingsToggle").classList.add("has-update"));
        for (const [total, digits, spoken] of TOTALS) {
          await page.evaluate((score) => { localStorage.setItem("ff-community-score-v1", JSON.stringify(score)); pointsHudSync(); }, scoreOf(total));
          await expectPoints(page, digits, spoken);
          await expectBadgeOnFace(page, `${digits} points`, { dot: true });
        }
      });
    }
  }

  test("the tabs are exactly where they were once the pill and the face have appeared", async ({ page }) => {
    // Before: a remembered account the server has not confirmed, so no pill and no face. After: both.
    const server = await openApp(page, { account: SAM, me: SAM, holdMe: true, quick: true });
    await expect(page.locator("#navPoints")).toBeHidden();
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    await waitForFrames(page, 5);
    const before = await navLayout(page);
    await answerIdentity(page, server);
    await expect(page.locator("#reportToggle.has-avatar")).toHaveCount(1);
    await expectPoints(page, "7", "7 coins");
    await waitForFrames(page, 5);
    const after = await navLayout(page);
    expect(after.tabs).toEqual(before.tabs);
    expect(after.nav).toEqual(before.nav);
    expect(after.highlight).toEqual(before.highlight);
    expect(after.vars).toEqual(before.vars);
  });
});

// ============================================================================================================
// Identity: the nav fails closed until /api/auth/me has answered
// ============================================================================================================

test.describe("Identity and the nav", () => {
  const PRIMARY = "primary".padEnd(24, "0");
  const ADA_DEVICE = "adadevice".padEnd(24, "0");
  const ADA_PICTURE = "https://pictures.example.test/ada.png";
  const BEN_PICTURE = "https://pictures.example.test/ben.png";
  const ADA = { signedIn: true, name: "Ada", account: "acct-ada", picture: ADA_PICTURE };
  const BEN = { signedIn: true, name: "Ben", account: "acct-ben", picture: BEN_PICTURE };
  // A browser last used by Ada: her face is cached, her device holds 40 coins and the browser's own id holds 5.
  const lastUsedByAda = {
    "ff-community-device-v1": PRIMARY,
    "ff-community-account-v1": ADA,
    "ff-community-account-devices-v1": { "acct-ada": ADA_DEVICE },
    "ff-community-linked-v1": `${ADA_DEVICE}|acct-ada`,
    "ff-community-score-v1": scoreOf(5),
    [`ff-community-score-v1:${ADA_DEVICE}`]: scoreOf(40),
  };
  const scores = (device) => (device === PRIMARY ? scoreOf(5) : device === ADA_DEVICE ? scoreOf(40) : scoreOf(12));

  async function openAsAda(page, answer, { refuseLinkFor = [], holdLink = false, path = "/nearby" } = {}) {
    await watchPoints(page);
    const server = await openApp(page, { path, points: null, me: answer, stored: lastUsedByAda, holdMe: true, holdLink, quick: true });
    server.refuseLinkFor = new Set(refuseLinkFor);
    server.score = scores;
    await expect.poll(() => server.meRequests).toBeGreaterThan(0);
    return server;
  }

  async function expectNeutral(page, server) {
    const tab = page.locator("#reportToggle");
    await expect(page.locator("#navPoints")).toBeHidden();
    await expect(tab.locator("img")).toHaveCount(0);
    await expect(tab).not.toHaveClass(/has-avatar/);
    await expect(tab.locator("svg.nav-icon")).toBeVisible();
    await expect(tab).toHaveAccessibleName("Community");
    expect(server.pictureRequests).toEqual([]);
  }

  test("a remembered signed-in account shows no face and no total while /api/auth/me is unanswered, and both appear once it answers", async ({ page }) => {
    await watchPoints(page);
    const server = await openApp(page, { account: SAM, me: SAM, points: 7, holdMe: true, quick: true });
    // Unanswered: neutral, whether the page is still waiting or has already given up on the question (both are
    // closed to the remembered account), and nothing is fetched for it.
    await expect.poll(() => server.meRequests).toBeGreaterThan(0);
    await waitForFrames(page, 10);
    await expectNeutral(page, server);
    // Answered: a fresh load, now that the server answers at once, shows the confirmed face and total together.
    server.releaseMe();
    await page.reload();
    await expectPoints(page, "7", "7 coins");
    await expect(page.locator("#reportToggle img.nav-avatar")).toBeVisible();
    await expect(page.locator("#reportToggle.has-avatar")).toHaveCount(1);
    // (Asked for without a referrer; the browser may ask more than once on a fresh load, which is not the point here.)
    expect(server.pictureRequests.length).toBeGreaterThan(0);
    expect(server.pictureRequests.every((r) => r.referer === "")).toBe(true);
    const rec = await readRecord(page);
    // (The face is only fetched once the page has loaded, so on a fresh load it can follow the total by a moment.)
    expect(rec.firstShown.number).toBe("7");
    expect(rec.numbers).toEqual(["7"]);
  });

  for (const [what, mode] of [["answers with an error", "500"], ["cannot be reached", "abort"]]) {
    test(`when /api/auth/me ${what}, a remembered signed-in account still shows no face and no total`, async ({ page }) => {
      const server = await openApp(page, { account: SAM, me: SAM, points: 7, quick: true, holdMe: true });
      server.meMode = mode;
      await answerIdentity(page, server);
      await page.waitForFunction(() => communityIdentityFailed === true);
      await waitForFrames(page, 10);
      await expectNeutral(page, server);
    });
  }

  test("offline, the remembered account's face and total are shown at once, without asking anyone", async ({ page }) => {
    // The page can still load; it is the browser that says it has no connection.
    await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }));
    const server = await openApp(page, { account: SAM, me: SAM, points: 7, quick: true });
    await expectPoints(page, "7", "7 coins");
    await expect(page.locator("#reportToggle img.nav-avatar")).toBeVisible();
    await expect(page.locator("#reportToggle svg.nav-icon")).toBeHidden();
    expect(server.meRequests).toBe(0);
  });

  test("offline, a remembered signed-in account that never linked a device here still shows its face and total from the cache", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }));
    const server = await openApp(page, { account: SAM, me: SAM, points: 7, quick: true, linked: false });
    await expectPoints(page, "7", "7 coins");
    await expect(page.locator("#reportToggle img.nav-avatar")).toBeVisible();
    expect(server.meRequests).toBe(0);
  });

  for (const [what, linkMode] of [["refuses it because the account has the most devices it can link", "full"], ["cannot be reached", "abort"]]) {
    test(`when the server ${what}, the nav still shows the confirmed person's face and total on every screen`, async ({ page }) => {
      // The account is confirmed by /api/auth/me; only linking this device failed.
      const server = await openApp(page, { path: "/community", account: SAM, me: SAM, points: 7, linked: false, linkMode });
      await expect.poll(() => server.links.length).toBeGreaterThan(0);
      if (linkMode === "full") await expect(page.locator("#communityAccount")).toContainText("already has the most devices it can link");
      if (linkMode === "full") await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
      const face = page.locator("#reportToggle img.nav-avatar");
      for (const [label, tab, ready] of [["Community", null, ".community-contributions"], ["Nearby", "#nearbyToggle", "#inspectorTitle"], ["Search", "#searchToggle", "#mapSearchInput"], ["Settings", "#settingsToggle", "#settingsAccount"]]) {
        if (tab) await page.click(tab);
        await expect(page.locator(ready).first(), label).toBeVisible();
        await expectPoints(page, "7", "7 coins");
        await expect(face, label).toBeVisible();
      }
    });
  }

  test("with nobody remembered as signed in, the total is shown at once while /api/auth/me is still being asked", async ({ page }) => {
    const server = await openApp(page, { points: 7, me: SAM, holdMe: true, quick: true });
    await expectPoints(page, "7", "7 coins");
    await expect(page.locator("#reportToggle svg.nav-icon")).toBeVisible();
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    expect(server.pictureRequests).toEqual([]);
  });

  test("when /api/auth/me answers signed out, the last person's face and total never appear: the standard icon and the browser's own total", async ({ page }) => {
    const server = await openAsAda(page, { signedIn: false });
    await expectNeutral(page, server);
    await answerIdentity(page, server);
    await expectPoints(page, "5", "5 coins");
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    await expect(page.locator("#reportToggle svg.nav-icon")).toBeVisible();
    const rec = await readRecord(page);
    expect(rec.numbers).toEqual(["5"]);
    expect(rec.sawChip).toBe(false);
    expect(server.pictureRequests).toEqual([]);
  });

  test("when /api/auth/me answers another account, the last person's face and total never appear, and the total follows the new account", async ({ page }) => {
    // Ben, with no picture, on the browser Ada used: Ada's device is hers, so the browser's own id is refused for him too.
    const server = await openAsAda(page, { signedIn: true, name: "Ben", account: "acct-ben" }, { refuseLinkFor: [PRIMARY] });
    await expectNeutral(page, server);
    await answerIdentity(page, server);
    await expectPoints(page, "12", "12 coins");
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    await expect(page.locator("#reportToggle svg.nav-icon")).toBeVisible();
    const rec = await readRecord(page);
    expect(rec.numbers).not.toContain("40");
    expect(rec.numbers).not.toContain("5");
    expect(rec.sawChip).toBe(false);
    expect(rec.sawPiece).toBe(false);
    // Nor does Ada's face or total come back on a cold load.
    await page.reload();
    await expectPoints(page, "12", "12 coins");
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
  });

  test("while another account is being linked, an online event shows neither person's face with the other's total, and the new face and total arrive together", async ({ page }) => {
    const server = await openAsAda(page, BEN, { holdLink: true });
    await answerIdentity(page, server);
    // Ben has answered and his device is being linked: Ada is gone and Ben is not decided yet.
    await expect.poll(() => server.links.length).toBeGreaterThan(0);
    await expectNeutral(page, server);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await waitForFrames(page, 10);
    await expectNeutral(page, server);
    server.releaseLink();
    await expectPoints(page, "5", "5 coins");
    const face = page.locator("#reportToggle img.nav-avatar");
    await expect(face).toHaveAttribute("src", BEN_PICTURE);
    await expect(face).toBeVisible();
    const rec = await readRecord(page);
    // The first time the total was on screen, Ben's face was already on its way beside it.
    expect(rec.firstShown).toEqual({ number: "5", avatarSrc: BEN_PICTURE });
    expect(rec.numbers).toEqual(["5"]);
    expect(rec.avatarSrcs).toEqual([BEN_PICTURE]);
    expect(server.pictureRequests.map((r) => r.url)).toEqual([BEN_PICTURE]);
  });

  test.describe("a cold load of /community", () => {
    // The Community screen starts asking who is signed in before the nav is set up, so the nav has to cope with a
    // question that is already in flight when it first looks.
    test("with nobody remembered, the total and the standard icon are on the nav before /api/auth/me answers, and the right total after", async ({ page }) => {
      await watchPoints(page);
      const server = await openApp(page, { path: "/community", points: 7, me: { signedIn: false }, holdMe: true, quick: true });
      await expect.poll(() => server.meRequests).toBeGreaterThan(0);
      await expectPoints(page, "7", "7 coins");
      await expect(page.locator("#reportToggle svg.nav-icon")).toBeVisible();
      await expect(page.locator("#reportToggle img")).toHaveCount(0);
      // It was there while the question was still open, not once the page had given up on it (after 6 s).
      const before = await readRecord(page);
      expect(before.meStartedAt).not.toBeNull();
      expect(before.firstShownAt - before.meStartedAt).toBeLessThan(3000);
      await answerIdentity(page, server);
      await expect(page.locator("#communityAccount")).toContainText("Sign in to take your coins with you");
      await expectPoints(page, "7", "7 coins");
      await expect(page.locator("#reportToggle img")).toHaveCount(0);
      expect((await readRecord(page)).numbers).toEqual(["7"]);
    });

    test("a remembered signed-in account shows no face and no total until /api/auth/me answers, then both appear together", async ({ page }) => {
      await watchPoints(page);
      const server = await openApp(page, { path: "/community", account: SAM, me: SAM, points: 7, holdMe: true, quick: true });
      await expect.poll(() => server.meRequests).toBeGreaterThan(0);
      await waitForFrames(page, 10);
      await expectNeutral(page, server);
      await answerIdentity(page, server);
      await expectPoints(page, "7", "7 coins");
      await expect(page.locator("#reportToggle img.nav-avatar")).toBeVisible();
      const rec = await readRecord(page);
      expect(rec.firstShown).toEqual({ number: "7", avatarSrc: PICTURE });
      expect(rec.numbers).toEqual(["7"]);
    });

    test("while another account is being linked, the nav keeps the last person's face and total together, then shows the new person's together", async ({ page }) => {
      const server = await openAsAda(page, ADA, { holdLink: true, path: "/community" });
      // Ada is confirmed: her face and her total are on the nav.
      await answerIdentity(page, server);
      await expectPoints(page, "40", "40 coins");
      const face = page.locator("#reportToggle img.nav-avatar");
      await expect(face).toHaveAttribute("src", ADA_PICTURE);
      await expect(face).toBeVisible();
      // Someone else signs in on this browser; opening Community again asks, and Ben's device link waits.
      server.me = BEN;
      await page.click("#nearbyToggle");
      await page.click("#reportToggle");
      await expect.poll(() => server.links.length).toBeGreaterThan(0);
      await waitForFrames(page, 10);
      await expectPoints(page, "40", "40 coins");
      await expect(face).toHaveAttribute("src", ADA_PICTURE);
      server.releaseLink();
      await expectPoints(page, "5", "5 coins");
      await expect(page.locator("#reportToggle img.nav-avatar")).toHaveAttribute("src", BEN_PICTURE);
      await expect(page.locator("#reportToggle img.nav-avatar")).toBeVisible();
      // Never one person's face with the other's total.
      expect((await readRecord(page)).pairs).toEqual([`40|${ADA_PICTURE}`, `5|${BEN_PICTURE}`]);
    });
  });

  test.describe("a different account takes over and its device link fails", () => {
    const PRIMARY_ID = "primary".padEnd(24, "0");
    const ADA_STORED = { signedIn: true, name: "Ada", account: "acct-ada", picture: "https://pictures.example.test/ada.png" };
    const CEE = { signedIn: true, name: "Cee Walker", account: "acct-cee", picture: "https://pictures.example.test/cee.png" };
    // Ada is remembered as signed in and linked here (on the browser's own device id); Cee is who /api/auth/me now says.
    const adaLinkedHere = { "ff-community-linked-v1": `${PRIMARY_ID}|acct-ada` };

    for (const [what, linkMode] of [["is refused because that account has the most devices it can link", "full"], ["cannot be reached", "abort"], ["gets a 503", "503"]]) {
      test(`when the new account's link ${what}, the nav shows no face and no total on any screen, and when the link later works both appear`, async ({ page }) => {
        const server = await openApp(page, { path: "/community", account: ADA_STORED, me: CEE, points: 7, linkMode, stored: adaLinkedHere });
        await expect.poll(() => server.links.length).toBeGreaterThan(0);
        if (linkMode !== "abort") {
          await expect(page.locator("#inspectorType")).toContainText("Signed in as Cee Walker");
          await expect(page.locator("#communityAccount .community-account-note")).toContainText(linkMode === "full" ? "already has the most devices it can link" : "Service unavailable");
        }
        for (const [label, tab, ready] of [["Community", null, ".community-contributions"], ["Nearby", "#nearbyToggle", "#inspectorTitle"], ["Search", "#searchToggle", "#mapSearchInput"], ["Settings", "#settingsToggle", "#settingsAccount"]]) {
          if (tab) await page.click(tab);
          await expect(page.locator(ready).first(), label).toBeVisible();
          await waitForFrames(page, 5);
          await expect(page.locator("#navPoints"), label).toBeHidden();
          await expect(page.locator("#reportToggle img"), label).toHaveCount(0);
          await expect(page.locator("#reportToggle svg.nav-icon"), label).toBeVisible();
        }
        // (The Community screen's own account card may show Cee's picture; it is the nav that must not.)
        // A later load in which the link works: the new account's face and total are shown.
        server.linkMode = "ok";
        await page.reload();
        await expectPoints(page, "7", "7 coins");
        await expect(page.locator("#reportToggle img.nav-avatar")).toHaveAttribute("src", CEE.picture);
        await expect(page.locator("#reportToggle img.nav-avatar")).toBeVisible();
      });
    }
  });

  test("a picture request that never answers leaves the standard icon, the map usable, and the page's own refreshes still running", async ({ page }) => {
    // The server's score is higher than the stored one, so the page's refresh after load shows whether load completed.
    const server = await openApp(page, { account: SAM, me: SAM, points: 7, serverPoints: 20, picture: "hang", freshScore: false });
    await expect.poll(() => server.pictureRequests.length).toBeGreaterThan(0);
    await expectPoints(page, "20", "20 coins");
    const tab = page.locator("#reportToggle");
    await expect(tab).not.toHaveClass(/has-avatar/);
    await expect(tab.locator("svg.nav-icon")).toBeVisible();
    expect(await page.evaluate(() => document.readyState)).toBe("complete");
    await page.click("#searchToggle");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
  });
});

// ============================================================================================================
// Earning points
// ============================================================================================================

test.describe("Earning points", () => {
  // The coin, the bump and the leaves are the animated path; reduced motion has its own journey below.
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("verifying a tree within range springs a large coin from the Verify button with +1 under it, which lands in the total and counts it up", async ({ page }) => {
    await watchPoints(page);
    const server = await openApp(page, { path: TREE_PATH, points: 6 });
    await expectPoints(page, "6", "6 coins");
    const verify = await readyToVerify(page);
    // The coin is held at the start of its flight and looked at at chosen moments of it, so what is asserted does
    // not depend on how fast this machine draws frames; then it is let land.
    await page.evaluate(() => { window.__holdCoin = true; });
    await verify.click();
    await page.waitForFunction(() => window.__pointsRec.held);
    const flight = await page.evaluate((times) => {
      const { coin, animation } = window.__heldCoin;
      const centre = (el) => { const box = el.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; };
      const pill = centre(document.querySelector("#navPoints .nav-points-body"));
      const at = times.map((t) => { animation.currentTime = t; return { t, ...centre(coin), size: coin.offsetWidth, number: document.querySelector("#navPoints .nav-points-num").textContent }; });
      return { pill, at };
    }, [0, 900, 1699]);
    await page.evaluate(() => window.__heldCoin.animation.finish());
    const rec = await celebrationFinished(page);

    // It sprang from the button that was pressed, rose well above it, then flew into the points total.
    expect(rec.coinOrigins).toHaveLength(1);
    expect(rec.coinOrigins[0].layer).toBe("pointsHudLayer");
    expect(rec.coinOrigins[0].pressed, "the pressed button is still on the page when the coin is placed").not.toBeNull();
    // Its origin is read from the frame held at the very start of the flight, not from whenever it was first seen.
    const [start, hovering, arrived] = flight.at;
    expect(distance(start, rec.coinOrigins[0].pressed)).toBeLessThan(3);
    expect(hovering.size).toBe(92);
    expect(hovering.y).toBeLessThan(start.y - 60);
    expect(distance(arrived, flight.pill)).toBeLessThan(4);
    expect(rec.chipOrigins).toEqual([{ text: "+1", layer: "pointsHudLayer" }]);
    expect(flight.at.every((point) => point.number === "6")).toBe(true);

    // The number waits for the coin: while it is in the air the total still says 6, and it ends on 7 (the verify coin; the first-check coin waits for the server).
    expect(rec.frames.filter((f) => f.coins).every((f) => f.number === "6" && f.total === "6")).toBe(true);
    expectCountsUp(rec.numbers, 6, 7);
    expect(rec.maxCoins).toBe(1);
    expect(rec.sawPulse).toBe(true);
    expect(rec.sawCelebrating).toBe(true);
    // The nav card is marked as celebrating exactly while the pill is.
    expect(rec.frames.every((f) => f.navCelebrating === f.celebrating)).toBe(true);
    // A fan of leaves in the palette, within its cap, and then it is all gone.
    expect(Math.max(...rec.frames.map((f) => f.pieces))).toBe(11);
    const tones = new Set(rec.frames.flatMap((f) => f.tones));
    expect([...tones].every((tone) => ["gold", "green", "leaf"].includes(tone))).toBe(true);
    await expectCelebrationOver(page);
    await expectPoints(page, "7", "7 coins");

    // The sheet slid back to Nearby as it always did, and the report went to the server.
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    await expect.poll(() => server.posted.length).toBe(1);

    // Said aloud in its own region, after the Community region's thanks has been read, not over it.
    const spoken = await announcementsMade(page, 1);
    expect(spoken.announced.points).toEqual(["+1 coin. You have 7 coins."]);
    expect(spoken.announced.community).toContain("Verified. Thanks, that's one more checked.");
    const thanks = spoken.announceLog.find((entry) => entry.region === "community" && /Verified\. Thanks/.test(entry.text));
    const earned = spoken.announceLog.find((entry) => entry.region === "points");
    expect(earned.t).toBeGreaterThan(thanks.t + 2000);
  });

  test("a big reward drops a large coin over a soft veil, says +10 coins, and streams into the total without blocking a tap", async ({ page }) => {
    await watchPoints(page);
    await openApp(page, { path: TREE_PATH, points: 3 });
    await expectPoints(page, "3", "3 coins");
    const verify = await readyToVerify(page);
    await page.evaluate((score) => localStorage.setItem("ff-community-score-v1", JSON.stringify(score)), scoreOf(13));
    await freezeWhenSeen(page, ".points-hud-veil", 1500);
    await verify.evaluate((button) => pointsHudCelebrate({ points: 10, sourceEl: button }));
    await expect(page.locator(".points-hud-veil")).toBeVisible();
    await expect(page.locator(".points-hud-chip")).toHaveText("+10 coins");
    const seen = await page.evaluate(() => {
      const coin = document.querySelector(".points-hud-hero");
      const box = coin.getBoundingClientRect();
      const middle = document.elementFromPoint(innerWidth / 2, box.top + box.height / 2);
      return { size: coin.offsetWidth, fromCentre: Math.abs(box.left + box.width / 2 - innerWidth / 2), blocked: Boolean(middle && middle.closest("#pointsHudLayer")), number: document.querySelector("#navPoints .nav-points-num").textContent };
    });
    expect(seen).toMatchObject({ size: 168, blocked: false, number: "3" });
    expect(seen.fromCentre).toBeLessThan(3);
    await page.evaluate(() => { for (const animation of document.getAnimations()) animation.play(); });
    const rec = await celebrationFinished(page);
    expectCountsUp(rec.numbers, 3, 13);
    await expect(page.locator("#pointsHudLayer > *")).toHaveCount(0);
    await expectPoints(page, "13", "13 coins");
  });

  test("an open dialog is never dimmed by a big reward: the coin pops over it with no veil", async ({ page }) => {
    await openApp(page, { points: 3 });
    await expectPoints(page, "3", "3 coins");
    await openMapSetup(page);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.evaluate((score) => localStorage.setItem("ff-community-score-v1", JSON.stringify(score)), scoreOf(13));
    await freezeWhenSeen(page, ".points-hud-hero", 800);
    await page.evaluate(() => pointsHudCelebrate({ points: 10 }));
    await expect(page.locator(".points-hud-chip")).toHaveText("+10");
    await expect(page.locator(".points-hud-veil")).toHaveCount(0);
    await expect(page.locator(".points-hud-hero--treasure")).toHaveCount(0);
  });

  for (const [name, points, at] of [["everyday", 1, 560], ["big reward", 10, 578]]) {
    test(`halfway through a turn the ${name} coin shows its reverse, not a mirrored front`, async ({ page }) => {
      await openApp(page, { path: TREE_PATH, points: 3 });
      const verify = await readyToVerify(page);
      await settle(page);
      await page.evaluate((score) => localStorage.setItem("ff-community-score-v1", JSON.stringify(score)), scoreOf(3 + points));
      // At `at` ms the coin has turned one and a half times, so its reverse faces the walker.
      await freezeWhenSeen(page, ".points-hud-hero", at);
      await verify.evaluate((button, n) => pointsHudCelebrate({ points: n, sourceEl: button }), points);
      const coin = page.locator(".points-hud-hero");
      await expect.poll(() => coin.locator("img").evaluateAll((images) => images.every((img) => img.complete && img.naturalWidth > 0))).toBe(true);
      await waitForFrames(page, 3);
      const clip = await coin.boundingBox();
      const shown = await page.screenshot({ clip, animations: "allow" });
      // Taking the reverse away must change what is on screen; if it does not, the reverse was never being drawn.
      await coin.locator(".points-hud-flight-back").evaluate((img) => { img.style.visibility = "hidden"; });
      await waitForFrames(page, 3);
      const without = await page.screenshot({ clip, animations: "allow" });
      expect(shown.equals(without)).toBe(false);
    });
  }

  test("the +10 coins label stays whole on a 320px screen with text at double size", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openApp(page, { points: 3 });
    await expectPoints(page, "3", "3 coins");
    await page.evaluate((score) => {
      document.documentElement.style.fontSize = "200%";
      localStorage.setItem("ff-community-score-v1", JSON.stringify(score));
    }, scoreOf(13));
    // 1110ms: the label at the top of its overshoot, its widest.
    await freezeWhenSeen(page, ".points-hud-veil", 1110);
    await page.evaluate(() => pointsHudCelebrate({ points: 10 }));
    const chip = page.locator(".points-hud-chip");
    await expect(chip).toHaveText("+10 coins");
    const box = await chip.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  });

  test("the pill's coin follows its level: a score over a threshold swaps the coin", async ({ page }) => {
    await openApp(page, { points: 24 });
    await expectPoints(page, "24", "24 coins");
    await expect(page.locator(PILL_COIN)).toHaveAttribute("data-coin", "seedling");
    await page.evaluate(() => {
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 2, points: 25, reports: 0, verified: 25, confirmed: 0, validated: 0, fixed: 0, keptRank: 0 }));
      pointsHudSync();
    });
    await expectPoints(page, "25", "25 coins");
    await expect(page.locator(PILL_COIN)).toHaveAttribute("data-coin", "sapling");
  });

  test("crossing a level swaps the pill's coin as the coin lands, not while it is still in the air", async ({ page }) => {
    await watchPoints(page);
    await openApp(page, { path: TREE_PATH, points: 249 });
    await expectPoints(page, "249", "249 coins");
    await expect(page.locator(PILL_COIN)).toHaveAttribute("data-coin", "warden");
    const verify = await readyToVerify(page);
    await page.evaluate(() => { window.__holdCoin = true; });
    await verify.click();
    await page.waitForFunction(() => window.__pointsRec.held);
    // The total is already 250 underneath, and a refresh while the coin flies must not move the coin.
    const midFlight = await page.evaluate(() => { pointsHudSync(); return { coin: document.querySelector("#navPoints img.nav-points-coin").dataset.coin, number: document.querySelector("#navPoints .nav-points-num").textContent }; });
    expect(midFlight).toEqual({ coin: "warden", number: "249" });
    await page.evaluate(() => window.__heldCoin.animation.finish());
    await celebrationFinished(page);
    await expectPoints(page, "250", "250 coins");
    await expect(page.locator(PILL_COIN)).toHaveAttribute("data-coin", "verderer");
  });

  test("the first coins bring the total in, gold, where there was none at zero", async ({ page }) => {
    await watchPoints(page);
    await openApp(page, { path: TREE_PATH, points: 0 });
    await expect(page.locator("#navPoints")).toBeHidden();
    const verify = await readyToVerify(page);
    await verify.click();
    const rec = await celebrationFinished(page);
    expectCountsUp(rec.numbers, 0, 1);
    await expectPoints(page, "1", "1 coin");
    await expect(page.locator("#navPoints .nav-points-body")).not.toHaveClass(/is-zero/);
    expect((await announcementsMade(page, 1)).announced.points).toEqual(["+1 coin. You have 1 coin."]);
  });

  test("the coin, leaves and ring never take a tap: whatever is under them is reached", async ({ page }) => {
    await openApp(page, { path: TREE_PATH, points: 6 });
    const verify = await readyToVerify(page);
    await page.evaluate((score) => localStorage.setItem("ff-community-score-v1", JSON.stringify(score)), scoreOf(7));
    await freezeWhenSeen(page, ".points-hud-chip", 800);
    await verify.evaluate((button) => pointsHudCelebrate({ points: 1, sourceEl: button }));
    await expect(page.locator(".points-hud-leaf")).toHaveCount(11);
    const hits = await page.evaluate(() => {
      const out = { checked: 0, taken: 0 };
      for (const node of document.querySelectorAll("#pointsHudLayer > *")) {
        const box = node.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
        out.checked += 1;
        const hit = document.elementFromPoint(x, y);
        if (hit && hit.closest("#pointsHudLayer")) out.taken += 1;
      }
      return out;
    });
    expect(hits.checked).toBeGreaterThan(5);
    expect(hits.taken).toBe(0);
  });

  test.describe("the adventure", () => {
    test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

    test("an adventure check shows the verify coin until the server confirms more: a +1 chip and the total counts up from 3 to 4", async ({ page, context }) => {
      // The first-location adventure card, reached the way a walker reaches it: share a location, tap the cued row,
      // walk up to the tree and verify it.
      await watchPoints(page);
      await mockServer(page, { points: 3 });
      await seed(page, { "ff-features-v1": { community: true }, "ff-community-score-v1": scoreOf(3), "ff-location-v1": "granted" });
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page);
      // The generated /nearby shell paints its first-visit consent card before boot; location has been shared here.
      await page.evaluate(() => { els.consentBanner.hidden = true; });
      const cue = page.locator("#inspectorBody .nearest-item.is-cue");
      await expect(cue).toContainText("A tree worth finding");
      await expect(cue).toContainText("earn +10");
      await cue.click(); // tapping the cued row is Start walk
      await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
      await walkTo(page, context, 4);
      const card = page.locator(CARD);
      await expect(card).toHaveAttribute("data-tier", "near");
      await expectPoints(page, "3", "3 coins");
      const verify = card.locator(".community-verify");
      await expect(verify).toBeVisible();
      await verify.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await verify.click();
      const rec = await celebrationFinished(page);

      expect(rec.chipOrigins.map((c) => c.text)).toEqual(["+1"]);
      expect(rec.frames.filter((f) => f.coins).every((f) => f.number === "3")).toBe(true);
      expect(Math.max(...rec.frames.map((f) => f.pieces))).toBe(11);
      // The mock server never confirms the report, so the figure stays at the provisional verify coin.
      expect(rec.frames.every((f) => f.pieces <= 80)).toBe(true);
      // The digits only ever climb, and end on the real total.
      const climbed = rec.numbers.map(Number);
      expect(climbed[0]).toBe(3);
      expect(climbed[climbed.length - 1]).toBe(4);
      expect(climbed).toEqual([...climbed].sort((a, b) => a - b));
      await expectCelebrationOver(page);
      await expectPoints(page, "4", "4 coins");
      expect((await announcementsMade(page, 1)).announced.points).toEqual(["+1 coin. You have 4 coins."]);
    });
  });

  test("two checks in quick succession end on the right total, each announced with its own total, and leave nothing behind", async ({ page }) => {
    await watchPoints(page);
    await openApp(page, { path: TREE_PATH, points: 6 });
    await readyToVerify(page);
    // Both checks are made in the same moment, so the second chip is in the air with the first.
    await page.evaluate(async () => {
      const here = state.userLocation;
      document.querySelector("[data-action='community-report'][data-status='VERIFIED']").click();
      await communitySubmitReport({ kind: "tree", target: "tree:900001", status: "VERIFIED", targetLat: here.latitude, targetLon: here.longitude });
    });
    const rec = await celebrationFinished(page);
    expect(Math.max(...rec.frames.map((f) => f.chips.length))).toBe(2);
    expect(rec.frames.every((f) => f.pieces <= 80)).toBe(true);
    expect(rec.numbers[rec.numbers.length - 1]).toBe("8");
    await expectCelebrationOver(page);
    await expectPoints(page, "8", "8 coins");
    await expect(page.locator("#pointsHudLayer")).toBeEmpty();
    // The first earn is announced with the total as it was then, the second with its own, one after the other.
    const spoken = await announcementsMade(page, 2);
    expect(spoken.announced.points).toEqual(["+1 coin. You have 7 coins.", "+1 coin. You have 8 coins."]);
  });

  for (const [what, leave] of [
    ["a tab is pressed", () => document.getElementById("searchToggle").click()],
    ["the browser goes back", () => history.back()],
  ]) {
    test(`when ${what} while the coin is still in the air, the total still ends right and nothing is left behind or taken over`, async ({ page }) => {
      await watchPoints(page);
      await openApp(page, { path: TREE_PATH, points: 6 });
      await readyToVerify(page);
      await page.evaluate(async (leaveSrc) => {
        document.querySelector("[data-action='community-report'][data-status='VERIFIED']").click();
        // A few frames on the check has returned to Nearby; the coin is still in the air (it flies for 1.7 s).
        await new Promise((resolve) => { let n = 0; const tick = () => (++n >= 4 ? resolve(undefined) : requestAnimationFrame(tick)); requestAnimationFrame(tick); });
        (0, eval)(`(${leaveSrc})`)();
      }, leave.toString());
      const rec = await celebrationFinished(page);
      expect(rec.sawChip).toBe(true);
      expectCountsUp(rec.numbers, 6, 7);
      // The celebration never took focus, and never scrolled the screen it was celebrating over.
      expect(rec.frames.some((f) => f.focusInHud)).toBe(false);
      const landed = rec.frames.slice(rec.frames.findLastIndex((f) => f.coins) + 1);
      expect(new Set(landed.map((f) => f.scroll)).size).toBeLessThanOrEqual(1);
      await expectCelebrationOver(page);
      await expectPoints(page, "7", "7 coins");
      await expect(page.locator("#pointsHudLayer")).toBeEmpty();
      expect(await page.evaluate(() => document.activeElement && document.activeElement.closest("#navPoints, #pointsHudLayer, #pointsHudAnnounce") !== null)).toBe(false);
    });
  }

  test("a check made offline still celebrates, and its report arriving later does not count it twice or dip the total", async ({ page, context }) => {
    await watchPoints(page);
    const server = await openApp(page, { path: TREE_PATH, points: 6 });
    // The server's next rebuild includes the report: a score built after the report was sent (a minute on).
    server.onReport = () => { server.score = scoreOf(7, { generatedAt: Date.now() + 60_000 }); };
    const verify = await readyToVerify(page);
    await context.setOffline(true);
    // The page learns it is offline a moment after the browser does; a check made before then would be sent at once.
    await page.waitForFunction(() => navigator.onLine === false);
    await verify.click();
    const rec = await celebrationFinished(page);
    expect(rec.sawChip).toBe(true);
    expectCountsUp(rec.numbers, 6, 7);
    await expectPoints(page, "7", "7 coins");
    expect(server.posted).toHaveLength(0);

    // Back online the report is sent once, the page's score is refreshed from the server, and the total stays 7.
    await resetRecord(page);
    await context.setOffline(false);
    await expect.poll(() => server.posted.length).toBe(1);
    await expect.poll(() => page.evaluate(() => { try { return JSON.parse(localStorage.getItem("ff-community-score-v1")).points; } catch { return null; } })).toBe(7);
    await expectPoints(page, "7", "7 coins");
    const after = await celebrationNeverStarted(page);
    expect(after.sawChip).toBe(false);
    expect(after.sawCelebrating).toBe(false);
    expect(after.numbers).toEqual(["7"]);
    expect(server.posted).toHaveLength(1);
  });

  test("a score built while the report was still waiting offline does not make the total dip when the report is sent", async ({ page, context }) => {
    await watchPoints(page);
    const server = await openApp(page, { path: TREE_PATH, points: 6 });
    const verify = await readyToVerify(page);
    await context.setOffline(true);
    // The page learns it is offline a moment after the browser does; a check made before then would be sent at once.
    await page.waitForFunction(() => navigator.onLine === false);
    await verify.click();
    await celebrationFinished(page);
    await expectPoints(page, "7", "7 coins");
    // A snapshot built after the check was made but before it was sent cannot include it: it still says 6 and does not have the earned coin.
    const builtAt = Date.now();
    server.score = scoreOf(6, { generatedAt: builtAt });
    await resetRecord(page);
    await context.setOffline(false);
    await expect.poll(() => server.posted.length).toBe(1);
    await page.waitForFunction((at) => { try { return JSON.parse(localStorage.getItem("ff-community-score-v1")).generatedAt === at; } catch { return false; } }, builtAt);
    await expectPoints(page, "7", "7 coins");
    const after = await celebrationNeverStarted(page);
    expect(after.numbers).toEqual(["7"]);
    expect(after.sawChip).toBe(false);
    expect(after.sawCelebrating).toBe(false);
    expect(server.posted).toHaveLength(1);
  });

  test.describe("adding a tree", () => {
    test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

    test("adding a missing tree from the Community screen celebrates: a +1 chip from Send report, the count-up and the announcement", async ({ page }) => {
      await watchPoints(page);
      const server = await openApp(page, { path: "/feedback", points: 6 });
      await page.getByRole("button", { name: "Something missing from the map?" }).click();
      await expect(page.locator(".nearby-missing-location")).toContainText("accurate to");
      await page.getByLabel("Tag number").fill("T-9001");
      const submit = page.getByRole("button", { name: "Send report" });
      await expect(submit).toBeEnabled();
      await submit.click();
      const rec = await celebrationFinished(page);
      expect(rec.chipOrigins).toEqual([{ text: "+1", layer: "pointsHudLayer" }]);
      expect(rec.coinOrigins).toHaveLength(1);
      expect(Math.max(...rec.frames.map((f) => f.pieces))).toBe(11);
      expect(rec.numbers).toEqual(["6", "7"]);
      await expectCelebrationOver(page);
      await expectPoints(page, "7", "7 coins");
      await expect.poll(() => server.posted.length).toBe(1);
      expect(server.posted[0]).toMatchObject({ kind: "tree", status: "NEW_TREE" });
      expect((await announcementsMade(page, 1)).announced.points).toEqual(["+1 coin. You have 7 coins."]);
    });
  });

  test.describe("checks that earn nothing", () => {
    test("verifying a tree you have already verified does not celebrate, and the total stays", async ({ page }) => {
      await watchPoints(page);
      const server = await openApp(page, {
        path: TREE_PATH,
        points: 5,
        stored: { "ff-community-local-v1": { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "earlier-verify-01", status: "VERIFIED", ts: Date.now() - 60_000 } } },
      });
      // The earlier verify is counted at once, so the total already includes it.
      await expectPoints(page, "6", "6 coins");
      await standNextToTree(page);
      await page.click("[data-action='community-change']");
      const verify = page.locator(VERIFY);
      await expect(verify).toHaveClass(/is-chosen/);
      await verify.click();
      await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
      await expect.poll(() => server.posted.length).toBe(1);
      const rec = await celebrationNeverStarted(page);
      expect(rec.sawChip).toBe(false);
      expect(rec.sawCelebrating).toBe(false);
      expect(rec.sawPiece).toBe(false);
      await expectPoints(page, "6", "6 coins");
    });

    test("confirming a place does not celebrate, and the total stays", async ({ page }) => {
      await watchPoints(page);
      await openApp(page, { points: 7 });
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "Railway Bell");
      await page.locator("#mapSearchResults .nearest-item").first().click();
      await expect(page.locator(".community-check-place")).toBeVisible();
      await page.evaluate(() => {
        const place = state.selected.item;
        const latitude = Number(place.latitude);
        const longitude = Number(place.longitude);
        state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
        state.overviewFilters = [];
      });
      await openCheck(page);
      await page.click("[data-action='community-place-choose'][data-status='OPEN_CONFIRMED']");
      await expect(page.locator("#communityAnnounce")).toHaveText("Confirmed. Thanks, that's one more checked.");
      const rec = await celebrationNeverStarted(page);
      expect(rec.sawChip).toBe(false);
      expect(rec.sawCelebrating).toBe(false);
      await expectPoints(page, "7", "7 coins");
    });

    test.describe("from too far away", () => {
      test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

      test("a check made from outside the 10 m zone is saved but does not celebrate, and the total stays", async ({ page }) => {
        await watchPoints(page);
        const server = await openApp(page, { path: TREE_PATH, points: 7 });
        await openCheck(page);
        await expect(page.locator(".community-quiet-toggle [data-community-sub] .community-sub-line").nth(1)).toHaveText("Walk within 10m to verify");
        await page.click(VERIFY);
        await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
        await expect.poll(() => server.posted.length).toBe(1);
        await page.goBack();
        await expect(page.locator(".community-mine")).toContainText("You reported: Verified here");
        const rec = await celebrationNeverStarted(page);
        expect(rec.sawChip).toBe(false);
        expect(rec.sawCelebrating).toBe(false);
        expect(rec.sawPiece).toBe(false);
        await expectPoints(page, "7", "7 coins");
      });
    });
  });

  test("a server refresh that raises the total updates the number quietly: no chip, no confetti, and no count up from zero", async ({ page }) => {
    await watchPoints(page);
    // The page's own refresh at load + 1 s is wanted here: the server already says 20.
    const server = await mockServer(page, { points: 20 });
    await seed(page, { "ff-features-v1": { community: true }, "ff-community-score-v1": scoreOf(7) }, { freshScore: false });
    await setup(page);
    await expectPoints(page, "20", "20 coins");
    // Opening Community asks again; a later, higher score lands the same quiet way.
    server.score = scoreOf(35, { generatedAt: 2 });
    await page.click("#reportToggle");
    await expectPoints(page, "35", "35 coins");
    const rec = await celebrationNeverStarted(page);
    // Painted from storage at 7, never from 0, and each new total replaced the last in one step.
    expect(rec.numbers).toEqual(["7", "20", "35"]);
    expect(rec.sawChip).toBe(false);
    expect(rec.sawCelebrating).toBe(false);
    expect(rec.sawPiece).toBe(false);
    expect(rec.sawReward).toBe(false);
    await expect(page.locator(".points-hud-chip")).toHaveCount(0);
  });
});

// ============================================================================================================
// Reduced motion
// ============================================================================================================

test.describe("Earning points with reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("a check shows no chip and no confetti: the number changes at once, the pill is highlighted briefly, and the earn is still announced after the thanks", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await watchPoints(page);
    await openApp(page, { path: TREE_PATH, points: 6 });
    const verify = await readyToVerify(page);
    await verify.click();
    const rec = await celebrationFinished(page);
    expect(rec.sawChip).toBe(false);
    expect(rec.sawPiece).toBe(false);
    expect(rec.maxCoins).toBe(0);
    expect(rec.sawPulse).toBe(false);
    expect(rec.sawReward).toBe(true);
    // At once: the first moment the highlight is up, the number already says 7.
    expect(rec.frames[0]).toMatchObject({ number: "7", total: "7", reward: true });
    expect(rec.numbers).toEqual(["6", "7"]);
    await expect(page.locator("#navPoints")).not.toHaveClass(/is-reward/);
    await expectCelebrationOver(page);
    await expectPoints(page, "7", "7 coins");
    const spoken = await announcementsMade(page, 1);
    expect(spoken.announced.points).toEqual(["+1 coin. You have 7 coins."]);
    const thanks = spoken.announceLog.find((entry) => entry.region === "community" && /Verified\. Thanks/.test(entry.text));
    const earned = spoken.announceLog.find((entry) => entry.region === "points");
    expect(earned.t).toBeGreaterThan(thanks.t + 2000);
  });

  test("a check that crosses a level shows the new level's coin in the pill at once, with no flight", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await watchPoints(page);
    // What the pill's coin was each time its number changed, noted in the page, so a later refresh cannot mend a missed swap.
    await page.addInitScript(() => {
      window.__coinAtNumber = [];
      new MutationObserver(() => {
        const num = document.querySelector("#navPoints .nav-points-num");
        const img = document.querySelector("#navPoints img.nav-points-coin");
        if (num && img) window.__coinAtNumber.push(`${num.textContent}:${img.dataset.coin}`);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await openApp(page, { path: TREE_PATH, points: 24 });
    await expect(page.locator(PILL_COIN)).toHaveAttribute("data-coin", "seedling");
    const verify = await readyToVerify(page);
    await verify.click();
    await celebrationFinished(page);
    expect(await page.evaluate(() => window.__coinAtNumber.filter((entry) => entry.startsWith("25:")))).not.toContain("25:seedling");
    await expectPoints(page, "25", "25 coins");
    await expect(page.locator(PILL_COIN)).toHaveAttribute("data-coin", "sapling");
  });

  test("a check still plays one reward tick: a haptic tick is not on-screen motion", async ({ page }) => {
    await page.addInitScript(() => {
      window.__ticks = [];
      Object.defineProperty(Navigator.prototype, "vibrate", { configurable: true, value: (pattern) => { window.__ticks.push(pattern); return true; } });
    });
    await openApp(page, { path: TREE_PATH, points: 6 });
    const verify = await readyToVerify(page);
    await verify.click();
    await expectPoints(page, "7", "7 coins");
    await expect.poll(() => page.evaluate(() => window.__ticks.length)).toBe(1);
    await expectCelebrationOver(page);
    expect(await page.evaluate(() => window.__ticks.length), "one tick, not one per frame").toBe(1);
  });

  test("two checks less than a second and a half apart leave the pill celebrating no longer than the second one's highlight", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await watchPoints(page);
    await openApp(page, { path: TREE_PATH, points: 6 });
    await readyToVerify(page);
    await page.evaluate(async () => {
      const here = state.userLocation;
      document.querySelector("[data-action='community-report'][data-status='VERIFIED']").click();
      // A few frames later, well inside the first highlight's second.
      await new Promise((resolve) => { let n = 0; const tick = () => (++n >= 10 ? resolve(undefined) : requestAnimationFrame(tick)); requestAnimationFrame(tick); });
      await communitySubmitReport({ kind: "tree", target: "tree:900001", status: "VERIFIED", targetLat: here.latitude, targetLon: here.longitude });
    });
    const rec = await celebrationFinished(page);
    expect(rec.sawChip).toBe(false);
    expect(rec.numbers).toEqual(["6", "7", "8"]);
    await expect(page.locator("#navPoints")).not.toHaveClass(/is-reward/);
    await expectCelebrationOver(page);
    await expectPoints(page, "8", "8 coins");
    const spoken = await announcementsMade(page, 2);
    expect(spoken.announced.points).toEqual(["+1 coin. You have 7 coins.", "+1 coin. You have 8 coins."]);
  });
});

test.describe("Identity retry and the phone sheet", () => {
  test("after /api/auth/me failed, Try again keeps the nav neutral while it waits, even when something syncs it, then shows face and total", async ({ page }) => {
    await watchPoints(page);
    const server = await openApp(page, { path: "/community", account: SAM, me: SAM, points: 7, meMode: "500", quick: true });
    await page.waitForFunction(() => communityIdentityFailed === true);
    await expect(page.locator("#communityContributions")).toContainText("Couldn't check your sign-in");
    await expectNeutral2(page, server);
    // Try again, with the answer held.
    const asked = server.meRequests;
    server.meMode = "answer";
    server.holdMe = new Promise((resolve) => { server.releaseMe = resolve; });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => server.meRequests).toBeGreaterThan(asked);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new CustomEvent("outbox:change", { detail: { pending: 0, ids: [] } }));
    });
    await waitForFrames(page, 10);
    await expectNeutral2(page, server);
    server.releaseMe();
    await expectPoints(page, "7", "7 coins");
    await expect(page.locator("#reportToggle img.nav-avatar")).toBeVisible();
    expect((await readRecord(page)).numbers).toEqual(["7"]);
  });

  async function expectNeutral2(page, server) {
    await expect(page.locator("#navPoints")).toBeHidden();
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    await expect(page.locator("#reportToggle svg.nav-icon")).toBeVisible();
    expect(server.pictureRequests).toEqual([]);
  }

  for (const [width, height, zoomed] of [[390, 844, false], [390, 844, true], [320, 640, true]]) {
    test(`on a ${width} px phone${zoomed ? " with the text at 200%" : ""} the sheet stays where it is whether the pill is shown or not, and the pill rises above the nav card`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const server = await openApp(page, { points: 1 });
      if (zoomed) await page.addStyleTag({ content: "html { font-size: 200%; }" });
      await waitForUiToSettle(page);
      const rects = () => page.evaluate(() => {
        const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
        const pill = document.querySelector("#navPoints");
        return { sheet: box(document.getElementById("inspector")), nav: box(document.querySelector("nav.inspector-actions")), pill: pill.hidden ? null : box(pill.querySelector(".nav-points-body")) };
      });
      for (const [total, digits, spoken] of [[1, "1", "1 coin"], [1234567, "1,234,567", "1,234,567 coins"]]) {
        await page.evaluate((score) => { localStorage.setItem("ff-community-score-v1", JSON.stringify(score)); pointsHudSync(); }, scoreOf(total));
        await expectPoints(page, digits, spoken);
        await waitForUiToSettle(page);
        const shown = await rects();
        // The pill floats above the card and may overlap the sheet's bottom margin, but it must never move the sheet or the card.
        expect(shown.pill.bottom, `${digits}: the pill sits on the nav card's top edge`).toBeGreaterThan(shown.nav.top);
        expect(shown.pill.top, `${digits}: the pill rises above the nav card`).toBeLessThan(shown.nav.top);
      }
      const withPill = await rects();
      // Community off: no pill at all.
      server.community = false;
      await page.evaluate(() => communityRefreshFeatures());
      await expect(page.locator("#navPoints")).toBeHidden();
      await waitForUiToSettle(page);
      const without = await rects();
      expect(without.sheet.top).toBeCloseTo(withPill.sheet.top, 0);
      expect(without.sheet.bottom).toBeCloseTo(withPill.sheet.bottom, 0);
      expect(without.sheet.height).toBeCloseTo(withPill.sheet.height, 0);
    });
  }
});

// ============================================================================================================
// Without JavaScript
// ============================================================================================================

test.describe("Without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the bare /nearby page shows no points total and keeps its five tabs", { tag: "@desktop" }, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "the page's no-JavaScript behaviour is checked once, in the desktop project");
    await page.goto("/nearby");
    await expect(page.locator("#inspectorTitle")).toBeVisible();
    await expect(page.locator("#navPoints")).toBeHidden();
    await expect(page.locator("nav.inspector-actions a")).toHaveCount(5);
    for (const [id, name] of [["nearbyToggle", "Nearby"], ["exploreToggle", "Explore"], ["searchToggle", "Search"], ["reportToggle", "Community"], ["settingsToggle", "Settings"]]) {
      await expect(page.locator(`#${id}`)).toBeVisible();
      await expect(page.locator(`#${id}`)).toHaveAccessibleName(name);
    }
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
  });
});

// ============================================================================================================
// Screen-state snapshots of the nav
// ============================================================================================================

// The nav card with its corner and the strip above it, which is where the pill sits.
async function navClip(page) {
  return page.evaluate(() => {
    const nav = document.querySelector("nav.inspector-actions").getBoundingClientRect();
    const x = Math.max(0, Math.floor(nav.left) - 6);
    const y = Math.max(0, Math.floor(nav.top) - 16);
    return { x, y, width: Math.min(innerWidth, Math.ceil(nav.right) + 6) - x, height: Math.min(innerHeight, Math.ceil(nav.bottom) + 6) - y };
  });
}

async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

// A square around the pill, big enough to hold the leaf pop, kept inside the viewport.
async function burstClip(page) {
  return page.evaluate(() => {
    const box = document.querySelector("#navPoints .nav-points-body").getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const x = Math.max(0, Math.floor(cx - 210));
    const y = Math.max(0, Math.floor(cy - 210));
    return { x, y, width: Math.min(innerWidth, Math.ceil(cx + 210)) - x, height: Math.min(innerHeight, Math.ceil(cy + 210)) - y };
  });
}

// Freezes the celebration the moment `selector` first appears: every animation of the pill and the chip is paused
// at `at` ms, so the frame is the same whatever the machine's speed.
async function freezeWhenSeen(page, selector, at) {
  await page.evaluate(({ selector, at }) => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector(selector)) return;
      observer.disconnect();
      for (const animation of document.getAnimations()) {
        const target = animation.effect && animation.effect.target;
        if (!target || !target.closest || !(target.closest("#navPoints") || target.closest("#pointsHudLayer"))) continue;
        animation.pause();
        animation.currentTime = at;
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }, { selector, at });
}

test.describe("Nav snapshots", () => {
  test("snapshot: nav, signed out with points", async ({ page }) => {
    await openApp(page, { points: 7 });
    await expectPoints(page, "7", "7 coins");
    await expect(page.locator("#reportToggle svg.nav-icon")).toBeVisible();
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    await settle(page);
    await expect(page).toHaveScreenshot("points-hud-signed-out.png", { clip: await navClip(page) });
  });

  test("snapshot: nav, points at zero", async ({ page }) => {
    await openApp(page, { points: 0 });
    // The coins pill is hidden while the total is 0 (E4), so the nav shows no empty "0" pill.
    await expect(page.locator("#navPoints")).toBeHidden();
    await settle(page);
    await expect(page).toHaveScreenshot("points-hud-zero.png", { clip: await navClip(page) });
  });

  test("snapshot: nav, large points total", async ({ page }) => {
    await openApp(page, { points: 12345 });
    await expectPoints(page, "12,345", "12,345 coins");
    await settle(page);
    await expect(page).toHaveScreenshot("points-hud-large.png", { clip: await navClip(page) });
  });

  test("snapshot: nav, large points total over the face", async ({ page }) => {
    await openApp(page, { account: SAM, me: SAM, points: 123456 });
    const face = page.locator("#reportToggle img.nav-avatar");
    await expect(face).toBeVisible();
    await expect.poll(() => face.evaluate((img) => /** @type {HTMLImageElement} */ (img).complete && /** @type {HTMLImageElement} */ (img).naturalWidth > 0)).toBe(true);
    await expectPoints(page, "123,456", "123,456 coins");
    await settle(page);
    await expect(page).toHaveScreenshot("points-hud-large-over-face.png", { clip: await navClip(page) });
  });

  test("snapshot: nav, large points total at 320 px wide", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openApp(page, { points: 12345 });
    await expectPoints(page, "12,345", "12,345 coins");
    await settle(page);
    await expect(page).toHaveScreenshot("points-hud-large-320.png", { clip: await navClip(page) });
  });

  test("snapshot: nav, signed in with face", async ({ page }) => {
    await openApp(page, { account: SAM, me: SAM, points: 7 });
    const face = page.locator("#reportToggle img.nav-avatar");
    await expect(face).toBeVisible();
    await expect.poll(() => face.evaluate((img) => /** @type {HTMLImageElement} */ (img).complete && /** @type {HTMLImageElement} */ (img).naturalWidth > 0)).toBe(true);
    await expect(page.locator("#reportToggle svg.nav-icon")).toBeHidden();
    await expectPoints(page, "7", "7 coins");
    await settle(page);
    await expect(page).toHaveScreenshot("points-hud-signed-in-face.png", { clip: await navClip(page) });
  });

  test("snapshot: nav, signed in with face on the Community screen", async ({ page }) => {
    // The Community tab is the current screen, so its face sits on the highlight with the active ring.
    await openApp(page, { path: "/community", account: SAM, me: SAM, points: 7 });
    const tab = page.locator("#reportToggle");
    await expect(tab).toHaveClass(/screen-active/);
    await expect(tab).toHaveClass(/has-avatar/);
    const face = tab.locator("img.nav-avatar");
    await expect(face).toBeVisible();
    await expect.poll(() => face.evaluate((img) => /** @type {HTMLImageElement} */ (img).complete && /** @type {HTMLImageElement} */ (img).naturalWidth > 0)).toBe(true);
    await expect(page.locator(".community-contributions")).toBeVisible();
    await expectPoints(page, "7", "7 coins");
    await settle(page);
    await expect(page).toHaveScreenshot("points-hud-signed-in-face-community.png", { clip: await navClip(page) });
  });

  // The polished bar's own states: Back collapsed on the first screen (covered above), Back slid in once there is a
  // screen to go back to, and both again in the dark theme. The coins pill is hidden (0 points) so only the bar shows.
  const openSettingsWithBack = async (page) => {
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#settingsToggle")).toHaveClass(/screen-active/);
    await expect(page.locator("#inspectorBack")).toBeEnabled();
    await expect(page.locator("#inspectorBack")).toBeVisible();
  };

  test("snapshot: nav, back available", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openApp(page, { points: 0 });
    await openSettingsWithBack(page);
    await settle(page);
    await expect(page).toHaveScreenshot("nav-back-available.png", { clip: await navClip(page) });
  });

  test("snapshot: nav, dark", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openApp(page, { points: 0 });
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await expect(page.locator("#inspectorBack")).toBeDisabled();
    await settle(page);
    await expect(page).toHaveScreenshot("nav-dark.png", { clip: await navClip(page) });
  });

  test("snapshot: nav, dark, back available", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openApp(page, { points: 0 });
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await openSettingsWithBack(page);
    await settle(page);
    await expect(page).toHaveScreenshot("nav-dark-back-available.png", { clip: await navClip(page) });
  });

  test("nav identity pending: neutral until account resolves @desktop", async ({ page }) => {
    // A remembered signed-in account whose /api/auth/me never answers: the nav shows no face and no total.
    const server = await openApp(page, { account: SAM, me: SAM, points: 7, holdMe: true });
    await expect.poll(() => server.meRequests).toBeGreaterThan(0);
    await expect(page.locator("#navPoints")).toBeHidden();
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    await expect(page.locator("#reportToggle svg.nav-icon")).toBeVisible();
    expect(server.pictureRequests).toEqual([]);
    await settle(page);
    // Same visible neutral state as points-hud-zero.png; keep privacy assertions after settling too.
    await expect(page.locator("#navPoints")).toBeHidden();
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    expect(server.pictureRequests).toEqual([]);
  });

  test("nav picture failed: standard icon and points @desktop", async ({ page }) => {
    const server = await openApp(page, { account: SAM, me: SAM, points: 7, picture: "fail" });
    await expect.poll(() => server.pictureRequests.length).toBeGreaterThan(0);
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    await expect(page.locator("#reportToggle svg.nav-icon")).toBeVisible();
    await expectPoints(page, "7", "7 coins");
    await settle(page);
    // Same settled visible state as points-hud-signed-out.png, but preserve fallback semantics.
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    await expect(page.locator("#reportToggle svg.nav-icon")).toBeVisible();
    await expectPoints(page, "7", "7 coins");
  });

  test("snapshot: nav, Community off", async ({ page }) => {
    await openApp(page, { community: false, account: SAM, me: SAM, points: 7 });
    await expect(page.locator("#reportToggle .nav-label")).toHaveText("Feedback");
    await expect(page.locator("#navPoints")).toBeHidden();
    await expect(page.locator("#reportToggle img")).toHaveCount(0);
    await settle(page);
    await expect(page).toHaveScreenshot("points-hud-community-off.png", { clip: await navClip(page) });
  });

  test.describe("while points are being earned", () => {
    // The frames are paused animations, so motion must be on (the project default is reduced motion).
    test.use({ contextOptions: { reducedMotion: "no-preference" } });

    // On a tree's page with its Verify button in view, the stored total already raised to 7 (as the optimistic
    // write does), so what runs is the same celebration a Verify press starts.
    async function readyToEarn(page) {
      await openApp(page, { path: TREE_PATH, points: 6 });
      await expectPoints(page, "6", "6 coins");
      const verify = await readyToVerify(page);
      await settle(page);
      await page.evaluate((score) => localStorage.setItem("ff-community-score-v1", JSON.stringify(score)), scoreOf(7));
      return verify;
    }

    test("snapshot: nav, points chip in flight", async ({ page }) => {
      const verify = await readyToEarn(page);
      await freezeWhenSeen(page, ".points-hud-chip", 1000);
      await verify.evaluate((button) => pointsHudCelebrate({ points: 1, sourceEl: button }));
      const chip = page.locator(".points-hud-chip");
      await expect(chip).toHaveText("+1");
      await expectPoints(page, "6", "6 coins");
      // The coin is paused hovering above the button, with its leaves and chip.
      const clip = await page.evaluate(() => {
        const a = document.querySelector(".points-hud-chip").getBoundingClientRect();
        const b = document.querySelector("#navPoints .nav-points-body").getBoundingClientRect();
        const left = Math.max(0, Math.floor(Math.min(a.left, b.left) - 24));
        const top = Math.max(0, Math.floor(Math.min(a.top, b.top) - 24));
        const right = Math.min(innerWidth, Math.ceil(Math.max(a.right, b.right) + 24));
        const bottom = Math.min(innerHeight, Math.ceil(Math.max(a.bottom, b.bottom) + 24));
        return { x: left, y: top, width: right - left, height: bottom - top };
      });
      await expect(page).toHaveScreenshot("points-hud-chip-in-flight.png", { clip, animations: "allow" });
    });

    test("snapshot: nav, points landing in the pill", async ({ page }) => {
      // The leaf pop as the coin lands in the pill: the ring behind the total and the pill's coin.
      const verify = await readyToEarn(page);
      await freezeWhenSeen(page, ".nav-points-coin-glint", 200);
      await verify.evaluate((button) => pointsHudCelebrate({ points: 1, sourceEl: button }));
      await expect(page.locator(".nav-points-coin-glint")).toHaveCount(1);
      await expect(page.locator("#pointsHudLayer > *")).toHaveCount(0);
      await expectPoints(page, "7", "7 coins");
      await expect(page).toHaveScreenshot("points-hud-landing.png", { clip: await burstClip(page), animations: "allow" });
    });
  });

  test.describe("while a big reward is dropping", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });

    test("snapshot: nav, points treasure", async ({ page }) => {
      await openApp(page, { path: TREE_PATH, points: 3 });
      await expectPoints(page, "3", "3 coins");
      const verify = await readyToVerify(page);
      await settle(page);
      await page.evaluate((score) => localStorage.setItem("ff-community-score-v1", JSON.stringify(score)), scoreOf(13));
      // The coin has bounced to rest with its rays and label, and the small coins have not set off.
      await freezeWhenSeen(page, ".points-hud-veil", 1500);
      await verify.evaluate((button) => pointsHudCelebrate({ points: 10, sourceEl: button }));
      await expect(page.locator(".points-hud-veil")).toBeVisible();
      await expect(page.locator(".points-hud-hero--treasure")).toBeVisible();
      await expect(page.locator(".points-hud-chip")).toBeVisible();
      await expect(page.locator(".points-hud-chip")).toHaveText("+10 coins");
      await expect.poll(() => page.locator("#pointsHudLayer img").evaluateAll((images) => images.every((img) => img.complete && img.naturalWidth > 0))).toBe(true);
      await expectPoints(page, "3", "3 coins");
      await expect(page).toHaveScreenshot("points-hud-treasure.png", { animations: "allow" });
    });
  });

  test("snapshot: nav, points reduced-motion highlight", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openApp(page, { points: 6 });
    await expectPoints(page, "6", "6 coins");
    await settle(page);
    // The highlight clears itself after about a second: hold the page's timers so the shot is the lit pill.
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    await page.evaluate((score) => { localStorage.setItem("ff-community-score-v1", JSON.stringify(score)); pointsHudCelebrate({ points: 1 }); }, scoreOf(7));
    await expect(page.locator("#navPoints")).toHaveClass(/is-reward/);
    await expectPoints(page, "7", "7 coins");
    await expect(page.locator(".points-hud-chip")).toHaveCount(0);
    await expect(page).toHaveScreenshot("points-hud-reduced-motion-highlight.png", { clip: await navClip(page) });
  });
});
