// A place whose connection to a time is sourced shows the reign it began in, as a monarch's portrait beside one
// plain line (the same badge as a tree's history card); an ancient site shows the history scroll; a place with no
// reliable year shows nothing (spec/spec-data-rendering.md, "Place era badge").
// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");
const businessIndex = require("../../data/business-slugs.json");

const PUB = businessIndex.entries.find((e) => e.key === "pubs" && e.lat != null);
const BADGE = "#inspectorBody .place-era";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
});

// Opens the place of that name which carries a sourced era (the forest has several of the same name), the way a shared link would.
async function openPlaceNamed(page, name) {
  await setup(page, "/nearby");
  const id = await page.evaluate((n) => state.landmarks.find((p) => p.name === n && p.era && (p.era.year || p.era.ancient))?.id, name);
  expect(id, `${name} is in the data`).toBeTruthy();
  await page.goto(`/nearby#place=id:${encodeURIComponent(id)}`);
  await expect(page.locator("#inspectorTitle")).toHaveText(name.replace(/^Blue Plaque: /, ""));
}

async function expectPortrait(page, file) {
  const img = page.locator(`${BADGE} img`);
  await expect(img).toHaveCount(1);
  await expect(img).toHaveAttribute("src", file);
  await expect(img).toHaveAttribute("alt", "");
  await expect.poll(() => img.evaluate((i) => /** @type {HTMLImageElement} */ (i).complete && /** @type {HTMLImageElement} */ (i).naturalWidth)).toBeGreaterThan(0);
}

async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

// The picture is of the portrait, so it has to be wholly on screen when the picture is taken (a phone's sheet can cut it off).
async function settleOnPortrait(page) {
  await settle(page);
  const img = page.locator(`${BADGE} img`);
  await img.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await waitForUiToSettle(page);
  await expect(img).toBeInViewport({ ratio: 1 });
}

test.describe("a place's era badge", () => {
  test("a plaque with a sourced year shows the reign it began in, with that monarch's portrait", async ({ page }) => {
    await openPlaceNamed(page, "Blue Plaque: Sir Jacob Epstein");
    await expect(page.locator(BADGE)).toContainText("From 1933, in George V's reign.");
    await expectPortrait(page, "data/icons/monarchs/george-v.png");
  });

  test("a historic place with a sourced year shows its reign portrait", async ({ page }) => {
    await openPlaceNamed(page, "Chingford War Memorial");
    await expect(page.locator(BADGE)).toContainText("From 1921, in George V's reign.");
    await expectPortrait(page, "data/icons/monarchs/george-v.png");
  });

  test("an ancient site shows the history scroll and says it is older than 1066", async ({ page }) => {
    await openPlaceNamed(page, "Ambresbury Banks");
    await expect(page.locator(BADGE)).toContainText("Ancient site, from before 1066.");
    await expectPortrait(page, "data/icons/history.png");
    await expect(page.locator(`${BADGE} .tree-history-badge`)).toHaveCount(0);
  });

  test("a place with no sourced year shows no badge", async ({ page }) => {
    await setup(page, `/nearby#place=id:${PUB.id}`);
    await expect(page.locator(".place-detail")).toBeVisible();
    await expect(page.locator(BADGE)).toHaveCount(0);
  });

  test("snapshot: plaque detail, with a reign portrait", async ({ page }) => {
    await openPlaceNamed(page, "Blue Plaque: Sir Jacob Epstein");
    await expect(page.locator(BADGE)).toContainText("From 1933, in George V's reign.");
    await expectPortrait(page, "data/icons/monarchs/george-v.png");
    await settleOnPortrait(page);
    await expect(page).toHaveScreenshot("plaque-detail-reign-portrait.png", { fullPage: false });
  });

  test("at a 320px-wide phone the portrait sits inside the badge disc with no vertical offset", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openPlaceNamed(page, "Blue Plaque: Sir Jacob Epstein");
    await expectPortrait(page, "data/icons/monarchs/george-v.png");
    await waitForUiToSettle(page);
    await expect.poll(async () => {
      const r = await page.evaluate(() => {
        const b = document.querySelector("#inspectorBody .place-era .tree-history-badge").getBoundingClientRect();
        const i = document.querySelector("#inspectorBody .place-era .tree-history-badge img").getBoundingClientRect();
        return { left: i.left - b.left, top: i.top - b.top, right: b.right - i.right, bottom: b.bottom - i.bottom };
      });
      return Object.values(r).every((v) => v >= -0.5) && Math.abs(r.top) < 0.5 && r.bottom > -0.5;
    }).toBe(true);
  });

  test("the ancient-site scroll is the same size as a monarch's portrait", async ({ page }) => {
    const width = (selector) => page.locator(selector).evaluate((i) => i.getBoundingClientRect().width);
    await openPlaceNamed(page, "Ambresbury Banks");
    await expectPortrait(page, "data/icons/history.png");
    await waitForUiToSettle(page);
    await expect.poll(() => width(`${BADGE} > .tree-history-icon`)).toBe(80);
  });

  test("snapshot: plaque detail, with a reign portrait, dark theme", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await openPlaceNamed(page, "Blue Plaque: Sir Jacob Epstein");
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await expect(page.locator(BADGE)).toContainText("From 1933, in George V's reign.");
    await expectPortrait(page, "data/icons/monarchs/george-v.png");
    await settleOnPortrait(page);
    await expect(page).toHaveScreenshot("plaque-detail-reign-portrait-dark.png", { fullPage: false });
  });

  test("snapshot: historic place detail, with a reign portrait", async ({ page }) => {
    await openPlaceNamed(page, "Chingford War Memorial");
    await expect(page.locator(BADGE)).toContainText("From 1921, in George V's reign.");
    await expectPortrait(page, "data/icons/monarchs/george-v.png");
    await settleOnPortrait(page);
    await expect(page).toHaveScreenshot("historic-place-detail-reign-portrait.png", { fullPage: false });
  });

  test("snapshot: ancient site detail, with the history scroll", async ({ page }) => {
    await openPlaceNamed(page, "Ambresbury Banks");
    await expect(page.locator(BADGE)).toContainText("Ancient site, from before 1066.");
    await expectPortrait(page, "data/icons/history.png");
    await settleOnPortrait(page);
    await expect(page).toHaveScreenshot("ancient-site-detail-history-scroll.png", { fullPage: false });
  });
});
