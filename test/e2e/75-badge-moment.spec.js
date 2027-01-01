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
async function mockServer(page, { points = 0, community = true, confirmed = 0 } = {}) {
  const server = { posted: /** @type {any[]} */ ([]) };
  await page.route("**/api/features**", (route) => route.fulfill(json({ community })));
  await page.route("**/api/community/overlay**", (route) => {
    const url = new URL(route.request().url());
    if (!url.searchParams.get("me")) return route.fulfill(json({ generatedAt: 1, entries: {} }));
    if (url.searchParams.get("list")) return route.fulfill(json({ generatedAt: 1, reports: [] }));
    if (points === null) return route.fulfill(json({ error: "no score yet" }, 503)); // a device whose first score has not arrived
    return route.fulfill(json(scoreOf(points, { confirmed })));
  });
  await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
  await page.route("**/api/community/report", (route) => { server.posted.push(route.request().postDataJSON()); return route.fulfill(json({ ok: true })); });
  return server;
}

/**
 * Opens the app with storage as a device would have it. `record` is what was celebrated before (null: nothing yet, as on a
 * device from before this feature). The score is marked fresh so the page's own refresh stays away.
 */
async function openApp(page, { path = "/nearby", points = 0, community = true, record = null, local = null, theme = null, share = null, collections = null, confirmed = 0 } = {}) {
  const server = await mockServer(page, { points, community, confirmed });
  await page.clock.setFixedTime(FROZEN_NOW);
  await page.addInitScript(() => { window.__ffBadgeMomentOn = true; });
  await page.addInitScript(({ points, community, record, local, theme, share, key, collections, confirmed }) => {
    if (localStorage.getItem("seeded-badge-moment")) return;
    localStorage.setItem("seeded-badge-moment", "1");
    localStorage.setItem("ff-features-v1", JSON.stringify({ community }));
    if (points !== null) {
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points, reports: 0, verified: points, confirmed, validated: 0, fixed: 0, keptRank: 0 }));
      localStorage.setItem("ff-community-score-at-v1", String(Date.now()));
    }
    if (record) localStorage.setItem(key, JSON.stringify(record));
    if (local) localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
    if (theme) localStorage.setItem("ff-theme", theme);
    if (collections) localStorage.setItem("ff-community-collections-v1", JSON.stringify({ earned: collections }));
    if (share) {
      window.__shared = [];
      if (share === "native") navigator.share = async (data) => { window.__shared.push(data); };
      else if (share === "none") { delete Navigator.prototype.share; delete Navigator.prototype.clipboard; }
      else { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.__shared.push({ copied: text }); } }, configurable: true }); }
    }
  }, { points, community, record, local, theme, share, key: RECORD_KEY, collections, confirmed });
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

const centreOf = async (/** @type {import("@playwright/test").Locator} */ locator) => {
  const box = await locator.boundingBox();
  if (!box) throw new Error("not on screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// A double tap is decided by time: the page's timers are held, so a slow runner cannot turn the second tap into a later, deliberate one.
// Needs page.clock.install() before the app is opened.
const holdTimers = (/** @type {import("@playwright/test").Page} */ page) => page.clock.pauseAt(new Date(FROZEN_NOW.getTime() + 3_600_000));

/** Notes the tap events that arrive at anything on the page outside `layer`. */
const watchUnderneath = (/** @type {import("@playwright/test").Page} */ page, /** @type {string} */ layer) => page.evaluate((layer) => {
  const seen = /** @type {any} */ (window).seenTaps = [];
  for (const type of ["pointerdown", "pointerup", "touchstart", "touchend", "mousedown", "mouseup", "click", "dblclick"]) {
    document.addEventListener(type, (event) => { if (!(/** @type {Element} */ (event.target)).closest(layer)) seen.push(type); });
  }
}, layer);
const reachedUnderneath = (/** @type {import("@playwright/test").Page} */ page) => page.evaluate(() => /** @type {any} */ (window).seenTaps);
const secondTap = async (/** @type {import("@playwright/test").Page} */ page, /** @type {{ x: number, y: number }} */ at) => {
  await page.mouse.move(at.x, at.y);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
};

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
    await expect(dialog.getByRole("button", { name: "Keep exploring" })).toBeFocused();
    await expect(dialog.getByRole("button", { name: "Share" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement !== document.body && Boolean(document.activeElement.closest("nav.inspector-actions, #inspectorBody")))).toBe(true);
  });

  test("a badge due while the sign-in failed notice is up waits, and shows once the notice is dismissed", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "ff_signin_result", value: "failed", url: baseURL }]);
    await openApp(page, FIRST_BADGE);
    await expect(page.locator("#signinFailedNotice")).toBeVisible();
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await page.locator("#signinFailedDismiss").click();
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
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
    await expect.poll(() => storedRecord(page)).toEqual({ badges: ["first-check", "ten-checks"], rank: 0 });
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("crossing a rank threshold shows the rank-up card, with the coins still to go", async ({ page }) => {
    await openApp(page, { path: TREE_PATH, points: 24, record: { badges: ["first-check", "ten-checks"], rank: 0 } });
    await (await readyToVerify(page)).click();
    const dialog = page.getByRole("dialog", { name: "You're now a Sapling" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("New rank");
    await expect(dialog).toContainText("35 more coins to reach Woodward.");
    await expect(dialog.locator(".badge-moment-coin img").first()).toHaveAttribute("src", /levels\/sapling-front-/);
    await expect.poll(() => dialog.locator(".badge-moment-coin img").first().evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    await dialog.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expect.poll(() => storedRecord(page).then((r) => r && r.rank)).toBe(1);
  });

  test("a badge and a rank-up that arrive together show one at a time, the rank-up last", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, points: 25, record: { badges: ["ten-checks"], rank: 0 } });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.getByRole("dialog", { name: "You're now a Sapling" })).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  for (const [where, locate] of /** @type {const} */ ([
    ["Keep exploring", (/** @type {import("@playwright/test").Page} */ page) => centreOf(page.getByRole("button", { name: "Keep exploring" }))],
    ["the backdrop", async () => ({ x: 3, y: 3 })],
  ])) {
    test(`the second tap of a double tap on ${where} does not close the next card unseen`, async ({ page }) => {
      await page.clock.install({ time: FROZEN_NOW });
      await openApp(page, { ...FIRST_BADGE, points: 25, record: { badges: ["ten-checks"], rank: 0 } });
      const dialog = page.locator(DIALOG);
      await expect(dialog).toHaveAttribute("data-moment", "badge");
      await waitForUiToSettle(page);
      const at = await locate(page);
      await holdTimers(page);
      await page.mouse.click(at.x, at.y);
      await expect(dialog).toHaveAttribute("data-moment", "rank");
      await secondTap(page, at);
      await expect(dialog).toHaveAttribute("data-moment", "rank");
      await expect(dialog.getByRole("button", { name: "Keep exploring" })).toBeFocused();
    });
  }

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

  test("the card offers no Share button, even where sharing is possible", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, share: "native" });
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.getByRole("button", { name: "Share" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Keep exploring" })).toBeFocused();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("confetti bursts behind the card and clears itself", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // The burst lasts about two seconds, so record it as it is drawn rather than catching it mid-flight.
    await page.addInitScript(() => {
      window.__confetti = { pieces: 0, behindCard: null };
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        if (this.classList && this.classList.contains("nav-points-piece") && this.parentElement && this.parentElement.classList.contains("badge-moment-confetti")) {
          window.__confetti.pieces += 1;
          const layer = this.parentElement;
          // Once the burst has put its layer in the overlay: is it drawn before the card, so behind it?
          queueMicrotask(() => { window.__confetti.behindCard = Boolean(layer.parentElement) && layer.nextElementSibling === layer.parentElement.querySelector(".badge-moment-card"); });
        }
        return animate.apply(this, args);
      };
    });
    await openApp(page, FIRST_BADGE);
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__confetti.pieces)).toBeGreaterThan(20);
    expect(await page.evaluate(() => window.__confetti.behindCard)).toBe(true);
    await expect(page.locator(`${DIALOG} .badge-moment-confetti`)).toHaveCount(0);
    await expect(page.locator(DIALOG)).toBeVisible();
  });

  test("the card enters with a spring animation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openApp(page, FIRST_BADGE);
    await expect(page.locator(DIALOG)).toBeVisible();
    expect(await page.locator(`${DIALOG} .badge-moment-card`).evaluate((el) => getComputedStyle(el).animationName)).toBe("badge-moment-card-in");
  });

  test("under reduced motion the card appears with no animation and no confetti", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openApp(page, FIRST_BADGE);
    await expect(page.locator(DIALOG)).toBeVisible();
    expect(await page.locator(`${DIALOG} .badge-moment-card`).evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    await expect(page.locator(".badge-moment-confetti")).toHaveCount(0);
  });

  test("at a short screen and 200% text both buttons stay reachable and work", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 360 });
    await openApp(page, { points: 25, record: { badges: ["first-check", "ten-checks"], rank: 0 }});
    await expect(page.getByRole("dialog", { name: "You're now a Sapling" })).toBeVisible();
    const scroller = page.locator(`${DIALOG} .badge-moment-scroll`);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    // The words overflow, so the scroller is a named tab stop and the keyboard can scroll it (Safari needs this).
    await expect(scroller).toHaveAttribute("tabindex", "0");
    await expect(scroller).toHaveAttribute("role", "group");
    await expect(page.getByRole("group", { name: "You're now a Sapling" })).toBeVisible();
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
    {
      const inside = await keep.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const card = el.closest(".badge-moment-card").getBoundingClientRect();
        return box.top >= card.top - 1 && box.bottom <= card.bottom + 1 && box.bottom <= innerHeight + 1;
      });
      expect(inside).toBe(true);
    }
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
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points: 0, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0, keptRank: 0 }));
      window.badgeMomentCheck = window.__realCheck;
      badgeMomentCheck();
    });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
  });

  test("a restored account's first score, with its history and rank, shows no card", async ({ page }) => {
    await openApp(page, { points: null, record: { badges: [], rank: 0, noScore: true } });
    await page.evaluate(() => {
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points: 12, reports: 0, verified: 12, confirmed: 0, validated: 0, fixed: 0, keptRank: 0 }));
      badgeMomentCheck();
    });
    await expect.poll(() => storedRecord(page)).toEqual({ badges: ["first-check", "ten-checks"], rank: 0 });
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
      localStorage.setItem("ff-community-score-v1:device-bob", JSON.stringify({ generatedAt: 1, points: 1, verified: 1, confirmed: 0, keptRank: 0 }));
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
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points: 1, verified: 1, confirmed: 0, keptRank: 0 }));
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
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points: 1, verified: 1, confirmed: 0, keptRank: 0 }));
      badgeMomentCheck();
    });
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await storedRecord(page)).toEqual({ badges: [], rank: 0 });
    await page.evaluate(() => { document.getElementById("otherDialog").remove(); badgeMomentCheck(); });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
  });

  test("a reload part-way through a queue still shows the cards that were not reached", async ({ page }) => {
    await openApp(page, { points: 25, record: { badges: ["ten-checks"], rank: 0 } });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
    // Only the card that was shown is recorded; the rank-up is still to come.
    expect(await storedRecord(page)).toEqual({ badges: ["ten-checks", "first-check"], rank: 0 });
    await page.reload();
    await expect(page.getByRole("dialog", { name: "You're now a Sapling" })).toBeVisible();
  });

  test("no card shows while an account switch is under way, and it shows once the switch is done", async ({ page }) => {
    await openApp(page, { points: 0, record: { badges: [], rank: 0 } });
    await page.evaluate(() => {
      communityAccountSwitching = true;
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 1, points: 1, verified: 1, confirmed: 0, keptRank: 0 }));
      badgeMomentCheck();
    });
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await storedRecord(page)).toEqual({ badges: [], rank: 0 });
    await page.evaluate(() => { communityAccountSwitching = false; badgeMomentCheck(); });
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
  });
});

