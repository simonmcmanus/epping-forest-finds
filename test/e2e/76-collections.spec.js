// @ts-check
// Plaque collections and the cleared patch (spec/spec-community.md, "Plaque collections and cleared patches"). Everything the
// page asks the network for is mocked at the boundary; time is frozen. "Found" means a Community Verify by this walker. The
// screenshot baselines are written by CI, never by hand.
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, FIXTURE_TREE, waitForUiToSettle } = require("./helpers");

const FROZEN_NOW = new Date("2026-06-17T10:00:00Z"); // a Wednesday
const WALKED = (/** @type {number} */ days) => FROZEN_NOW.getTime() - days * 86_400_000;
const TREE_PATH = `/nearby#tree=${FIXTURE_TREE.hashKey}`;
const VERIFY = "[data-action='community-report'][data-status='VERIFIED']";
const CARD = "#inspectorBody .community-check";
const RECORD_KEY = "ff-community-celebrated-v1";
const PATCH_KEY = "ff-community-patches-v1";
const DIALOG = "#badgeMomentOverlay";
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const scoreOf = (points, extra = {}) => ({ generatedAt: 1, points, reports: 0, verified: points, confirmed: 0, validated: 0, fixed: 0, ...extra });

/** The network, answered at the boundary: Community on or off, nobody signed in, a fixed score, reports accepted. */
async function mockServer(page, { points = 0, community = true } = {}) {
  const server = { posted: /** @type {any[]} */ ([]) };
  await page.route("**/api/features**", (route) => route.fulfill(json({ community })));
  await page.route("**/api/community/overlay**", (route) => {
    const url = new URL(route.request().url());
    if (!url.searchParams.get("me")) return route.fulfill(json({ generatedAt: 1, entries: {} }));
    if (url.searchParams.get("list")) return route.fulfill(json({ generatedAt: 1, reports: [] }));
    if (points === null) return route.fulfill(json({ error: "no score yet" }, 503)); // a device whose first score has not arrived
    return route.fulfill(json(scoreOf(points)));
  });
  await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
  await page.route("**/api/community/report", (route) => { server.posted.push(route.request().postDataJSON()); return route.fulfill(json({ ok: true })); });
  return server;
}

/**
 * Opens the app with storage as a device would have it. `record` is what was celebrated before (null: nothing yet, as on a
 * device from before this feature). The score is marked fresh so the page's own refresh stays away.
 */
async function openApp(page, { path = "/nearby", points = 0, community = true, record = null, local = null, theme = null, share = null } = {}) {
  const server = await mockServer(page, { points, community });
  await page.clock.setFixedTime(FROZEN_NOW);
  await page.addInitScript(() => { window.__ffBadgeMomentOn = true; });
  await page.addInitScript(({ points, community, record, local, theme, share, key }) => {
    if (localStorage.getItem("seeded-badge-moment")) return;
    localStorage.setItem("seeded-badge-moment", "1");
    localStorage.setItem("ff-features-v1", JSON.stringify({ community }));
    if (points !== null) {
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points, reports: 0, verified: points, confirmed: 0, validated: 0, fixed: 0 }));
      localStorage.setItem("ff-community-score-at-v1", String(Date.now()));
    }
    if (record) localStorage.setItem(key, JSON.stringify(record));
    if (local) localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
    if (theme) localStorage.setItem("ff-theme", theme);
    if (share) {
      window.__shared = [];
      if (share === "native") navigator.share = async (data) => { window.__shared.push(data); };
      else if (share === "none") { delete Navigator.prototype.share; delete Navigator.prototype.clipboard; }
      else { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.__shared.push({ copied: text }); } }, configurable: true }); }
    }
  }, { points, community, record, local, theme, share, key: RECORD_KEY });
  await setup(page, path);
  return server;
}

const storedRecord = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "null"), RECORD_KEY);

