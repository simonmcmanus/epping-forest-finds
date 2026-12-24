const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// Admin dashboard shell and pages: the navigation rail (a top bar and tab row on phones), Community and Beta as page-level views, the sign-in card never
// flashes at a signed-in visitor, and the top bar and login card lost their old controls. Desktop and phone.

const META = { storeName: "tracking-test", context: "test", windowDays: 30 };
// Noon UTC keeps the local calendar day stable in any real timezone.
const loc = (uid, ts) => ({ type: "location", uid, ts, lat: 51.65, lng: 0.04, heading: 0, navTarget: null });
const tap = (uid, ts) => ({ type: "click", uid, ts, userLat: 51.65, userLng: 0.04, targetLat: 51.66, targetLng: 0.05, itemType: "tree", itemId: "T1", itemName: "Oak", source: "map" });
const TRACKS = {
  locations: [
    loc("aaaaaaaa-1", "2026-10-20T12:00:00Z"), loc("aaaaaaaa-1", "2026-10-20T12:01:00Z"),
    loc("aaaaaaaa-1", "2026-10-22T12:00:00Z"), loc("bbbbbbbb-2", "2026-10-22T12:01:00Z"),
  ],
  clicks: [tap("aaaaaaaa-1", "2026-10-21T12:00:00Z")],
  meta: META,
};
const CODES = [
  { code: "a234e", note: "Simon", createdAt: "2026-11-01T10:00:00.000Z", status: "claimed", claimedAt: "2026-11-02T09:00:00.000Z" },
  { code: "e111e", note: "Priya", createdAt: "2026-11-01T11:00:00.000Z", status: "claimed", claimedAt: "2026-11-03T09:00:00.000Z" },
  { code: "b345f", note: "Ann", createdAt: "2026-10-30T10:00:00.000Z", status: "open" },
  { code: "c456g", note: "Old", createdAt: "2026-10-29T10:00:00.000Z", status: "revoked", claimedAt: "2026-10-30T09:00:00.000Z", revokedAt: "2026-11-04T09:00:00.000Z" },
];
const COMMUNITY = { generatedAt: Date.parse("2026-11-20T10:00:00Z"), devices: 12, activeDevices1d: 3, activeDevices7d: 7, reports: 40, questioned: 9, verified: 5, newTreesUnconfirmed: 2, newTreesConfirmed: 1, conflicts: 0, totalPoints: 120, byStatus: { verified: 5, questioned: 9 }, perDay: { "2026-11-19": 4, "2026-11-20": 6 } };

const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

async function mockAdmin(page, { tracks = TRACKS, signedIn = true } = {}) {
  await skipOnboarding(page);
  await page.route(/\/api\/admin\/me/, (route) => (signedIn ? json(route, 200, { signedIn: true, name: "Test Admin" }) : json(route, 401, { error: "Unauthorized" })));
  await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, tracks));
  await page.route(/\/api\/beta\/codes/, (route) => json(route, 200, { codes: CODES }));
  await page.route(/\/api\/community\/overlay/, (route) => json(route, 200, COMMUNITY));
}

async function openAdmin(page, hash = "", opts) {
  await mockAdmin(page, opts);
  await page.goto(`/admin${hash}`);
  await expect(page.locator("#adminApp")).toBeVisible();
}

