/**
 * Opening a tree's panel from a walk, and Back/Forward between the walk and the tree, keep the walk header exactly as it is
 * (same nodes, same place, same size, fully opaque, nothing ghosting over it): only the body changes. The same as a stop.
 * spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const WALKS = ["save-the-forest", "golden-hill-trail"];

async function openWalk(page, walkId) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, `/walks/${walkId}`);
  await page.waitForFunction(() => loadedWalks() && walkCheckpointsData);
  await waitForUiToSettle(page);
}

// Samples the header every frame for the next second: node identity, box, opacity, transform, visible title text, ghost headers.
async function startSampler(page) {
  await page.evaluate(() => {
    const header = document.querySelector(".inspector-title-section");
    header.dataset.keep = "1";
    const title = document.getElementById("inspectorTitle");
    const nodes = [".inspector-title-section", "#inspectorTitle", "#inspectorType", ".panel-header .town-crumb-link", ".panel-header .inspector-title-emoji"];
    const frames = [];
    const mutations = [];
    new MutationObserver((records) => records.forEach((r) => {
      if (r.type === "attributes" && r.attributeName === "class" && r.target.matches && r.target.matches("#inspector")) return;
      mutations.push(`${r.type} ${r.attributeName || ""} on ${r.target.id || r.target.className}`);
    })).observe(header, { childList: true, subtree: true, characterData: true, attributes: true });
    const start = performance.now();
    const tick = () => {
      const row = {};
      for (const q of nodes) {
        const node = document.querySelector(q);
        if (!node) { row[q] = "missing"; continue; }
        const r = node.getBoundingClientRect();
        const cs = getComputedStyle(node);
        // A tree panel keeps the room at the right for the arrow, as a stop does (css .is-walk-stop), so the text box is narrower; the text itself must not move or re-wrap.
        const width = q === "#inspectorTitle" || q === "#inspectorType" ? "-" : Math.round(r.width);
        row[q] = [Math.round(r.x), Math.round(r.y), width, Math.round(r.height), cs.opacity, cs.transform, cs.visibility].join("|");
      }
      row.kept = document.querySelector(".inspector-title-section").dataset.keep === "1";
      row.title = title.textContent;
      row.ghostHeaders = Array.from(document.querySelectorAll(".inspector-screen-ghost .inspector-title-section")).filter((n) => getComputedStyle(n).visibility !== "hidden").length;
      frames.push(row);
      if (performance.now() - start < 900) requestAnimationFrame(tick); else window.__done = true;
    };
    window.__sample = { frames, mutations };
    window.__done = false;
    requestAnimationFrame(tick);
  });
}

async function collect(page) {
  await page.waitForFunction(() => window.__done === true);
  return page.evaluate(() => window.__sample);
}

function expectStatic(sample) {
  const first = sample.frames[0];
  expect(sample.frames.length).toBeGreaterThan(1);
  for (const frame of sample.frames) expect(frame, "the header is the same in every frame").toEqual(first);
  expect(sample.frames.every((f) => f.kept), "the same header node").toBe(true);
  expect(sample.frames.every((f) => f.ghostHeaders === 0), "no ghost header").toBe(true);
  expect(sample.mutations, "nothing in the header was rewritten").toEqual([]);
}

for (const walkId of WALKS) {
  test(`${walkId}: opening a tree, Back and Forward leave the walk header untouched`, async ({ page }) => {
    await openWalk(page, walkId);
    await expect(page.locator("#inspectorBody [data-walk-checkpoint]").first()).toBeAttached();
    await startSampler(page);
    // dispatchEvent: a real click would first scroll the panel to the row, moving the header before the tap.
    await page.locator("#inspectorBody [data-walk-checkpoint]").first().dispatchEvent("click");
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    expectStatic(await collect(page));
    await waitForUiToSettle(page);

    await startSampler(page);
    await page.goBack();
    await expect(page.locator(".walk-checkpoint-panel")).toHaveCount(0);
    expectStatic(await collect(page));
    await waitForUiToSettle(page);

    await startSampler(page);
    await page.goForward();
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    expectStatic(await collect(page));
  });
}
