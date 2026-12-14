/**
 * Walks are a beta feature (Community on): without it there is no Walks chip, tab, start pin or page, and
 * /towns/<town>/walks/ is the town page. spec/spec.md "Walks beta".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

async function open(page, urlPath, { beta }) {
  await skipOnboarding(page);
  await mockCowApi(page);
  // Set before the helper's own default (it only fills the key when absent); the server's answer agrees.
  await page.addInitScript((community) => localStorage.setItem("ff-features-v1", JSON.stringify({ community })), beta);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: beta }) }));
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns());
  await waitForUiToSettle(page);
}

test.describe("walks beta guard", () => {
  test("without the beta the town page has no Walks tab and /towns/<town>/walks/ shows the town page", async ({ page }) => {
    await open(page, "/towns/loughton/walks/", { beta: false });
    await expect(page.locator("#inspectorTitle")).toContainText("Loughton");
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby"]);
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-walks, #inspectorBody .walk-card")).toHaveCount(0);
    await expect(page).toHaveURL(/\/towns\/loughton\/$/);
  });

  test("without the beta Nearby has no Walks chip and no walks are loaded", async ({ page }) => {
    const requested = [];
    page.on("request", (request) => { if (/data\/walks/.test(request.url())) requested.push(request.url()); });
    await open(page, "/nearby", { beta: false });
    await page.locator(".rail-ico[data-rail-key='events']").click();
    await expect(page.locator("[data-filter-key='walks'], .rail-chip[data-key='walks']")).toHaveCount(0);
    await expect(page.locator("#appRail, body")).not.toContainText("Events & walks");
    expect(await page.evaluate(() => ({ chip: FILTER_SUBFILTERS.some((s) => s.key === "walks"), walks: loadedWalks() }))).toEqual({ chip: false, walks: null });
    expect(requested).toEqual([]);
  });

  test("with the beta the Walks tab and the walks list are there", async ({ page }) => {
    await open(page, "/towns/loughton/walks/", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby", "Walks"]);
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await expect(page).toHaveURL(/\/towns\/loughton\/walks\/$/);
  });
});
