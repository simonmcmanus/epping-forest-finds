const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// Admin Errors and Feedback pages, the Community conflict list and what "Active people" counts. Admin is desktop only
// (this file is not in the mobile project's testMatch); phone width is checked with a viewport. Data is fictional and
// the clock fixed, so screenshots do not move. Baselines are written by CI, never by hand.

test.use({ timezoneId: "UTC", locale: "en-GB", viewport: { width: 1280, height: 900 } });

const NOW = "2026-10-22T13:00:00Z";
const META = { storeName: "tracking-test", context: "test", windowDays: 30 };
const loc = (uid, ts) => ({ type: "location", uid, ts, lat: 51.65, lng: 0.04, heading: 0, navTarget: null });
const err = (uid, ts, extra = {}) => ({ type: "app_error", uid, ts, message: "TypeError: x is not a function", source: "app.js", line: 12, column: 5, screen: "nearby", device: "iOS", appVersion: "v12", ...extra });
const TRACKS = {
  locations: [loc("aaaaaaaa-1", "2026-10-21T10:00:00Z")],
  clicks: [],
  errors: [
    err("aaaaaaaa-1", "2026-10-21T10:00:00Z"),
    err("bbbbbbbb-2", "2026-10-22T11:00:00Z", { screen: "walks", device: "Android", beta: true }),
    err("aaaaaaaa-1", "2026-10-20T09:00:00Z", { message: "RangeError: too deep", source: "other", line: null }),
  ],
  meta: META,
};
const EMPTY = { locations: [], clicks: [], errors: [], meta: META };
const ITEMS = [
  { number: 42, title: "Feature request: a dark map", kind: "feature-request", createdAt: "2026-10-21T10:00:00Z", comments: 1, url: "https://github.com/example/repo/issues/42" },
  { number: 41, title: "Place check: Example Cafe: It's closed", kind: "place-check", createdAt: "2026-10-20T10:00:00Z", comments: 0, url: "https://github.com/example/repo/issues/41" },
];
const COMMUNITY = { generatedAt: Date.parse("2026-10-22T10:00:00Z"), devices: 3, activeDevices1d: 1, activeDevices7d: 3, reports: 6, questioned: 0, verified: 0, newTreesUnconfirmed: 0, newTreesConfirmed: 0, conflicts: 1, totalPoints: 6, byStatus: {}, perDay: {}, leaderboard: { rows: [], total: 0 } };
const CONFLICTS = [
  { kind: "tree", ref: "4211", counts: { VERIFIED: 1, NOT_HERE: 1 }, t: Date.parse("2026-10-21T10:00:00Z") },
  { kind: "place", ref: "node/7", counts: { CLOSED: 2, OPEN_CONFIRMED: 1 }, t: Date.parse("2026-10-20T10:00:00Z") },
];

const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

