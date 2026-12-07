const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// The admin People and Places pages and their profiles: sortable, searchable tables, a person's walks and taps, a place's taps,
// "Show on map" into the Tracks view, focus chips and the empty states. Mocked at the network edge with a fixed clock.

test.use({ timezoneId: "UTC", locale: "en-GB" });

const NOW = "2026-10-22T13:00:00Z"; // a Thursday
const META = { storeName: "tracking-test", context: "test", windowDays: 30 };
const loc = (uid, ts, i = 0, extra = {}) => ({ type: "location", uid, ts, lat: 51.65 + i * 0.001, lng: 0.04, heading: 0, navTarget: null, ...extra });
const tap = (uid, ts, itemId, itemName, itemType = "tree", extra = {}) => ({ type: "click", uid, ts, userLat: 51.65, userLng: 0.04, targetLat: 51.66, targetLng: 0.05, itemType, itemId, itemName, source: "map", ...extra });
const walk = (uid, day, hhmm, count, extra = {}) => Array.from({ length: count }, (_, i) => loc(uid, `${day}T${hhmm.slice(0, 3)}${String(Number(hhmm.slice(3)) + i).padStart(2, "0")}:00Z`, i, extra));

// A: two walks (20 Oct 12:00, five pings; 21 Oct 12:00, three pings), taps on Oak and Bluebell Cafe, one journey that arrived.
// B (beta): one ping and a tap on Oak, last seen 22 Oct. C: a single tap on Oak on 21 Oct.
const TRACKS = {
  locations: [
    ...walk("aaaaaaaa-1", "2026-10-20", "12:00", 5),
    ...walk("aaaaaaaa-1", "2026-10-21", "12:00", 3),
    loc("bbbbbbbb-2", "2026-10-22T12:05:00Z", 0, { beta: true }),
  ],
  clicks: [
    tap("aaaaaaaa-1", "2026-10-20T14:00:00Z", "T1", "Oak"),
    tap("aaaaaaaa-1", "2026-10-21T10:00:00Z", "P2", "Bluebell Cafe", "place"),
    tap("cccccccc-3", "2026-10-21T15:00:00Z", "T1", "Oak"),
    tap("bbbbbbbb-2", "2026-10-22T11:00:00Z", "T1", "Oak", "tree", { beta: true }),
  ],
  navigation: [
    { type: "navigation_start", uid: "aaaaaaaa-1", ts: "2026-10-21T10:05:00Z", navId: "P2", navName: "Bluebell Cafe", navType: "place", targetLat: 51.66, targetLng: 0.05 },
    { type: "navigation_arrive", uid: "aaaaaaaa-1", ts: "2026-10-21T10:25:00Z", navId: "P2", targetLat: 51.66, targetLng: 0.05 },
  ],
  meta: META,
};
const EMPTY = { locations: [], clicks: [], meta: META };
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

