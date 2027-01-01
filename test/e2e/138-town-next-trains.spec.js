/**
 * "Next Central line trains" on a town page. spec/spec-data-rendering.md "Next trains on a town page".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const train = (vehicleId, timeToStation, towards) => ({
  vehicleId, stationName: "Loughton Underground Station", timeToStation, towards, timestamp: new Date().toISOString(),
});

// `answer`: the arrivals TfL gives, "fail", or "never". Returns the number of times it was asked, as it grows.
async function open(page, slug, answer) {
  const asked = [];
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("https://api.tfl.gov.uk/**", (route) => {
    asked.push(route.request().url());
    if (answer === "never") return undefined;
    const headers = { "access-control-allow-origin": "*" };
    if (answer === "fail") return route.fulfill({ status: 500, headers, body: "" });
    return route.fulfill({ headers, contentType: "application/json", body: JSON.stringify(answer()) });
  });
  await page.addInitScript(() => { window.__ffLiveTrainsOn = true; });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await gotoAndWaitForMap(page, `/places/${slug}/`);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await page.addStyleTag({ content: "#consentBanner, #locationInviteBanner, #compassCalibrationBanner { display: none !important; }" });
  return asked;
}

const block = (page) => page.locator("#inspectorBody .town-trains");
async function shot(page, name) {
  await block(page).scrollIntoViewIfNeeded();
  await waitForUiToSettle(page);
  await expect(block(page)).toHaveScreenshot(name);
}

test("snapshot: a town page lists the next three trains from its station, soonest first", async ({ page }) => {
  const asked = await open(page, "loughton", () => [
    train("1", 630, "Epping"), train("2", 20, "West Ruislip"), train("3", 270, "Ealing Broadway"), train("4", 900, "West Ruislip"),
  ]);
  await expect(block(page).getByRole("heading", { name: "Next Central line trains" })).toBeVisible();
  await expect(block(page).getByRole("listitem")).toHaveText(["West Ruislipdue", "Ealing Broadway4 min", "Epping10 min"]);
  await expect(block(page)).toContainText("Live from Transport for London. Times can change.");
  expect(asked).toHaveLength(1);
  await shot(page, "town-next-trains-live.png");
});

test("snapshot: a town page says it is loading train times while TfL has not answered", async ({ page }) => {
  await open(page, "loughton", "never");
  await expect(block(page)).toContainText("Loading train times…");
  await shot(page, "town-next-trains-loading.png");
});

test("snapshot: a town page says when no trains are due at its station", async ({ page }) => {
  await open(page, "loughton", () => [{ ...train("1", 60, "Epping"), stationName: "Debden Underground Station" }]);
  await expect(block(page)).toContainText("No trains due in the next few minutes.");
  await shot(page, "town-next-trains-none.png");
});

test("snapshot: a town page says live times are not available when TfL fails", async ({ page }) => {
  await open(page, "loughton", "fail");
  await expect(block(page)).toContainText("Live times are not available right now.");
  await shot(page, "town-next-trains-unavailable.png");
});

test("a town with no Central line station has no train times, and TfL is not asked", async ({ page }) => {
  const asked = await open(page, "chingford", () => [train("1", 60, "Epping")]);
  await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
  await waitForUiToSettle(page);
  await expect(block(page)).toHaveCount(0);
  expect(asked).toEqual([]);
});

test("new times redraw the block without rebuilding the About tab around it", async ({ page }) => {
  await open(page, "loughton", () => [train("1", 630, "Epping")]);
  await expect(block(page).getByRole("listitem")).toHaveCount(1);
  await page.evaluate(() => { document.querySelector("#inspectorBody .town-about").dataset.kept = "yes"; });
  await page.evaluate(() => window.TownTrains.feed([{ stationName: "Loughton Underground Station", timeToStation: 150, towards: "Ealing Broadway", timestamp: new Date().toISOString() }]));
  await page.evaluate(() => selectOverview());
  await expect(block(page).getByRole("listitem")).toContainText("Ealing Broadway");
  await expect(page.locator("#inspectorBody .town-about")).toHaveAttribute("data-kept", "yes");
});
