/**
 * On a stop walk the header (title, kicker, icon, Walks pill) and the progress row are static across a Next step: same nodes, no text,
 * child or attribute change in them, only the yellow marker slides (a bar's own here/done state and an arrow's disabled state are the only attributes that move). The Walks pill sits at the far right of the header.
 * spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

async function openStop(page) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/walks/save-the-forest");
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.locator("[data-walk-stop='0']").click();
  await expect(page.locator(".walk-stop-panel")).toBeVisible();
  await waitForUiToSettle(page);
}

test("the walk header and progress row do not change text, children or attributes when stepping to the next stop", async ({ page }) => {
  await openStop(page);
  const before = await page.locator("#inspectorTitle").innerText();
  const geometry = () => page.evaluate(() => ["#inspectorTitle", "#inspectorType", ".panel-header .town-crumb-link", ".panel-header .inspector-title-emoji", ".walk-segments-row", ".walk-segment"].map((q) => {
    const r = document.querySelector(q).getBoundingClientRect();
    return [q, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(" ");
  }));
  const boxesBefore = await geometry();
  await page.evaluate(() => {
    window.__changes = [];
    const header = document.querySelector(".inspector-title-section");
    const row = document.querySelector(".walk-segments-row");
    header.dataset.keep = "1";
    row.dataset.keep = "1";
    const watch = (label, node, skip) => new MutationObserver((records) => records.forEach((r) => {
      if (skip && skip(r)) return;
      window.__changes.push(`${label}: ${r.type} ${r.attributeName || ""} on ${r.target.id || r.target.className}`);
    })).observe(node, { childList: true, subtree: true, characterData: true, attributes: true });
    watch("header", header);
    // Only the marker may move: its transform animation is not a DOM change, but its inline index may be.
    watch("row", row, (r) => r.type === "attributes" && ["class", "aria-current", "disabled", "style", "data-index"].includes(r.attributeName));
  });
  await page.getByRole("button", { name: "Next stop" }).click();
  await page.waitForTimeout(700);
  const after = await page.evaluate(() => ({
    title: document.getElementById("inspectorTitle").innerText,
    header: document.querySelector(".inspector-title-section").dataset.keep === "1",
    row: document.querySelector(".walk-segments-row").dataset.keep === "1",
    changes: window.__changes,
  }));
  expect(after.title).toBe(before);
  expect(await geometry(), "the header and row keep their place and size").toEqual(boxesBefore);
  expect(after.header, "the same header node").toBe(true);
  expect(after.row, "the same progress row node").toBe(true);
  expect(after.changes, "nothing in the header or row changed").toEqual([]);
});

test("the Walks pill sits at the far right of the walk header", async ({ page }) => {
  await openStop(page);
  const pill = await page.locator(".panel-header .town-crumb-link").boundingBox();
  const edge = await page.evaluate(() => {
    const box = document.querySelector(".panel-header").getBoundingClientRect();
    const space = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--space-4"));
    return { right: box.right - space };
  });
  expect(Math.abs(pill.x + pill.width - edge.right), "pill right edge at the header's right padding edge").toBeLessThanOrEqual(2);
  // The navigation arrow, when it shows, sits under the pill rather than beside or over it.
  const arrow = page.locator(".panel-header .title-compass-arrow:not([hidden])");
  if (await arrow.count()) expect((await arrow.boundingBox()).y, "the arrow is below the pill").toBeGreaterThanOrEqual(pill.y + pill.height - 1);
});
