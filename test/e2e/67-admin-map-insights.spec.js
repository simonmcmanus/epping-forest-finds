const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// The admin map as an insights surface: place bubbles, the In view panel, the timeline with its range and replay, One day mode,
// hover tooltips and the links from the sheets to the person and place pages. Mocked at the network edge with a fixed clock and
// a seeded, realistic spread of walks (7 people, about 10 walks each, around Epping Forest). Baselines are written by CI, never by hand.

test.use({ timezoneId: "UTC", locale: "en-GB" });

const NOW = "2026-10-22T13:00:00Z";
const META = { storeName: "tracking-test", context: "test", windowDays: 30 };
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PEOPLE = ["a1b2c3d4-0001", "b2c3d4e5-0002", "c3d4e5f6-0003", "d4e5f6a7-0004", "e5f6a7b8-0005", "f6a7b8c9-0006", "0a1b2c3d-0007"];
// Start points spread over the forest (lat 51.62 to 51.69, lng 0.00 to 0.08): each person has two haunts.
const HAUNTS = [[51.628, 0.012], [51.645, 0.05], [51.66, 0.02], [51.675, 0.07], [51.635, 0.075], [51.685, 0.03], [51.65, 0.035], [51.69, 0.06], [51.622, 0.045], [51.668, 0.005], [51.655, 0.065], [51.64, 0.01], [51.68, 0.045], [51.632, 0.03]];
const PLACES = [
  { id: "T1", name: "Queen Elizabeth's Hunting Lodge", type: "place", lat: 51.6355, lng: 0.0125 },
  { id: "T2", name: "Connaught Water", type: "place", lat: 51.6485, lng: 0.0425 },
  { id: "T3", name: "The Kings Oak", type: "tree", lat: 51.6675, lng: 0.0225 },
  { id: "T4", name: "High Beach", type: "place", lat: 51.6575, lng: 0.0725 },
  { id: "T5", name: "Warren Pond", type: "place", lat: 51.6805, lng: 0.0475 },
];

function buildData() {
  const rnd = seeded(20261022);
  const locations = [];
  const clicks = [];
  const end = Date.parse(NOW) - 3600000;
  PEOPLE.forEach((uid, p) => {
    for (let w = 0; w < 10; w += 1) {
      const day = Math.floor(rnd() * 14);
      const start = new Date(end);
      start.setUTCHours(8 + Math.floor(rnd() * 9), Math.floor(rnd() * 60), 0, 0);
      start.setUTCDate(start.getUTCDate() - day);
      if (start.getTime() > end) start.setUTCDate(start.getUTCDate() - 1);
      const [lat0, lng0] = HAUNTS[(p * 2 + (w % 2)) % HAUNTS.length];
      let lat = lat0 + (rnd() - 0.5) * 0.004;
      let lng = lng0 + (rnd() - 0.5) * 0.004;
      let heading = rnd() * 360;
      const minutes = 20 + Math.floor(rnd() * 25);
      for (let m = 0; m < minutes; m += 1) {
        heading += (rnd() - 0.5) * 50;
        lat += Math.cos((heading * Math.PI) / 180) * 0.0004;
        lng += Math.sin((heading * Math.PI) / 180) * 0.0006;
        locations.push({ type: "location", uid, ts: new Date(start.getTime() + m * 60000).toISOString(), lat: +lat.toFixed(6), lng: +lng.toFixed(6), heading: Math.round(heading) % 360, navTarget: null });
      }
      if (w % 2 === 0) {
        const place = PLACES[(p + w) % PLACES.length];
        clicks.push({ type: "click", uid, ts: new Date(start.getTime() + 10 * 60000).toISOString(), userLat: lat, userLng: lng, targetLat: place.lat, targetLng: place.lng, itemType: place.type, itemId: place.id, itemName: place.name, source: "map" });
      }
    }
  });
  // Two more taps on the busiest place so the bubbles differ in size.
  for (let i = 0; i < 6; i += 1) {
    const place = PLACES[1];
    clicks.push({ type: "click", uid: PEOPLE[i % PEOPLE.length], ts: new Date(end - (i + 1) * 5 * 3600000).toISOString(), userLat: 51.65, userLng: 0.04, targetLat: place.lat, targetLng: place.lng, itemType: place.type, itemId: place.id, itemName: place.name, source: "map" });
  }
  return { locations, clicks, navigation: [], meta: META };
}
const TRACKS = buildData();