async function openAdmin(page, hash, { tracks = TRACKS, feedback, community = COMMUNITY } = {}) {
  await skipOnboarding(page);
  await page.clock.setFixedTime(new Date(NOW));
  await page.route(/\/api\/admin\/me/, (r) => json(r, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (r) => json(r, 200, tracks));
  await page.route(/\/api\/admin\/feedback/, feedback || ((r) => json(r, 200, { items: ITEMS, capped: false })));
  await page.route(/\/api\/beta\/codes/, (r) => json(r, 200, { codes: [] }));
  await page.route(/\/api\/community\/overlay/, (r) => json(r, 200, community));
  await page.goto(`/admin${hash}`);
  await expect(page.locator("#adminApp")).toBeVisible();
}

const settle = async (page) => {
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" || a.pending).length)).toBe(0);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
};

test.describe("Admin Errors page", () => {
  test("identical errors are one row with where, screen, device, times and people, newest first", async ({ page }) => {
    await openAdmin(page, "#errors");
    const rows = page.locator("#adminErrors tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("TypeError: x is not a function");
    await expect(rows.nth(0)).toContainText("app.js:12");
    await expect(rows.nth(0)).toContainText("nearby, walks");
    await expect(rows.nth(0)).toContainText("Android, iOS");
    await expect(rows.nth(0).locator("td.num")).toHaveText(["2", "2"]);
    await expect(rows.nth(0)).toContainText("2 hours ago");
    await expect(rows.nth(1)).toContainText("Other or external script");
    await expect(page.locator("#adminErrors")).toContainText("Only people who agreed to usage tracking are covered.");
  });

  test("the beta filter narrows the errors and they do not count as visits", async ({ page }) => {
    await openAdmin(page, "#errors");
    await page.getByRole("button", { name: "Beta users only" }).click();
    await expect(page.locator("#adminErrors tbody tr")).toHaveCount(1);
    await expect(page.locator("#adminErrors tbody td.num")).toHaveText(["1", "1"]);
    await page.getByRole("button", { name: "Everyone" }).click();
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    const active = page.locator("#adminOverview .ov-kpi", { hasText: "Active people" });
    await expect(active.locator(".ov-kpi-value")).toHaveText("1");
    await expect(active).toContainText("Agreed to usage tracking and sent a location or tap");
  });

  test("snapshot: admin errors, loaded", async ({ page }) => {
    await openAdmin(page, "#errors");
    await expect(page.locator("#adminErrors tbody tr")).toHaveCount(2);
    await settle(page);
    await expect(page).toHaveScreenshot("admin-errors-loaded.png");
  });

  test("snapshot: admin errors, empty", async ({ page }) => {
    await openAdmin(page, "#errors", { tracks: EMPTY });
    await expect(page.locator("#adminErrors .nav-empty-state")).toContainText("Only people who agreed to usage tracking are covered.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-errors-empty.png");
  });

  test("snapshot: admin errors, partial read", async ({ page }) => {
    await openAdmin(page, "#errors", { tracks: { ...TRACKS, meta: { ...META, partial: true } } });
    await expect(page.locator("#adminErrors")).toContainText("Partial: too much data for one read, newest shown.");
    await expect(page.locator("#adminErrors tbody tr")).toHaveCount(2);
    await settle(page);
    await expect(page).toHaveScreenshot("admin-errors-partial.png");
  });

  test("snapshot: admin errors, none for beta users", async ({ page }) => {
    const tracks = { ...TRACKS, locations: [{ ...loc("bbbbbbbb-2", "2026-10-22T10:00:00Z"), beta: true }], errors: [TRACKS.errors[0]] };
    await openAdmin(page, "#errors", { tracks });
    await page.getByRole("button", { name: "Beta users only" }).click();
    await expect(page.locator("#adminErrors .nav-empty-state")).toContainText("No app errors recorded in this window for beta users.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-errors-empty-beta.png");
  });

  test("snapshot: admin errors, none for the selected user", async ({ page }) => {
    const tracks = { ...TRACKS, locations: [...TRACKS.locations, loc("cccccccc-3", "2026-10-22T10:00:00Z")] };
    await openAdmin(page, "#tracks", { tracks });
    await page.locator('.admin-user-item[data-uid="cccccccc-3"]').click();
    await page.getByRole("link", { name: "Errors", exact: true }).click();
    await expect(page.locator("#adminErrors .nav-empty-state")).toContainText("No app errors recorded in this window for the selected user.");
    await expect(page.locator("#adminErrorsSub")).toContainText("Choose another user, or all users, on the Map.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-errors-empty-user.png");
  });

  test("snapshot: admin errors, phone width", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await openAdmin(page, "#errors");
    await expect(page.locator("#adminErrors tbody tr")).toHaveCount(2);
    await expect(page.locator("#adminErrors .ov-scroll-hint")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("admin-errors-phone.png");
  });
});

test.describe("Admin Feedback page", () => {
  test("open reports are listed with links that open GitHub in a new tab, without the filter bar", async ({ page }) => {
    await openAdmin(page, "#feedback");
    const list = page.getByRole("list", { name: "Open feedback" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    const link = list.getByRole("link", { name: /a dark map/ });
    await expect(link).toHaveAttribute("href", "https://github.com/example/repo/issues/42");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(list.getByRole("listitem").first()).toContainText("#42 · Feature request · 21 Oct 2026 · 1 comment");
    await expect(page.locator("#adminToolbar")).toBeHidden();
  });

  test("general feedback is labelled Feedback in its row", async ({ page }) => {
    const item = { number: 43, title: "Feedback: lovely map", kind: "feedback", createdAt: "2026-10-22T10:00:00Z", comments: 0, url: "https://github.com/example/repo/issues/43" };
    await openAdmin(page, "#feedback", { feedback: (r) => json(r, 200, { items: [item] }) });
    await expect(page.getByRole("list", { name: "Open feedback" }).getByRole("listitem")).toContainText("#43 · Feedback · 22 Oct 2026");
  });

  test("a capped list says there are more on GitHub", async ({ page }) => {
    await openAdmin(page, "#feedback", { feedback: (r) => json(r, 200, { items: ITEMS, capped: true }) });
    await expect(page.locator("#adminFeedback")).toContainText("Showing the newest 2 open reports. There are more on GitHub.");
  });

  test("a failed load offers Retry, which loads the list", async ({ page }) => {
    let fail = true;
    await openAdmin(page, "#feedback", { feedback: (r) => (fail ? json(r, 502, { error: "secret upstream" }) : json(r, 200, { items: ITEMS })) });
    await expect(page.locator("#adminFeedbackStatus")).toHaveText("Could not load the feedback.");
    await expect(page.locator("#adminFeedback")).not.toContainText("secret upstream");
    fail = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("list", { name: "Open feedback" }).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("heading", { name: "Feedback", level: 2 })).toBeFocused();
  });

  test("an expired session returns to sign-in", async ({ page }) => {
    await openAdmin(page, "", { feedback: (r) => json(r, 401, { error: "Unauthorized" }) });
    await page.getByRole("link", { name: "Feedback", exact: true }).click();
    await expect(page.locator("#loginError")).toHaveText("Admin session expired. Sign in again.");
    await expect(page.locator("#adminApp")).toBeHidden();
  });

  test("snapshot: admin feedback, loading", async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await openAdmin(page, "#feedback", { feedback: async (r) => { await held; return json(r, 200, { items: [] }); } });
    await expect(page.locator("#adminFeedbackStatus")).toHaveText("Loading…");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-feedback-loading.png");
    release();
  });

  test("snapshot: admin feedback, loaded", async ({ page }) => {
    await openAdmin(page, "#feedback");
    await expect(page.getByRole("list", { name: "Open feedback" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("admin-feedback-loaded.png");
  });

  test("snapshot: admin feedback, empty", async ({ page }) => {
    await openAdmin(page, "#feedback", { feedback: (r) => json(r, 200, { items: [], capped: false }) });
    await expect(page.locator("#adminFeedback")).toContainText("No open feedback or place reports.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-feedback-empty.png");
  });

  test("snapshot: admin feedback, error", async ({ page }) => {
    await openAdmin(page, "#feedback", { feedback: (r) => json(r, 502, { error: "x" }) });
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("admin-feedback-error.png");
  });

  test("snapshot: admin feedback, capped list", async ({ page }) => {
    await openAdmin(page, "#feedback", { feedback: (r) => json(r, 200, { items: ITEMS, capped: true }) });
    await expect(page.locator("#adminFeedback")).toContainText("Showing the newest 2 open reports. There are more on GitHub.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-feedback-capped.png");
  });

  test("snapshot: admin feedback, network failure", async ({ page }) => {
    await openAdmin(page, "#feedback", { feedback: (r) => r.abort() });
    await expect(page.locator("#adminFeedbackStatus")).toHaveText("Could not load the feedback. Check your connection.");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("admin-feedback-offline.png");
  });
});

test.describe("Admin Community conflict list", () => {
  const conflictPanel = (page) => page.locator(".admin-conflicts");

  test("lists each conflicting target, what the reports say, how many and the latest date", async ({ page }) => {
    await openAdmin(page, "#community", { community: { ...COMMUNITY, conflictList: CONFLICTS } });
    const rows = conflictPanel(page).locator("tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Tree 4211");
    await expect(rows.nth(0)).toContainText("1 says confirmed as recorded, 1 says not there");
    await expect(rows.nth(0)).toContainText("21 Oct 2026");
    await expect(rows.nth(1)).toContainText("Place node/7");
    await expect(rows.nth(1).locator("td").nth(1)).toHaveText("3");
    await expect(page.locator("#adminCommunity .nav-card", { hasText: "Conflicts awaiting review" })).toContainText("2");
  });

  test("an older snapshot without the list says how to get it", async ({ page }) => {
    await openAdmin(page, "#community");
    await expect(conflictPanel(page)).toContainText("This snapshot doesn't list conflicts yet.");
    await expect(page.locator("#adminCommunity .nav-card", { hasText: "Conflicts awaiting review" })).toContainText("1");
  });

  for (const [state, conflictList, rowCount, text] of [
    ["loaded", CONFLICTS, 2, "Tree 4211"],
    ["empty", [], 0, "No conflicts to review."],
    ["older snapshot", undefined, 0, "This snapshot doesn't list conflicts yet."],
  ]) {
    test(`snapshot: admin community conflicts, ${state}`, async ({ page }) => {
      await openAdmin(page, "#community", { community: { ...COMMUNITY, conflictList } });
      await expect(conflictPanel(page).locator("tbody tr")).toHaveCount(rowCount);
      await expect(conflictPanel(page)).toContainText(text);
      await settle(page);
      await expect(conflictPanel(page)).toHaveScreenshot(`admin-conflicts-${state.replace(" ", "-")}.png`);
    });
  }
});

test.describe("Admin navigation at phone width", () => {
  test("with Errors and Feedback the nav links stay in one row without overlapping, and both open", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await openAdmin(page, "");
    const boxes = await page.locator(".admin-nav-link").evaluateAll((links) => links.map((l) => { const r = l.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; }));
    expect(boxes).toHaveLength(10);
    for (let i = 1; i < boxes.length; i += 1) {
      expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right - 0.5);
      expect(Math.abs(boxes[i].top - boxes[0].top)).toBeLessThan(1);
    }
    for (const name of ["Errors", "Feedback"]) {
      await page.getByRole("link", { name, exact: true }).click();
      await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
      await expect(page.getByRole("link", { name, exact: true })).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
  });
});