/** The walker beside the fixture tree with the Verify button ready. */
async function readyToVerify(page) {
  await page.evaluate((recordNumber) => {
    const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === recordNumber);
    state.userLocation = { latitude: tree.latitude, longitude: tree.longitude, accuracy: 5, isDefault: false, point: projectLonLat(tree.longitude, tree.latitude) };
    communityUpdatePresentation();
  }, FIXTURE_TREE.recordNumber);
  await expect(page.locator(`${CARD}[data-tier="near"]`).first()).toBeAttached();
  await expect(page.locator("#inspectorBody .community-quiet-toggle")).toBeHidden();
  await waitForUiToSettle(page);
  const verify = page.locator(VERIFY);
  await expect(verify).toBeVisible();
  await verify.evaluate((el) => el.scrollIntoView({ block: "center" }));
  return verify;
}

/** Once the report is saved on the device, the page looks for a card right now (as 75-badge-moment does) instead of waiting out a timer. */
async function noCardAfterLook(page) {
  await expect.poll(() => page.evaluate(() => Boolean(communityReadLocal()["tree:17338"]))).toBe(true);
  // The points celebration finishes first (a card waits for it), so the look is made once the HUD is idle.
  await expect.poll(() => page.evaluate(() => !(pointsHudState.holds.size || pointsHudState.owed > 0))).toBe(true);
  await page.evaluate(() => badgeMomentCheck());
}

/** Everything celebrated already, so only the collection (or patch) under test can show a card. */
const CELEBRATED = { badges: ["first-check", "ten-checks"], rank: 2 };
const OPTS = { points: 30, record: CELEBRATED };
const COLLECTION_IDS = { loughton: "loughton-plaque-hunter", epping: "epping-plaque-hunter", all: "plaque-completist" };
const TITLES = { loughton: "Loughton plaque hunter", epping: "Epping plaque hunter", all: "Plaque completist" };

/** The plaque sets as the page derived them: for a collection, each plaque's log key and its place hash key. */
function plaqueSets(page) {
  return page.evaluate(() => {
    const { sets } = collectionsLoaded();
    return Object.fromEntries(Object.entries(sets).map(([id, plaques]) => [id, plaques.map((keys) => keys[0])]));
  });
}

/** Writes place verifies for these log keys (the walker's own checks, made earlier). */
function writeChecks(page, keys, extra = {}) {
  return page.evaluate(({ keys, extra }) => {
    const local = communityReadLocal();
    keys.forEach((key, i) => { local[key] = { id: `seed-${i}-${key.length}`, status: "OPEN_CONFIRMED", ts: Date.now() - 5000, kind: "place", name: `Plaque ${i}`, ...extra }; });
    communityWriteLocal(local);
  }, { keys, extra });
}

/** The walker beside a place, confirming it through the page's own check. */
async function confirmPlace(page, key) {
  await page.evaluate((k) => { window.location.hash = `#place=${k.slice("place:".length)}`; }, key);
  await expect.poll(() => page.evaluate(() => Boolean(state.selected && state.selected.item && state.selected.item.latitude))).toBe(true);
  await page.evaluate(() => {
    const place = state.selected.item;
    const latitude = Number(place.latitude);
    const longitude = Number(place.longitude);
    state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
    communityUpdatePresentation();
  });
  await page.locator("#inspectorBody .community-check").first().waitFor({ state: "attached" });
  const toggle = page.locator("#inspectorBody .community-quiet-toggle");
  if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await waitForUiToSettle(page);
  await page.locator("[data-action='community-place-choose'][data-status='OPEN_CONFIRMED']").click();
}

/** Opens the app on a device that has checked every plaque of `which` but one; returns the last plaque's log key. */
async function almostComplete(page, which, opts = OPTS) {
  await openApp(page, opts);
  const sets = await plaqueSets(page);
  const keys = sets[COLLECTION_IDS[which]];
  expect(keys.length).toBeGreaterThan(1);
  await writeChecks(page, keys.slice(0, -1));
  return { keys, last: keys[keys.length - 1] };
}