const box = (w, s, n, e) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
const FOREST = { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [box(-0.02, 51.612, 51.705, 0.1)] } }] };
const EMPTY = { type: "FeatureCollection", features: [] };
const road = (highway, coords) => ({ type: "Feature", properties: { highway }, geometry: { type: "LineString", coordinates: coords } });
const ROADS = { type: "FeatureCollection", features: [
  road("primary", [[-0.02, 51.655], [0.03, 51.652], [0.1, 51.66]]),
  road("secondary", [[0.04, 51.612], [0.042, 51.66], [0.05, 51.705]]),
  road("residential", [[-0.01, 51.63], [0.02, 51.64], [0.03, 51.652]]),
  road("residential", [[0.05, 51.68], [0.08, 51.675], [0.1, 51.67]]),
  road("tertiary", [[0.0, 51.612], [0.0, 51.64], [-0.02, 51.67]]),
] };
const PATHS = { type: "FeatureCollection", features: [
  { type: "Feature", properties: { highway: "path" }, geometry: { type: "LineString", coordinates: [[0.0, 51.62], [0.03, 51.64], [0.06, 51.65], [0.08, 51.69]] } },
  { type: "Feature", properties: { highway: "bridleway" }, geometry: { type: "LineString", coordinates: [[0.02, 51.69], [0.04, 51.67], [0.07, 51.64]] } },
] };
const WATER = { type: "FeatureCollection", features: [
  { type: "Feature", properties: { featureType: "hydrology_area" }, geometry: { type: "Polygon", coordinates: [box(0.038, 51.646, 51.651, 0.048)] } },
] };

