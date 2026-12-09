// @ts-check
// The Community panel's transitions: how it enters and leaves, and what a reader sees while the device's own cached
// view (drawn before the network answers) and the background refresh overlap the panel's slide.
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE } = require("./helpers");

const SAM = { signedIn: true, name: "Sam Walker", account: "acct-sam" };
const CACHED_REPORT = { id: "cached-report-0001", status: "VERIFIED", ts: 3000, remote: true, counted: true };
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const SCORE = { points: 5, verified: 1, confirmed: 1, generatedAt: 1 };
const LIST = { generatedAt: 1, reports: [{ id: CACHED_REPORT.id, kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 3000, outcome: "confirmed" }] };

// A return visit: this device already holds Sam's score and one report from the server.
async function seedReturnVisit(page) {
  await page.addInitScript(({ sam, report, tree, score }) => {
    localStorage.setItem("ff-community-account-v1", JSON.stringify(sam));
    localStorage.setItem("ff-community-linked-v1", `${localStorage.getItem("ff-community-device-v1") || ""}|${sam.account}`);
    localStorage.setItem("ff-community-score-v1", JSON.stringify(score));
    localStorage.setItem("ff-community-log-v1", JSON.stringify({ [report.id]: "confirmed" }));
    localStorage.setItem("ff-community-local-v1", JSON.stringify({ [`tree:${tree}`]: report }));
  }, { sam: SAM, report: CACHED_REPORT, tree: FIXTURE_TREE.recordNumber, score: SCORE });
}

// Answers the account at once and the overlay reads (score and report list). With `gate` the overlay reads wait until it
// is released: the device's cached view is then all the reader has, while the refresh is still in flight. Each count
// says how often that read was answered; `asked` counts overlay requests as they arrive.
async function answerServer(page, { gate = null } = {}) {
  const counts = { asked: 0, me: 0, list: 0, score: 0 };
  await page.route("**/api/auth/link", (route) => route.fulfill(json({ ok: true })));
  await page.route("**/api/community/overlay**", (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
  await page.route(/\/api\/community\/overlay\?me=/, async (route) => {
    counts.asked += 1;
    if (gate) await gate;
    const list = new URL(route.request().url()).searchParams.get("list");
    await route.fulfill(json(list ? LIST : SCORE));
    counts[list ? "list" : "score"] += 1;
  });
  await page.route("**/api/auth/me", async (route) => {
    await route.fulfill(json(SAM));
    counts.me += 1;
  });
  return counts;
}

test.describe("Community panel transitions", () => {
  test.describe("entering from the cache", () => {
    // Motion on, so the panel's slide is real and has a length to finish within.
    test.use({ contextOptions: { reducedMotion: "no-preference" } });

    test("the remembered points and finds are drawn in the same step that starts the panel's slide", async ({ page }) => {
      await seedReturnVisit(page);
      let release = () => {};
      const gate = new Promise((resolve) => { release = resolve; });
      const counts = await answerServer(page, { gate });
      await setup(page, "/nearby");
      // Tap once the app has started its own account check, so the open happens in its steady state.
      await expect.poll(() => counts.asked).toBeGreaterThan(0);
      // Tap, and read the screen in the same task as the tap's own work: the slide has started, and the cached view must
      // already be in it, not a skeleton. No read, frame or network answer can run in between.
      const atStart = await page.evaluate(() => {
        document.getElementById("reportToggle").click();
        const screen = document.querySelector(".inspector-screen");
        const hero = document.getElementById("communityContributions");
        const points = hero && hero.querySelector("[data-hero='points']");
        return {
          sliding: screen ? screen.getAnimations().length : 0,
          loading: hero ? hero.classList.contains("is-loading") : null,
          points: points ? points.textContent : null,
        };
      });
      expect(atStart.sliding, "the panel slides in").toBeGreaterThan(0);
      expect(atStart.loading, "the cached view is drawn with the slide, not the skeleton").toBe(false);
      expect(atStart.points).toBe(String(SCORE.points));
      await expect(page.locator(".community-find-toggle")).toHaveCount(1);
      release();
    });
  });

  test.describe("a background refresh", () => {
    test("that changes nothing leaves the find rows where they are", async ({ page }) => {
      await seedReturnVisit(page);
      const counts = await answerServer(page);
      await setup(page, "/nearby");
      await expect.poll(() => counts.asked).toBeGreaterThan(0);
      await page.locator("#reportToggle").click();
      await expect(page.locator(".community-log-item")).toHaveCount(1);
      await page.evaluate(() => { window.__row = document.querySelector(".community-log-item"); });
      await expect.poll(() => counts.me && counts.list).toBeTruthy();
      // Let any redraw the refresh started finish, then check the row the reader was given is still the one on screen.
      await page.evaluate(() => communityRenderContributions());
      const kept = await page.evaluate(() => window.__row.isConnected && window.__row === document.querySelector(".community-log-item"));
      expect(kept).toBe(true);
    });
  });

  test.describe("leaving", () => {
    test("Community left before its refresh answers is not drawn into the screen that replaces it", async ({ page }) => {
      await seedReturnVisit(page);
      let release = () => {};
      const gate = new Promise((resolve) => { release = resolve; });
      const counts = await answerServer(page, { gate });
      await setup(page, "/nearby");
      await expect.poll(() => counts.asked).toBeGreaterThan(0);
      await page.locator("#reportToggle").click();
      await expect(page.locator("#communityContributions")).toBeVisible();
      await page.getByRole("link", { name: "Nearby" }).first().click();
      await expect(page.locator("#communityContributions")).toHaveCount(0);
      release();
      await expect.poll(() => counts.me && counts.list).toBeTruthy();
      await page.evaluate(() => communityRenderContributions());
      await expect(page.locator("#communityContributions")).toHaveCount(0);
      await expect(page.locator(".community-log-item")).toHaveCount(0);
      await expect(page.locator("#inspectorTitle").last()).not.toContainText("Community");
    });
  });
});
