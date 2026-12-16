// Every panel and tab body has breathing room under the header/tab strip and above the sheet's bottom edge,
// set once on the shared container (spec/spec-data-rendering.md, "Panel body spacing"). Phone project.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle } = require("./helpers");

test.describe("Panel body spacing", () => {
  test("Nearby's last row sits at least 32px above the end of the scroll area", async ({ page }) => {
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    const gaps = await page.evaluate(() => {
      const scroll = document.querySelector(".inspector-scroll");
      scroll.scrollTop = scroll.scrollHeight;
      const body = document.getElementById("inspectorBody");
      const last = body.lastElementChild.getBoundingClientRect();
      const bodyBox = body.getBoundingClientRect();
      const cs = getComputedStyle(body);
      return { below: bodyBox.bottom - last.bottom, padTop: parseFloat(cs.paddingTop), padBottom: parseFloat(cs.paddingBottom) };
    });
    expect(gaps.padTop).toBeGreaterThanOrEqual(20);
    expect(gaps.padBottom).toBeGreaterThanOrEqual(32);
    expect(gaps.below).toBeGreaterThanOrEqual(32);
  });

  test("the gap under the tab strip is at least 20px on Places", async ({ page }) => {
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    await page.locator(".town-tabs").getByText("Places", { exact: true }).click();
    await waitForUiToSettle(page);
    const gap = await page.evaluate(() => {
      const body = document.getElementById("inspectorBody");
      const strip = body.querySelector(".town-tabs").getBoundingClientRect();
      const next = body.querySelector(".town-tabs").nextElementSibling.getBoundingClientRect();
      return next.top - strip.bottom;
    });
    expect(gap).toBeGreaterThanOrEqual(20);
  });
});
