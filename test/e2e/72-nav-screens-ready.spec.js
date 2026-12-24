// @ts-check
// The bottom nav's screens are ready before they are tapped: opening one shows its real content in the same task as
// the tap, and runs little code to do it. The work that used to be paid at the tap (finding the nearest find for the
// walking-radius floor, indexing the map for Search) is done while the app idles.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

// Function calls a tap may make. Every tap here makes under 2,500; indexing the map for Search at the tap makes 1.7 million, and
// finding the nearest find for the Settings floor there makes 250,000.
const TAP_CALLS_BUDGET = 10000;

const FOREST_LOCATION = { latitude: 51.6465, longitude: 0.0553, accuracy: 10 };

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

/**
 * Taps a nav button and reads the screen in one task, so whatever is on screen was ready, and counts the JavaScript
 * function calls that task made. A count, unlike a time, is the same however busy the machine is. The page is held at a
 * breakpoint either side of the tap, so nothing the app does between tasks (a redraw, an idle step) is counted.
 */
async function tapAndCountCalls(page, context, { toggle, ready }) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Debugger.enable");
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  // Each read starts the counts again from nothing.
  const callsSinceLastRead = async () => {
    const { result } = await cdp.send("Profiler.takePreciseCoverage");
    return result.flatMap((script) => script.functions).reduce((sum, fn) => sum + fn.ranges[0].count, 0);
  };
  const paused = () => new Promise((resolve) => { cdp.once("Debugger.paused", resolve); });

  let held = paused();
  const tapped = page.evaluate(({ toggle: toggleSelector, ready: readySelector }) => {
    debugger; // eslint-disable-line no-debugger
    /** @type {HTMLElement} */ (document.querySelector(toggleSelector)).click();
    const control = document.querySelector(readySelector);
    const hasControl = Boolean(control && document.getElementById("inspectorBody").contains(control));
    debugger; // eslint-disable-line no-debugger
    return hasControl;
  }, { toggle, ready });
  await held;
  await callsSinceLastRead();
  held = paused();
  await cdp.send("Debugger.resume");
  await held;
  const calls = await callsSinceLastRead();
  await cdp.send("Debugger.resume");
  const hasControl = await tapped;
  await cdp.detach();
  return { calls, hasControl };
}

test.describe("Nav screens are ready before they are tapped", () => {
  // Settings only has work to prepare (the find nearest to the reader) once there is a position to measure from.
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  for (const tab of TABS) {
    test(`tapping ${tab.name} for the first time shows its content with no wait`, async ({ page, context }) => {
      await setup(page, "/nearby");
      await waitForIdleApp(page);
      const result = await tapAndCountCalls(page, context, tab);

      expect(result.hasControl).toBe(true);
      expect(result.calls, "function calls made by the tap").toBeLessThan(TAP_CALLS_BUDGET);
      await expect(page).toHaveURL(tab.route);
      await expect(page.locator(tab.toggle)).toHaveAttribute("aria-current", "page");
    });
  }

  // Nothing is prepared ahead for Community (its markup is built at the tap); this only guards it against becoming slow.
  test("regression guard: tapping Community still shows its content with no wait", async ({ page, context }) => {
    await setup(page, "/nearby");
    await waitForIdleApp(page);
    const result = await tapAndCountCalls(page, context, { toggle: "#reportToggle", ready: ".community-feedback-link" });
    expect(result.hasControl).toBe(true);
    expect(result.calls, "function calls made by the tap").toBeLessThan(TAP_CALLS_BUDGET);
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
