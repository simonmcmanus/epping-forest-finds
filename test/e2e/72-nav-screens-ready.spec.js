// @ts-check
// The bottom nav's screens are ready before they are tapped: opening one shows its real content in the same task as
// the tap, and costs no more than a frame or two of work, even on a slow phone. The work that used to be paid at the
// tap (finding the nearest find for the walking-radius floor, indexing the map for Search) is done while the app idles.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

// A phone several times slower than the machine running the test.
const CPU_SLOWDOWN = 4;
// Generous: a frame or two on that phone. The unprepared Search screen took well over twice this on first open.
const TAP_BUDGET_MS = 250;

const TABS = [
  { name: "Search", toggle: "#searchToggle", route: /\/nearby\/search$/, ready: "#mapSearchInput" },
  { name: "Settings", toggle: "#settingsToggle", route: /\/settings$/, ready: "#settingsWalkMins" },
];

async function waitForIdleApp(page) {
  // The Search index is ready once the app has prepared it off the tap (js/app.js prepareNavScreensWhenIdle).
  await page.waitForFunction(() => document.documentElement.dataset.searchIndexReady === "true", null, { timeout: 20000 });
  // Idle callbacks run in the order they were asked for: once a few of ours have run, the app's own idle work has too.
  await page.evaluate(async () => {
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => requestIdleCallback(() => resolve(undefined), { timeout: 3000 }));
  });
}

test.describe("Nav screens are ready before they are tapped", () => {
  for (const tab of TABS) {
    test(`tapping ${tab.name} for the first time shows its content with no wait`, async ({ page, context }) => {
      await setup(page, "/nearby");
      await waitForIdleApp(page);
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });

      // Tap and read in one task: nothing can run between the tap and the read, so whatever is on screen was ready.
      const result = await page.evaluate(({ toggle, ready }) => {
        const started = performance.now();
        /** @type {HTMLElement} */ (document.querySelector(toggle)).click();
        const tapMs = performance.now() - started;
        const control = document.querySelector(ready);
        return { tapMs, hasControl: Boolean(control && document.getElementById("inspectorBody").contains(control)) };
      }, tab);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

      expect(result.hasControl).toBe(true);
      expect(result.tapMs).toBeLessThan(TAP_BUDGET_MS);
      await expect(page).toHaveURL(tab.route);
      await expect(page.locator(tab.toggle)).toHaveAttribute("aria-current", "page");
    });
  }

  // Nothing is prepared ahead for Community (its markup is built at the tap); this only guards it against becoming slow.
  test("regression guard: tapping Community still shows its content with no wait", async ({ page, context }) => {
    await setup(page, "/nearby");
    await waitForIdleApp(page);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
    const result = await page.evaluate(() => {
      const started = performance.now();
      /** @type {HTMLElement} */ (document.querySelector("#reportToggle")).click();
      const tapMs = performance.now() - started;
      const control = document.querySelector(".community-feedback-link");
      return { tapMs, hasControl: Boolean(control && document.getElementById("inspectorBody").contains(control)) };
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    expect(result.hasControl).toBe(true);
    expect(result.tapMs).toBeLessThan(TAP_BUDGET_MS);
    await expect(page).toHaveURL(/\/community$/);
  });

  test("the Settings walking radius is still read from where you are when Settings opens", async ({ page }) => {
    await setup(page, "/nearby");
    await waitForIdleApp(page);
    // Move the reader somewhere with nothing close by after the screens were prepared: the slider's floor must follow.
    const floors = await page.evaluate(() => {
      const open = () => {
        document.querySelector("#settingsToggle").click();
        return Number(document.getElementById("settingsWalkMins").min);
      };
      state.userLocation = { latitude: 51.6465, longitude: 0.0553, accuracy: 10, isDefault: false };
      const nearTrees = open();
      document.querySelector("#nearbyToggle").click();
      state.userLocation = { latitude: 52.4, longitude: -1.5, accuracy: 10, isDefault: false };
      const farAway = open();
      return { nearTrees, farAway };
    });
    expect(floors.farAway).toBeGreaterThan(floors.nearTrees);
  });
});