async function openAdmin(page, hash = "", { tracks = TRACKS } = {}) {
  await skipOnboarding(page);
  await page.clock.setFixedTime(new Date(NOW));
  await page.route(/\/api\/admin\/me/, (r) => json(r, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (r) => json(r, 200, tracks));
  await page.route(/\/api\/beta\/codes/, (r) => json(r, 200, { codes: [] }));
  await page.route(/\/api\/community\/overlay/, (r) => json(r, 200, { generatedAt: 1, devices: 0, activeDevices1d: 0, activeDevices7d: 0, reports: 0, questioned: 0, verified: 0, newTreesUnconfirmed: 0, newTreesConfirmed: 0, conflicts: 0, totalPoints: 0, byStatus: {}, perDay: {}, leaderboard: { rows: [], total: 0 } }));
  await page.goto(`/admin${hash}`);
  await expect(page.locator("#adminApp")).toBeVisible();
}

const personRows = (page) => page.locator("#adminPeopleTable tbody tr th");
const sortButton = (page, name) => page.locator("#adminPeopleTable").getByRole("button", { name });
const placeRows = (page) => page.locator("#adminPlacesTable tbody tr th");

test.describe("Admin People", () => {
  test("lists everyone, last seen first, with each figure in words and units", async ({ page }) => {
    await openAdmin(page, "#people");
    await expect(page.getByRole("heading", { name: "People", level: 2 })).toBeFocused();
    await expect(personRows(page)).toHaveText(["bbbbbbbb", "cccccccc", "aaaaaaaa"]);
    await expect(page.locator("#adminPeopleTable th[aria-sort='descending']")).toContainText("Last seen");
    const a = page.locator("#adminPeopleTable tbody tr", { hasText: "aaaaaaaa" });
    const cells = await a.locator("td").allInnerTexts();
    expect(cells.slice(0, 3)).toEqual(["1 day ago", "2", "2"]);
    expect(cells[3]).toMatch(/^\d+ min$|^\d h \d+ min$/); // time in app
    expect(cells[4]).toMatch(/^\d\.\d km$/);
    await expect(a.locator("td").nth(5)).toHaveText("2"); // taps
    await expect(a.locator("td").nth(6)).toContainText("1 / 1");
    await expect(page.locator("#adminPeopleTable tbody tr", { hasText: "bbbbbbbb" }).locator(".pp-beta")).toHaveText("Beta");
    await expect(page.locator("#adminPeopleTable tbody tr", { hasText: "bbbbbbbb" }).locator("td").first()).toHaveText("55 minutes ago");
  });

  test("summary chips give people, median active days and the share active on 2 or more days", async ({ page }) => {
    await openAdmin(page, "#people");
    const chips = page.getByRole("list", { name: "Summary" });
    await expect(chips.locator("li").nth(0)).toContainText("3");
    await expect(chips.locator("li").nth(1)).toContainText("1");
    await expect(chips.locator("li").nth(2)).toContainText("33%");
    await expect(chips.locator("li").nth(2)).toContainText("Active on 2+ days");
    await expect(page.getByLabel("Find a person")).toHaveAttribute("placeholder", "Search by id (first characters)");
  });

  test("choosing a column heading sorts by it, flips on a second press and says so with aria-sort", async ({ page }) => {
    await openAdmin(page, "#people");
    await sortButton(page, /^Walks/).click();
    await expect(page.locator("#adminPeopleTable th[aria-sort='descending']")).toContainText("Walks");
    await expect(personRows(page).first()).toHaveText("aaaaaaaa");
    await expect(sortButton(page, /^Walks/)).toBeFocused();
    await sortButton(page, /^Walks/).click();
    await expect(page.locator("#adminPeopleTable th[aria-sort='ascending']")).toContainText("Walks");
    await expect(personRows(page).last()).toHaveText("aaaaaaaa");
    await sortButton(page, /^Person/).click();
    await expect(personRows(page)).toHaveText(["aaaaaaaa", "bbbbbbbb", "cccccccc"]);
    await expect(page.locator("#adminPeopleTable th[aria-sort='ascending']")).toContainText("Person");
  });

  test("the search box narrows the list by the start of an id and says when nothing matches", async ({ page }) => {
    await openAdmin(page, "#people");
    await page.getByLabel("Find a person").fill("cc");
    await expect(personRows(page)).toHaveText(["cccccccc"]);
    await expect(page.getByLabel("Find a person")).toBeFocused();
    await page.getByLabel("Find a person").fill("zz");
    await expect(page.locator("#adminPeopleTable")).toContainText("No people match “zz”.");
    await page.getByLabel("Find a person").fill("");
    await expect(personRows(page)).toHaveCount(3);
  });

  test("an empty search result has a Clear search button that brings everyone back and keeps the box focused", async ({ page }) => {
    await openAdmin(page, "#people");
    await page.getByLabel("Find a person").fill("zz");
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(personRows(page)).toHaveCount(3);
    await expect(page.getByLabel("Find a person")).toHaveValue("");
    await expect(page.getByLabel("Find a person")).toBeFocused();
  });

  test("a segment preset in the address limits the table, names the group and can be cleared", async ({ page }) => {
    await openAdmin(page, "#people?seg=active");
    await expect(page.locator(".pp-seg-chip")).toContainText("Active in the last 15 days");
    await expect(page.locator(".pp-count")).toHaveText("3 people");
    await page.getByRole("link", { name: /Clear filter/ }).click();
    await expect(page).toHaveURL(/#people$/);
    await expect(page.locator(".pp-seg-chip")).toHaveCount(0);
  });

  test("an unknown segment in the address (even an inherited object name) shows the whole People table", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openAdmin(page, "#people?seg=constructor");
    await expect(personRows(page)).toHaveText(["bbbbbbbb", "cccccccc", "aaaaaaaa"]);
    await expect(page.locator(".pp-seg-chip")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("the people table has a scroll hint on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await openAdmin(page, "#people");
    await expect(page.locator("#adminPeople .ov-scroll-hint")).toBeVisible();
    await expect(page.locator("#adminPeople .ov-scroll-hint")).toHaveText("Scroll for more →");
    const sort = await page.locator(".pp-sort").first().boundingBox();
    expect(sort.height).toBeGreaterThanOrEqual(44);
  });

  test("the beta filter narrows the table to beta people", async ({ page }) => {
    await openAdmin(page, "#people");
    await page.getByRole("button", { name: "Beta users only" }).click();
    await expect(personRows(page)).toHaveText(["bbbbbbbb"]);
  });

  test("a row opens that person's profile and Back returns to the list", async ({ page }) => {
    await openAdmin(page, "#people");
    await page.locator("#adminPeopleTable tbody tr", { hasText: "cccccccc" }).locator("td").nth(2).click();
    await expect(page).toHaveURL(/#people\/cccccccc-3$/);
    await expect(page.getByRole("heading", { name: "cccccccc" })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#people$/);
    await expect(personRows(page)).toHaveCount(3);
  });

  test("an empty window offers a longer time frame", async ({ page }) => {
    await openAdmin(page, "#people", { tracks: EMPTY });
    await expect(page.locator("#adminPeople")).toContainText("No activity in this window yet. Try a longer time frame.");
    await expect(page.getByRole("button", { name: "Show 90 days" })).toBeVisible();
  });

  test("on a phone the table scrolls inside its own region and the page does not scroll sideways at 320px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openAdmin(page, "#people");
    const region = page.getByRole("region", { name: "People, scrollable" });
    await expect(region).toHaveAttribute("tabindex", "0");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    expect(await page.locator("#adminPeople").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
});

test.describe("Admin person profile", () => {
  test("shows the header and the figures for a hand-built person", async ({ page }) => {
    await openAdmin(page, "#people/aaaaaaaa-1");
    await expect(page.getByRole("link", { name: "All people" }).first()).toBeVisible();
    await expect(page.locator(".pp-name:visible")).toHaveText("aaaaaaaa");
    await expect(page.locator(".pp-id")).toContainText("aaaaaaaa-1");
    await expect(page.locator(".pp-sub")).toContainText("First seen 20 Oct 2026, 12:00");
    const kpi = (label) => page.locator(".pp-kpi", { has: page.locator(".ov-kpi-label", { hasText: new RegExp(`^${label}$`) }) }).locator(".ov-kpi-value");
    await expect(kpi("Active days")).toHaveText("2");
    await expect(kpi("Walks")).toHaveText("2");
    await expect(kpi("Taps")).toHaveText("2");
    await expect(kpi("Journeys arrived / started")).toHaveText("1 / 1");
    await expect(kpi("Distance")).toHaveText(/^\d\.\d km$/);
    await expect(kpi("Time in app")).toHaveText(/min/);
  });

  test("Activity by day is one series with a titled bar per day and a folded table", async ({ page }) => {
    await openAdmin(page, "#people/aaaaaaaa-1");
    const panel = page.getByRole("region", { name: "Activity by day" });
    await expect(panel.getByRole("img")).toHaveAttribute("aria-label", /Location updates per day over 2 days from 20 Oct to 21 Oct: 8 location updates in all/);
    await expect(panel.locator("svg title", { hasText: "20 Oct: 5 location updates" })).toHaveCount(1);
    await expect(panel.getByRole("region", { name: "Daily activity figures, scrollable" })).toBeHidden();
    await panel.getByText("Show daily figures").click();
    await expect(panel.locator("tbody tr").first()).toContainText("20 Oct");
  });

  test("lists walks newest first, places tapped and journeys", async ({ page }) => {
    await openAdmin(page, "#people/aaaaaaaa-1");
    const walks = page.getByRole("region", { name: "Walks" }).locator("li");
    await expect(walks).toHaveCount(2);
    await expect(walks.first()).toContainText("21 Oct 2026, 12:00");
    await expect(walks.first()).toContainText("3 location updates");
    await expect(walks.last()).toContainText("5 location updates");
    const places = page.getByRole("region", { name: "Places they tapped" });
    await expect(places.getByRole("link")).toHaveCount(2);
    await expect(page.getByRole("region", { name: "Journeys" })).toContainText("Bluebell Cafe");
    await expect(page.getByRole("region", { name: "Journeys" })).toContainText("Arrived");
    await expect(page.getByRole("region", { name: "Journeys" })).toContainText("20 min");
  });

  test("Show on map opens Tracks with the Track details sheet on that walk", async ({ page }) => {
    await openAdmin(page, "#people/aaaaaaaa-1");
    await page.getByRole("button", { name: "Show the walk on 20 Oct 2026, 12:00 on the map" }).click();
    await expect(page).toHaveURL(/#tracks$/);
    const sheet = page.getByRole("region", { name: "Track details" });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText("User aaaaaaaa");
    await expect(sheet).toContainText("5 pings");
    await expect(page.locator("#adminCanvas")).toBeVisible();
  });

  test("a place they tapped opens that place's profile", async ({ page }) => {
    await openAdmin(page, "#people/aaaaaaaa-1");
    await page.getByRole("region", { name: "Places they tapped" }).getByRole("link", { name: /Oak/ }).click();
    await expect(page).toHaveURL(/#places\/tree%3AT1$/);
    await expect(page.locator(".pp-name:visible")).toHaveText("Oak");
  });

  test("a chip names the person and its cross returns to the list", async ({ page }) => {
    await openAdmin(page, "#people/aaaaaaaa-1");
    await expect(page.locator("#adminFocusChips")).toContainText("Person aaaaaaaa");
    await page.getByRole("button", { name: "Clear person, back to all people" }).click();
    await expect(page).toHaveURL(/#people$/);
    await expect(page.locator("#adminFocusChips")).toBeEmpty();
    await expect(personRows(page)).toHaveCount(3);
  });

  test("an unknown person gets a friendly empty state with a way back", async ({ page }) => {
    await openAdmin(page, "#people/nobody-here");
    await expect(page.locator("#adminPeople")).toContainText("This person has no activity in this time frame.");
    await page.locator("#adminPeople").getByRole("link", { name: "All people" }).last().click();
    await expect(page).toHaveURL(/#people$/);
  });

  test("a person the beta filter leaves out has no activity in that view", async ({ page }) => {
    await openAdmin(page, "#people/cccccccc-3");
    await expect(page.locator(".pp-name:visible")).toHaveText("cccccccc");
    await page.getByRole("button", { name: "Beta users only" }).click();
    await expect(page.locator("#adminPeople")).toContainText("This person has no activity in this time frame.");
  });
});

test.describe("Admin Places", () => {
  test("ranks every place by taps with people, directions and last tapped", async ({ page }) => {
    await openAdmin(page, "#places");
    await expect(page.getByRole("heading", { name: "Places", level: 2 })).toBeFocused();
    await expect(placeRows(page)).toHaveText(["Oak", "Bluebell Cafe"]);
    const oak = page.locator("#adminPlacesTable tbody tr", { hasText: "Oak" }).locator("td");
    await expect(oak.nth(0)).toHaveText("Tree");
    await expect(oak.nth(1)).toHaveText("3");
    await expect(oak.nth(2)).toHaveText("3");
    const cafe = page.locator("#adminPlacesTable tbody tr", { hasText: "Bluebell Cafe" }).locator("td");
    await expect(cafe.nth(3)).toHaveText("1");
    await expect(cafe.nth(4)).toHaveText("1");
    await expect(page.locator("#adminPlacesTable .pp-bar").first()).toHaveAttribute("aria-hidden", "true");
  });

  test("opening #places?sort=taps while already on Places sorts by taps", async ({ page }) => {
    await openAdmin(page, "#places");
    await page.locator("#adminPlacesTable").getByRole("button", { name: /^Place/ }).click();
    await expect(page.locator("#adminPlacesTable th[aria-sort='ascending']")).toContainText("Place");
    await page.evaluate(() => { location.hash = "#places?sort=taps"; });
    await expect(page.locator("#adminPlacesTable th[aria-sort='descending']")).toContainText("Taps");
  });

  test("headings sort, the type filter and the search narrow the list", async ({ page }) => {
    await openAdmin(page, "#places");
    await page.locator("#adminPlacesTable").getByRole("button", { name: /^Place/ }).click();
    await expect(placeRows(page)).toHaveText(["Bluebell Cafe", "Oak"]);
    await expect(page.locator("#adminPlacesTable th[aria-sort='ascending']")).toContainText("Place");
    await page.getByLabel("Type").selectOption("tree");
    await expect(placeRows(page)).toHaveText(["Oak"]);
    await page.getByLabel("Type").selectOption("");
    await page.getByLabel("Find a place").fill("blue");
    await expect(placeRows(page)).toHaveText(["Bluebell Cafe"]);
  });

  test("a row opens the place profile", async ({ page }) => {
    await openAdmin(page, "#places");
    await page.locator("#adminPlacesTable").getByRole("link", { name: "Bluebell Cafe" }).click();
    await expect(page).toHaveURL(/#places\/place%3AP2$/);
    await expect(page.locator(".pp-name:visible")).toHaveText("Bluebell Cafe");
  });

  test("an empty window says so", async ({ page }) => {
    await openAdmin(page, "#places", { tracks: EMPTY });
    await expect(page.locator("#adminPlaces")).toContainText("No places tapped in this time frame yet.");
  });
});

test.describe("Admin place profile", () => {
  test("shows the figures, taps by day, who tapped it and recent taps", async ({ page }) => {
    await openAdmin(page, "#places/tree%3AT1");
    const kpi = (label) => page.locator(".pp-kpi", { has: page.locator(".ov-kpi-label", { hasText: new RegExp(`^${label}$`) }) }).locator(".ov-kpi-value");
    await expect(kpi("Taps")).toHaveText("3");
    await expect(kpi("People")).toHaveText("3");
    await expect(kpi("Directions started")).toHaveText("0");
    await expect(kpi("Completion")).toHaveText("—");
    await expect(page.getByRole("region", { name: "Taps by day" }).getByRole("img")).toHaveAttribute("aria-label", /Taps per day over 3 days from 20 Oct to 22 Oct: 3 taps in all/);
    await expect(page.getByRole("region", { name: "Who tapped it" }).getByRole("link")).toHaveCount(3);
    await expect(page.getByRole("region", { name: "Recent taps" }).locator("li").first()).toContainText("bbbbbbbb");
    await expect(page.locator("#adminFocusChips")).toContainText("Place: Oak");
  });

  test("directions started and completion come from journeys", async ({ page }) => {
    await openAdmin(page, "#places/place%3AP2");
    const kpi = (label) => page.locator(".pp-kpi", { has: page.locator(".ov-kpi-label", { hasText: new RegExp(`^${label}$`) }) }).locator(".ov-kpi-value");
    await expect(kpi("Directions started")).toHaveText("1");
    await expect(kpi("Arrived")).toHaveText("1");
    await expect(kpi("Completion")).toHaveText("100%");
  });

  test("a person who tapped it links to their profile", async ({ page }) => {
    await openAdmin(page, "#places/tree%3AT1");
    await page.getByRole("region", { name: "Who tapped it" }).getByRole("link", { name: /cccccccc/ }).click();
    await expect(page).toHaveURL(/#people\/cccccccc-3$/);
  });

  test("Show on map opens Tracks with the tap details for that place", async ({ page }) => {
    await openAdmin(page, "#places/tree%3AT1");
    await page.getByRole("button", { name: "Show on map" }).click();
    await expect(page).toHaveURL(/#tracks$/);
    const sheet = page.getByRole("region", { name: "Tap details" });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText("Oak");
    await expect(sheet).toContainText("3");
  });

  test("a place without coordinates has no Show on map", async ({ page }) => {
    const tracks = { ...TRACKS, clicks: [{ ...tap("cccccccc-3", "2026-10-21T15:00:00Z", "X9", "Hidden Spring"), targetLat: null, targetLng: null }] };
    await openAdmin(page, "#places/tree%3AX9", { tracks });
    await expect(page.locator(".pp-name:visible")).toHaveText("Hidden Spring");
    await expect(page.getByRole("button", { name: "Show on map" })).toHaveCount(0);
  });

  test("the chip's cross returns to the list and Back restores the profile", async ({ page }) => {
    await openAdmin(page, "#places/tree%3AT1");
    await page.getByRole("button", { name: "Clear place, back to all places" }).click();
    await expect(page).toHaveURL(/#places$/);
    await page.goBack();
    await expect(page.locator(".pp-name:visible")).toHaveText("Oak");
  });

  test("an unknown place gets a friendly empty state", async ({ page }) => {
    await openAdmin(page, "#places/tree%3Anope");
    await expect(page.locator("#adminPlaces")).toContainText("This place has no taps in this time frame.");
    await page.locator("#adminPlaces").getByRole("link", { name: "All places" }).last().click();
    await expect(page).toHaveURL(/#places$/);
  });
});

test.describe("Admin Overview links and polish", () => {
  test("the panels link to the full People and Places pages", async ({ page }) => {
    await openAdmin(page);
    await page.getByRole("link", { name: "See all places" }).click();
    await expect(page).toHaveURL(/#places$/);
    await page.goBack();
    await page.getByRole("link", { name: "See all people" }).click();
    await expect(page).toHaveURL(/#people$/);
  });

  test("Most active people reads Last seen in sentence case", async ({ page }) => {
    await openAdmin(page);
    const sub = page.getByRole("region", { name: "Most active people" }).locator(".ov-row-sub").first();
    await expect(sub).toHaveText(/^Last seen \d+ (days?|hours?) ago$/);
    expect(await sub.evaluate((el) => getComputedStyle(el).textTransform)).toBe("none");
  });

  test("the page heading takes focus without a box for a mouse or touch user", async ({ page }) => {
    await openAdmin(page);
    const heading = page.getByRole("heading", { name: "Overview", level: 2 });
    await expect(heading).toBeFocused();
    await page.getByRole("link", { name: "People", exact: true }).click();
    const outline = await page.getByRole("heading", { name: "People", level: 2 }).evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).toBe("none");
  });
});

test.describe("Admin people and places snapshots", () => {
  const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  async function tall(page, testInfo) {
    const mobile = testInfo.project.name === "mobile";
    await page.setViewportSize(mobile ? { width: 393, height: 1800 } : { width: 1280, height: 1300 });
  }

  test("snapshot: admin people, list", async ({ page }, testInfo) => {
    await tall(page, testInfo);
    await openAdmin(page, "#people");
    await expect(personRows(page)).toHaveCount(3);
    await settle(page);
    await expect(page).toHaveScreenshot("admin-people-list.png");
  });

  test("snapshot: admin people, profile", async ({ page }, testInfo) => {
    await tall(page, testInfo);
    await openAdmin(page, "#people/aaaaaaaa-1");
    await expect(page.locator(".pp-name:visible")).toHaveText("aaaaaaaa");
    await expect(page.getByRole("region", { name: "Walks" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("admin-people-profile.png");
  });

  test("snapshot: admin people, empty", async ({ page }) => {
    await openAdmin(page, "#people", { tracks: EMPTY });
    await expect(page.getByRole("button", { name: "Show 90 days" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("admin-people-empty.png");
  });

  test("snapshot: admin places, list", async ({ page }, testInfo) => {
    await tall(page, testInfo);
    await openAdmin(page, "#places");
    await expect(placeRows(page)).toHaveCount(2);
    await settle(page);
    await expect(page).toHaveScreenshot("admin-places-list.png");
  });

  test("snapshot: admin places, profile", async ({ page }, testInfo) => {
    await tall(page, testInfo);
    await openAdmin(page, "#places/tree%3AT1");
    await expect(page.locator(".pp-name:visible")).toHaveText("Oak");
    await expect(page.getByRole("region", { name: "Who tapped it" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("admin-places-profile.png");
  });

  test("snapshot: admin people, segment filter (new)", async ({ page }, testInfo) => {
    await tall(page, testInfo);
    await openAdmin(page, "#people?seg=new");
    await expect(page.locator(".pp-seg-chip")).toContainText("New in the last 15 days");
    await expect(personRows(page)).toHaveCount(3);
    await settle(page);
    await expect(page).toHaveScreenshot("admin-people-segment-filter-new.png");
  });

  test("snapshot: admin people, list with search no match", async ({ page }, testInfo) => {
    await tall(page, testInfo);
    await openAdmin(page, "#people");
    await expect(personRows(page)).toHaveCount(3);
    await page.getByLabel("Find a person").fill("zz");
    await expect(page.getByRole("button", { name: "Clear search" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("admin-people-list-search-no-match.png");
  });

  test("snapshot: admin place, unknown", async ({ page }) => {
    await openAdmin(page, "#places/tree%3Anope");
    await expect(page.locator("#adminPlaces")).toContainText("This place has no taps in this time frame.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-place-unknown.png");
  });

  test("snapshot: admin person, unknown", async ({ page }) => {
    await openAdmin(page, "#people/nobody-here");
    await expect(page.locator("#adminPeople")).toContainText("This person has no activity in this time frame.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-person-unknown.png");
  });
});
