// @ts-check
// The new-badge and rank-up moment, and the "weeks you've walked" line (spec/spec-community.md, "New badge and rank-up
// moments"). Everything the page asks the network for is mocked at the boundary; time is frozen where a date shows. The
// screenshot baselines are written by CI, never by hand.
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, FIXTURE_TREE, waitForUiToSettle } = require("./helpers");
const { auditPageContrast } = require("./contrast-audit");

const FROZEN_NOW = new Date("2026-06-17T10:00:00Z"); // a Wednesday
const WALKED = (/** @type {number} */ days) => FROZEN_NOW.getTime() - days * 86_400_000;
const TREE_PATH = `/nearby#tree=${FIXTURE_TREE.hashKey}`;
const VERIFY = "[data-action='community-report'][data-status='VERIFIED']";
const CARD = "#inspectorBody .community-check";
const RECORD_KEY = "ff-community-celebrated-v1";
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

/** A device that has celebrated nothing yet but has one verified tree: the first-check card shows on its own. */
const FIRST_BADGE = { points: 1, record: { badges: [], rank: 0 } };

test.describe("New badge moment", () => {
  test("making the check that earns the first badge shows the card with the badge's name, and closing it returns focus", async ({ page }) => {
    await openApp(page, { path: TREE_PATH, points: 0 });
    const verify = await readyToVerify(page);
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await verify.click();
    const dialog = page.getByRole("dialog", { name: "First check" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("New badge");
    await expect(dialog).toContainText("Verify a tree from within 10m.");
    await expect(dialog.getByRole("button", { name: "Share" })).toBeFocused();
    await dialog.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement !== document.body && Boolean(document.activeElement.closest("nav.inspector-actions, #inspectorBody")))).toBe(true);
  });

  test("it does not show again on reload", async ({ page }) => {
    await openApp(page, { path: TREE_PATH, points: 0 });
    await (await readyToVerify(page)).click();
    await expect(page.locator(DIALOG)).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect.poll(() => storedRecord(page).then((r) => r && r.badges)).toContain("first-check");
    await page.reload();
    await page.waitForFunction(() => typeof badgeMomentState !== "undefined" && badgeMomentState.wired);
    await expect.poll(() => page.evaluate(() => document.readyState)).toBe("complete");
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await page.evaluate(() => badgeMomentCurrent().earned)).toContain("first-check");
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("an existing user with badges already earned sees no card on first load after the feature ships", async ({ page }) => {
    await openApp(page, { points: 12, record: null });
    // Taken silently: what is already earned is recorded as celebrated, and nothing is drawn.
    await expect.poll(() => storedRecord(page)).toEqual({ badges: ["first-check", "ten-checks"], rank: 1 });
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("crossing a rank threshold shows the rank-up card, with the stars still to go", async ({ page }) => {
    await openApp(page, { path: TREE_PATH, points: 4, record: { badges: ["first-check"], rank: 0 } });
    await (await readyToVerify(page)).click();
    const dialog = page.getByRole("dialog", { name: "You're now a Sapling" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("New rank");
    await expect(dialog).toContainText("15 more stars to reach Woodward.");
    await expect(dialog.locator(".community-medal")).toBeVisible();
    await dialog.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expect.poll(() => storedRecord(page).then((r) => r && r.rank)).toBe(1);
  });

  test("a badge and a rank-up that arrive together show one at a time, the rank-up last", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, points: 5, record: { badges: [], rank: 0 } });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.getByRole("dialog", { name: "You're now a Sapling" })).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("Escape closes the card and focus is not left inside it", async ({ page }) => {
    await openApp(page, FIRST_BADGE);
    await expect(page.locator(DIALOG)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  });

  test("focus stays inside the card while it is open", async ({ page }) => {
    await openApp(page, FIRST_BADGE);
    await expect(page.locator(DIALOG)).toBeVisible();
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => Boolean(document.activeElement.closest("#badgeMomentOverlay")))).toBe(true);
    }
  });

  test("Share offers the badge and the production address to the share sheet", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, share: "native" });
    await page.getByRole("button", { name: "Share" }).click();
    await expect.poll(() => page.evaluate(() => window.__shared)).toEqual([
      { title: "Epping Forest Finds", text: 'I earned the "First check" badge on Epping Forest Finds', url: "https://www.eppingforestfinds.uk/" },
    ]);
    await expect(page.locator(DIALOG)).toBeVisible();
  });

  test("where only copying is possible, Share copies the address and says Copied!", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, share: "clipboard" });
    const share = page.locator("#badgeMomentShare");
    await share.click();
    await expect(share).toHaveText("Copied!");
    expect(await page.evaluate(() => window.__shared)).toEqual([{ copied: "https://www.eppingforestfinds.uk/" }]);
  });

  test("saying Copied! is also announced from inside the card, not from the button", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, share: "clipboard" });
    const status = page.locator(`${DIALOG} [role="status"]`);
    await expect(status).toHaveText("");
    await page.locator("#badgeMomentShare").click();
    await expect(status).toHaveText("Copied to clipboard");
    await expect(page.locator("#badgeMomentShare")).not.toHaveAttribute("aria-live", /.*/);
  });

  test("the Copied! label goes back to Share after a moment", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, share: "clipboard" });
    await expect(page.locator(DIALOG)).toBeVisible();
    await page.clock.install({ time: FROZEN_NOW });
    await page.locator("#badgeMomentShare").click();
    await expect(page.locator("#badgeMomentShare")).toHaveText("Copied!");
    await page.clock.runFor(1700);
    await expect(page.locator("#badgeMomentShare")).toHaveText("Share");
  });

  test("with no way to share, the card has no Share button and still closes", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, share: "none" });
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator("#badgeMomentShare")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Keep exploring" })).toBeFocused();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("at a short screen and 200% text both buttons stay reachable and work", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 360 });
    await openApp(page, { points: 5, record: { badges: ["first-check"], rank: 0 }, share: "native" });
    await expect(page.getByRole("dialog", { name: "You're now a Sapling" })).toBeVisible();
    const scroller = page.locator(`${DIALOG} .badge-moment-scroll`);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    // The words overflow, so the scroller is a named tab stop and the keyboard can scroll it (Safari needs this).
    await expect(scroller).toHaveAttribute("tabindex", "0");
    await expect(scroller).toHaveAttribute("role", "group");
    await expect(page.getByRole("group", { name: "You're now a Sapling" })).toBeVisible();
    await expect(page.locator("#badgeMomentShare")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Keep exploring" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(scroller).toBeFocused();
    await page.keyboard.press("End");
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    // The close button never covers the words scrolled beneath it: the scroller starts below it.
    expect(await page.evaluate(() => document.querySelector("#badgeMomentOverlay .onboarding-close").getBoundingClientRect().bottom <= document.querySelector("#badgeMomentOverlay .badge-moment-scroll").getBoundingClientRect().top + 1)).toBe(true);
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Keep exploring" })).toBeFocused();
    const keep = page.getByRole("button", { name: "Keep exploring" });
    const share = page.locator("#badgeMomentShare");
    for (const button of [share, keep]) {
      const inside = await button.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const card = el.closest(".badge-moment-card").getBoundingClientRect();
        return box.top >= card.top - 1 && box.bottom <= card.bottom + 1 && box.bottom <= innerHeight + 1;
      });
      expect(inside).toBe(true);
    }
    await share.click();
    await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(1);
    await keep.click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("at a normal size the words fit and the card's scroller is not a tab stop", async ({ page }) => {
    await openApp(page, FIRST_BADGE);
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator(`${DIALOG} .badge-moment-scroll`)).not.toHaveAttribute("tabindex", /.*/);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement.classList.contains("badge-moment-scroll"))).toBe(false);
  });

  test("a first report on a device with no score yet still shows its card when the score lands before the first look", async ({ page }) => {
    await openApp(page, { path: TREE_PATH, points: null });
    const verify = await readyToVerify(page);
    // Hold the scheduled look, as if the first score arrives before it.
    await page.evaluate(() => { window.__realCheck = badgeMomentCheck; window.badgeMomentCheck = () => {}; });
    await verify.click();
    await expect.poll(() => storedRecord(page).then((r) => r && r.noScore)).toBe(true);
    await page.evaluate(() => {
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points: 0, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0 }));
      window.badgeMomentCheck = window.__realCheck;
      badgeMomentCheck();
    });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
  });

  test("a restored account's first score, with its history and rank, shows no card", async ({ page }) => {
    await openApp(page, { points: null, record: { badges: [], rank: 0, noScore: true } });
    await page.evaluate(() => {
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points: 12, reports: 0, verified: 12, confirmed: 0, validated: 0, fixed: 0 }));
      badgeMomentCheck();
    });
    await expect.poll(() => storedRecord(page)).toEqual({ badges: ["first-check", "ten-checks"], rank: 1 });
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("a card shown to one account does not hide the same moment for another account in the same page load", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE });
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await page.evaluate(() => {
      communityAccountMemory = { signedIn: true, account: "bob@example.com" };
      communityAccountDevicesMemory["bob@example.com"] = "device-bob";
      localStorage.setItem("ff-community-celebrated-v1:device-bob", JSON.stringify({ badges: [], rank: 0 }));
      localStorage.setItem("ff-community-score-v1:device-bob", JSON.stringify({ generatedAt: 1, points: 1, verified: 1, confirmed: 0 }));
      badgeMomentCheck();
    });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
  });

  test("where storage refuses the write, a card still shows only once", async ({ page }) => {
    await openApp(page, { points: 0, record: { badges: [], rank: 0 } });
    await page.evaluate(() => {
      const realSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key, value) {
        if (String(key).startsWith("ff-community-celebrated-v1")) throw new Error("quota");
        return realSet.call(this, key, value);
      };
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points: 1, verified: 1, confirmed: 0 }));
      badgeMomentCheck();
    });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await page.evaluate(() => badgeMomentCheck());
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("a moment another tab has already celebrated is not shown again here", async ({ page }) => {
    await openApp(page, { points: 0, record: { badges: [], rank: 0 } });
    await page.evaluate(() => {
      localStorage.setItem("ff-community-celebrated-v1", JSON.stringify({ badges: ["first-check"], rank: 0 }));
      badgeMomentState.queue = [{ kind: "badge", id: "first-check", points: 1 }];
      badgeMomentOpenNext(null);
    });
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("a badge earned by a check made offline shows once, and not again after the report is sent or on reload", async ({ page, context }) => {
    const server = await openApp(page, { path: TREE_PATH, points: 0 });
    const verify = await readyToVerify(page);
    await context.setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await verify.click();
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
    await expect.poll(() => page.evaluate(async () => (await outboxList()).length)).toBe(1);
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await context.setOffline(false);
    await expect.poll(() => server.posted.length).toBe(1);
    await expect.poll(() => page.evaluate(async () => (await outboxList()).length)).toBe(0);
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await page.reload();
    await page.waitForFunction(() => typeof badgeMomentState !== "undefined" && badgeMomentState.wired);
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("with Community off nothing is shown, however much is earned", async ({ page }) => {
    await openApp(page, { points: 12, community: false, record: { badges: [], rank: 0 } });
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await storedRecord(page)).toEqual({ badges: [], rank: 0 });
  });

  test("a card that cannot show now waits, untouched, for the next opportunity", async ({ page }) => {
    await openApp(page, { points: 0, record: { badges: [], rank: 0 } });
    // Another dialog is up when the badge is earned: nothing covers it.
    await page.evaluate(() => {
      const other = document.createElement("div");
      other.id = "otherDialog";
      other.setAttribute("role", "dialog");
      other.setAttribute("aria-modal", "true");
      document.body.append(other);
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points: 1, verified: 1, confirmed: 0 }));
      badgeMomentCheck();
    });
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await storedRecord(page)).toEqual({ badges: [], rank: 0 });
    await page.evaluate(() => { document.getElementById("otherDialog").remove(); badgeMomentCheck(); });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
  });

  test("a reload part-way through a queue still shows the cards that were not reached", async ({ page }) => {
    await openApp(page, { points: 5, record: { badges: [], rank: 0 } });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
    // Only the card that was shown is recorded; the rank-up is still to come.
    expect(await storedRecord(page)).toEqual({ badges: ["first-check"], rank: 0 });
    await page.reload();
    await expect(page.getByRole("dialog", { name: "You're now a Sapling" })).toBeVisible();
  });

  test("no card shows while an account switch is under way, and it shows once the switch is done", async ({ page }) => {
    await openApp(page, { points: 0, record: { badges: [], rank: 0 } });
    await page.evaluate(() => {
      communityAccountSwitching = true;
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points: 1, verified: 1, confirmed: 0 }));
      badgeMomentCheck();
    });
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await storedRecord(page)).toEqual({ badges: [], rank: 0 });
    await page.evaluate(() => { communityAccountSwitching = false; badgeMomentCheck(); });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
  });
});

