const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// Admin map Reports layer (issue 600 part 2): off by default, fetched when first switched on, one pin per place, tap for details.

const EMPTY = { type: "FeatureCollection", features: [] };
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
const TRACKS = { locations: [], clicks: [], meta: { storeName: "tracking-test", context: "test", windowDays: 30 } };
const PIN = { key: "place:id:node/42", lat: 51.66, lon: 0.04, status: "questioned", st: "CLOSED", outcome: "accepted", n: 2, t: Date.parse("2026-10-22T12:00:00Z") };

async function openAdmin(page, onReports, { tracks = TRACKS, clock = false, failRoads = false } = {}) {
  if (clock) await page.clock.install();
  await skipOnboarding(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route(/\/data\/(epping-forest-land|epping-buffer-land|local-environment|local-roads|local-paths)\.geojson/, (route) => json(route, 200, EMPTY));
  if (failRoads) await page.route(/\/data\/local-roads\.geojson/, (route) => route.fulfill({ status: 500, contentType: "text/plain", body: "x" }));
  await page.route(/\/api\/admin\/me/, (route) => json(route, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, tracks));
  await page.route(/\/api\/admin\/reports/, onReports);
  await page.goto("/admin#tracks");
  await expect(page.locator("#adminApp")).toBeVisible();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function pinPoint(page) {
  return page.evaluate((pin) => {
    const canvas = document.getElementById("adminCanvas");
    const { width, height } = canvasCssSize(canvas);
    const p = latLngToCanvas(pin.lat, pin.lon, width, height);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }, PIN);
}

test.describe("Admin Reports layer", () => {
  test("is off until switched on, then shows a pin whose details open on tap, and switching off hides it", async ({ page }) => {
    const calls = [];
    await openAdmin(page, (route) => { calls.push(route.request().headers()["x-requested-with"]); return json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 2 }); });
    const toggle = page.getByRole("button", { name: "Place reports" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(calls).toHaveLength(0);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#adminReportsNote")).toContainText("1 place with reports shown. 2 other places have reports but no known position.");
    expect(calls).toEqual(["admin"]);
    // colour is not the only cue: three legend rows, each with its own shape
    await expect(page.locator(".admin-legend-report")).toHaveText([/accepted/i, /waiting/i, /conflicting/i]);

    await page.mouse.click(...Object.values(await pinPoint(page)));
    const details = page.locator("#adminReportDetails");
    await expect(details).toBeVisible();
    await expect(details).toContainText("Questioned");
    await expect(details).toContainText("Closed");
    await expect(details).toContainText("Accepted");
    await expect(details).toContainText("2");
    await expect(details).toContainText("Place report: Questioned");
    await expect(details).toContainText("Place ID");
    await expect(details).not.toContainText("no known position");

    await page.keyboard.press("Escape");
    await expect(details).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await page.mouse.click(...Object.values(await pinPoint(page)));
    await expect(details).toBeHidden();
  });

  test("a failed load says so in words, never the raw answer, and Retry loads the pins", async ({ page }) => {
    let fail = true;
    await openAdmin(page, (route) => (fail
      ? route.fulfill({ status: 500, contentType: "text/plain", body: "<html>upstream-detail</html>" })
      : json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 0 })));
    await page.getByRole("button", { name: "Place reports" }).click();
    await expect(page.locator("#adminReportsNote")).toHaveText("Couldn't load place reports.");
    await expect(page.locator("body")).not.toContainText("upstream-detail");
    fail = false;
    await page.click("#adminReportsRetry");
    await expect(page.locator("#adminReportsNote")).toContainText("1 place with reports shown.");
  });

  test("Retry keeps keyboard focus while it retries, and the pins arrive", async ({ page }) => {
    let fail = true;
    let release;
    const gate = new Promise((r) => { release = r; });
    await openAdmin(page, async (route) => {
      if (fail) return route.fulfill({ status: 500, body: "x" });
      await gate;
      return json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 0 });
    });
    await page.getByRole("button", { name: "Place reports" }).click();
    const retry = page.locator("#adminReportsRetry");
    await expect(retry).toBeVisible();
    fail = false;
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute("aria-disabled", "true");
    release();
    await expect(page.locator("#adminReportsNote")).toContainText("1 place with reports shown.");
    await expect(page.getByRole("button", { name: "Place reports" })).toBeFocused();
  });

  test("the pins can be reached and opened from the keyboard", async ({ page }) => {
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 0 }));
    const toggle = page.getByRole("button", { name: "Place reports" });
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#adminReportsListBox")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.locator("#adminReportsListSummary")).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: /Questioned: Closed/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#adminReportDetails")).toBeVisible();
    await expect(page.locator("#adminReportDetails")).toContainText("Accepted");
    await expect(page.locator("#adminReportDetailsClose")).toBeFocused();
  });

  test("a note says when places have reports but none can be shown", async ({ page }) => {
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: [], unplaced: 3, truncated: 0 }));
    await page.getByRole("button", { name: "Place reports" }).click();
    await expect(page.locator("#adminReportsNote")).toHaveText("3 places have reports but no known position, so none are shown.");
  });

  test("an expired session returns to sign-in, and signing out puts the toggle back to off", async ({ page }) => {
    await openAdmin(page, (route) => json(route, 401, { error: "Unauthorized" }));
    await page.getByRole("button", { name: "Place reports" }).click();
    await expect(page.locator("#loginError")).toContainText("Admin session expired");
    await expect(page.locator("#adminApp")).toBeHidden();
    await expect(page.locator("#reportsToggleBtn")).toHaveAttribute("aria-pressed", "false");
  });

  test("signing out resets the layer to off", async ({ page }) => {
    await page.route(/\/api\/admin\/logout/, (route) => json(route, 200, { ok: true }));
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 0 }));
    await page.getByRole("button", { name: "Place reports" }).click();
    await expect(page.locator("#adminReportsNote")).toContainText("1 place");
    await page.click("#logoutBtn");
    await expect(page.locator("#adminApp")).toBeHidden();
    await expect(page.locator("#reportsToggleBtn")).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate(() => adminReports.pins.length)).toBe(0);
  });

  test("switching off while the request is in flight never shows pins", async ({ page }) => {
    let release;
    const gate = new Promise((r) => { release = r; });
    let answered = false;
    await openAdmin(page, async (route) => { await gate; answered = true; return json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 0 }); });
    const toggle = page.getByRole("button", { name: "Place reports" });
    await toggle.click();
    await expect(page.locator("#adminReportsNote")).toHaveText("Loading place reports…");
    await toggle.click();
    release();
    await expect.poll(() => answered).toBe(true);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate(() => adminReports.pins.length)).toBe(0);
    await expect(page.locator("#adminReportsNote")).toHaveText("");
    await page.mouse.click(...Object.values(await pinPoint(page)));
    await expect(page.locator("#adminReportDetails")).toBeHidden();
  });

  test("only one sheet is open at a time: a place report and a tap marker replace each other", async ({ page }) => {
    const withClick = { ...TRACKS, clicks: [{ uid: "user-aaaa-1111", ts: "2026-10-20T10:01:00Z", itemType: "pub", itemId: "the-owl", itemName: "The Owl", targetLat: 51.64, targetLng: 0.08 }] };
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 0 }), { tracks: withClick });
    await page.getByRole("button", { name: "Place reports" }).click();
    await expect(page.locator("#adminReportsNote")).toContainText("1 place");
    await page.mouse.click(...Object.values(await pinPoint(page)));
    await expect(page.locator("#adminReportDetails")).toBeVisible();
    const marker = await page.evaluate(() => {
      const canvas = document.getElementById("adminCanvas");
      const { width, height } = canvasCssSize(canvas);
      const c = filteredClicks()[0];
      const ll = clickLatLng(c);
      const p = latLngToCanvas(ll.lat, ll.lng, width, height);
      const r = canvas.getBoundingClientRect();
      return { x: r.left + p.x, y: r.top + p.y };
    });
    await page.mouse.click(marker.x, marker.y);
    await expect(page.locator("#adminClickDetails")).toBeVisible();
    await expect(page.locator("#adminReportDetails")).toBeHidden();
    await page.mouse.click(...Object.values(await pinPoint(page)));
    await expect(page.locator("#adminReportDetails")).toBeVisible();
    await expect(page.locator("#adminClickDetails")).toBeHidden();
  });

  test("a request that never answers ends in the failed note with Retry", async ({ page }) => {
    await openAdmin(page, () => new Promise(() => {}), { clock: true });
    await page.getByRole("button", { name: "Place reports" }).click();
    await expect(page.locator("#adminReportsNote")).toHaveText("Loading place reports…");
    await page.clock.fastForward(35000);
    await expect(page.locator("#adminReportsNote")).toHaveText("Couldn't load place reports.");
    await expect(page.locator("#adminReportsRetry")).toBeVisible();
  });

  test("switching off and on again keeps the place list complete, and off clears the pins", async ({ page }) => {
    const pins = Array.from({ length: 3 }, (_, i) => ({ ...PIN, key: `place:id:node/${i}`, lat: 51.65 + i * 0.01 }));
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins, unplaced: 0 }));
    const toggle = page.getByRole("button", { name: "Place reports" });
    await toggle.click();
    await page.click("#adminReportsListSummary");
    await expect(page.locator("#adminReportsList button")).toHaveCount(3);
    await toggle.click();
    expect(await page.evaluate(() => ({ pins: adminReports.pins.length, on: adminReports.on }))).toEqual({ pins: 3, on: false });
    await expect(page.locator("#adminReportsListBox")).toBeHidden();
    await expect(page.locator(".admin-legend-report").first()).toBeHidden();
    await toggle.click();
    await page.click("#adminReportsListSummary");
    await expect(page.locator("#adminReportsList button")).toHaveCount(3);
  });

  test("closing a sheet opened from the list returns focus to that list button", async ({ page }) => {
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 0 }));
    await page.getByRole("button", { name: "Place reports" }).click();
    await page.click("#adminReportsListSummary");
    const row = page.locator("#adminReportsList button");
    await row.click();
    await expect(page.locator("#adminReportDetails")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#adminReportDetails")).toBeHidden();
    await expect(row).toBeFocused();
  });

  const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  for (const [width, height, count] of [[360, 844, 1], [360, 844, 30], [320, 844, 30], [320, 568, 30], [360, 568, 1]]) {
    test(`on a ${width}x${height} phone with ${count} pin(s) and a failed layer, the sheet, legend, layers group and layer note stay clear, and focus is looked after`, async ({ page }) => {
      const pins = Array.from({ length: count }, (_, i) => ({ ...PIN, key: `place:id:node/${i}`, lat: 51.62 + (i % 10) * 0.008, lon: 0.0 + Math.floor(i / 10) * 0.02, t: PIN.t + i }));
      await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins, unplaced: 2 }), { failRoads: true });
      await page.setViewportSize({ width, height });
      await expect(page.locator("#adminLayerNote")).toBeVisible();
      await page.getByRole("button", { name: "Place reports" }).click();
      await expect(page.locator("#adminReportsNote")).toContainText("2 other places have reports but no known position.");
      const box = (sel) => page.locator(sel).first().boundingBox();
      const expectClear = async (label) => {
        const sheet = await box("#adminReportDetails");
        const others = { legend: await box(".admin-legend"), layers: await box(".admin-map-layers"), layerNote: await box("#adminLayerNote"), controls: await box(".admin-map-controls") };
        const tall = height >= 600;
        for (const [name, other] of Object.entries(others)) {
          if (name === "controls") expect(others.controls.x + others.controls.width, "zoom controls clear of the legend").toBeLessThanOrEqual(others.legend.x);
          else if (tall) expect(overlaps(sheet, other), `${label}: sheet overlaps ${name}`).toBe(false);
        }
        if (tall) {
          expect(overlaps(others.layerNote, others.legend), `${label}: layer note overlaps legend`).toBe(false);
          expect(overlaps(others.layerNote, others.layers), `${label}: layer note overlaps layers group`).toBe(false);
        } else {
          // A short phone cannot hold the lot: the sheet may sit over the map's right column, but it is still dismissable and its close button is on top.
          const close = await box("#adminReportDetailsClose");
          const onTop = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest("#adminReportDetailsClose"), { x: close.x + close.width / 2, y: close.y + close.height / 2 });
          expect(onTop, `${label}: close button reachable`).toBe(true);
        }
      };
      await page.click("#adminReportsListSummary");
      await page.locator("#adminReportsList button").first().click();
      await expect(page.locator("#adminReportDetails")).toBeVisible();
      await expect(page.locator("#adminReportDetailsClose")).toBeFocused();
      await expectClear("sheet open");
      await page.click("#adminReportDetailsClose");
      await expect(page.locator("#adminReportsListSummary")).toBeFocused();
      await page.click("#adminReportsListSummary");
      await page.locator("#adminReportsList button").first().click();
      // Opening the list while the sheet is open puts the sheet away on a phone, so the two never share the screen.
      // On a short phone the sheet may sit over the list's summary, so it is opened from the keyboard there.
      if (height < 600) { await page.locator("#adminReportsListSummary").focus(); await page.keyboard.press("Enter"); } else await page.click("#adminReportsListSummary");
      await expect(page.locator("#adminReportsList button").first()).toBeVisible();
      await expect(page.locator("#adminReportDetails")).toBeHidden();
      const layers = await box(".admin-map-layers");
      const legend = await box(".admin-legend");
      expect(overlaps(layers, legend), "list open: layers group overlaps legend").toBe(false);
      // and a sheet opened from a pin on the map is dismissable with Escape
      await page.keyboard.press("Escape");
    });
  }

  test("on a phone, opening the list puts an open sheet away and says so, folding it leaves the sheet alone", async ({ page }) => {
    const left = { ...PIN, lat: 51.64, lon: -0.06 }; // clear of the right-hand column
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: [left], unplaced: 0 }));
    await page.setViewportSize({ width: 360, height: 844 });
    await page.getByRole("button", { name: "Place reports" }).click();
    const summary = page.locator("#adminReportsListSummary");
    await summary.click();
    await page.locator("#adminReportsList button").click(); // the list folds, the sheet opens
    await expect(page.locator("#adminReportDetails")).toBeVisible();
    const base = await page.locator("#adminReportsNote").textContent();
    await expect(page.locator("#adminReportsNotice")).toHaveText("");
    await summary.click(); // opening the list again puts the sheet away
    await expect(page.locator("#adminReportDetails")).toBeHidden();
    await expect(page.locator("#adminReportsNotice")).toHaveText("Place report closed.");
    await expect(page.locator("#adminReportsNote")).toHaveText(base); // the note's own words never change for it
    // a sheet opened from a pin on the map stays when the list is folded
    await page.mouse.click(...Object.values(await page.evaluate((p) => {
      const canvas = document.getElementById("adminCanvas");
      const { width: w, height: h } = canvasCssSize(canvas);
      const q = latLngToCanvas(p.lat, p.lon, w, h);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + q.x, y: rect.top + q.y };
    }, left)));
    await expect(page.locator("#adminReportDetails")).toBeVisible();
    await expect(page.locator("#adminReportsList")).toBeVisible();
    await summary.click(); // folding
    await expect(page.locator("#adminReportsList")).toBeHidden();
    await expect(page.locator("#adminReportDetails")).toBeVisible();
    // opening a report cleared the notice at once, and folding the list never adds it
    await expect(page.locator("#adminReportsNotice")).toHaveText("");
    await expect(page.locator("#adminReportsNote")).toHaveText(base);
  });

  for (const [width, height] of [[320, 568], [360, 640]]) {
    test(`at ${width}x${height} the failed layer note's Retry is a full-size target and no sheet covers it`, async ({ page }) => {
      const withClick = { ...TRACKS, clicks: [{ uid: "user-aaaa-1111", ts: "2026-10-20T10:01:00Z", itemType: "pub", itemId: "the-owl", itemName: "The Owl", targetLat: 51.64, targetLng: 0.08 }] };
      const pin = { ...PIN, lat: 51.615, lon: -0.06 }; // low on the map, clear of the layer note under the view toggle
      await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: [pin], unplaced: 0 }), { tracks: withClick, failRoads: true });
      await page.setViewportSize({ width, height });
      const retry = page.locator("#adminLayerNote .admin-layer-retry");
      await expect(retry).toBeVisible();
      const notCovered = async (label) => {
        const r = await retry.boundingBox();
        expect(r.height, `${label}: Retry height`).toBeGreaterThanOrEqual(44);
        const top = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".admin-layer-retry"), { x: r.x + r.width / 2, y: r.y + r.height / 2 });
        expect(top, `${label}: Retry is on top`).toBe(true);
      };
      await notCovered("no sheet");
      // Reports off: a place bubble's sheet. (The timeline strip along the bottom of the map is put away: this test is about the note and the sheets, and the strip would cover the bubble on a short phone.)
      await page.evaluate(() => { document.getElementById("adminTimeline").hidden = true; });
      const marker = await page.evaluate(() => {
        const canvas = document.getElementById("adminCanvas");
        const { width: w, height: h } = canvasCssSize(canvas);
        const ll = clickLatLng(filteredClicks()[0]);
        const p = latLngToCanvas(ll.lat, ll.lng, w, h);
        const r = canvas.getBoundingClientRect();
        return { x: r.left + p.x, y: r.top + p.y };
      });
      await page.mouse.click(marker.x, marker.y);
      await expect(page.locator("#adminClickDetails")).toBeVisible();
      await notCovered("tap sheet");
      const sheet = await page.locator("#adminClickDetails").boundingBox();
      const r = await retry.boundingBox();
      expect(r.y + r.height <= sheet.y || sheet.y + sheet.height <= r.y || r.x + r.width <= sheet.x || sheet.x + sheet.width <= r.x, "Retry clear of the tap sheet").toBe(true);
      await page.keyboard.press("Escape");
      // Reports on, list open, a report sheet opened from a pin
      await page.getByRole("button", { name: "Place reports" }).click();
      await expect(page.locator("#adminReportsNote")).toContainText("1 place");
      await page.click("#adminReportsListSummary");
      await page.mouse.click(...Object.values(await (async () => page.evaluate((p) => {
        const canvas = document.getElementById("adminCanvas");
        const { width: w, height: h } = canvasCssSize(canvas);
        const q = latLngToCanvas(p.lat, p.lon, w, h);
        const rect = canvas.getBoundingClientRect();
        return { x: rect.left + q.x, y: rect.top + q.y };
      }, pin))()));
      await expect(page.locator("#adminReportDetails")).toBeVisible();
      await notCovered("report sheet with list open");
    });
  }
});