test.describe("Admin sign-in card", () => {
  test("the sign-in link is not shown while the sign-in check is still running, then appears on a 401", async ({ page }) => {
    await skipOnboarding(page);
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let asked;
    const meAsked = new Promise((resolve) => { asked = resolve; });
    await page.route(/\/api\/admin\/me/, async (route) => { asked(); await held; return json(route, 401, { error: "Unauthorized" }); });
    await page.goto("/admin");
    await meAsked;
    await expect(page.getByRole("link", { name: /sign in/i })).toBeHidden();
    await expect(page.locator("#adminApp")).toBeHidden();
    await expect(page.getByText("Checking your sign-in")).toBeVisible();
    release();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(page.getByText("Checking your sign-in")).toBeHidden();
  });

  test("a signed-in visitor never sees the sign-in link while the check and the first data load run", async ({ page }) => {
    await skipOnboarding(page);
    await page.addInitScript(() => {
      window.__loginSeen = false;
      const look = () => {
        const link = document.getElementById("loginBtn");
        if (link && link.getClientRects().length > 0) window.__loginSeen = true;
        if (!window.__stopLooking) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.route(/\/api\/admin\/me/, async (route) => { await new Promise((r) => setTimeout(r, 400)); return json(route, 200, { signedIn: true, name: "Test Admin" }); });
    await page.route(/\/api\/admin\/tracks/, async (route) => { await new Promise((r) => setTimeout(r, 400)); return json(route, 200, TRACKS); });
    await page.goto("/admin");
    await expect(page.locator("#adminApp")).toBeVisible();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    expect(await page.evaluate(() => { window.__stopLooking = true; return window.__loginSeen; })).toBe(false);
  });

  test("the sign-in link reads just Sign in", async ({ page }) => {
    await mockAdmin(page, { signedIn: false });
    await page.goto("/admin");
    const link = page.locator("#loginBtn");
    await expect(link).toBeVisible();
    await expect(link).toHaveText("Sign in");
    await expect(link).toHaveAttribute("href", "/api/auth/login?admin=1");
  });

  test("a server error while checking the sign-in explains itself and keeps the Sign in link, with no Try again button", async ({ page }) => {
    await skipOnboarding(page);
    await page.route(/\/api\/admin\/me/, (route) => json(route, 500, { error: "boom" }));
    await page.goto("/admin");
    await expect(page.locator("#loginError")).toHaveText("Could not check your sign-in. Reload the page, then sign in.");
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  });
});

test.describe("Admin navigation", () => {
  test("the environment badge is hidden for a local server and shown for production and previews", async ({ page }) => {
    await openAdmin(page, "", { tracks: { ...TRACKS, meta: { storeName: "", context: "local", windowDays: 30 } } });
    await expect(page.locator("#adminEnvBadge")).toBeHidden();
    await page.unroute(/\/api\/admin\/tracks/);
    await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, { ...TRACKS, meta: { storeName: "tracking", context: "production", windowDays: 30 } }));
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.locator("#adminEnvBadge")).toHaveText("production");
    await page.unroute(/\/api\/admin\/tracks/);
    await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, { ...TRACKS, meta: { storeName: "tracking-my-branch", context: "deploy-preview", windowDays: 30 } }));
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.locator("#adminEnvBadge")).toHaveText("preview: my-branch");
  });

  test("the Admin navigation lists every page as a link, groups them, and marks the current one with aria-current", async ({ page }) => {
    await openAdmin(page);
    const nav = page.getByRole("navigation", { name: "Admin" });
    await expect(nav.getByRole("link")).toHaveText(["Overview", "People", "Places", "Navigation", "Walks", "Errors", "Map", "Community", "Beta", "Feedback"]);
    for (const [group, names] of [["Understand", ["Overview", "People", "Places", "Navigation", "Walks", "Errors"]], ["Explore", ["Map"]], ["Manage", ["Community", "Beta", "Feedback"]]]) {
      await expect(nav.getByRole("group", { name: group }).getByRole("link")).toHaveText(names);
    }
    await expect(page.getByRole("button", { name: "Access" })).toHaveCount(0);
    for (const [name, hash] of [["People", "people"], ["Places", "places"], ["Navigation", "navigation"], ["Walks", "walks"], ["Map", "tracks"], ["Community", "community"], ["Beta", "beta"], ["Overview", "overview"]]) {
      await nav.getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`#${hash}$`));
      await expect(nav.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page");
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    }
  });

  test("the rail shows who is signed in, with Refresh and Log out", async ({ page }) => {
    await openAdmin(page);
    await expect(page.locator("#adminSignedIn")).toContainText("Test Admin");
    await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
  });

  test("the Tracks and Heatmap toggle sits on the map and keeps aria-pressed, with the Map link current for both", async ({ page }) => {
    await openAdmin(page, "#tracks");
    const modes = page.getByRole("group", { name: "Map view" });
    await expect(modes.getByRole("button")).toHaveText(["Tracks", "Heatmap"]);
    await expect(modes.getByRole("button", { name: "Tracks" })).toHaveAttribute("aria-pressed", "true");
    await modes.getByRole("button", { name: "Heatmap" }).click();
    await expect(page).toHaveURL(/#heatmap$/);
    await expect(modes.getByRole("button", { name: "Heatmap" })).toHaveAttribute("aria-pressed", "true");
    await expect(modes.getByRole("button", { name: "Tracks" })).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("link", { name: "Map", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator("#adminCanvas")).toBeVisible();
  });

  test("the Users list is the map's filter: shown on the map only; the filters bar is hidden on Community and Beta", async ({ page }) => {
    await openAdmin(page, "#tracks");
    await expect(page.locator("#adminUserList")).toBeVisible();
    await expect(page.locator("#adminToolbar")).toBeVisible();
    for (const name of ["Overview", "People", "Places", "Navigation"]) {
      await page.getByRole("link", { name, exact: true }).click();
      await expect(page.locator("#adminUserList")).toBeHidden();
      await expect(page.locator("#adminToolbar")).toBeVisible();
      await expect(page.locator("#adminFocusChips")).toBeAttached();
    }
    for (const name of ["Community", "Beta"]) {
      await page.getByRole("link", { name, exact: true }).click();
      await expect(page.locator("#adminToolbar")).toBeHidden();
    }
  });

  test("People and Places open pages with their heading and their content", async ({ page }) => {
    await openAdmin(page, "#people");
    await expect(page.getByRole("heading", { name: "People", level: 2 })).toBeFocused();
    await expect(page.locator("#adminPeopleBody")).not.toBeEmpty();
    await page.goto("/admin#places/oak");
    await expect(page.getByRole("heading", { name: "Places", level: 2 })).toBeVisible();
    await expect(page.locator("#adminPlacesBody")).not.toBeEmpty();
    await expect(page.getByRole("link", { name: "Places", exact: true })).toHaveAttribute("aria-current", "page");
  });

  test("Tab runs through the links in reading order", async ({ page }) => {
    await openAdmin(page);
    await page.getByRole("link", { name: "Overview", exact: true }).focus();
    for (const name of ["People", "Places", "Navigation", "Walks", "Errors", "Map", "Community", "Beta", "Feedback"]) {
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name, exact: true })).toBeFocused();
    }
  });

  test("on a phone the links sit in one scrolling row of 44px targets with no page scroll at 390px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await openAdmin(page);
    for (const name of ["Overview", "People", "Places", "Navigation", "Walks", "Errors", "Map", "Community", "Beta", "Feedback"]) {
      const box = await page.getByRole("link", { name, exact: true }).boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

test.describe("Admin Community and Beta pages", () => {
  test("Community is a page: map hidden, hash set, heading focused, figures in cards, Back returns to the map", async ({ page }) => {
    await openAdmin(page, "#tracks");
    await page.getByRole("link", { name: "Community", exact: true }).click();
    await expect(page).toHaveURL(/#community$/);
    await expect(page.locator("#adminCanvas")).toBeHidden();
    await expect(page.getByRole("heading", { name: "Community", level: 2 })).toBeFocused();
    const page_ = page.locator("#adminCommunity");
    await expect(page_.locator("#adminCommunityBody .nav-card").filter({ hasText: "Reports" }).locator(".nav-card-value")).toHaveText("40");
    await expect(page.getByRole("link", { name: "Community", exact: true })).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await expect(page.locator("#adminCanvas")).toBeVisible();
    await expect(page.getByRole("link", { name: "Community", exact: true })).not.toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: "Map", exact: true })).toHaveAttribute("aria-current", "page");
  });

  test("Community and Beta use the full width: the user list is not shown beside them", async ({ page }) => {
    await openAdmin(page, "#tracks");
    await expect(page.locator("#adminUserList")).toBeVisible();
    await page.getByRole("link", { name: "Community", exact: true }).click();
    await expect(page.locator("#adminUserList")).toBeHidden();
    await page.getByRole("link", { name: "Beta", exact: true }).click();
    await expect(page.locator("#adminUserList")).toBeHidden();
    await page.getByRole("link", { name: "Map", exact: true }).click();
    await expect(page.locator("#adminUserList")).toBeVisible();
  });

  test("opening /admin#beta or #community signed in lands on that page", async ({ page }) => {
    await openAdmin(page, "#beta");
    await expect(page.getByRole("heading", { name: "Beta", level: 2 })).toBeVisible();
    await expect(page.locator("#adminBeta li").first()).toBeVisible();
    await page.goto("/admin#community");
    await expect(page.locator("#adminCommunityBody .nav-card").first()).toBeVisible();
  });

  test("Beta lists people who claimed a code apart from open and revoked codes, with counts", async ({ page }) => {
    await openAdmin(page, "#beta");
    const users = page.getByRole("region", { name: /Beta users/ });
    await expect(users.getByRole("heading", { name: "Beta users (2)" })).toBeVisible();
    await expect(users.locator("li")).toHaveCount(2);
    await expect(users.locator("li").nth(0)).toContainText("Simon");
    await expect(users.locator("li").nth(0)).toContainText("a234e");
    await expect(users.locator("li").nth(0)).toContainText("claimed 2 Nov 2026");
    await expect(users.locator("li").nth(1)).toContainText("Priya");
    const open = page.getByRole("region", { name: /Open codes/ });
    await expect(open.getByRole("heading", { name: "Open codes (1)" })).toBeVisible();
    await expect(open.locator("li")).toHaveCount(1);
    await expect(open.locator("li")).toContainText("Ann");
    await expect(open.locator("li")).not.toContainText("Simon");
    const revoked = page.getByRole("region", { name: /Revoked/ });
    await expect(revoked.getByRole("heading", { name: "Revoked (1)" })).toBeVisible();
    await expect(revoked.locator("li")).toContainText("revoked 4 Nov 2026");
  });

  test("an empty beta list says there are no beta users yet", async ({ page }) => {
    await mockAdmin(page);
    await page.unroute(/\/api\/beta\/codes/);
    await page.route(/\/api\/beta\/codes/, (route) => json(route, 200, { codes: [] }));
    await page.goto("/admin#beta");
    await expect(page.getByRole("heading", { name: "Beta users (0)" })).toBeVisible();
    await expect(page.locator("#adminBeta")).toContainText("No one has claimed a code yet.");
  });

  test("revoking a beta user moves them to Revoked and keeps focus on their code", async ({ page }) => {
    await mockAdmin(page);
    await page.unroute(/\/api\/beta\/codes/);
    await page.route(/\/api\/beta\/codes/, (route) => (route.request().method() === "GET" ? json(route, 200, { codes: CODES }) : json(route, 200, { ok: true })));
    await page.goto("/admin#beta");
    await page.getByRole("button", { name: "Revoke code a234e" }).click();
    await page.getByRole("button", { name: "Confirm revoke code a234e" }).click();
    await expect(page.getByRole("heading", { name: "Beta users (1)" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Revoked (2)" })).toBeVisible();
    await expect(page.getByRole("region", { name: /Revoked/ }).locator("li").first()).toContainText("a234e");
    await expect(page.locator("#adminBeta .admin-beta-code", { hasText: "a234e" })).toBeFocused();
  });

  test("logging out from a page resets to Overview with no hash at the next sign-in", async ({ page }) => {
    await openAdmin(page, "#beta");
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page.locator("#loginScreen")).toBeVisible();
    await expect(page).not.toHaveURL(/#/);
  });
});