test.describe("Plaque collections", () => {
  for (const which of ["loughton", "epping"]) {
    test(`checking the last ${which} plaque shows the badge card, once`, async ({ page }) => {
      const { last } = await almostComplete(page, which);
      await expect(page.locator(DIALOG)).toHaveCount(0);
      await confirmPlace(page, last);
      const dialog = page.getByRole("dialog", { name: TITLES[which] });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("New badge");
      await expect(dialog).toContainText(`You've checked every plaque in ${which === "loughton" ? "Loughton" : "Epping"}.`);
      await expect(dialog.getByRole("button", { name: "Keep exploring" })).toBeVisible();
      await dialog.getByRole("button", { name: "Keep exploring" }).click();
      await expect(page.locator(DIALOG)).toHaveCount(0);
      await page.reload();
      await page.waitForFunction(() => typeof badgeMomentState !== "undefined" && badgeMomentState.wired);
      await page.evaluate(() => badgeMomentCheck());
      await expect(page.locator(DIALOG)).toHaveCount(0);
    });
  }

  test("checking the last plaque in the Forest shows the completist badge", async ({ page }) => {
    await openApp(page, OPTS);
    const sets = await plaqueSets(page);
    const all = sets[COLLECTION_IDS.all];
    // Loughton and Epping were finished before (and celebrated); the rest of the Forest is one plaque short.
    await page.evaluate(() => { const r = JSON.parse(localStorage.getItem("ff-community-celebrated-v1")); localStorage.setItem("ff-community-celebrated-v1", JSON.stringify({ ...r, badges: [...r.badges, "loughton-plaque-hunter", "epping-plaque-hunter"] })); });
    await writeChecks(page, all.slice(0, -1));
    await confirmPlace(page, all[all.length - 1]);
    await expect(page.getByRole("dialog", { name: "Plaque completist" })).toBeVisible();
    await expect(page.locator(DIALOG)).toContainText("You've checked every plaque in the Forest.");
  });

  test("a plaque verify marked far, or one still missing, earns no card", async ({ page }) => {
    await openApp(page, OPTS);
    const keys = (await plaqueSets(page))[COLLECTION_IDS.epping];
    await writeChecks(page, keys.slice(0, -1));
    await writeChecks(page, keys.slice(-1), { far: true });
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await page.evaluate(() => collectionsEarned())).toEqual([]);
  });

  test("an existing walker who already qualifies is not congratulated on the first run", async ({ page }) => {
    await openApp(page, OPTS);
    const keys = (await plaqueSets(page))[COLLECTION_IDS.epping];
    await writeChecks(page, keys);
    await page.evaluate(() => localStorage.removeItem("ff-community-collections-v1"));
    await page.reload();
    await page.waitForFunction(() => typeof badgeMomentState !== "undefined" && badgeMomentState.wired);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("ff-community-collections-v1") || "null"))).toEqual({ earned: ["epping-plaque-hunter"] });
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("an earned collection stays earned after a later report replaces the plaque's log slot", async ({ page }) => {
    const { keys, last } = await almostComplete(page, "epping");
    await confirmPlace(page, last);
    await expect(page.getByRole("dialog", { name: TITLES.epping })).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await page.evaluate((key) => { const local = communityReadLocal(); local[key] = { id: "far-1", status: "OPEN_CONFIRMED", far: true, ts: Date.now(), kind: "place", name: "Plaque" }; communityWriteLocal(local); }, keys[0]);
    expect(await page.evaluate(() => badgeMomentCurrent().earned)).toContain("epping-plaque-hunter");
    await page.reload();
    await page.waitForFunction(() => typeof badgeMomentState !== "undefined" && badgeMomentState.wired);
    await expect.poll(() => page.evaluate(() => badgeMomentCurrent().earned)).toContain("epping-plaque-hunter");
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });
});

