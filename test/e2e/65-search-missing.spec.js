// @ts-check
// BDD: a searcher who cannot find what they want can say it is missing, from the Search screen itself.
const { test, expect } = require("@playwright/test");
const { setup, useSourcePlaces, skipOnboarding, mockCowApi, settleMapIconsAndDraw, waitForUiToSettle, FIXTURE_TREE } = require("./helpers");

const HERE = { latitude: 51.66512345678, longitude: 0.04512345678, accuracy: 10 };
const QUERY = "oak cafe zzqx";
const OVERLAY_ENTRIES = "**/api/community/overlay";
const emptyOverlay = (page) => page.route(OVERLAY_ENTRIES, (route) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
const toggle = (page) => page.locator("#mapSearchMissing").getByRole("button", { name: "Something missing from here?" });

async function captureReports(page) {
  /** @type {any[]} */
  const sent = [];
  await page.route("**/.netlify/functions/report-missing-data", async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  return sent;
}

async function searchForNothing(page) {
  await emptyOverlay(page);
  await setup(page, "/nearby/search");
  await page.fill("#mapSearchInput", QUERY);
  await expect(page.locator("#mapSearchResults")).toContainText("Nothing on the map matches");
  await expect(toggle(page)).toBeVisible();
}

async function pickPlace(page) {
  await page.getByRole("radio", { name: "Place" }).check();
  await page.getByLabel("Type of place").selectOption("Pub");
}
const send = (page) => page.getByRole("button", { name: "Send report" }).click();
const panelStatus = (page) => page.locator(".nearby-missing .report-status");

test.describe("Search: something missing from here, without a location", () => {
  test("a searcher reports a missing place with no location permission", async ({ page }) => {
    const sent = await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await expect(page.getByRole("dialog", { name: "Report missing" })).toBeVisible();
    await expect(page.getByLabel("Name")).toHaveValue(QUERY);
    await expect(page.locator(".nearby-missing .report-textarea")).toHaveValue("");
    await expect(page.getByRole("radio", { name: "Place" })).toBeChecked();
    await expect(page.locator(".nearby-missing-tree")).toBeHidden();
    await expect(page.getByRole("radio", { name: "Place" })).toBeFocused();
    await pickPlace(page);
    await expect(page.getByRole("checkbox", { name: "I'm at this place now" })).not.toBeChecked();
    await expect(page.locator(".nearby-missing-where")).toHaveText("Tell us where it is in the details. We won't send your position.");
    await expect(page.locator(".nearby-missing-details-hint")).toHaveText("(needed)");
    await expect(page.locator(".nearby-missing")).toContainText("We'll send what you searched for with the report.");
    await page.locator(".nearby-missing .report-textarea").fill("Behind the church");
    await send(page);
    await expect(panelStatus(page)).toContainText(/review/i);
    expect(sent).toHaveLength(1);
    expect(sent[0].reportType).toBe("missing-from-nearby");
    expect(sent[0].location).toBeUndefined();
    expect(sent[0].locationContext).toEqual({ type: "search", name: QUERY });
    expect(sent[0].details).toBe(`Place missing, searched for “${QUERY}”.\n\nName: ${QUERY} (Pub)\n\nBehind the church`);
  });

  test("Something else is accepted on the query alone", async ({ page }) => {
    const sent = await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await send(page);
    await expect(panelStatus(page)).toContainText(/review/i);
    expect(sent).toHaveLength(1);
    expect(sent[0].details).toBe(`Something else missing, searched for “${QUERY}”.`);
  });

  test("the control stays one element while typing, so it is not announced again or loses focus", async ({ page }) => {
    await setup(page, "/nearby/search");
    await page.fill("#mapSearchInput", QUERY);
    await expect(toggle(page)).toBeVisible();
    await toggle(page).focus();
    await page.evaluate(() => {
      // @ts-ignore
      window.__missingBtn = document.querySelector("#mapSearchMissing [data-action='nearby-missing']");
      state.searchQuery = "another zzqx query";
      renderSearchResults();
    });
    await expect(page.locator("#mapSearchResults")).toContainText("another zzqx query");
    await expect(toggle(page)).toBeFocused();
    expect(await page.evaluate(() => window.__missingBtn === document.querySelector("#mapSearchMissing [data-action='nearby-missing']"))).toBe(true);
    await expect(page.locator("#mapSearchResults").getByRole("button", { name: "Something missing from here?" })).toHaveCount(0);
    await page.fill("#mapSearchInput", "a");
    await expect(page.locator("#mapSearchResults")).toContainText("Keep typing");
    await expect(toggle(page)).toHaveCount(0);
  });

  test("a Tree report from Search still refuses without a location", async ({ page }) => {
    const sent = await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Tree" }).check();
    await expect(page.locator(".nearby-missing-location")).toHaveText("Trees need you to be standing at the tree. Choose Place if you're not there.");
    await page.getByLabel("Tag number").fill("11383");
    await send(page);
    await expect(panelStatus(page)).toContainText("We need a close, accurate location to send this.");
    await expect(panelStatus(page)).toContainText("Trees need you to be standing at the tree. Choose Place if you're not there.");
    expect(sent).toHaveLength(0);
  });

  test("Close returns focus to the Search control, and typing meanwhile keeps the pre-filled text", async ({ page }) => {
    await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await expect(page.getByLabel("Name")).toHaveValue(QUERY);
    await page.evaluate(() => {
      state.searchQuery = "something else entirely";
      renderSearchResults();
    });
    await expect(page.getByLabel("Name")).toHaveValue(QUERY);
    await page.getByRole("dialog", { name: "Report missing" }).getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(toggle(page)).toBeFocused();
  });
});

test.describe("Search: something missing from here, with a location", () => {
  test.use({ geolocation: HERE, permissions: ["geolocation"] });

  test("a place searched for is filed as a new place where the searcher stands", async ({ page }) => {
    const sent = await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await page.getByRole("checkbox", { name: "I'm at this place now" }).check();
    await expect(page.locator(".nearby-missing-location")).toContainText("We'll mark the place where you're standing, accurate to about 10m.");
    await expect(page.locator(".nearby-missing-search-note")).toBeHidden();
    await page.getByLabel("Type of place").selectOption("Pub");
    await send(page);
    await expect(panelStatus(page)).toContainText("sent for review");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].placeCheck).toMatchObject({ status: "NEW_PLACE", name: QUERY });
    expect(sent[0].location.latitude).toBeCloseTo(51.665123, 5);
    expect(sent[0].location.longitude).toBeCloseTo(0.045123, 5);
  });

  test("Something else from Search attaches the location when there is a good fix", async ({ page }) => {
    const sent = await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await expect(page.locator(".nearby-missing .report-textarea")).toHaveValue(QUERY);
    await expect(page.locator(".nearby-missing-location")).toContainText("We'll include where you are now, accurate to about 10m.");
    await send(page);
    await expect(panelStatus(page)).toContainText(/review/i);
    expect(sent).toHaveLength(1);
    expect(sent[0].location.latitude).toBeCloseTo(51.665123, 5);
    expect(sent[0].locationContext.type).toBe("search");
  });
});

