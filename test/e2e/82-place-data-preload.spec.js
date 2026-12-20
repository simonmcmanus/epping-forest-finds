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

test("the first-screen places, forest outline and tree index start with the page and each is fetched once", async ({ page }) => {
  const counts = new Map();
  page.on("request", (request) => {
    const match = /\/(data\/(?:local-landmarks-[a-z]+\.geojson|forest-outline\.json|trees\/index\.json))(\?|$)/.exec(request.url());
    if (match) counts.set(match[1], (counts.get(match[1]) || 0) + 1);
  });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => loadedTowns() && loadStepStatus.get("places") === "done" && state.forestOutline && state.forestOutline.length > 0);

  const expected = await page.evaluate(() => [...LANDMARK_URLS, FOREST_OUTLINE_URL, TREE_CHUNK_INDEX_URL]);
  expect(expected.length).toBe(9);
  const preloads = await page.evaluate(() => [...document.querySelectorAll('link[rel="preload"][as="fetch"]')]
    .map((link) => ({ href: link.getAttribute("href"), crossorigin: link.hasAttribute("crossorigin") })));
  for (const url of expected) {
    expect(preloads, `${url} is preloaded with the loader's fetch mode`).toContainEqual({ href: url, crossorigin: true });
    expect(counts.get(url), `${url} is requested once, not once for the preload and again for the loader`).toBe(1);
  }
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
