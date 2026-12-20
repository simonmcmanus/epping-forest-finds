/**
 * The place tabs wait on data/towns.json, which every boot fetches: app.html preloads it so the download starts with
 * the page, and the loader's own fetch must be the request the preload serves (one network request, not two).
 * spec/spec-data-fetching.md "Towns preload".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi } = require("./helpers");

test("the towns file is preloaded and the loader's fetch reuses that one request", async ({ page }) => {
  const townRequests = [];
  page.on("request", (request) => { if (/\/data\/towns\.json(\?|$)/.test(request.url())) townRequests.push(request); });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => loadedTowns());

  const preload = await page.evaluate(() => {
    const link = document.querySelector('link[rel="preload"][href$="data/towns.json"]');
    return link ? { href: link.href, as: link.getAttribute("as"), crossorigin: link.hasAttribute("crossorigin") } : null;
  });
  expect(preload, "app.html preloads data/towns.json").not.toBeNull();
  expect(preload.as).toBe("fetch");
  expect(preload.crossorigin).toBe(true);
  expect(townRequests.map((request) => request.url())).toEqual([preload.href]);
});

test("icons below the first screen load lazily while the header icon loads at once", async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => loadedTowns());
  const loading = await page.evaluate(() => ({
    title: [...document.querySelectorAll(".inspector-title-emoji img")].map((img) => img.getAttribute("loading")),
    rows: [...document.querySelectorAll("#inspector .rail-chip img, #inspector .nearest-icon img")].map((img) => img.getAttribute("loading")),
  }));
  expect(loading.title.length).toBeGreaterThan(0);
  expect(loading.title.every((value) => value === "eager")).toBe(true);
  expect(loading.rows.length).toBeGreaterThan(0);
  expect(loading.rows.every((value) => value === "lazy")).toBe(true);
});
