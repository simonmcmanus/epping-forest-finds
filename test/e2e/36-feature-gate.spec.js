// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, FIXTURE_TREE } = require("./helpers");

const FEATURES_URL = "**/api/features**";
const answer = (community) => (route) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community }) });

test.describe("Community feature gate", () => {
  test("without the gate the tab is Feedback, /community opens the Feedback page and tree pages carry no check card", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
    await page.route(FEATURES_URL, answer(false));
    await setup(page, "/community");
    await expect(page.locator("#reportToggle .nav-label")).toHaveText("Feedback");
    await expect(page.locator("#reportToggle")).toHaveAttribute("href", "/feedback");
    await expect(page.locator("#inspectorTitle").last()).toContainText("Feedback");
    await expect(page.locator(".community-contributions")).toHaveCount(0);
    await page.goto(`/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorBody")).toContainText(/\S/);
    await expect(page.locator(".community-check")).toHaveCount(0);
  });

  test("without the gate, /community settles on /feedback with the form open, and Back and closing do not return to /community", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
    await page.route(FEATURES_URL, answer(false));
    await setup(page, "/community");
    await expect(page.locator("#reportForm")).toBeVisible();
    await expect.poll(() => new URL(page.url()).pathname).toBe("/feedback");
    await page.locator("#inspectorBack").click();
    await expect(page.locator("#reportForm")).toHaveCount(0);
    expect(new URL(page.url()).pathname).not.toBe("/community");
  });

  test("a first visit with no stored answer waits for the server before choosing the screen", async ({ page }) => {
    await page.addInitScript(() => localStorage.removeItem("ff-features-v1"));
    await page.route(FEATURES_URL, answer(true));
    await setup(page, "/community");
    await expect(page.locator("#reportToggle .nav-label")).toHaveText("Community");
    await expect(page.locator(".community-contributions")).toBeVisible();
  });

  test("a returning visitor with an answer saved under the old everyone rule sees Feedback, not Community, while the server is still answering", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true, at: 1700000000000 })));
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(FEATURES_URL, async (route) => { await held; await answer(false)(route); });
    try {
      const asked = page.waitForRequest((request) => request.url().includes("/api/features"));
      await page.goto("/community", { waitUntil: "domcontentloaded" });
      await asked;
      // The app has loaded and is waiting on the server. The old stored yes must not count as an answer, so
      // Community is off and unknown and its screen has not opened. (The nav keeps its static markup until
      // the gate is applied, so only the app's own state and the screen are asserted here.)
      await page.waitForFunction(() => typeof communityEnabled === "function");
      expect(await page.evaluate(() => [communityEnabled(), communityFeaturesKnown()])).toEqual([false, false]);
      await expect(page.locator(".community-contributions")).toHaveCount(0);
    } finally {
      release();
    }
    await expect.poll(() => new URL(page.url()).pathname).toBe("/feedback");
    await expect(page.locator("#reportForm")).toBeVisible();
    await expect(page.locator("#reportToggle .nav-label")).toHaveText("Feedback");
    await expect(page.locator(".community-contributions")).toHaveCount(0);
  });

  test("a first visit with no answer waits for the server, and a no opens Feedback, not Community", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    // Added after skipOnboarding's script, which seeds a yes when the key is missing, so it runs last and wins.
    await page.addInitScript(() => localStorage.removeItem("ff-features-v1"));
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(FEATURES_URL, async (route) => { await held; await answer(false)(route); });
    try {
      const asked = page.waitForRequest((request) => request.url().includes("/api/features"));
      await page.goto("/community", { waitUntil: "domcontentloaded" });
      await asked;
      // The app has loaded, has no answer yet, and is waiting on the server rather than opening a screen.
      await page.waitForFunction(() => typeof communityFeaturesKnown === "function");
      expect(await page.evaluate(() => [communityEnabled(), communityFeaturesKnown()])).toEqual([false, false]);
      await expect(page.locator(".community-contributions")).toHaveCount(0);
    } finally {
      release();
    }
    await expect.poll(() => new URL(page.url()).pathname).toBe("/feedback");
    await expect(page.locator("#reportToggle .nav-label")).toHaveText("Feedback");
    await expect(page.locator("#reportForm")).toBeVisible();
    await expect(page.locator(".community-contributions")).toHaveCount(0);
  });

  test("the server's answer replaces a stale stored one", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route(FEATURES_URL, answer(false));
    await setup(page, "/nearby");
    await expect(page.locator("#reportToggle .nav-label")).toHaveText("Feedback");
  });

  test("Settings shows a short Tester ID to give to the admin, not the device id", async ({ page }) => {
    await page.route(FEATURES_URL, answer(true));
    await setup(page, "/settings");
    await page.locator("#settingsTroubleshooting summary").click();
    const shown = (await page.locator("#testerIdDisplay").innerText()).trim();
    expect(shown).toMatch(/^[a-f0-9]{10}$/);
    const deviceId = await page.evaluate(() => communityPrimaryDeviceId());
    expect(shown).not.toContain(deviceId);
  });
});
