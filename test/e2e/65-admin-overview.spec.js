const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// The admin Overview: the landing page of the Insights dashboard. KPI tiles with change against the previous period,
// headlines, People by day, the punchcard, the funnel, top places and people, empty states, and the phone tab row.
// Everything is mocked at the network edge and the clock is fixed, so the figures and the screenshots never move.

test.use({ timezoneId: "UTC", locale: "en-GB" });

const NOW = "2026-10-22T13:00:00Z"; // a Thursday. A 30-day window compares 7 Oct 13:00 to now with the 15 days before.
const META = { storeName: "tracking-test", context: "test", windowDays: 30 };
const loc = (uid, ts, extra = {}) => ({ type: "location", uid, ts, lat: 51.65, lng: 0.04, heading: 0, navTarget: null, ...extra });
const tap = (uid, ts, itemId, itemName, itemType = "tree", extra = {}) => ({ type: "click", uid, ts, userLat: 51.65, userLng: 0.04, targetLat: 51.66, targetLng: 0.05, itemType, itemId, itemName, source: "map", ...extra });

// A: seen in the previous period and again twice in this one (returning). B and C first appear in this period (new). D only in the previous period.
const TRACKS = {
  locations: [
    loc("aaaaaaaa-1", "2026-09-25T12:00:00Z"),
    loc("dddddddd-4", "2026-09-28T12:00:00Z"),
    loc("aaaaaaaa-1", "2026-10-20T12:00:00Z"), loc("aaaaaaaa-1", "2026-10-20T12:01:00Z"),
    loc("bbbbbbbb-2", "2026-10-20T12:00:00Z"),
    loc("aaaaaaaa-1", "2026-10-21T12:00:00Z"),
    loc("bbbbbbbb-2", "2026-10-22T12:05:00Z"),
  ],
  clicks: [
    tap("aaaaaaaa-1", "2026-10-20T14:00:00Z", "T1", "Oak"),
    tap("cccccccc-3", "2026-10-21T15:00:00Z", "T1", "Oak"),
    tap("bbbbbbbb-2", "2026-10-22T11:00:00Z", "P2", "Bluebell Cafe", "place"),
  ],
  meta: META,
};
const EMPTY = { locations: [], clicks: [], meta: META };

const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