// Baselines are written by CI, never by hand. The report endpoint is mocked and the fix is fixed.
const NOW = new Date("2026-06-13T11:00:00Z");
async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

test.describe("Search missing snapshots", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await emptyOverlay(page);
    await captureReports(page);
  });

  test("snapshot: search results with matches, something missing", async ({ page }) => {
    // Also covers the populated Search capture formerly in 38-screen-snapshots:
    // retain its source-place boot fallback and assert the richer view in both projects.
    await useSourcePlaces(page);
    await setup(page, "/nearby/search");
    const input = page.locator("#mapSearchInput");
    const result = page.locator("#mapSearchResults .nearest-item").first();
    await expect(input).toBeVisible();
    // A tree tag: the register is stable, so the result list does not churn with the weekly ledger.
    await input.fill(FIXTURE_TREE.tagNumber);
    await expect(result).toContainText(FIXTURE_TREE.commonName);
    await expect(page.locator("#mapSearchResults")).not.toContainText("Still loading");
    await input.blur();
    // A centred footer scroll clips the field on the phone. Move only as far as
    // needed: the field, the full result and the report action all fit together.
    await toggle(page).evaluate(el => el.scrollIntoView({ block: "nearest", behavior: "instant" }));
    await settle(page);
    await expect(input).toHaveValue(FIXTURE_TREE.tagNumber);
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(result).toBeInViewport({ ratio: 1 });
    await expect(toggle(page)).toBeVisible();
    await expect(toggle(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("dialog", { name: "Report missing" })).toHaveCount(0);
    await expect(page).toHaveScreenshot("search-results-missing.png", { fullPage: false });
  });

  test("snapshot: search no results, something missing", async ({ page }) => {
    await searchForNothing(page);
    await expect(page.locator("#mapSearchResults")).not.toContainText("Still loading");
    await toggle(page).scrollIntoViewIfNeeded();
    await page.locator("#mapSearchInput").blur();
    await settle(page);
    await expect(page).toHaveScreenshot("search-no-results-missing.png", { fullPage: false });
  });

  test("snapshot: search loading with no results, something missing", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    let release;
    const released = new Promise((resolve) => { release = resolve; });
    await page.route(/data\/trees\/|Veteran_Tree_Register/, async (route) => {
      await released;
      await route.continue();
    });
    try {
      await page.goto("/nearby");
      await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/loading/);
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", QUERY);
      await expect(page.locator("#mapSearchResults")).toContainText("Still loading trees, results may be incomplete");
      await expect(page.locator("#mapSearchResults")).not.toContainText("Nothing on the map matches");
      // The location prompts are not what this snapshot is about (as in setup()).
      await page.evaluate(() => {
        for (const id of ["locationGate", "locationInviteBanner", "consentBanner", "compassCalibrationBanner", "adventureBanner"]) {
          const el = document.getElementById(id);
          if (el) el.hidden = true;
        }
      });
      await toggle(page).scrollIntoViewIfNeeded();
      await expect(toggle(page)).toBeVisible();
      await page.locator("#mapSearchInput").blur();
      await expect(page).toHaveScreenshot("search-loading-missing.png", { fullPage: false });
    } finally {
      release();
    }
  });

  test("snapshot: search missing form, no location", async ({ page }) => {
    await searchForNothing(page);
    await toggle(page).click();
    await pickPlace(page);
    await expect(page.locator(".nearby-missing-where")).toContainText("Tell us where it is");
    await expect(page.locator(".nearby-missing")).toContainText("We'll send what you searched for with the report.");
    await settle(page);
    await expect(page).toHaveScreenshot("search-missing-form-no-location.png", { fullPage: false });
  });

  test.describe("with a location", () => {
    test.use({ geolocation: HERE, permissions: ["geolocation"] });

    test("snapshot: search missing form, with location", async ({ page }) => {
      await searchForNothing(page);
      await toggle(page).click();
      await page.getByRole("checkbox", { name: "I'm at this place now" }).check();
      await expect(page.locator(".nearby-missing-location")).toContainText("We'll mark the place where you're standing, accurate to about 10m.");
      await settle(page);
      await expect(page).toHaveScreenshot("search-missing-form-with-location.png", { fullPage: false });
    });
  });
});