test.describe("New badge moment, the card itself", () => {
  for (const theme of ["light", "dark"]) {
    test(`the badge card and the rank-up card pass the contrast audit in ${theme}`, async ({ page }) => {
      await openApp(page, { points: 5, record: { badges: [], rank: 0 }, theme });
      await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      const badge = await auditPageContrast(page, { scopeSelector: DIALOG, theme });
      expect(badge.judged).toBeGreaterThan(3);
      expect(badge.failures).toEqual([]);
      await page.getByRole("button", { name: "Keep exploring" }).click();
      await expect(page.getByRole("dialog", { name: "You're now a Sapling" })).toBeVisible();
      const rank = await auditPageContrast(page, { scopeSelector: DIALOG, theme });
      expect(rank.judged).toBeGreaterThan(3);
      expect(rank.failures).toEqual([]);
    });
  }
});

test.describe("Weeks you've walked", () => {
  const log = (...days) => Object.fromEntries(days.map((d, i) => [`tree:${9000 + i}`, { id: `walk-${i}`, status: "VERIFIED", ts: WALKED(d) }]));
  const LINE = "#communityContributions [data-hero='weeks']";

  test("shows how many weeks the walker has made a check, counting each calendar week once", async ({ page }) => {
    // Wednesday 17 June: 0 and 1 days back are this week; 9 days back is Monday 8 June's week; 30 days back a third.
    await openApp(page, { path: "/community", points: 5, record: { badges: ["first-check"], rank: 1 }, local: log(0, 1, 9, 30) });
    await expect(page.locator(LINE)).toHaveText("You've walked 3 weeks in the Forest");
  });

  test("says one week in the singular", async ({ page }) => {
    await openApp(page, { path: "/community", points: 5, record: { badges: ["first-check"], rank: 1 }, local: log(0, 1) });
    await expect(page.locator(LINE)).toHaveText("You've walked 1 week in the Forest");
  });

  test("is absent until there is a week to show", async ({ page }) => {
    await openApp(page, { path: "/community", points: 5, record: { badges: ["first-check"], rank: 1 } });
    await expect(page.locator("#communityContributions:not(.is-loading)")).toBeVisible();
    await expect(page.locator(LINE)).toBeHidden();
  });
});

