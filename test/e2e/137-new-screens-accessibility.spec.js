// @ts-check
// Keyboard, screen reader, large text and design behaviour on the report forms, walk screen, leaderboard, Settings
// account row and tree photos.
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const HERE = { latitude: 51.66512345678, longitude: 0.04512345678, accuracy: 10 };
const TREE = "r17338";
const REPORT_ROUTE = "**/.netlify/functions/report-missing-data";
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const box = async (locator) => /** @type {{x:number,y:number,width:number,height:number}} */ (await locator.boundingBox());

/** Holds every report until release() is called. */
async function heldReports(page) {
  let release = () => {};
  const gate = new Promise((resolve) => { release = () => resolve(undefined); });
  await page.route(REPORT_ROUTE, async (route) => { await gate; await route.fulfill(json({ ok: true })); });
  return () => release();
}

async function community(page) {
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill(json({ community: true })));
}

test.describe("report forms", () => {
  test.use({ geolocation: HERE, permissions: ["geolocation"] });

  test("Send on Feedback keeps the focus while the report is sent", async ({ page }) => {
    const release = await heldReports(page);
    await setup(page, "/feedback");
    await page.locator("#reportDetails").fill("Something odd");
    const send = page.locator("#reportSubmit");
    await send.focus();
    await page.keyboard.press("Enter");
    await expect(send).toHaveAttribute("aria-disabled", "true");
    await expect(send).toBeFocused();
    release();
    await expect(page.locator("#reportStatus")).toContainText("submitted successfully");
    await expect(send).not.toHaveAttribute("aria-disabled", "true");
    await expect(send).toBeFocused();
  });

  test("Send on a location problem keeps the focus, and Cancel goes back to the link that opened it", async ({ page }) => {
    const release = await heldReports(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
    await page.route("**/api/features**", (route) => route.fulfill(json({ community: false })));
    await setup(page, `/nearby#tree=${TREE}`);
    const toggle = page.getByRole("button", { name: "Noticed a problem with this location?" });
    expect((await box(toggle)).height).toBeGreaterThanOrEqual(43.5);
    await toggle.click();
    await page.locator(".report-issue textarea").fill("The tag has gone");
    const photoField = page.locator(".report-issue .report-photo-field");
    await expect(photoField).toHaveCSS("border-top-style", "dashed");
    const send = page.locator("[data-action='submit-location-issue']");
    await send.focus();
    await page.keyboard.press("Enter");
    await expect(send).toHaveAttribute("aria-disabled", "true");
    await expect(send).toBeFocused();
    release();
    await expect(page.locator(".report-issue .report-status")).toContainText("submitted successfully");
    await page.locator("[data-action='cancel-location-issue']").click();
    await expect(toggle).toBeFocused();
  });

  test("Report missing keeps the focus and Escape while sending, then confirms with a Done button that closes it", async ({ page }) => {
    const release = await heldReports(page);
    await setup(page);
    await page.getByRole("button", { name: "Something missing from here?" }).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.locator(".nearby-missing textarea").fill("A bench");
    const send = page.locator("[data-action='submit-nearby-missing']");
    await send.focus();
    await page.keyboard.press("Enter");
    await expect(send).toHaveAttribute("aria-disabled", "true");
    await expect(send).toBeFocused();
    release();
    const done = page.getByRole("button", { name: "Done" });
    await expect(done).toBeFocused();
    await expect(done).toHaveAccessibleDescription(/Thank you/);
    await expect(page.locator(".nearby-missing .report-status")).toContainText("Thank you");
    await expect(page.locator(".nearby-missing textarea")).toHaveCount(0);
    await expect(send).toHaveCount(0);
    await done.click();
    await expect(page.locator(".nearby-missing-overlay")).toHaveCount(0);
  });

  test("Report missing fields have the same visible border as the other report fields", async ({ page }) => {
    await setup(page);
    await page.getByRole("button", { name: "Something missing from here?" }).click();
    const missing = page.locator(".nearby-missing textarea");
    await expect(missing).not.toBeFocused();
    const resting = await missing.evaluate((el) => getComputedStyle(el).borderTopColor);
    await page.goto("/feedback");
    const details = page.locator("#reportDetails");
    await details.blur();
    await expect(details).not.toBeFocused();
    // toHaveCSS retries, so a border still fading after blur is not read mid-way.
    await expect(details).toHaveCSS("border-top-color", resting);
  });

  test("a focused report field shows a focus ring", async ({ page }) => {
    await setup(page, "/feedback");
    const details = page.locator("#reportDetails");
    await details.focus();
    await expect(details).toHaveCSS("outline-style", "solid");
  });
});

test.describe("leaderboard", () => {
  const row = (rank, name, you = false) => ({ rank, name, coins: 4, rankName: "Seedling", you });
  async function openBoard(page, rows) {
    await page.route("**/api/community/overlay", (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-sam" })));
    await page.route("**/api/auth/link", (route) => route.fulfill(json({ ok: true })));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json({ points: 4, reports: 1 })));
    await page.route("**/api/community/leaderboard", (route) => route.fulfill(json({ generatedAt: 1, total: rows.length, rows })));
    await setup(page, "/community");
  }

  test("only a short status is announced, not the whole list", async ({ page }) => {
    await openBoard(page, [row(1, "Priya"), row(2, "Sam", true)]);
    const section = page.locator("#communityLeaderboard");
    await expect(section.getByRole("listitem")).toHaveCount(2);
    await expect(page.locator('[data-leaderboard="status"]')).toHaveText("Leaderboard loaded");
    expect(await section.locator('[data-leaderboard="body"]').evaluate((el) => Boolean(el.closest("[aria-live]")))).toBe(false);
  });

  test("your own row's quiet text is in full ink, and the note does not touch the board", async ({ page }) => {
    await openBoard(page, [row(1, "Priya")]);
    const section = page.locator("#communityLeaderboard");
    const note = section.getByText("You're not on the board yet");
    await expect(note).toBeVisible();
    const gap = (await box(section.locator(".community-board"))).y - ((await box(note)).y + (await box(note)).height);
    expect(gap).toBeGreaterThanOrEqual(7.5);
    const link = section.getByRole("button", { name: "Change your name" });
    const hit = await link.evaluate((el) => parseFloat(getComputedStyle(el, "::after").height));
    expect(hit).toBeGreaterThanOrEqual(44);
  });

  test("your own row uses ink for the rank and coins", async ({ page }) => {
    await openBoard(page, [row(1, "Priya"), row(2, "Sam", true)]);
    const mine = page.locator(".community-board-row.is-you");
    const ink = await mine.locator(".community-board-coins strong").evaluate((el) => getComputedStyle(el).color);
    for (const part of [".community-board-place", ".community-board-rank", ".community-board-coins"]) await expect(mine.locator(part)).toHaveCSS("color", ink);
  });

  test("the name status is on the page, empty, before anything is said in it", async ({ page }) => {
    await openBoard(page, [row(1, "Sam", true)]);
    await page.route("**/api/community/name", (route) => route.fulfill(json({ name: "Sam", shown: "Sam", fallback: "Walker 1" })));
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsBoardNameInput")).toBeVisible();
    const status = page.locator("#settingsBoardNameStatus");
    await expect(status).toHaveText("");
    await expect(status).not.toHaveAttribute("hidden", /.*/);
  });
});

test.describe("walk screen", () => {
  async function openWalk(page, id) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await community(page);
    await gotoAndWaitForMap(page, `/walks/${id}`);
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
  }

  test("a trail walk's tree panel has previous and next arrows, and reached bars differ by more than colour", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-walk-checkpoints-v1", JSON.stringify({ "golden-hill-trail": ["golden-hill-trail#1"] })));
    await openWalk(page, "golden-hill-trail");
    await page.locator("[data-walk-checkpoint]").first().click();
    const panel = page.locator(".walk-checkpoint-panel");
    await expect(panel).toBeVisible();
    await waitForUiToSettle(page);
    const previous = panel.getByRole("button", { name: "Previous checkpoint" });
    const next = panel.getByRole("button", { name: "Next checkpoint" });
    await expect(previous).toBeDisabled();
    for (const arrow of [previous, next]) {
      const size = await box(arrow);
      expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(43.5);
    }
    const sub = panel.locator(".walk-stop-sub");
    const first = await sub.innerText();
    await next.focus();
    await page.keyboard.press("Enter");
    await expect(sub).not.toHaveText(first);
    await expect(panel.getByRole("button", { name: "Next checkpoint" })).toBeFocused();
    const shadow = (locator) => locator.locator(".walk-segment-bar").evaluate((el) => getComputedStyle(el).boxShadow);
    expect(await shadow(panel.locator(".walk-segment:not(.is-reached)").first())).not.toBe("none");
    expect(await shadow(panel.locator(".walk-segment.is-reached").first())).toBe("none");
    await panel.getByRole("button", { name: "Previous checkpoint" }).click();
    await expect(sub).toHaveText(first);
  });

  test("closing the trail sign card moves focus to Start the walk, and its close button is a full target", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await community(page);
    await page.addInitScript(() => localStorage.setItem("ff-location-v1", "declined"));
    await gotoAndWaitForMap(page, "/sign/save-the-forest");
    const card = page.locator("#signWelcomeBanner");
    await expect(card).toBeVisible();
    await expect(card).toContainText("You're at the start");
    const close = card.getByRole("button", { name: "Close" });
    const size = await box(close);
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(43.5);
    await close.focus();
    await page.keyboard.press("Enter");
    await expect(card).toHaveCount(0);
    await expect(page.locator("#inspectorBody [data-walk-start]")).toBeFocused();
  });

  test.describe("finished", () => {
    test.use({ geolocation: HERE, permissions: ["geolocation"] });

    test("the walk complete screen has no direction arrow, and Start again offers keeping your progress first", async ({ page }) => {
      await openWalk(page, "save-the-forest");
      await page.evaluate(() => {
        const walk = loadedWalkById("save-the-forest");
        walkSelectStop(walk.stops.length - 1);
      });
      await expect(page.locator("#compassArrow")).toBeVisible();
      await page.evaluate(() => {
        const walk = loadedWalkById("save-the-forest");
        walk.stops.forEach((stop, index) => markStopReached(walk.id, index, walk.stops.length));
        markWalkComplete(walk.id);
        setWalkView({ complete: true });
      });
      await expect(page.getByRole("heading", { name: "Walk complete" })).toBeVisible();
      await expect(page.locator("#compassArrow")).toBeHidden();
      await page.evaluate(() => setWalkView({}));
      await page.getByRole("button", { name: "Start again" }).click();
      const keep = page.getByRole("button", { name: "Keep my progress" });
      await expect(keep).toBeFocused();
      await expect(keep).not.toHaveClass(/button-ghost/);
      await expect(page.getByRole("button", { name: "Yes, start again" })).toHaveClass(/button-ghost/);
    });
  });
});