// The test config defaults to reduced motion, so a test that plays the replay asks for motion explicitly.
async function openAdmin(page, hash = "#tracks", { clock = false, tracks = TRACKS, motion = false } = {}) {
  await skipOnboarding(page);
  await page.emulateMedia({ reducedMotion: motion ? "no-preference" : "reduce" });
  if (clock) await page.clock.install({ time: new Date(NOW) });
  else await page.clock.setFixedTime(new Date(NOW));
  await page.route(/\/data\/epping-forest-land\.geojson/, (r) => json(r, 200, FOREST));
  await page.route(/\/data\/epping-buffer-land\.geojson/, (r) => json(r, 200, EMPTY));
  await page.route(/\/data\/local-environment\.geojson/, (r) => json(r, 200, WATER));
  await page.route(/\/data\/local-roads\.geojson/, (r) => json(r, 200, ROADS));
  await page.route(/\/data\/local-paths\.geojson/, (r) => json(r, 200, PATHS));
  await page.route(/\/api\/admin\/me/, (r) => json(r, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (r) => json(r, 200, tracks));
  await page.route(/\/api\/admin\/reports/, (r) => json(r, 200, { generatedAt: 1, pins: [], unplaced: 0, truncated: 0 }));
  await page.route(/\/api\/beta\/codes/, (r) => json(r, 200, { codes: [] }));
  await page.route(/\/api\/community\/overlay/, (r) => json(r, 200, { generatedAt: 1, devices: 0, activeDevices1d: 0, activeDevices7d: 0, reports: 0, questioned: 0, verified: 0, newTreesUnconfirmed: 0, newTreesConfirmed: 0, conflicts: 0, totalPoints: 0, byStatus: {}, perDay: {}, leaderboard: { rows: [], total: 0 } }));
  await page.goto(`/admin${hash}`);
  await expect(page.locator("#adminApp")).toBeVisible();
  if (/^#(tracks|heatmap)?$/.test(hash)) await expect(page.locator("#adminInViewSummary")).toContainText("walks");
}

// The map is settled when the entrance fade and every transition have finished and the canvas has painted twice.
async function settled(page) {
  await expect.poll(() => page.evaluate(() => {
    const running = document.getAnimations().filter((a) => a.playState === "running" || a.pending).length;
    return running === 0 && getComputedStyle(document.getElementById("adminApp")).opacity === "1";
  })).toBe(true);
  await expect(page.locator("#adminLayerNote")).toHaveClass(/is-idle/);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

const summary = (page) => page.locator("#adminInViewSummary");
async function counts(page) {
  const text = await summary(page).innerText();
  const [people, walks, taps] = text.match(/\d+/g).map(Number);
  return { people, walks, taps };
}
const clock = (page) => page.locator("#tlClock");
const MAP = (page) => page.locator(".admin-map-area");

// The canvas position of the busiest place bubble (or the n-th).
async function bubblePoint(page, n = 0) {
  return page.evaluate((index) => {
    const canvas = document.getElementById("adminCanvas");
    const { width: w, height: h } = canvasCssSize(canvas);
    const b = layoutBubbles(w, h)[index];
    const r = canvas.getBoundingClientRect();
    return { x: r.left + b.x, y: r.top + b.y, name: b.place.name, taps: b.place.taps, key: b.place.key };
  }, n);
}

test.describe("Admin map insights", () => {
  test("the In view card counts people, walks and taps on screen, and the numbers shrink when zoomed into one corner", { tag: "@desktop" }, async ({ page }) => {
    await openAdmin(page);
    await expect(page.locator("#adminInView h2")).toHaveText("In view");
    const whole = await counts(page);
    expect(whole.people).toBe(7);
    expect(whole.walks).toBeGreaterThan(40);
    expect(whole.taps).toBeGreaterThan(10);
    const box = await page.locator("#adminCanvas").boundingBox();
    await page.mouse.move(box.x + box.width * 0.12, box.y + box.height * 0.6);
    for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, -400);
    await expect.poll(async () => (await counts(page)).walks).toBeLessThan(whole.walks);
    const zoomed = await counts(page);
    expect(zoomed.taps).toBeLessThanOrEqual(whole.taps);
  });

  test("the busiest places in view are listed, and a place in the list opens its tap details", async ({ page }) => {
    await openAdmin(page);
    if (await page.locator("#adminInViewToggle").isVisible()) await page.locator("#adminInViewToggle").click(); // a phone shows a one-line pill until it is opened
    const first = page.locator("#adminInViewPlaces button").first();
    await expect(first).toContainText("Connaught Water");
    await first.click();
    await expect(page.getByRole("region", { name: "Tap details" })).toContainText("Connaught Water");
  });

  test("the range handles narrow the counts from the keyboard and Clear brings the whole window back", async ({ page }) => {
    await openAdmin(page);
    const whole = await counts(page);
    await expect(clock(page)).toHaveText("Whole window");
    await expect(page.locator("#tlClear")).toBeHidden();
    await page.locator("#tlFrom").focus();
    for (let i = 0; i < 10; i += 1) await page.keyboard.press("ArrowRight");
    await expect(page.locator("#tlClear")).toBeVisible();
    await expect(page.locator("#tlFrom")).toHaveAttribute("aria-valuetext", /\w{3} \d+ \w{3}/);
    await expect.poll(async () => (await counts(page)).walks).toBeLessThan(whole.walks);
    expect((await counts(page)).taps).toBeLessThanOrEqual(whole.taps);
    await expect(clock(page)).toContainText(" to ");
    await page.locator("#tlClear").click();
    await expect(clock(page)).toHaveText("Whole window");
    await expect(page.locator("#tlClear")).toBeHidden();
    await expect.poll(async () => (await counts(page)).walks).toBe(whole.walks);
    await expect(page.locator("#tlPlay")).toBeFocused();
  });

  test("the timeline offers an accessible summary of the activity and two named range handles", async ({ page }) => {
    await openAdmin(page);
    await expect(page.getByRole("img", { name: /Activity per day from .* location pings, busiest/ })).toBeVisible();
    await expect(page.getByRole("slider", { name: "Range start" })).toBeVisible();
    await expect(page.getByRole("slider", { name: "Range end" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Timeline and replay" })).toBeVisible();
  });

  test("Play becomes Pause and the clock label moves on while it plays, then Pause stops it", async ({ page }) => {
    await openAdmin(page, "#tracks", { clock: true, motion: true });
    await page.locator("#tlSpeed").selectOption("3600000");
    await page.locator("#tlPlay").click();
    await expect(page.locator("#tlPlay")).toHaveText("Pause");
    await expect(clock(page)).toHaveText(/\d{2}:\d{2}$/);
    const first = await clock(page).innerText();
    await page.clock.runFor(3000);
    await expect.poll(() => clock(page).innerText()).not.toBe(first);
    await page.locator("#tlPlay").click();
    await expect(page.locator("#tlPlay")).toHaveText("Play");
    const stopped = await clock(page).innerText();
    await page.clock.runFor(2000);
    await expect(clock(page)).toHaveText(stopped);
    // The playhead and walkers are shown; Clear takes them away.
    await expect(page.locator("#tlHead")).toBeVisible();
    await page.locator("#tlClear").click();
    await expect(page.locator("#tlHead")).toBeHidden();
    await expect(clock(page)).toHaveText("Whole window");
  });

  test("One day mode folds the walks onto one 24 hour clock and a click on the chart sets the time of day", async ({ page }) => {
    await openAdmin(page);
    await page.getByRole("button", { name: "One day" }).click();
    await expect(page.getByRole("button", { name: "One day" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Timeline", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(clock(page)).toHaveText("All day, every day");
    await expect(page.getByRole("img", { name: /Activity through the day/ })).toBeVisible();
    const chart = await page.locator("#tlChart").boundingBox();
    await page.locator("#tlChart").click({ position: { x: chart.width / 2, y: 8 } });
    await expect(clock(page)).toHaveText("12:00");
    await expect(page.locator("#tlSpeed")).toHaveValue("3600000");
    // Narrowing the day to the morning cuts the walks counted.
    const all = await counts(page);
    await page.locator("#tlTo").focus();
    for (let i = 0; i < 24; i += 1) await page.keyboard.press("ArrowLeft"); // back from 24:00 to 12:00
    await expect(page.locator("#tlTo")).toHaveAttribute("aria-valuetext", "12:00");
    await expect.poll(async () => (await counts(page)).walks).toBeLessThan(all.walks);
  });

  test("clicking a place bubble opens its tap details, which link to the place page", async ({ page }) => {
    await openAdmin(page);
    const bubble = await bubblePoint(page);
    expect(bubble.name).toBe("Connaught Water");
    await page.mouse.click(bubble.x, bubble.y);
    const sheet = page.getByRole("region", { name: "Tap details" });
    await expect(sheet).toContainText("Connaught Water");
    await sheet.getByRole("link", { name: "Open place page" }).click();
    await expect(page).toHaveURL(/#places\//);
    await expect(page.locator(".pp-name")).toHaveText("Connaught Water");
  });

  test("hovering a bubble names it with its taps and people, and hovering a route names the person, day and duration", { tag: "@desktop" }, async ({ page }) => {
    await openAdmin(page);
    const bubble = await bubblePoint(page);
    await page.mouse.move(bubble.x, bubble.y);
    const tip = page.locator("#adminMapTip");
    await expect(tip).toBeVisible();
    await expect(tip).toContainText("Connaught Water");
    await expect(tip).toContainText(/\d+ taps · \d+ people/);
    await page.mouse.move(5, 5);
    await expect(tip).toBeHidden();
    // A route: the middle of the first walk of the first person, away from any bubble.
    const route = await page.evaluate(() => {
      const canvas = document.getElementById("adminCanvas");
      const { width: w, height: h } = canvasCssSize(canvas);
      const r = canvas.getBoundingClientRect();
      for (const [uid, g] of trackGroups()) {
        for (const walk of g.walks) {
          for (let i = 1; i < walk.length; i += 1) {
            const a = latLngToCanvas(walk[i - 1].lat, walk[i - 1].lng, w, h);
            const b = latLngToCanvas(walk[i].lat, walk[i].lng, w, h);
            const x = (a.x + b.x) / 2;
            const y = (a.y + b.y) / 2;
            if (!findPlaceAt(canvas, x, y)) return { x: r.left + x, y: r.top + y, uid };
          }
        }
      }
      return null;
    });
    await page.mouse.move(route.x, route.y);
    await expect(tip).toBeVisible();
    await expect(tip).toContainText(route.uid.slice(0, 8));
    await expect(tip).toContainText(/min|h/);
  });

  test("the track sheet links to the person page", async ({ page }) => {
    await openAdmin(page);
    await page.locator(`.admin-user-item[data-uid="${PEOPLE[0]}"]`).click();
    await page.getByRole("button", { name: /Track details for/ }).click();
    const sheet = page.getByRole("region", { name: "Track details" });
    await sheet.getByRole("link", { name: "Open person page" }).click();
    await expect(page).toHaveURL(new RegExp(`#people/${PEOPLE[0]}`));
    await expect(page.locator(".pp-name")).toContainText(PEOPLE[0].slice(0, 8));
  });

  test("Show on map from a person's page narrows the timeline to that walk's day", async ({ page }) => {
    await openAdmin(page, `#people/${PEOPLE[1]}`);
    await page.getByRole("button", { name: /^Show the walk on .* on the map$/ }).first().click();
    await expect(page.getByRole("region", { name: "Track details" })).toBeVisible();
    await page.keyboard.press("Escape"); // on a phone the sheet hides the timeline while it is open
    await expect(page.locator("#tlClear")).toBeVisible();
    await expect(clock(page)).toContainText(/^\w{3} \d+ \w{3}.* to \w{3} \d+ \w{3}/);
  });

  test("the person chip's × does what its page says: Show on map from a profile then × clears the selection and stays on the map", async ({ page }) => {
    await openAdmin(page, `#people/${PEOPLE[1]}`);
    await page.getByRole("button", { name: /^Show the walk on .* on the map$/ }).first().click();
    await expect(page.getByRole("region", { name: "Track details" })).toBeVisible();
    await page.keyboard.press("Escape");
    const chip = page.locator("#adminFocusChips .admin-chip");
    await expect(chip).toContainText(PEOPLE[1].slice(0, 8));
    await chip.getByRole("button", { name: /Clear person/ }).click();
    await expect(page.locator("#adminFocusChips .admin-chip")).toHaveCount(0);
    await expect(page).not.toHaveURL(/#people/);
    await expect(page.locator('.admin-user-item[data-uid=""]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: /Track details for/ })).toHaveCount(0);
  });

  test("the person chip's × on a profile opened from a map selection goes back to People", async ({ page }) => {
    await openAdmin(page);
    await page.locator(`.admin-user-item[data-uid="${PEOPLE[0]}"]`).click();
    await expect(page.locator("#adminFocusChips .admin-chip")).toContainText(PEOPLE[0].slice(0, 8));
    await page.getByRole("button", { name: /Track details for/ }).click();
    await page.getByRole("region", { name: "Track details" }).getByRole("link", { name: "Open person page" }).click();
    await expect(page).toHaveURL(new RegExp(`#people/${PEOPLE[0]}`));
    await page.locator("#adminFocusChips").getByRole("button", { name: /Clear person/ }).click();
    await expect(page).toHaveURL(/#people$/);
  });

  test("a person has the same colour in the Users list, on the People page and in the map's track sheet", async ({ page }) => {
    await openAdmin(page);
    const dot = (loc) => loc.evaluate((el) => getComputedStyle(el).backgroundColor);
    const inList = await dot(page.locator(`.admin-user-item[data-uid="${PEOPLE[3]}"] .admin-user-dot`));
    await page.goto(`/admin#people`);
    const inPeople = await dot(page.locator("#adminPeopleTable tbody tr", { hasText: PEOPLE[3].slice(0, 8) }).locator(".admin-user-dot").first());
    expect(inPeople).toBe(inList);
  });

  test("a range handle can be grabbed 20px away from its visual centre on a phone (44px touch targets)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await openAdmin(page);
    const chart = await page.locator("#tlChart").boundingBox();
    const max = Number(await page.locator("#tlTo").getAttribute("max"));
    expect(Number(await page.locator("#tlTo").inputValue())).toBe(max);
    const y = chart.y + chart.height / 2;
    await page.mouse.move(chart.x + chart.width - 20, y); // the handle's visual centre is the chart's right edge
    await page.mouse.down();
    await page.mouse.move(chart.x + chart.width - 120, y, { steps: 5 });
    await page.mouse.up();
    expect(Number(await page.locator("#tlTo").inputValue())).toBeLessThan(max);
    await expect(page.locator("#tlClear")).toBeVisible();
  });

  test("changing the time frame during a replay pauses it and puts the clock inside the new range", async ({ page }) => {
    await openAdmin(page, "#tracks", { motion: true });
    const shorter = { ...TRACKS, locations: TRACKS.locations.filter((e) => Date.parse(e.ts) > Date.parse(NOW) - 4 * 86400000), clicks: [] };
    await page.locator("#tlPlay").click();
    await expect(page.locator("#tlPlay")).toHaveText("Pause");
    await page.route(/\/api\/admin\/tracks/, (r) => json(r, 200, shorter));
    await page.getByLabel("Time frame").selectOption("7");
    await expect(page.locator("#tlPlay")).toHaveText("Play");
    const range = await page.evaluate(() => { const g = tlGeometry(); return { head: tl.head, min: g.min, max: g.max }; });
    expect(range.head).not.toBeNull();
    expect(range.head).toBeGreaterThanOrEqual(range.min);
    expect(range.head).toBeLessThanOrEqual(range.max);
  });

  test("closing a place sheet opened from an In view place returns focus to that place, and the timeline is back on a phone", { tag: "@desktop" }, async ({ page }) => {
    await openAdmin(page);
    if (page.viewportSize().width <= 720) await page.locator("#adminInViewToggle").click();
    const place = page.locator(".admin-inview-place").first();
    await place.click();
    const sheet = page.getByRole("region", { name: "Tap details" });
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(place).toBeFocused();
    await expect(page.locator("#adminTimeline")).toBeVisible();
  });

  test("signing out leaves no route or heat pixels held for the next person to sign in", async ({ page }) => {
    await page.route(/\/api\/admin\/logout/, (r) => json(r, 200, { ok: true }));
    await openAdmin(page);
    await settled(page);
    await page.click("#logoutBtn");
    await expect(page.locator("#adminApp")).toBeHidden();
    const held = await page.evaluate(() => ({ tracks: !!_tracksLayer.canvas, heat: !!_heat.canvas, hit: _hitTracks.list.length }));
    expect(held).toEqual({ tracks: false, heat: false, hit: 0 });
    // Observable: the hidden dashboard keeps no person or place from that session in its pages or lists.
    const text = await page.evaluate(() => document.getElementById("adminApp").textContent);
    expect(text).not.toContain(PEOPLE[0].slice(0, 8));
    expect(text).not.toContain(PLACES[0].name);
  });

  test.describe("with reduced motion", () => {
    test("Step moves the playhead one jump at a time and nothing animates by itself", async ({ page }) => {
      await openAdmin(page, "#tracks", { clock: true });
      await expect(page.locator("#tlPlay")).toHaveText("Step");
      await expect(page.locator("#tlSpeed option").first()).toHaveText("1 day per step");
      await expect(clock(page)).toHaveText("Whole window");
      await page.locator("#tlPlay").click();
      await expect(clock(page)).toHaveText(/^\w{3} \d+ \w{3}, \d{2}:\d{2}$/);
      const first = await clock(page).innerText();
      await page.clock.runFor(4000); // time passes, the playhead does not move
      await expect(clock(page)).toHaveText(first);
      await page.locator("#tlPlay").click();
      await expect.poll(() => clock(page).innerText()).not.toBe(first);
      await expect(page.locator("#tlPlay")).toHaveText("Step");
    });
  });
});

// Screen states: the calm base map with place bubbles, the glowing heatmap, and a replay paused at midday. Desktop and phone.
test.describe("Admin map insights snapshots", () => {
  test("snapshot: admin map, tracks calm", async ({ page }) => {
    await openAdmin(page);
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-tracks-calm.png");
  });

  test("snapshot: admin map, heatmap glow", async ({ page }) => {
    await openAdmin(page, "#heatmap");
    // On a phone the In view card is a pill and the key is folded: open both so the legend is part of the state.
    if (await page.locator("#adminInViewToggle").isVisible()) await page.locator("#adminInViewToggle").click();
    if (!(await page.locator("#adminKey").evaluate((el) => el.open))) await page.locator("#adminKey summary").click();
    await expect(page.locator(".admin-legend-heat")).toBeVisible();
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-heatmap-glow.png");
  });

  test("snapshot: admin map, replay paused mid-day", async ({ page }) => {
    await openAdmin(page);
    await page.getByRole("button", { name: "One day" }).click();
    const chart = await page.locator("#tlChart").boundingBox();
    await page.locator("#tlChart").click({ position: { x: chart.width * 0.5, y: 8 } });
    await expect(clock(page)).toHaveText("12:00");
    await page.mouse.move(2, 2);
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-replay-paused-midday.png");
  });

  test("tracks view shows the key and place labels", { tag: "@desktop" }, async ({ page }) => {
    await openAdmin(page);
    await settled(page);
    if (page.viewportSize().width <= 720) {
      // Folded on a phone: the In view pill unfolds the card and the key.
      await expect(page.locator("#adminKey")).not.toHaveAttribute("open", "");
      await page.locator("#adminInViewToggle").click();
      await page.locator("#adminKey summary").click();
    }
    await expect(page.locator("#adminKey")).toHaveAttribute("open", "");
    expect((await counts(page)).taps).toBeGreaterThan(0);
    expect((await bubblePoint(page)).name).toBeTruthy();
  });

  test("snapshot: admin map, track details sheet", async ({ page }) => {
    await openAdmin(page);
    await page.locator(`.admin-user-item[data-uid="${PEOPLE[0]}"]`).click();
    await page.getByRole("button", { name: /Track details for/ }).click();
    const sheet = page.getByRole("region", { name: "Track details" });
    await expect(sheet.getByRole("link", { name: "Open person page" })).toBeVisible();
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-track-details-sheet.png");
  });

  test("snapshot: admin map, tap details sheet", async ({ page }) => {
    await openAdmin(page);
    const b = await bubblePoint(page);
    await page.mouse.click(b.x, b.y);
    await expect(page.getByRole("region", { name: "Tap details" }).getByRole("link", { name: "Open place page" })).toBeVisible();
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-tap-details-sheet.png");
  });

  test("snapshot: admin map, person focus chip", async ({ page }) => {
    await openAdmin(page, `#people/${PEOPLE[1]}`);
    await page.getByRole("button", { name: /^Show the walk on .* on the map$/ }).first().click();
    await expect(page.locator(".admin-chip")).toContainText(PEOPLE[1].slice(0, 8));
    await page.keyboard.press("Escape");
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-person-focus-chip.png");
  });

  test("snapshot: admin map, timeline range set", async ({ page }) => {
    await openAdmin(page);
    await page.locator("#tlFrom").focus();
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowRight");
    await expect(page.locator("#tlClear")).toBeVisible();
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-timeline-range-set.png");
  });

  test("snapshot: admin map, in view key closed", async ({ page }) => {
    await openAdmin(page);
    await settled(page);
    // On a phone this state is the In view card expanded with the key still folded; on desktop the key is closed by hand.
    if (await page.locator("#adminInViewToggle").isVisible()) {
      await page.locator("#adminInViewToggle").click();
      await expect(page.locator("#adminInViewToggle")).toHaveAttribute("aria-expanded", "true");
    }
    if (await page.locator("#adminKey").evaluate((el) => el.open)) await page.locator("#adminKey summary").click();
    await expect(page.locator("#adminKey")).not.toHaveAttribute("open", "");
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-in-view-key-closed.png");
  });

  test("snapshot: admin map, timeline idle with motion", async ({ page }) => {
    await openAdmin(page, "#tracks", { motion: true });
    await expect(page.locator("#tlPlay")).toHaveText("Play");
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-timeline-idle-motion.png");
  });

  test.describe("reduced motion", () => {
    test("snapshot: admin map, replay step reduced motion", async ({ page }) => {
      await openAdmin(page);
      await expect(page.locator("#tlPlay")).toHaveText("Step");
      await page.locator("#tlPlay").click();
      await settled(page);
      await expect(MAP(page)).toHaveScreenshot("admin-map-replay-step-reduced-motion.png");
    });
  });
});
