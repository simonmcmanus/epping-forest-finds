/**
 * The walk screen's figures row with its coin chip (stops, distance, time, coins): no chip runs off the side at any phone
 * width, the 440px iPhones included. spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

// The coin walk with the most stops, so the largest stop and coin totals (pollard-trees-trail is longer in distance,
// but has fewer stops): stops, distance, time and coins, the four-chip row the owner saw cut off on a 440px iPhone.
async function openCoinWalk(page, width) {
  await page.setViewportSize({ width, height: 956 });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => {
    localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
    localStorage.setItem("ff-location-v1", "declined");
    localStorage.setItem("ff-cookie-consent", "denied");
    localStorage.setItem("ff-theme", "dark");
  });
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, "/walks/loughton-pub-trail");
  await expect(page.locator(".walk-stats .walk-coin-chip")).toBeVisible();
  await expect(page.locator("#loadingOverlay")).toBeHidden();
  await waitForUiToSettle(page);
}

// Every chip inside the row, its contents inside the chip, and nothing to scroll sideways to.
async function expectNoChipOverflows(page) {
  const measured = await page.locator(".walk-stats").evaluate((row) => {
    const box = row.getBoundingClientRect();
    const scroller = row.closest(".inspector-scroll");
    return {
      rowOverflow: row.scrollWidth - row.clientWidth,
      panelOverflow: scroller.scrollWidth - scroller.clientWidth,
      chips: [...row.children].map((chip) => {
        const r = chip.getBoundingClientRect();
        return { text: chip.textContent.trim(), past: Math.max(box.left - r.left, r.right - box.right), clipped: chip.scrollWidth - chip.clientWidth };
      }),
    };
  });
  expect(measured.chips).toHaveLength(4);
  for (const chip of measured.chips) {
    expect(chip.past, `"${chip.text}" stays inside the figures row`).toBeLessThanOrEqual(0.5);
    expect(chip.clipped, `"${chip.text}" is not clipped`).toBeLessThanOrEqual(0);
  }
  expect(measured.rowOverflow, "the figures row does not overflow sideways").toBeLessThanOrEqual(0);
  expect(measured.panelOverflow, "the walk panel does not scroll sideways").toBeLessThanOrEqual(0);
}

for (const width of [320, 360, 393, 402, 430, 440]) {
  test(`walk stats row: no chip runs off a ${width}px phone, coins included`, async ({ page }) => {
    await openCoinWalk(page, width);
    await expectNoChipOverflows(page);
  });

  test(`walk stats row: no chip runs off a ${width}px phone with long figures`, async ({ page }) => {
    await openCoinWalk(page, width);
    // Test-only DOM edit: longer than any walk in the data.
    await page.locator(".walk-stats").evaluate((row) => {
      row.querySelector('[data-walk-stat="stops"] strong').textContent = "24";
      row.querySelector('[data-walk-stat="distance"] strong').textContent = "12.4 km";
      row.querySelector('[data-walk-stat="time"] strong').textContent = "2 hr 28 min";
      row.querySelector(".walk-coin-total-text").textContent = "12 of 24";
    });
    await expectNoChipOverflows(page);
  });
}

test("snapshot: walk figures row with coins on a wide phone", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
  await openCoinWalk(page, 440);
  await expectNoChipOverflows(page);
  const tops = await page.locator(".walk-stats > li").evaluateAll((chips) => chips.map((chip) => Math.round(chip.getBoundingClientRect().top)));
  expect(new Set(tops).size, "the four chips sit on one row").toBe(1);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("walk-stats-coins-wide-phone.png");
});