test.describe("New badge moment snapshots", () => {
  test("snapshot: badge moment, new badge card", async ({ page }) => {
    await openApp(page, FIRST_BADGE);
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("First check");
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-new-badge.png");
  });

  test("snapshot: badge moment, rank-up card", async ({ page }) => {
    await openApp(page, { points: 5, record: { badges: ["first-check"], rank: 0 } });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("You're now a Sapling");
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-rank-up.png");
  });

  test("snapshot: badge moment, new badge card in the dark theme", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, theme: "dark" });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("First check");
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-new-badge-dark.png");
  });

  test("snapshot: badge moment, rank-up card at the top rank", async ({ page }) => {
    await openApp(page, { points: 60, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 2 } });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("You're now a Warden");
    await expect(card).toContainText("This is the top rank.");
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-rank-up-top.png");
  });

  test("snapshot: badge moment, rank-up card in the dark theme", async ({ page }) => {
    await openApp(page, { points: 5, record: { badges: ["first-check"], rank: 0 }, theme: "dark" });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("You're now a Sapling");
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-rank-up-dark.png");
  });

  test("snapshot: badge moment, Share button after copying", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, share: "clipboard" });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("First check");
    // The label goes back after 1.6 s of the page's clock: hold that clock still so the shot is the copied state.
    await page.clock.install({ time: FROZEN_NOW });
    await page.locator("#badgeMomentShare").click();
    await expect(page.locator("#badgeMomentShare")).toHaveText("Copied!");
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-share-copied.png");
  });

  test("snapshot: badge moment, card scrolling on a short screen", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 400 });
    await openApp(page, { points: 5, record: { badges: ["first-check"], rank: 0 }, share: "native" });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("Sapling");
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await waitForUiToSettle(page);
    const scroller = page.locator(`${DIALOG} .badge-moment-scroll`);
    await expect.poll(() => scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 1)).toBe(true);
    await expect(card).toHaveScreenshot("badge-moment-card-scrolling.png");
  });

  test("snapshot: badge moment, card with no Share button", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, share: "none" });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("First check");
    await expect(card.locator("#badgeMomentShare")).toHaveCount(0);
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-no-share.png");
  });

  test("snapshot: community screen, weeks walked line", async ({ page }) => {
    const log = Object.fromEntries([0, 1, 9, 30].map((d, i) => [`tree:${9000 + i}`, { id: `walk-${i}`, status: "VERIFIED", ts: WALKED(d) }]));
    await openApp(page, { path: "/community", points: 5, record: { badges: ["first-check"], rank: 1 }, local: log });
    const line = page.locator("#communityContributions [data-hero='weeks']");
    await expect(line).toHaveText("You've walked 3 weeks in the Forest");
    await waitForUiToSettle(page);
    await expect(page.locator("#communityContributions")).toHaveScreenshot("community-weeks-walked.png");
  });
});