async function openAdmin(page, hash = "", { tracks = TRACKS, route } = {}) {
  await skipOnboarding(page);
  await page.clock.setFixedTime(new Date(NOW));
  await page.route(/\/api\/admin\/me/, (r) => json(r, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, route || ((r) => json(r, 200, tracks)));
  await page.route(/\/api\/beta\/codes/, (r) => json(r, 200, { codes: [] }));
  await page.route(/\/api\/community\/overlay/, (r) => json(r, 200, { generatedAt: 1, devices: 0, activeDevices1d: 0, activeDevices7d: 0, reports: 0, questioned: 0, verified: 0, newTreesUnconfirmed: 0, newTreesConfirmed: 0, conflicts: 0, totalPoints: 0, byStatus: {}, perDay: {}, leaderboard: { rows: [], total: 0 } }));
  await page.goto(`/admin${hash}`);
  await expect(page.locator("#adminApp")).toBeVisible();
}

const tile = (page, label) => page.locator("#adminOverview .ov-kpi", { has: page.locator(".ov-kpi-label", { hasText: new RegExp(`^${label}$`) }) });

test.describe("Admin Overview", () => {
  test("opening /admin lands on Overview with its heading focused and its link marked current", async ({ page }) => {
    await openAdmin(page);
    await expect(page.getByRole("heading", { name: "Overview", level: 2 })).toBeFocused();
    await expect(page.getByRole("link", { name: "Overview", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator("#adminCanvas")).toBeHidden();
    await expect(page.locator("#adminOverviewSub")).toHaveText("How people used the app over the last 30 days. Changes compare the latest 15 days with the 15 days before.");
  });

  test("KPI tiles show each figure with its change against the previous period, in words", async ({ page }) => {
    await openAdmin(page);
    const check = async (label, value, delta, spoken) => {
      await expect(tile(page, label).locator(".ov-kpi-value")).toHaveText(value);
      await expect(tile(page, label).locator(".ov-delta [aria-hidden]")).toHaveText(delta);
      await expect(tile(page, label).locator(".ov-delta .sr-only")).toHaveText(spoken);
    };
    await check("Active people", "3", "was 2", "was 2 in the previous 15 days"); // a tiny base reads "was N", never a percentage
    await check("New people", "2", "No change", "no change on the previous 15 days");
    await check("Returning", "33%", "—", "no comparison with the previous 15 days"); // a share has no "New"
    await check("Walks", "4", "was 2", "was 2 in the previous 15 days");
    await check("Taps", "3", "New", "new, none in the previous 15 days");
    await check("Journeys completed", "0", "—", "no comparison with the previous 15 days");
    await expect(tile(page, "Active people").locator("svg.ov-spark")).toHaveAttribute("aria-hidden", "true");
  });

  test("every KPI tile says in a line what it counts, and tells you it opens something", async ({ page }) => {
    await openAdmin(page);
    await expect(tile(page, "Returning").locator(".ov-kpi-def")).toHaveText("Share who had been active on an earlier day");
    await expect(tile(page, "New people").locator(".ov-kpi-def")).toHaveText("First seen in this period (within the loaded data)");
    await expect(tile(page, "Walks").locator(".ov-kpi-def")).toHaveText("Separate outings, split after 30 min breaks");
    await expect(page.locator("#adminOverview .ov-kpi .ov-kpi-def")).toHaveCount(7);
    await expect(page.locator("#adminOverview .ov-kpi .ov-chevron")).toHaveCount(7);
    await expect(page.getByRole("region", { name: "Most tapped places" }).locator(".ov-row .ov-chevron").first()).toBeVisible();
  });

  test("a drop from a tiny base never shows an alarming percentage", async ({ page }) => {
    // Previous period: 2 taps. This period: none. 100% down would alarm; "was 2" says what happened.
    const quiet = {
      locations: [loc("aaaaaaaa-1", "2026-10-20T12:00:00Z")],
      clicks: [tap("aaaaaaaa-1", "2026-09-25T12:00:00Z", "T1", "Oak"), tap("aaaaaaaa-1", "2026-09-26T12:00:00Z", "T1", "Oak")],
      meta: META,
    };
    await openAdmin(page, "", { tracks: quiet });
    await expect(tile(page, "Taps").locator(".ov-delta [aria-hidden]")).toHaveText("was 2");
    await expect(tile(page, "Taps").locator(".ov-delta")).toHaveClass(/ov-delta-flat/);
  });

  test("the headline card names what stands out", async ({ page }) => {
    await openAdmin(page);
    const card = page.getByRole("region", { name: "What stands out" });
    await expect(card).toContainText("3 active people, up from 2 in the previous 15 days.");
    await expect(card).toContainText("Busiest time: Tuesdays around noon.");
    await expect(card).toContainText("Most tapped: Oak (2 taps from 2 people).");
  });

  test("People by day stacks new and returning people with a title on each day and a table alternative", async ({ page }) => {
    await openAdmin(page);
    const panel = page.getByRole("region", { name: "People by day" });
    await expect(panel.getByRole("img")).toHaveAttribute("aria-label", /from 25 Sep to 22 Oct/);
    await expect(panel.locator("svg title", { hasText: "20 Oct: 1 new person, 1 returning person" })).toHaveCount(1);
    await expect(panel.locator("svg title", { hasText: "21 Oct: 1 new person, 1 returning person" })).toHaveCount(1);
    const table = panel.getByRole("region", { name: "Daily people figures, scrollable" });
    await expect(table).toBeHidden(); // folded away until asked for
    await panel.getByText("Show daily figures").click();
    await expect(table).toHaveAttribute("tabindex", "0");
    await expect(table.locator("tbody tr").first()).toContainText("25 Sep");
  });

  test("the punchcard names the busiest slot, titles every cell and has a top-slots table", async ({ page }) => {
    await openAdmin(page);
    const panel = page.getByRole("region", { name: "When people use it" });
    await expect(panel).toContainText("Busiest: Tuesdays around noon (2 people).");
    await expect(panel.getByRole("img")).toHaveAttribute("aria-label", /Busiest: Tuesday around noon, 2 people/);
    await expect(panel.locator("svg title", { hasText: "Tuesday noon: 2 people" })).toHaveCount(1);
    await expect(panel.locator("svg rect.ov-cell")).toHaveCount(7 * 24);
    await panel.getByText("Show busiest times").click();
    await expect(panel.getByRole("region", { name: "Busiest slots, scrollable" }).locator("tbody tr").first()).toContainText("Tuesday noon");
  });

  test("the funnel lists each step with people and share of those who shared usage data", async ({ page }) => {
    await openAdmin(page);
    const rows = page.getByRole("region", { name: "From opening to arriving" }).locator(".ov-funnel-row");
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0)).toContainText("Shared usage data");
    await expect(rows.nth(0)).toContainText("4 people, 100%");
    await expect(rows.nth(1)).toContainText("Tapped a place");
    await expect(rows.nth(1)).toContainText("3 people, 75%");
    await expect(rows.nth(3)).toContainText("0 people, 0%");
  });

  test("most tapped places and most active people list their figures and last seen", async ({ page }) => {
    await openAdmin(page);
    const places = page.getByRole("region", { name: "Most tapped places" });
    await expect(places.locator(".ov-row").first()).toContainText("Oak");
    await expect(places.locator(".ov-row").first()).toContainText("2 taps");
    await expect(places.locator(".ov-row").first()).toContainText("2 people");
    await expect(places.locator(".ov-row")).toHaveCount(2);
    const people = page.getByRole("region", { name: "Most active people" });
    await expect(people.locator(".ov-row").first()).toContainText("aaaaaaaa");
    await expect(people.locator(".ov-row").first()).toContainText("3 active days");
    await expect(people.locator(".ov-row").first()).toContainText("Last seen 1 day ago");
  });

  test("a KPI tile, a top place and a top person each drill through the address", async ({ page }) => {
    await openAdmin(page);
    await tile(page, "Taps").click();
    await expect(page).toHaveURL(/#places\?sort=taps$/);
    await expect(page.getByRole("heading", { name: "Places", level: 2 })).toBeFocused();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Overview", level: 2 })).toBeVisible();
    await tile(page, "Journeys completed").click();
    await expect(page).toHaveURL(/#navigation$/);
    await page.goBack();
    await tile(page, "Walks").click();
    await expect(page).toHaveURL(/#tracks$/);
    await expect(page.locator("#adminCanvas")).toBeVisible();
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    await page.getByRole("region", { name: "Most tapped places" }).getByRole("link", { name: /Oak/ }).click();
    await expect(page).toHaveURL(/#places\/tree%3AT1$/);
    await expect(page.getByRole("heading", { name: "Places", level: 2 })).toBeVisible();
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    await page.getByRole("region", { name: "Most active people" }).getByRole("link", { name: /aaaaaaaa/ }).click();
    await expect(page).toHaveURL(/#people\/aaaaaaaa-1$/);
    await expect(page.getByRole("heading", { name: "People", level: 2 })).toBeVisible();
  });

  test("the New people tile opens the People table limited to that group, with a chip that clears it", async ({ page }) => {
    await openAdmin(page);
    await tile(page, "New people").click();
    await expect(page).toHaveURL(/#people\?seg=new$/);
    await expect(page.getByRole("heading", { name: "People", level: 2 })).toBeFocused();
    await expect(page.locator(".pp-seg-chip")).toContainText("New in the last 15 days");
    await expect(page.locator(".pp-count")).toHaveText("2 people");
    await expect(page.locator("#adminPeopleTable tbody tr th")).toHaveText(["bbbbbbbb", "cccccccc"]);
    await page.getByRole("link", { name: /Clear filter: New in the last 15 days/ }).click();
    await expect(page).toHaveURL(/#people$/);
    await expect(page.locator(".pp-seg-chip")).toHaveCount(0);
    await expect(page.locator("#adminPeopleTable tbody tr")).toHaveCount(4);
    await page.goto("/admin#overview");
    await tile(page, "Returning").click();
    await expect(page.locator("#adminPeopleTable tbody tr th")).toHaveText(["aaaaaaaa"]);
    await expect(page.locator(".pp-seg-chip")).toContainText("Returning in the last 15 days");
  });

  test("the People by day note defines new and returning in the same words as the tiles", async ({ page }) => {
    await openAdmin(page);
    await expect(page.getByRole("region", { name: "People by day" })).toContainText("New: first day we saw them in the loaded data. Returning: seen on an earlier day.");
  });

  test("the retired #stats address opens Overview and is rewritten to #overview", async ({ page }) => {
    await openAdmin(page, "#stats");
    await expect(page.getByRole("heading", { name: "Overview", level: 2 })).toBeVisible();
    await expect(page).toHaveURL(/#overview$/);
    await expect(page.getByRole("link", { name: "Overview", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator("#statsBtn, #adminStatsPage")).toHaveCount(0);
  });

  test("the partial-read note shows on Overview", async ({ page }) => {
    await openAdmin(page, "", { tracks: { ...TRACKS, meta: { ...META, partial: true, oldestDay: "2026-10-01", oldestDayIncomplete: true } } });
    await expect(page.locator("#adminOverview")).toContainText("Partial: too much data for one read, newest shown (back to 2026-10-01, that day only in part).");
  });

  test("an empty window says so and the button switches to the next longer time frame", async ({ page }) => {
    const asked = [];
    await openAdmin(page, "", {
      route: (r) => { asked.push(new URL(r.request().url()).searchParams.get("days")); return json(r, 200, r.request().url().includes("days=90") ? TRACKS : EMPTY); },
    });
    await expect(page.locator("#adminOverview")).toContainText("No activity in this window yet. Try a longer time frame.");
    await expect(page.locator("#adminOverview .ov-kpi")).toHaveCount(0);
    await page.getByRole("button", { name: "Show 90 days" }).click();
    await expect(page.locator("#adminWindowSelect")).toHaveValue("90");
    await expect(tile(page, "Active people").locator(".ov-kpi-value")).toBeVisible();
    expect(asked).toContain("90");
  });

  test("with all history already chosen an empty Overview offers no longer time frame", async ({ page }) => {
    await openAdmin(page, "?days=all", { tracks: EMPTY });
    await expect(page.locator("#adminOverview")).toContainText("No activity in this window yet.");
    await expect(page.getByRole("button", { name: /^Show / })).toHaveCount(0);
  });

  test("beta users only with nothing marked beta shows the beta empty wording", async ({ page }) => {
    await openAdmin(page);
    await page.getByRole("button", { name: "Beta users only" }).click();
    await expect(page.locator("#adminOverview")).toContainText("No beta user activity in this window yet. Activity from before beta users were marked isn't counted here.");
    await expect(page.locator("#adminOverviewSub")).toContainText("for beta users");
    await expect(page.locator("#adminOverview .ov-kpi")).toHaveCount(0);
  });

  test("on a desktop the whole 24 hour punchcard fits the card; only phones scroll", { tag: "@desktop" }, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openAdmin(page);
    const punch = page.getByRole("region", { name: "Activity by weekday and hour, scrollable" });
    await expect(punch).toBeVisible();
    expect(await punch.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });

  test("on a phone chart text is at least 11px as drawn, and the punchcard scrolls in its own region", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await openAdmin(page);
    const label = page.getByRole("region", { name: "People by day" }).locator("svg.ov-chart text").first();
    await expect(label).toBeVisible();
    const box = await label.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(11 * 0.9); // a 12px font's text box is about 14px tall: it must not be scaled to a fraction
    const size = await label.evaluate((el) => el.getBoundingClientRect().height / (el.ownerSVGElement.getBoundingClientRect().width / el.ownerSVGElement.viewBox.baseVal.width));
    expect(size).toBeGreaterThanOrEqual(11);
    const scale = await page.locator("svg.ov-chart").first().evaluate((el) => el.getBoundingClientRect().width / el.viewBox.baseVal.width);
    expect(scale).toBeGreaterThan(0.95);
    expect(scale).toBeLessThan(1.05);
    // Away to another page and back: the chart is still drawn at the phone's width, not the 840 fallback.
    await page.getByRole("link", { name: "People", exact: true }).first().click();
    await page.getByRole("link", { name: "Overview", exact: true }).first().click();
    await expect(label).toBeVisible();
    const again = await label.evaluate((el) => el.getBoundingClientRect().height / (el.ownerSVGElement.getBoundingClientRect().width / el.ownerSVGElement.viewBox.baseVal.width));
    expect(again).toBeGreaterThanOrEqual(11);
    const punch = page.getByRole("region", { name: "Activity by weekday and hour, scrollable" });
    await expect(punch).toHaveAttribute("tabindex", "0");
    expect(await punch.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test("a phone tab row reaches every page and nothing scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await openAdmin(page);
    const pages = [["Overview", "overview"], ["People", "people"], ["Places", "places"], ["Navigation", "navigation"], ["Walks", "walks"], ["Map", "tracks"], ["Community", "community"], ["Beta", "beta"]];
    for (const [name, hash] of pages) {
      const link = page.getByRole("link", { name, exact: true });
      await link.scrollIntoViewIfNeeded();
      const box = await link.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      await link.click();
      if (hash !== "overview") await expect(page).toHaveURL(new RegExp(`#${hash}$`)); // Overview is the page already open
      await expect(link).toHaveAttribute("aria-current", "page");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    }
  });

  test("on a phone the Overview has no sideways scroll at 320px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openAdmin(page);
    await expect(tile(page, "Walks")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    expect(await page.locator("#adminOverview").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
});

test.describe("Admin Overview snapshots", () => {
  const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // The page scrolls inside its own area, so a tall window shows all of it in one image.
  async function tall(page, testInfo) {
    const mobile = testInfo.project.name === "mobile";
    await page.setViewportSize(mobile ? { width: 393, height: 3000 } : { width: 1280, height: 1900 });
  }

  test("snapshot: admin overview, populated", async ({ page }, testInfo) => {
    await tall(page, testInfo);
    await openAdmin(page);
    await expect(tile(page, "Active people").locator(".ov-kpi-value")).toHaveText("3");
    await expect(page.getByRole("region", { name: "What stands out" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("admin-overview-populated.png");
  });

  test("snapshot: admin overview, partial read note", async ({ page }, testInfo) => {
    await tall(page, testInfo);
    await openAdmin(page, "", { tracks: { ...TRACKS, meta: { ...META, partial: true, oldestDay: "2026-10-01", oldestDayIncomplete: true } } });
    await expect(page.locator("#adminOverview .ov-partial")).toBeVisible();
    await expect(tile(page, "Active people").locator(".ov-kpi-value")).toHaveText("3");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-overview-partial-read-note.png");
  });

  test("snapshot: admin overview, empty", async ({ page }) => {
    await openAdmin(page, "", { tracks: EMPTY });
    await expect(page.getByRole("button", { name: "Show 90 days" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("admin-overview-empty.png");
  });

  test("snapshot: admin overview, beta empty", async ({ page }) => {
    await openAdmin(page);
    await page.getByRole("button", { name: "Beta users only" }).click();
    await expect(page.locator("#adminOverview")).toContainText("No beta user activity in this window yet.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-overview-beta-empty.png");
  });
});