test.describe("Plaques on the Community card", () => {
  test("the card shows the coin total and weeks walked, and no plaque counts, once plaques are checked", async ({ page }) => {
    await openApp(page, { ...OPTS, path: "/community" });
    const sets = await plaqueSets(page);
    await writeChecks(page, [...sets[COLLECTION_IDS.loughton].slice(0, 2), ...sets[COLLECTION_IDS.epping].slice(0, 1)]);
    await page.reload();
    await page.waitForFunction(() => typeof badgeMomentState !== "undefined" && badgeMomentState.wired);
    const card = page.locator("#communityContributions:not(.is-loading)");
    await expect(card.locator("[data-hero='points']")).toHaveText("30");
    await expect(card.getByText("You've walked 1 week in the Forest")).toBeVisible();
    // The plaque data is loaded (so counts could be worked out) and the card still lists none.
    await expect.poll(() => page.evaluate(() => collectionsLoaded().ready)).toBe(true);
    await page.evaluate(() => communityRenderContributions());
    await expect(card).not.toContainText(/plaque/i);
  });
});

test.describe("Cleared patch", () => {
  /** The fixture tree and `extra` neighbours about 20 m apart, all already verified from nearby but the fixture tree. */
  async function patchOf(page, { extra = 5, farOne = false } = {}) {
    await openApp(page, { path: TREE_PATH, ...OPTS });
    await page.evaluate(({ recordNumber, extra, farOne }) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === recordNumber);
      const neighbours = Array.from({ length: extra }, (_, i) => ({ ...tree, recordNumber: String(90001 + i), id: `n${i}`, tagNumber: String(90001 + i), latitude: tree.latitude + (i + 1) * 0.0002 }));
      state.trees = [tree, ...neighbours];
      const local = communityReadLocal();
      neighbours.forEach((n, i) => { local[`tree:${n.recordNumber}`] = { id: `patch-${i}`, status: "VERIFIED", ts: Date.now() - 5000, ...(farOne && i === 0 ? { far: true } : {}) }; });
      communityWriteLocal(local);
    }, { recordNumber: FIXTURE_TREE.recordNumber, extra, farOne });
  }
  const PATCH_CARD = () => ({ title: "Patch cleared", body: "You've checked every tree around you." });

  test("verifying the last unchecked tree of a patch shows a quiet Patch cleared card", async ({ page }) => {
    await patchOf(page);
    await (await readyToVerify(page)).click();
    const dialog = page.getByRole("dialog", { name: "Patch cleared" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(PATCH_CARD().body);
    await expect(dialog.getByRole("button", { name: "Keep exploring" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Share" })).toHaveCount(0);
    await expect(page.locator(".badge-moment-confetti")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("it does not fire again for a tree in a patch already celebrated", async ({ page }) => {
    await patchOf(page);
    await (await readyToVerify(page)).click();
    await expect(page.getByRole("dialog", { name: "Patch cleared" })).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await page.evaluate(() => communitySubmitReport({ kind: "tree", target: "tree:17338", status: "VERIFIED", targetLat: state.userLocation.latitude, targetLon: state.userLocation.longitude, accuracy: 5 }));
    await noCardAfterLook(page);
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("a patch of fewer than five trees is not cleared", async ({ page }) => {
    await patchOf(page, { extra: 3 });
    await (await readyToVerify(page)).click();
    await expect.poll(() => page.evaluate(() => Boolean(communityReadLocal()["tree:17338"]))).toBe(true);
    await noCardAfterLook(page);
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("a tree around you whose own verify was too far away keeps the patch uncleared", async ({ page }) => {
    await patchOf(page, { farOne: true });
    await (await readyToVerify(page)).click();
    await noCardAfterLook(page);
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("verifying from too far away does not clear the patch", async ({ page }) => {
    await patchOf(page);
    await page.evaluate(() => communitySubmitReport({ kind: "tree", target: "tree:17338", status: "VERIFIED", targetLat: state.trees[0].latitude, targetLon: state.trees[0].longitude, accuracy: 5 }));
    await noCardAfterLook(page);
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("it waits behind a badge card and shows after it", async ({ page }) => {
    await patchOf(page, { extra: 5 });
    // The page's own first look (scheduled at boot) must be over before the record changes, or it finds "First check" and opens
    // that card before the click instead of after it.
    await expect.poll(() => page.evaluate(() => badgeMomentState.wired && !badgeMomentState.timer && !badgeMomentState.open)).toBe(true);
    await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ badges: ["ten-checks"], rank: 2 })), RECORD_KEY);
    await (await readyToVerify(page)).click();
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.getByRole("dialog", { name: "Patch cleared" })).toBeVisible();
  });
});

test.describe("Collection snapshots", () => {
  test("snapshot: plaque collection badge card", async ({ page }) => {
    const { last } = await almostComplete(page, "loughton");
    await confirmPlace(page, last);
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("Loughton plaque hunter");
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("collection-badge-card.png");
  });

  for (const theme of ["light", "dark"]) {
    test(`snapshot: patch cleared card${theme === "dark" ? " in the dark theme" : ""}`, async ({ page }) => {
      await openApp(page, { path: TREE_PATH, ...OPTS, theme: theme === "dark" ? "dark" : null });
      await page.evaluate(({ recordNumber }) => {
        const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === recordNumber);
        const neighbours = Array.from({ length: 5 }, (_, i) => ({ ...tree, recordNumber: String(90001 + i), id: `n${i}`, latitude: tree.latitude + (i + 1) * 0.0002 }));
        state.trees = [tree, ...neighbours];
        const local = communityReadLocal();
        neighbours.forEach((n, i) => { local[`tree:${n.recordNumber}`] = { id: `patch-${i}`, status: "VERIFIED", ts: Date.now() - 5000 }; });
        communityWriteLocal(local);
      }, { recordNumber: FIXTURE_TREE.recordNumber });
      await (await readyToVerify(page)).click();
      const card = page.locator(`${DIALOG} .badge-moment-card`);
      await expect(card).toContainText("Patch cleared");
      if (theme === "dark") await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
      await waitForUiToSettle(page);
      await expect(card).toHaveScreenshot(`patch-cleared-card${theme === "dark" ? "-dark" : ""}.png`);
    });
  }

  for (const fill of ["partial", "complete"]) {
    for (const theme of ["light", "dark"]) {
      test(`snapshot: community card with ${fill === "complete" ? "every Loughton and Epping plaque" : "some plaques"} checked${theme === "dark" ? " in the dark theme" : ""}`, async ({ page }) => {
        await openApp(page, { ...OPTS, path: "/community", theme: theme === "dark" ? "dark" : null });
        const sets = await plaqueSets(page);
        const l = sets[COLLECTION_IDS.loughton];
        const e = sets[COLLECTION_IDS.epping];
        await writeChecks(page, fill === "complete" ? [...l, ...e] : [...l.slice(0, 12), ...e.slice(0, 3)]);
        await page.evaluate(() => { const r = JSON.parse(localStorage.getItem("ff-community-celebrated-v1")); localStorage.setItem("ff-community-celebrated-v1", JSON.stringify({ ...r, badges: [...r.badges, "loughton-plaque-hunter", "epping-plaque-hunter", "plaque-completist"] })); });
        await page.reload();
        const card = page.locator("#communityContributions:not(.is-loading)");
        await expect(card.getByText("You've walked 1 week in the Forest")).toBeVisible();
        // Earned collections still show as chips; their picture is the last thing to arrive.
        if (fill === "complete") {
          await expect(card.getByRole("button", { name: /Loughton plaque hunter/ })).toBeVisible();
          await expect(card.getByRole("button", { name: /Epping plaque hunter/ })).toBeVisible();
        }
        await expect.poll(() => page.locator("#communityContributions img").evaluateAll((imgs) => imgs.every((el) => /** @type {HTMLImageElement} */ (el).complete && /** @type {HTMLImageElement} */ (el).naturalWidth > 0))).toBe(true);
        if (theme === "dark") await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
        await waitForUiToSettle(page);
        await expect(page.locator("#communityContributions")).toHaveScreenshot(`community-plaque-progress-${fill}${theme === "dark" ? "-dark" : ""}.png`);
      });
    }
  }
});
