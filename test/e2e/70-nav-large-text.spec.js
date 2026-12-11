// @ts-check
// At a large root text size (browser text zoom, 200%) the main navigation tab labels stay apart and
// the inspector sheet clears the nav bar instead of sliding under it.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

const LARGE_ROOT = "200%";

async function enlargeText(page) {
  await page.addStyleTag({ content: `html { font-size: ${LARGE_ROOT} !important; }` });
  // Let layout settle after the root size change.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function labelRects(page) {
  return page.evaluate(() => [...document.querySelectorAll(".inspector-actions > :is(button, a) .nav-label")]
    .filter((el) => el.getClientRects().length)
    .map((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right }; }));
}

function expectNoOverlap(rects) {
  expect(rects.length).toBeGreaterThanOrEqual(4);
  const sorted = [...rects].sort((a, b) => a.left - b.left);
  for (let i = 1; i < sorted.length; i++) expect(sorted[i].left).toBeGreaterThanOrEqual(sorted[i - 1].right - 0.5);
}

test("desktop: nav tab labels do not overlap at 200% text", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setup(page, "/nearby");
  await enlargeText(page);
  expectNoOverlap(await labelRects(page));
});

test("desktop: the inspector sheet starts below the nav bar at 200% text", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setup(page, "/nearby");
  await enlargeText(page);
  const gap = await page.evaluate(() => document.getElementById("inspector").getBoundingClientRect().top
    - document.querySelector(".inspector-actions").getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(0);
});

test("phone: the inspector sheet stays above the nav bar at 200% text", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, "/nearby");
  await enlargeText(page);
  const gap = await page.evaluate(() => document.querySelector(".inspector-actions").getBoundingClientRect().top
    - document.getElementById("inspector").getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(0);
});