test.describe("A rank kept from before the rank targets went up", () => {
  const SILENT = { badges: ["first-check", "ten-checks"], rank: 1 };
  const storedScore = (points, extra) => ({ generatedAt: 1, points, verified: points, confirmed: 0, ...extra });

  test("a score stored before the change keeps its rank offline, with no new card", async ({ page }) => {
    await openApp(page, { path: "/community", points: null, record: SILENT });
    await page.evaluate((score) => {
      localStorage.setItem("ff-community-score-v1", JSON.stringify(score));
      pointsHudSync();
      badgeMomentCheck();
      return communityRenderContributions();
    }, storedScore(11));
    await expect(page.locator(".community-rank-card .community-level-coin")).toHaveAttribute("data-coin", "sapling");
    await expect(page.locator("[data-hero='rank-points']")).toContainText("49 coins to Woodward");
    await expect(page.locator("#navPoints img.nav-points-coin")).toHaveAttribute("data-coin", "sapling");
    await expect(page.locator(DIALOG)).toHaveCount(0);
    expect(await storedRecord(page)).toEqual(SILENT);
  });

  test("a device that only just received the kept rank does not celebrate it", async ({ page }) => {
    await openApp(page, { points: null, record: { badges: [], rank: 0, noScore: true } });
    await page.evaluate((score) => {
      localStorage.setItem("ff-community-score-v1", JSON.stringify(score));
      badgeMomentCheck();
    }, storedScore(11, { keptRank: 1 }));
    await expect.poll(() => storedRecord(page)).toEqual(SILENT);
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("the progress bar is empty, never below zero, while the coins are under the kept rank's own target", async ({ page }) => {
    await openApp(page, { path: "/community", points: null, record: SILENT });
    await page.evaluate((score) => {
      localStorage.setItem("ff-community-score-v1", JSON.stringify(score));
      return communityRenderContributions();
    }, storedScore(11, { keptRank: 1 }));
    const bar = page.locator("#communityContributions [role='progressbar']");
    await expect(bar).toHaveAttribute("aria-valuetext", /Sapling/);
    await expect(bar).toHaveAttribute("aria-valuenow", "0");
  });
});

test.describe("New badge moment, the card itself", () => {
  for (const theme of ["light", "dark"]) {
    test(`the badge card and the rank-up card pass the contrast audit in ${theme}`, async ({ page }) => {
      await openApp(page, { points: 25, record: { badges: ["ten-checks"], rank: 0 }, theme });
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

const COMMUNITY_PATH = { path: "/community", points: 5, record: { badges: ["first-check"], rank: 1 } };
const CHIP = ".community-hero-badges .community-badge-chip";
const PLAQUE_ROW = { path: "/community", points: 5, record: { badges: ["first-check", "loughton-plaque-hunter"], rank: 1 }, collections: ["loughton-plaque-hunter"] };
const loaded = (/** @type {import("@playwright/test").Locator} */ img) => img.evaluate((el) => /** @type {HTMLImageElement} */ (el).complete && /** @type {HTMLImageElement} */ (el).naturalWidth > 0);

test.describe("Badge artwork and the close look", () => {
  test("the new-badge card shows the badge's artwork, loaded", async ({ page }) => {
    await openApp(page, FIRST_BADGE);
    const dialog = page.getByRole("dialog", { name: "First check" });
    const art = dialog.locator("img");
    await expect(art).toBeVisible();
    await expect.poll(() => loaded(art)).toBe(true);
    expect((await art.boundingBox())?.width).toBeCloseTo(80, 0);
  });

  test("an earned badge on the Community screen is a picture button that opens a close look", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    const chip = page.locator(CHIP).first();
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute("aria-haspopup", "dialog");
    const art = chip.locator("img");
    await expect.poll(() => loaded(art)).toBe(true);
    const box = await chip.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(36);
    expect(box?.height).toBeGreaterThanOrEqual(36);
    await chip.focus();
    await page.keyboard.press("Enter");
    const look = page.getByRole("dialog", { name: /First check · earned/ });
    await expect(look).toBeVisible();
    await expect(look).toContainText("Verify a tree from within 10m.");
    await expect(look.getByRole("button", { name: "Close", exact: true }).last()).toBeFocused();
    const big = look.locator("img");
    await expect.poll(() => loaded(big)).toBe(true);
    expect((await big.boundingBox())?.width).toBeGreaterThan(200);
    // Focus stays inside while it is open.
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest("#badgeLookOverlay")))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(look).toHaveCount(0);
    await expect(chip).toBeFocused();
  });

  test("the close look closes with its Close button and with a tap on the backdrop, and focus returns to the badge", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    const chip = page.locator(CHIP).first();
    await chip.click();
    const look = page.getByRole("dialog", { name: /First check/ });
    await look.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(look).toHaveCount(0);
    await expect(chip).toBeFocused();
    await chip.click();
    await expect(look).toBeVisible();
    await page.mouse.click(3, 3);
    await expect(look).toHaveCount(0);
    await expect(chip).toBeFocused();
  });

  for (const [w, h, big] of [[640, 360, false], [360, 640, false], [320, 480, true]]) {
    test(`the close look keeps Close and all its words reachable on a ${w}x${h} screen${big ? " with 200% text" : ""}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await openApp(page, COMMUNITY_PATH);
      await page.locator(CHIP).first().click();
      const card = page.locator("#badgeLookOverlay .badge-look-card");
      await expect(card).toBeVisible();
      if (big) {
        await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      }
      const close = card.getByRole("button", { name: "Close", exact: true }).last();
      const inside = async (/** @type {import("@playwright/test").Locator} */ el) => {
        const box = await el.boundingBox();
        return Boolean(box) && /** @type {any} */ (box).y >= 0 && /** @type {any} */ (box).y + /** @type {any} */ (box).height <= h;
      };
      // By keyboard, Close is reachable and ends up on screen.
      await page.keyboard.press("Tab");
      for (let i = 0; i < 3 && !(await close.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press("Tab");
      await expect(close).toBeFocused();
      expect(await inside(close)).toBe(true);
      // By touch or wheel, the card scrolls to its end, where the words and Close are both on screen.
      const cardBox = await card.boundingBox();
      await page.mouse.move((cardBox?.x || 0) + (cardBox?.width || 0) / 2, (cardBox?.y || 0) + 40);
      await page.mouse.wheel(0, 3000);
      await expect.poll(async () => (await inside(card.locator(".badge-look-text span"))) && (await inside(close))).toBe(true);
      await close.click();
      await expect(page.locator("#badgeLookOverlay")).toHaveCount(0);
    });
  }

  test("Back closes the close look and leaves the screen where it was", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    const url = page.url();
    await page.locator(CHIP).first().click();
    await expect(page.locator("#badgeLookOverlay")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#badgeLookOverlay")).toHaveCount(0);
    expect(page.url()).toBe(url);
    await expect(page.locator(CHIP).first()).toBeFocused();
  });

  const LOOK = "#badgeLookOverlay";
  const closeButton = (/** @type {import("@playwright/test").Page} */ page) => page.locator(`${LOOK} .badge-look-close`);
  // A marker entry is pushed under the look; afterwards it must be the current entry, one Back from the previous one.
  const putMarker = (/** @type {import("@playwright/test").Page} */ page) => page.evaluate(() => { history.pushState({ ...history.state, marker: "under" }, "", location.href); return /** @type {any} */ (window).navigation.currentEntry.index; });
  const position = (/** @type {import("@playwright/test").Page} */ page) => page.evaluate(() => ({ index: /** @type {any} */ (window).navigation.currentEntry.index, marker: history.state && history.state.marker, look: Boolean(history.state && history.state.badgeLook) }));
  const CLOSERS = {
    button: (/** @type {import("@playwright/test").Page} */ page) => closeButton(page).click(),
    escape: (/** @type {import("@playwright/test").Page} */ page) => page.keyboard.press("Escape"),
    backdrop: (/** @type {import("@playwright/test").Page} */ page) => page.mouse.click(3, 3),
    cross: (/** @type {import("@playwright/test").Page} */ page) => page.locator(`${LOOK} .onboarding-close`).click(),
    "double Escape": async (/** @type {import("@playwright/test").Page} */ page) => { await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); },
    "Close then Escape": async (/** @type {import("@playwright/test").Page} */ page) => { await closeButton(page).dispatchEvent("click"); await page.keyboard.press("Escape"); },
    "double tap on Close": (/** @type {import("@playwright/test").Page} */ page) => closeButton(page).dblclick(),
    "Escape then the cross": async (/** @type {import("@playwright/test").Page} */ page) => { await page.keyboard.press("Escape"); await page.evaluate(() => /** @type {HTMLElement | null} */ (document.querySelector("#badgeLookOverlay .onboarding-close"))?.click()); },
  };
  for (const [how, close] of Object.entries(CLOSERS)) {
    test(`closing the close look with ${how} leaves the history exactly as it was`, async ({ page }) => {
      await openApp(page, COMMUNITY_PATH);
      const url = page.url();
      const markerIndex = await putMarker(page);
      await page.locator(CHIP).first().click();
      await expect(page.locator(LOOK)).toBeVisible();
      await close(page);
      await expect(page.locator(LOOK)).toHaveCount(0);
      await expect.poll(() => position(page)).toEqual({ index: markerIndex, marker: "under", look: false });
      expect(page.url()).toBe(url);
      await expect(page.locator(CHIP).first()).toBeFocused();
    });
  }

  // The two taps of a double tap, with the look already gone by the second: what it lands on must not get it.
  for (const [where, spot] of /** @type {const} */ ([["Close", "button"], ["the backdrop", "backdrop"]])) {
    test(`the second tap of a double tap on ${where} does nothing to the screen underneath`, async ({ page }) => {
      await page.clock.install({ time: FROZEN_NOW });
      await openApp(page, COMMUNITY_PATH);
      await page.locator(CHIP).first().click();
      await expect(page.locator(LOOK)).toBeVisible();
      const at = spot === "button" ? await centreOf(closeButton(page)) : { x: 3, y: 3 };
      await watchUnderneath(page, LOOK);
      await holdTimers(page);
      await page.mouse.click(at.x, at.y);
      await expect(page.locator(LOOK)).toHaveCount(0);
      await secondTap(page, at);
      expect(await reachedUnderneath(page)).toEqual([]);
      await expect(page.locator(CHIP).first()).toBeFocused();
      // Once the double tap is over, the same spot answers again.
      await page.clock.runFor(1000);
      await page.mouse.click(at.x, at.y);
      expect(await reachedUnderneath(page)).toContain("click");
    });
  }

  test("a look opened again after Back and Forward closes on the first press and leaves the history as it was", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    const url = page.url();
    const markerIndex = await putMarker(page);
    await page.locator(CHIP).first().click();
    await expect(page.locator(LOOK)).toBeVisible();
    await page.goBack();
    await expect(page.locator(LOOK)).toHaveCount(0);
    await page.goForward();
    await expect(page.locator(LOOK)).toHaveCount(0);
    expect((await position(page)).index).toBe(markerIndex + 1);
    await page.locator(CHIP).first().click();
    await expect(page.locator(LOOK)).toBeVisible();
    await closeButton(page).click();
    await expect(page.locator(LOOK)).toHaveCount(0);
    await expect.poll(async () => (await position(page)).look).toBe(false);
    const after = await position(page);
    expect(page.url()).toBe(url);
    // One Back from here is the entry just before it, not another look entry.
    await page.goBack();
    expect((await position(page)).index).toBe(after.index - 1);
    await expect(page.locator(LOOK)).toHaveCount(0);
  });

  test("a look opened on a page that was reloaded while on its entry still closes on the first press", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    await page.locator(CHIP).first().click();
    await expect(page.locator(LOOK)).toBeVisible();
    await page.reload();
    await expect(page.locator(CHIP).first()).toBeVisible();
    await expect(page.locator(LOOK)).toHaveCount(0);
    await page.locator(CHIP).first().click();
    await expect(page.locator(LOOK)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(LOOK)).toHaveCount(0);
    await expect.poll(async () => (await position(page)).look).toBe(false);
  });

  test("the two close buttons have different names", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    await page.locator(CHIP).first().click();
    const look = page.getByRole("dialog", { name: /First check/ });
    await expect(look.getByRole("button", { name: "Close badge" })).toHaveCount(1);
    await expect(look.getByRole("button", { name: "Close", exact: true })).toHaveCount(1);
  });

  test("if the badge row is rebuilt without the opened badge, closing the look puts focus on the first remaining badge", async ({ page }) => {
    await openApp(page, { ...PLAQUE_ROW });
    await page.locator(`${CHIP}[data-badge="first-check"]`).click();
    await expect(page.locator(LOOK)).toBeVisible();
    await page.evaluate(() => { localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 2, points: 0, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0, keptRank: 0 })); communityRenderContributions(); });
    await expect(page.locator(`${CHIP}[data-badge="first-check"]`)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(LOOK)).toHaveCount(0);
    await expect(page.locator(`${CHIP}[data-badge="loughton-plaque-hunter"]`)).toBeFocused();
  });

  test("if no badge is left in the row, closing the look puts focus on the rank line, not the page", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    await page.locator(CHIP).first().click();
    await expect(page.locator(LOOK)).toBeVisible();
    await page.evaluate(() => { localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 2, points: 0, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0, keptRank: 0 })); communityRenderContributions(); });
    await expect(page.locator(CHIP)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(LOOK)).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-hero"))).toBe("rank");
  });

  test("something added to the page while the close look is open is out of reach too", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    await page.locator(CHIP).first().click();
    await expect(page.locator(LOOK)).toBeVisible();
    await page.evaluate(() => { const n = document.createElement("div"); n.id = "lateToast"; n.innerHTML = "<button>Late</button>"; document.body.append(n); });
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (document.getElementById("lateToast")).inert)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator(LOOK)).toHaveCount(0);
    expect(await page.evaluate(() => /** @type {any} */ (document.getElementById("lateToast")).inert)).toBe(false);
  });

  test("while the close look is open the rest of the page is out of reach, and the dialog is described by its words", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    await page.locator(CHIP).first().click();
    const look = page.getByRole("dialog", { name: /First check/ });
    await expect(look).toHaveAccessibleDescription(/Verify a tree from within 10m/);
    expect(await page.evaluate(() => document.querySelector(".community-hero-badges").closest("[inert]") !== null)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(look).toHaveCount(0);
    expect(await page.evaluate(() => document.querySelector(".community-hero-badges").closest("[inert]") !== null)).toBe(false);
  });

  test("a badge whose picture cannot load shows its icon instead, on the chip, the card and the close look", async ({ page }) => {
    await page.route("**/data/icons/badges/**", (route) => route.abort());
    await openApp(page, COMMUNITY_PATH);
    const chip = page.locator(CHIP).first();
    await expect(chip.locator("svg")).toBeVisible();
    await expect(chip.locator("img")).toHaveCount(0);
    expect(await chip.evaluate((el) => parseFloat(getComputedStyle(el, "::before").width))).toBeGreaterThanOrEqual(44);
    await chip.click();
    const look = page.locator("#badgeLookOverlay");
    await expect(look.locator("svg").first()).toBeVisible();
    await expect(look.locator("img")).toHaveCount(0);
    expect((await look.locator(".badge-moment-badge").boundingBox())?.width).toBeGreaterThan(150);
    await page.keyboard.press("Escape");
    await expect(look).toHaveCount(0);
    await page.evaluate(() => { badgeMomentWrite({ badges: [], rank: 1 }); badgeMomentCheck(); });
    const card = page.getByRole("dialog", { name: "First check" });
    await expect(card.locator("svg").first()).toBeVisible();
    await expect(card.locator("img")).toHaveCount(0);
  });

  test("the chip's keyboard focus ring follows the square artwork and its tap area reaches 44px", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    const chip = page.locator(CHIP).first();
    await expect(chip).toBeVisible();
    expect(await chip.evaluate((el) => parseFloat(getComputedStyle(el).borderRadius))).toBeLessThan(20);
    const area = await chip.evaluate((el) => { const r = getComputedStyle(el, "::before"); return [parseFloat(r.width), parseFloat(r.height)]; });
    expect(area[0]).toBeGreaterThanOrEqual(44);
    expect(area[1]).toBeGreaterThanOrEqual(44);
  });

  test("the glint over the artwork is only painted where motion is welcome, and never on a chip", async ({ page }) => {
    const glint = (/** @type {string} */ selector) => page.evaluate((sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el, "::after").content : "missing"; }, selector);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openApp(page, COMMUNITY_PATH);
    await expect(page.locator(CHIP).first()).toBeVisible();
    expect(await page.locator(`${CHIP} .community-badge-art`).count()).toBe(0);
    await page.locator(CHIP).first().click();
    await expect(page.locator("#badgeLookOverlay .community-badge-art--sheen")).toBeVisible();
    expect(await glint("#badgeLookOverlay .community-badge-art--sheen")).toBe('""');
    // The glint is clipped to the picture itself: its mask is the same file, found at the right address (not under /css/).
    const mask = await page.evaluate(() => getComputedStyle(/** @type {Element} */ (document.querySelector("#badgeLookOverlay .community-badge-art--sheen")), "::after").maskImage);
    expect(mask).toContain("/data/icons/badges/first-check-384.png");
    expect(mask).not.toContain("/css/");
    // It starts promptly and runs twice, about a second each.
    const timing = await page.evaluate(() => { const a = document.getAnimations().find((x) => /** @type {any} */ (x).animationName === "community-badge-sheen"); const t = /** @type {any} */ (a).effect.getComputedTiming(); return { delay: t.delay, iterations: t.iterations, duration: t.duration }; });
    expect(timing.delay).toBeLessThanOrEqual(300);
    expect(timing.iterations).toBe(2);
    expect(timing.duration).toBeGreaterThanOrEqual(900);
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await glint("#badgeLookOverlay .community-badge-art--sheen")).toBe("none");
  });

  test("a badge earned while the close look is open waits its turn and is celebrated once it closes", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    await page.locator(CHIP).first().click();
    const look = page.getByRole("dialog", { name: /First check/ });
    await expect(look).toBeVisible();
    await page.evaluate(() => { badgeMomentWrite({ badges: [], rank: 1 }); badgeMomentCheck(); });
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
  });
});

test.describe("Badge close look snapshots", () => {
  for (const theme of [null, "dark"]) {
    test(`snapshot: community badge close look${theme ? " in the dark theme" : ""}`, async ({ page }) => {
      await openApp(page, { ...COMMUNITY_PATH, theme });
      await page.locator(CHIP).first().click();
      const card = page.locator("#badgeLookOverlay .badge-look-card");
      await expect(card).toContainText("First check · earned");
      await expect.poll(() => loaded(card.locator("img"))).toBe(true);
      await waitForUiToSettle(page);
      await expect(card).toHaveScreenshot(`community-badge-close-look${theme ? "-dark" : ""}.png`);
    });
  }
});

test.describe("Badge close look snapshots, landscape", () => {
  test("snapshot: community badge close look, landscape", async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 360 });
    await openApp(page, COMMUNITY_PATH);
    await page.locator(CHIP).first().click();
    const card = page.locator("#badgeLookOverlay .badge-look-card");
    await expect(card).toContainText("First check · earned");
    await expect.poll(() => loaded(card.locator("img"))).toBe(true);
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("community-badge-close-look-landscape.png");
  });
});

const PLAQUE = { path: "/community", points: 5, record: { badges: ["first-check", "loughton-plaque-hunter"], rank: 1 }, collections: ["loughton-plaque-hunter"] };

test.describe("Plaque badge chips", () => {
  test("a plaque badge has a chip only once it is earned, after the check badges", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    await expect(page.locator(CHIP)).toHaveCount(1);
    await expect(page.locator(`${CHIP}[data-badge="loughton-plaque-hunter"]`)).toHaveCount(0);
  });

  test("an earned plaque badge is a chip that opens the close look with its own words and artwork", async ({ page }) => {
    await openApp(page, { ...PLAQUE, collections: ["epping-plaque-hunter", "loughton-plaque-hunter"], record: { badges: ["first-check", "loughton-plaque-hunter", "epping-plaque-hunter"], rank: 1 } });
    const chips = page.locator(CHIP);
    await expect(chips).toHaveCount(3);
    // Check badges first, then the plaque collections in their own order.
    expect(await chips.evaluateAll((els) => els.map((el) => /** @type {HTMLElement} */ (el).dataset.badge))).toEqual(["first-check", "loughton-plaque-hunter", "epping-plaque-hunter"]);
    const chip = page.locator(`${CHIP}[data-badge="loughton-plaque-hunter"]`);
    await expect(chip).toHaveAttribute("aria-haspopup", "dialog");
    await expect(chip).toHaveAttribute("aria-label", "Loughton plaque hunter");
    await expect.poll(() => loaded(chip.locator("img"))).toBe(true);
    expect((await chip.boundingBox())?.width).toBeGreaterThanOrEqual(36);
    await chip.click();
    const look = page.getByRole("dialog", { name: "Loughton plaque hunter · earned" });
    await expect(look).toBeVisible();
    await expect(look).toContainText("You've checked every plaque in Loughton.");
    const art = look.locator("img");
    await expect.poll(() => loaded(art)).toBe(true);
    expect(await art.getAttribute("src")).toContain("loughton-plaque-hunter-384.png");
    await page.keyboard.press("Escape");
    await expect(look).toHaveCount(0);
    await expect(chip).toBeFocused();
  });

  test("the chip row follows the collections: one appears when a collection is earned", async ({ page }) => {
    await openApp(page, COMMUNITY_PATH);
    await expect(page.locator(CHIP)).toHaveCount(1);
    await page.evaluate(() => { localStorage.setItem("ff-community-collections-v1", JSON.stringify({ earned: ["plaque-completist"] })); communityRenderContributions(); });
    await expect(page.locator(`${CHIP}[data-badge="plaque-completist"]`)).toBeVisible();
  });
});

test.describe("Badge close look and chip row, more snapshots", () => {
  test("snapshot: community badge close look, plaque badge in the dark theme", async ({ page }) => {
    await openApp(page, { ...PLAQUE, theme: "dark" });
    await page.locator(`${CHIP}[data-badge="loughton-plaque-hunter"]`).click();
    const card = page.locator("#badgeLookOverlay .badge-look-card");
    await expect(card).toContainText("Loughton plaque hunter · earned");
    await expect.poll(() => loaded(card.locator("img"))).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("community-badge-close-look-plaque-dark.png");
  });

  test("snapshot: community badge close look, picture failed", async ({ page }) => {
    await page.route("**/data/icons/badges/**", (route) => route.abort());
    await openApp(page, COMMUNITY_PATH);
    await page.locator(CHIP).first().click();
    const card = page.locator("#badgeLookOverlay .badge-look-card");
    await expect(card).toContainText("First check · earned");
    await expect(card.locator(".badge-moment-badge svg")).toBeVisible();
    await expect(card.locator("img")).toHaveCount(0);
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("community-badge-close-look-picture-failed.png");
  });

  test("snapshot: community screen, ten earned badge chips", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const all = ["first-check", "ten-checks", "fifty-checks", "second-opinion", "tree-finder", "place-spotter", "week-streak", "loughton-plaque-hunter", "epping-plaque-hunter", "plaque-completist"];
    const log = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [`tree:${9200 + d}`, { id: `ten-${d}`, status: d === 0 ? "NEW_TREE" : d === 1 ? "NEW_PLACE" : "VERIFIED", ...(d === 1 ? { kind: "place" } : {}), ts: WALKED(d) }]));
    await openApp(page, { path: "/community", points: 60, confirmed: 2, record: { badges: all, rank: 3 }, local: log, collections: all.slice(7) });
    const chips = page.locator(CHIP);
    await expect(chips).toHaveCount(10);
    for (let i = 0; i < 10; i += 1) await expect.poll(() => loaded(chips.nth(i).locator("img"))).toBe(true);
    await waitForUiToSettle(page);
    await expect(page.locator(".community-hero-badges")).toHaveScreenshot("community-ten-earned-badge-chips.png");
  });
});

test.describe("Plaque badge snapshots", () => {
  const STREAK = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [`tree:${9100 + d}`, { id: `streak-${d}`, status: "VERIFIED", ts: WALKED(d) }]));
  for (const theme of [null, "dark"]) {
    test(`snapshot: community screen, earned badge chips with a plaque badge${theme ? " in the dark theme" : ""}`, async ({ page }) => {
      await openApp(page, { path: "/community", points: 0, record: { badges: ["first-check", "week-streak", "loughton-plaque-hunter"], rank: 1 }, local: STREAK, collections: ["loughton-plaque-hunter"], theme });
      const chips = page.locator(CHIP);
      await expect(chips).toHaveCount(3);
      await expect(page.locator(`${CHIP}[data-badge="loughton-plaque-hunter"]`)).toBeVisible();
      for (let i = 0; i < 3; i += 1) await expect.poll(() => loaded(chips.nth(i).locator("img"))).toBe(true);
      await waitForUiToSettle(page);
      await expect(page.locator(".community-hero-badges")).toHaveScreenshot(`community-earned-badge-chips-plaque${theme ? "-dark" : ""}.png`);
    });
  }

  test("snapshot: community badge close look, plaque badge", async ({ page }) => {
    await openApp(page, PLAQUE);
    await page.locator(`${CHIP}[data-badge="loughton-plaque-hunter"]`).click();
    const card = page.locator("#badgeLookOverlay .badge-look-card");
    await expect(card).toContainText("Loughton plaque hunter · earned");
    await expect.poll(() => loaded(card.locator("img"))).toBe(true);
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("community-badge-close-look-plaque.png");
  });
});

test.describe("Badge fallback snapshot", () => {
  test("snapshot: community screen, earned badge chip when its picture fails", async ({ page }) => {
    await page.route("**/data/icons/badges/**", (route) => route.abort());
    await openApp(page, COMMUNITY_PATH);
    const chip = page.locator(CHIP).first();
    await expect(chip.locator("svg")).toBeVisible();
    await expect(chip.locator("img")).toHaveCount(0);
    await waitForUiToSettle(page);
    await expect(page.locator(".community-hero-badges")).toHaveScreenshot("community-earned-badge-chip-picture-failed.png");
  });
});

test.describe("Earned badge chip snapshots", () => {
  const WEEK = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [`tree:${9100 + d}`, { id: `streak-${d}`, status: "VERIFIED", ts: WALKED(d) }]));
  for (const theme of [null, "dark"]) {
    test(`snapshot: community screen, earned badge chips${theme ? " in the dark theme" : ""}`, async ({ page }) => {
      await openApp(page, { path: "/community", points: 12, record: { badges: ["first-check", "ten-checks", "week-streak"], rank: 1 }, local: WEEK, theme });
      const chips = page.locator(CHIP);
      await expect(chips).toHaveCount(3);
      for (let i = 0; i < 3; i += 1) await expect.poll(() => loaded(chips.nth(i).locator("img"))).toBe(true);
      await waitForUiToSettle(page);
      await expect(page.locator(".community-hero-badges")).toHaveScreenshot(`community-earned-badge-chips${theme ? "-dark" : ""}.png`);
    });
  }
});

test.describe("New badge moment snapshots", () => {
  test("snapshot: badge moment, new badge card", async ({ page }) => {
    await openApp(page, FIRST_BADGE);
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("First check");
    await expect.poll(() => loaded(card.locator("img"))).toBe(true);
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-new-badge.png");
  });


  test("snapshot: badge moment, new badge card in the dark theme", async ({ page }) => {
    await openApp(page, { ...FIRST_BADGE, theme: "dark" });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("First check");
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await expect.poll(() => loaded(card.locator("img"))).toBe(true);
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-new-badge-dark.png");
  });

  test("snapshot: badge moment, rank-up card at the top rank", async ({ page }) => {
    await openApp(page, { points: 1200, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 5 } });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("You're now a Master of the Forest");
    await expect(card).toContainText("This is the top rank.");
    await expect.poll(() => loaded(card.locator(".badge-moment-coin img").first())).toBe(true);
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-rank-up-top.png");
  });

  test("snapshot: badge moment, rank-up card in the dark theme", async ({ page }) => {
    await openApp(page, { points: 25, record: { badges: ["first-check", "ten-checks"], rank: 0 }, theme: "dark" });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("You're now a Sapling");
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("badge-moment-rank-up-dark.png");
  });

  test("snapshot: badge moment, card scrolling on a short screen", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 400 });
    await openApp(page, { points: 25, record: { badges: ["first-check", "ten-checks"], rank: 0 } });
    const card = page.locator(`${DIALOG} .badge-moment-card`);
    await expect(card).toContainText("Sapling");
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await waitForUiToSettle(page);
    const scroller = page.locator(`${DIALOG} .badge-moment-scroll`);
    await expect.poll(() => scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 1)).toBe(true);
    await expect(card).toHaveScreenshot("badge-moment-card-scrolling.png");
  });

  test("snapshot: community screen, weeks walked line", async ({ page }) => {
    const log = Object.fromEntries([0, 1, 9, 30].map((d, i) => [`tree:${9000 + i}`, { id: `walk-${i}`, status: "VERIFIED", ts: WALKED(d) }]));
    await openApp(page, { path: "/community", points: 5, record: { badges: ["first-check"], rank: 1 }, local: log });
    const line = page.locator("#communityContributions [data-hero='weeks']");
    await expect(line).toHaveText("You've walked 3 weeks in the Forest");
    await expect(page.locator(CHIP).first()).toBeVisible();
    await expect.poll(() => loaded(page.locator(CHIP).first().locator("img"))).toBe(true);
    await waitForUiToSettle(page);
    await expect(page.locator("#communityContributions")).toHaveScreenshot("community-weeks-walked.png");
  });
});

const COIN_FILES = ["seedling", "sapling", "woodward", "warden", "verderer", "conservator", "master-of-the-forest"];

test.describe("A coin for each level", () => {
  for (const [points, level, coin] of /** @type {[number, string, string][]} */ ([[3, "Seedling", "seedling"], [120, "Warden", "warden"], [1200, "Master of the Forest", "master-of-the-forest"]])) {
    test(`the Community hero shows the ${level} coin at ${points} coins`, async ({ page }) => {
      await openApp(page, { path: "/community", points, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
      await expect(page.locator(".community-rank")).toHaveText(level);
      const img = page.locator(".community-rank-card .community-level-coin");
      await expect(img).toBeVisible();
      await expect(img).toHaveAttribute("data-coin", coin);
      await expect.poll(() => loaded(img)).toBe(true);
      expect(await img.evaluate((el) => el.currentSrc)).toContain(`/levels/${coin}-front-`);
      await expect(page.locator(".community-medal")).toHaveCount(0);
    });
  }

  for (const points of [120, 1500]) {
    test(`the points total in the hero shows the plain coin, not the level coin, at ${points} coins`, async ({ page }) => {
      await openApp(page, { path: "/community", points, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
      const plain = page.locator(".community-points-big img.community-points-big-coin");
      await expect(plain).toBeVisible();
      await expect.poll(() => loaded(plain)).toBe(true);
      expect(await plain.evaluate((el) => /** @type {HTMLImageElement} */ (el).currentSrc)).toContain("/data/icons/coin/coin-simple-");
      await expect(plain).not.toHaveAttribute("data-coin", /.+/);
      await expect(plain).toHaveAttribute("alt", "");
      await expect(page.locator(".community-rank-card .community-level-coin")).toHaveAttribute("data-coin", /.+/);
      // About a quarter smaller than before (36px at the widest), and level with the number.
      const box = await plain.boundingBox();
      const num = await page.locator("[data-hero='points']").boundingBox();
      expect(box?.width).toBeLessThanOrEqual(36.5);
      expect(Math.abs((box?.y || 0) + (box?.height || 0) / 2 - ((num?.y || 0) + (num?.height || 0) / 2))).toBeLessThanOrEqual(4);
    });
  }

  test("a plain coin picture that fails to load is replaced by the generic coin", async ({ page }) => {
    await page.route("**/data/icons/coin/coin-simple-*", (route) => route.abort());
    await openApp(page, { path: "/community", points: 120, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
    const plain = page.locator(".community-points-big img.community-points-big-coin");
    await expect.poll(() => plain.evaluate((el) => /** @type {HTMLImageElement} */ (el).currentSrc)).toContain("/data/icons/coin/coin-front-");
    await expect.poll(() => loaded(plain)).toBe(true);
  });

  test("the hero says how many coins are left to the next level, with the unit", async ({ page }) => {
    await openApp(page, { path: "/community", points: 82, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
    await expect(page.locator("[data-hero='rank-points']")).toHaveText("82 coins · 38 coins to Warden");
  });

  test("the points coin in the nav follows the walker's level", async ({ page }) => {
    await openApp(page, { points: 250, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
    const img = page.locator(".nav-points-coin-slot img.nav-points-coin").first();
    await expect(img).toHaveAttribute("data-coin", "verderer");
    await expect.poll(() => loaded(img)).toBe(true);
  });

  test("a level coin picture that fails to load is replaced by the generic coin", async ({ page }) => {
    await page.route("**/data/icons/coin/levels/**", (route) => route.abort());
    await openApp(page, { path: "/community", points: 3, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
    const img = page.locator(".community-rank-card .community-level-coin");
    await expect.poll(() => img.evaluate((el) => el.currentSrc)).toContain("/data/icons/coin/coin-front-");
    await expect.poll(() => loaded(img)).toBe(true);
  });

  test("a level coin that failed to load shows the level's coin again at the next redraw once the picture can be fetched", async ({ page }) => {
    await page.route("**/data/icons/coin/levels/**", (route) => route.abort());
    await openApp(page, { path: "/community", points: 3, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
    const img = page.locator(".community-rank-card .community-level-coin");
    await expect.poll(() => img.evaluate((el) => el.currentSrc)).toContain("/data/icons/coin/coin-front-");
    await page.unroute("**/data/icons/coin/levels/**");
    await page.evaluate(() => {
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ generatedAt: 2, points: 4, reports: 0, verified: 4, confirmed: 0, validated: 0, fixed: 0, keptRank: 0 }));
      return communityRenderContributions();
    });
    await expect(page.locator("[data-hero='rank-points']")).toContainText("4 coins");
    await expect(img).toHaveAttribute("data-coin", "seedling");
    await expect.poll(() => img.evaluate((el) => /** @type {HTMLImageElement} */ (el).complete && el.currentSrc.includes("/levels/seedling-front-") && /** @type {HTMLImageElement} */ (el).naturalWidth > 0)).toBe(true);
  });

  test("reaching 250 coins shows the Verderer rank-up card with the Verderer coin", async ({ page }) => {
    await openApp(page, { points: 250, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 3 } });
    const dialog = page.getByRole("dialog", { name: "You're now a Verderer" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("250 more coins to reach Conservator.");
    const img = dialog.locator(".badge-moment-coin img").first();
    await expect(img).toHaveAttribute("data-coin", "verderer");
    await expect.poll(() => loaded(img)).toBe(true);
  });

  for (const [motion, shows] of /** @type {const} */ ([["no-preference", true], ["reduce", false]])) {
    test(`the rank-up coin ${shows ? "glints on open" : "stays still"} under prefers-reduced-motion: ${motion}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion });
      await openApp(page, { points: 250, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 3 } });
      await expect(page.locator(`${DIALOG} .badge-moment-card`)).toBeVisible();
      const sheen = page.locator(`${DIALOG} .badge-moment-coin-sheen`);
      expect(await sheen.evaluate((el) => getComputedStyle(el).display !== "none" && getComputedStyle(el).animationName !== "none")).toBe(shows);
    });
  }

  test("a walker already at 1200 coins gets exactly one rank-up card, for Master of the Forest", async ({ page }) => {
    await openApp(page, { points: 1200, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 1 } });
    const dialog = page.getByRole("dialog", { name: "You're now a Master of the Forest" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("This is the top rank.");
    await dialog.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
    // The page's own check run again (what its timers and focus events do): the walker is not shown another card.
    await expect.poll(() => storedRecord(page).then((r) => r && r.rank)).toBe(6);
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expect.poll(() => storedRecord(page).then((r) => r && r.rank)).toBe(6);
  });
});