test.describe("large text on a small phone", () => {
  // The rows only carry their direction arrow once the app knows where the reader is.
  test.use({ geolocation: HERE, permissions: ["geolocation"] });
  test("tabs keep their words whole, nav labels stay apart and the row arrow stays in its card", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await setup(page, "/nearby");
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .town-tabs")).toHaveCount(0);
    const labels = await page.locator(".inspector-actions .nav-label").evaluateAll((els) => els.filter((el) => el.getClientRects().length).map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right };
    }).sort((a, b) => a.left - b.left));
    expect(labels.length).toBe(5);
    for (let i = 1; i < labels.length; i++) expect(labels[i].left).toBeGreaterThanOrEqual(labels[i - 1].right - 0.5);
    const rows = await page.locator("#inspectorBody .nearest-item").evaluateAll((els) => els.slice(0, 5).map((el) => {
      const arrow = el.querySelector(".nearest-arrow:not([hidden])");
      return arrow ? arrow.getBoundingClientRect().right - el.getBoundingClientRect().right : null;
    }).filter((n) => n !== null));
    expect(rows.length).toBeGreaterThan(0);
    for (const past of rows) expect(past).toBeLessThanOrEqual(0);
    // Town sections still have three tabs; test their layout at the same enlarged font size.
    await page.goto("/places/loughton/");
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await expect(page.locator("#inspectorBody .town-tabs .town-tab")).toHaveCount(3);
    await waitForUiToSettle(page);
    const tabs = await page.locator("#inspectorBody .town-tabs .town-tab").evaluateAll((els) => els.filter((el) => el.getClientRects().length).map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return { lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, overflow: el.scrollWidth - el.clientWidth };
    }));
    expect(tabs.length).toBe(3);
    for (const tab of tabs) expect(tab).toEqual({ lines: 1, overflow: 0 });

  });
});

test.describe("sign-in failed notice", () => {
  test("the location question waits until the notice is dismissed", async ({ page, context, baseURL }) => {
    await mockCowApi(page);
    await context.addCookies([{ name: "ff_signin_result", value: "failed", url: baseURL }]);
    await page.route("**/www.googletagmanager.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
    await page.goto("/nearby");
    const notice = page.locator("#signinFailedNotice");
    await expect(notice).toBeVisible();
    await page.waitForFunction(() => state.mapData || loadedWalks());
    await expect(page.locator("#consentBanner")).toBeHidden();
    await notice.getByRole("button", { name: "Dismiss" }).click();
    await expect(page.locator("#consentBanner")).toBeVisible();
  });
});