test.describe("Level coin snapshots", () => {
  // Every level still checks its exact artwork and identity on both projects.
  // Capture representative short/long labels, totals and dark/fallback states.
  async function checkLevelCoin(img, name) {
    await expect(img).toBeVisible();
    await expect(img).toHaveAttribute("data-coin", name);
    await expect.poll(() => loaded(img)).toBe(true);
    expect(await img.evaluate((el) => el.currentSrc)).toContain(`/levels/${name}-front-`);
    const box = await img.boundingBox();
    expect(box?.width).toBeGreaterThan(0);
    expect(box?.height).toBeGreaterThan(0);
    await expect(img).toHaveAttribute("alt", "");
  }

  // Check the actual rendered text fragments, not just their block's width:
  // a long level name or coin count must fit the card/pill at either breakpoint.
  async function checkHorizontalFit(area, selector) {
    await expect.poll(() => area.evaluate((root, selector) => {
      const bounds = root.getBoundingClientRect();
      const elements = [...root.querySelectorAll(selector)];
      return elements.length > 0 && elements.every((el) => {
        const rects = el instanceof HTMLImageElement ? [el.getBoundingClientRect()] : (() => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return [...range.getClientRects()];
        })();
        return rects.length > 0 && rects.every((r) =>
          r.width > 0 && r.height > 0 && r.left >= bounds.left - 1 && r.right <= bounds.right + 1);
      });
    }, selector)).toBe(true);
  }

  for (const [points, level, name] of /** @type {[number, string, string][]} */ ([[3, "Seedling", "seedling"], [120, "Warden", "warden"], [1200, "Master of the Forest", "master-of-the-forest"]])) {
    test(`snapshot: community hero, ${level}`, async ({ page }) => {
      await openApp(page, { path: "/community", points, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
      await expect(page.locator(".community-rank")).toHaveText(level);
      await checkLevelCoin(page.locator(".community-rank-card .community-level-coin"), name);
      await expect(page.locator("[data-hero='rank-points']")).toContainText(`${points} coins`);
      await waitForUiToSettle(page);
      await checkHorizontalFit(page.locator("#communityContributions"), ".community-rank, .community-rank-card .community-level-coin, [data-hero=rank-points]");
      await expect(page.locator("#communityContributions")).toHaveScreenshot(`community-hero-${name}.png`);
    });
  }

  test("each remaining level has the exact Community and nav coin, total and readable layout @desktop", async ({ page }) => {
    // The other levels are data variants of the same component. Exercise the
    // real redraw path as points change; the three representative cold-load
    // hero snapshots and four nav snapshots still cover initial presentation.
    await openApp(page, { path: "/community", points: null, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
    for (const [points, level, name] of /** @type {[number, string, string][]} */ ([[25, "Sapling", "sapling"], [60, "Woodward", "woodward"], [250, "Verderer", "verderer"], [500, "Conservator", "conservator"]])) {
      await test.step(level, async () => {
        await page.evaluate((score) => {
          localStorage.setItem("ff-community-score-v1", JSON.stringify(score));
          localStorage.setItem("ff-community-score-at-v1", String(Date.now()));
          pointsHudSync();
          return communityRenderContributions();
        }, scoreOf(points, { generatedAt: points, keptRank: 0 }));
        await expect(page.locator(".community-rank")).toHaveText(level);
        await checkLevelCoin(page.locator(".community-rank-card .community-level-coin"), name);
        await expect(page.locator("[data-hero='rank-points']")).toContainText(`${points} coins`);
        const pill = page.locator("#navPoints");
        await checkLevelCoin(pill.locator("img.nav-points-coin"), name);
        await expect(pill).toHaveAttribute("data-total", String(points));
        await expect(pill.locator(".nav-points-num")).toHaveText(String(points));
        await expect(pill).toMatchAriaSnapshot(`- text: ${points} coins`);
        await waitForUiToSettle(page);
        await checkHorizontalFit(page.locator("#communityContributions"), ".community-rank, .community-rank-card .community-level-coin, [data-hero=rank-points]");
        await checkHorizontalFit(pill, ".nav-points-num, img.nav-points-coin");
      });
    }
  });

  test("snapshot: community hero, plain total coin failed to load", async ({ page }) => {
    await page.route("**/data/icons/coin/coin-simple-*", (route) => route.abort());
    await openApp(page, { path: "/community", points: 120, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
    await expect(page.locator(".community-rank")).toHaveText("Warden");
    const plain = page.locator(".community-points-big img.community-points-big-coin");
    await expect.poll(() => plain.evaluate((el) => /** @type {HTMLImageElement} */ (el).currentSrc)).toContain("/coin-front-");
    await expect.poll(() => loaded(plain)).toBe(true);
    await waitForUiToSettle(page);
    await expect(page.locator("#communityContributions")).toHaveScreenshot("community-hero-plain-coin-fallback.png");
  });

  test("snapshot: community hero, level coin failed to load", async ({ page }) => {
    await page.route("**/data/icons/coin/levels/**", (route) => route.abort());
    await openApp(page, { path: "/community", points: 120, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 } });
    await expect(page.locator(".community-rank")).toHaveText("Warden");
    await expect.poll(() => page.locator(".community-rank-card .community-level-coin").evaluate((el) => el.currentSrc)).toContain("/data/icons/coin/coin-front-");
    await expect.poll(() => loaded(page.locator(".community-rank-card .community-level-coin"))).toBe(true);
    await waitForUiToSettle(page);
    await expect(page.locator("#communityContributions")).toHaveScreenshot("community-hero-coin-fallback.png");
  });

  for (const [points, level, name] of /** @type {[number, string, string][]} */ ([[60, "Woodward", "woodward"], [120, "Warden", "warden"], [500, "Conservator", "conservator"], [25, "Sapling", "sapling-at-five"]])) {
    const capture = name === "conservator" || name === "sapling-at-five";
    test(capture ? `snapshot: rank-up card, ${name === "sapling-at-five" ? "sapling" : name}${name === "sapling-at-five" ? ", level coin" : ""}` : `rank-up card: exact ${level} coin @desktop`, async ({ page }) => {
      await openApp(page, { points, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 0 } });
      const card = page.locator(`${DIALOG} .badge-moment-card`);
      await expect(card).toContainText(`You're now a ${level}`);
      await checkLevelCoin(card.locator(".badge-moment-coin img").first(), name === "sapling-at-five" ? "sapling" : name);
      await expect(card.getByRole("button", { name: "Keep exploring" })).toBeVisible();
      await waitForUiToSettle(page);
      await checkHorizontalFit(card, ".badge-moment-coin-img, .badge-moment-title");
      if (capture) await expect(card).toHaveScreenshot(`badge-moment-rank-up-${name}.png`);
    });
  }

  for (const [points, name, theme] of /** @type {[number, string, string | null][]} */ ([[3, "seedling", null], [3, "seedling-dark", "dark"], [120, "warden", null], [1200, "master", null]])) {
    test(`snapshot: nav points pill, ${name}`, async ({ page }) => {
      await openApp(page, { points, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 99 }, theme });
      const pill = page.locator("#navPoints");
      await expect(pill).toBeVisible();
      await checkLevelCoin(pill.locator("img.nav-points-coin"), name === "master" ? "master-of-the-forest" : name.replace("-dark", ""));
      const digits = points.toLocaleString("en-GB");
      await expect(pill).toHaveAttribute("data-total", String(points));
      await expect(pill.locator(".nav-points-num")).toHaveText(digits);
      await expect(pill).toMatchAriaSnapshot(`- text: ${digits} coins`);
      if (theme) await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      await waitForUiToSettle(page);
      await checkHorizontalFit(pill, ".nav-points-num, img.nav-points-coin");
      await expect(pill).toHaveScreenshot(`nav-points-pill-${name}.png`);
    });
  }

  for (const theme of /** @type {(string | null)[]} */ ([null, "dark"])) {
    test(`snapshot: rank-up card, verderer${theme ? ", dark theme" : ""}`, async ({ page }) => {
      await openApp(page, { points: 250, record: { badges: ["first-check", "ten-checks", "fifty-checks"], rank: 3 }, theme });
      const card = page.locator(`${DIALOG} .badge-moment-card`);
      await expect(card).toContainText("You're now a Verderer");
      if (theme) await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      await expect.poll(() => loaded(card.locator(".badge-moment-coin img").first())).toBe(true);
      await waitForUiToSettle(page);
      await expect(card).toHaveScreenshot(`badge-moment-rank-up-verderer${theme ? "-dark" : ""}.png`);
    });
  }
});

// History brought over from another device (sign-in, account link, recovery code, any server sync) is not earned here:
// only what an action on this device earns gets a card.
test.describe("New badge moment, history brought over from another device", () => {
  const CODE = "abcd1234abcd1234abcd1234";
  const HISTORY = scoreOf(120, { verified: 60, confirmed: 2, keptRank: 0, generatedAt: FROZEN_NOW.getTime() - 1000 });
  const HISTORY_REPORTS = [1, 2, 3, 4, 5, 6].map((i) => ({ id: `history-report-${i}`, kind: "place", target: `place:id:h${i}`, status: "CLOSED", ts: WALKED(i), outcome: "pending" }));
  const DEVICE = { record: { badges: [], rank: 0 } }; // a device that has been opened once and holds nothing yet

  /** Answers this walker's score and report list from `account`, which the test can change. */
  async function mockHistory(page, account) {
    await page.route("**/api/community/overlay**", (route) => {
      const url = new URL(route.request().url());
      if (!url.searchParams.get("me")) return route.fulfill(json({ generatedAt: 1, entries: {} }));
      if (url.searchParams.get("list")) return route.fulfill(json({ generatedAt: 1, reports: account.reports }));
      return route.fulfill(json(account.score));
    });
  }

  // Every vibration the page asks for: history arriving is neither shown nor felt.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.__buzzes = [];
      Object.defineProperty(Navigator.prototype, "vibrate", { configurable: true, value: (pattern) => { window.__buzzes.push(pattern); return true; } });
    });
  });
  // The light tick of a tap (selecting) is not a celebration; 12 ms is the reward a card or landing coins play.
  const rewardBuzzes = (page) => page.evaluate(() => window.__buzzes.filter((pattern) => pattern === 12));

  /** Waits past the point where a card would have been drawn (the scheduled look), then expects none. */
  async function expectNoCard(page) {
    await page.waitForFunction(() => !badgeMomentState.timer);
    await page.evaluate(() => badgeMomentCheck());
    await expect(page.locator(DIALOG)).toHaveCount(0);
  }

  test("restoring a recovery code with coins and badges on it shows no celebration", async ({ page }) => {
    await openApp(page, { path: "/community", points: 0, ...DEVICE });
    await mockHistory(page, { score: HISTORY, reports: HISTORY_REPORTS });
    await page.locator(".community-recover summary").click();
    await page.locator("#communityRestoreInput").fill(CODE);
    await page.locator("[data-action='community-restore']").click();
    await expect(page.locator("#communityRecoveryStatus")).toContainText("Restored. 6 reports found.");
    await expect(page.locator("[data-hero='rank-points']")).toBeVisible();
    await expect.poll(() => page.evaluate(() => communityReadScore() && communityReadScore().points)).toBe(120);
    await expectNoCard(page);
    expect(await page.evaluate(() => badgeMomentCurrent().earned.length)).toBeGreaterThan(2);
    expect(await rewardBuzzes(page)).toEqual([]);
  });

  test("signing in on a new device brings the account's points and badges without a celebration", async ({ page }) => {
    await openApp(page, { path: "/nearby", points: 0, ...DEVICE });
    await mockHistory(page, { score: HISTORY, reports: HISTORY_REPORTS });
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: true, account: "alice@example.com", name: "Alice" })));
    await page.route("**/api/auth/link", (route) => route.fulfill(json({ ok: true })));
    await page.goto("/community");
    await expect.poll(() => page.evaluate(() => communityReadScore() && communityReadScore().points)).toBe(120);
    await expect.poll(() => page.evaluate(() => Object.keys(communityReadLocal()).length)).toBe(6);
    await expectNoCard(page);
    expect(await rewardBuzzes(page)).toEqual([]);
  });

  test("coins and badges another device earns while the app is open arrive without a celebration", async ({ page }) => {
    await openApp(page, { points: 3, record: { badges: ["first-check"], rank: 0 } });
    const account = { score: HISTORY, reports: HISTORY_REPORTS };
    await mockHistory(page, account);
    await page.evaluate(() => communityRefreshScore(true));
    await expectNoCard(page);
    await page.evaluate(() => communityRefreshLog());
    await expectNoCard(page);
    expect(await rewardBuzzes(page)).toEqual([]);
  });

  test("after history is brought over, a badge this device's own check earns still shows, and only that one", async ({ page }) => {
    await openApp(page, { path: TREE_PATH, points: 0, ...DEVICE });
    const account = { score: scoreOf(9, { generatedAt: FROZEN_NOW.getTime() - 1000 }), reports: [] };
    await mockHistory(page, account);
    await page.evaluate(() => communityRefreshScore(true));
    await expectNoCard(page);
    await (await readyToVerify(page)).click();
    await expect(page.getByRole("dialog", { name: "Ten checks" })).toBeVisible();
    await expect.poll(() => rewardBuzzes(page)).not.toEqual([]);
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
  });

  test("a check made before a slow first sync is celebrated, and the history arriving after it is not", async ({ page }) => {
    await openApp(page, { path: TREE_PATH, points: null });
    await (await readyToVerify(page)).click();
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await mockHistory(page, { score: HISTORY, reports: HISTORY_REPORTS });
    await page.evaluate(() => communityRefreshLog());
    await expectNoCard(page);
    await page.evaluate(() => communityRefreshScore(true));
    await expectNoCard(page);
  });

  test("the coin the server adds for this device's own check can still earn a rank", async ({ page }) => {
    await openApp(page, { path: TREE_PATH, points: 23, record: { badges: ["first-check", "ten-checks"], rank: 0 } });
    await (await readyToVerify(page)).click();
    await mockHistory(page, { score: scoreOf(25, { verified: 24, generatedAt: FROZEN_NOW.getTime() + 1000 }), reports: [] });
    // The report has been delivered, so the next snapshot is the first to include it.
    await expect.poll(() => page.evaluate(() => outboxList().then((items) => items.length))).toBe(0);
    await page.evaluate(() => communityRefreshScore(true));
    await expect(page.getByRole("dialog", { name: "You're now a Sapling" })).toBeVisible();
  });
});

test.describe("New badge moment, after the records on this device are deleted", () => {
  test("a badge earned again by the fresh Community ID is celebrated again, without a reload", async ({ page }) => {
    await openApp(page, { path: TREE_PATH, points: 0 });
    await (await readyToVerify(page)).click();
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
    await page.getByRole("button", { name: "Keep exploring" }).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
    // The server says this id was deleted (an account deletion): everything held under it is forgotten.
    await page.evaluate(() => communityForgetDeletedDevice(communityDeviceId()));
    // The check returned to Nearby: open the same tree again, staying in the same page.
    await page.evaluate((key) => { location.hash = `tree=${key}`; }, FIXTURE_TREE.hashKey);
    await (await readyToVerify(page)).click();
    await expect(page.getByRole("dialog", { name: "First check" })).toBeVisible();
  });
});
