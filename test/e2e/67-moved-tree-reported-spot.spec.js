// @ts-check
// A tree people say has moved: the tree's page shows where they say it is beside the official record, a walker at
// that spot can verify it there (+10 stars), and the Nearby list offers it where people say it is. The overlay and the
// report endpoint are mocked at the network boundary; the walker's position is moved with the browser's geolocation.
// Baselines for the "snapshot:" tests are written by CI, never by hand.
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const OVERLAY_URL = "**/api/community/overlay";
const REPORT_URL = "**/api/community/report";
const FROZEN_NOW = new Date("2026-06-15T10:00:00Z");
const TARGET = `tree:${FIXTURE_TREE.recordNumber}`;
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(FROZEN_NOW);
  await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
});

// The fixture tree's own position, and a reported spot 120 m north of it.
async function movedSpots(page) {
  const listed = await page.evaluate((record) => {
    const tree = state.trees.find((t) => String(t.recordNumber) === record);
    return { latitude: tree.latitude, longitude: tree.longitude };
  }, FIXTURE_TREE.recordNumber);
  return { listed, reported: { latitude: listed.latitude + 120 / 110540, longitude: listed.longitude } };
}

// The shared overlay as the service worker hands it to an open page.
async function pushMoved(page, spots, extra = {}) {
  const entry = { s: "questioned", st: "MOVED", n: 2, t: 1, tlat: spots.listed.latitude, tlon: spots.listed.longitude, lat: spots.reported.latitude, lon: spots.reported.longitude, ...extra };
  await page.evaluate(({ target, value }) => {
    const data = { generatedAt: Date.now(), entries: { [target]: value } };
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "COMMUNITY_UPDATED", data } }));
  }, { target: TARGET, value: entry });
}

async function walkTo(page, context, at) {
  await context.setGeolocation({ latitude: at.latitude, longitude: at.longitude, accuracy: 8 });
}

async function openMovedTree(page, context, walkerAt) {
  await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  const spots = await movedSpots(page);
  await walkTo(page, context, walkerAt === "reported" ? spots.reported : spots.listed);
  await pushMoved(page, spots);
  await expect(page.locator(".community-moved")).toBeVisible();
  return spots;
}

test.describe("A tree people say has moved", () => {
  test("its page explains it, shows the two spots and asks a walker far from the reported spot to walk there", async ({ page, context }) => {
    await openMovedTree(page, context, "listed");
    const block = page.locator(".community-moved");
    await expect(block).toContainText("Questioned by the community");
    await expect(block).toContainText("People say this tree is at a different place from where the register has it.");
    await expect(block).toContainText("The official record is unchanged.");
    await expect(block).toContainText("2 people have reported it");
    const figure = block.getByRole("img", { name: "Where people say this tree is" });
    await expect(figure).toBeVisible();
    await expect(block.getByRole("button", { name: "See the reported spot" })).toBeVisible();
    await expect(block.getByRole("link", { name: "Open in Maps" })).toBeVisible();
    const verify = block.getByRole("button", { name: /Verify the new location/ });
    await expect(verify).toContainText("+10");
    await expect(verify).toHaveAttribute("aria-disabled", "true");
    await expect(block.locator("[data-moved-guide]")).toContainText(/Walk to the reported spot to verify it, \d+ m away/);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
  });

  test("a walker at the reported spot can verify it, and the report names the listed spot and their own fix", async ({ page, context }) => {
    const posted = [];
    await page.route(REPORT_URL, async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill(json({ ok: true }));
    });
    const spots = await openMovedTree(page, context, "reported");
    const block = page.locator(".community-moved");
    await expect(block.locator("[data-moved-guide]")).toContainText("You're at the reported spot. You can verify it now.");
    const verify = block.getByRole("button", { name: /Verify the new location/ });
    await expect(verify).not.toHaveAttribute("aria-disabled", "true");
    await verify.click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toMatchObject({ kind: "tree", target: TARGET, status: "MOVED_CONFIRMED", accuracy: 8 });
    expect(posted[0].targetLat).toBeCloseTo(spots.listed.latitude, 5);
    expect(posted[0].targetLon).toBeCloseTo(spots.listed.longitude, 5);
    expect(posted[0].lat).toBeCloseTo(spots.reported.latitude, 4);
    expect(posted[0].lon).toBeCloseTo(spots.reported.longitude, 4);
    expect(posted[0].newLat).toBeUndefined();
    // The saved report shows in Your Finds, as the other checks do.
    const local = await page.evaluate(() => communityReadLocal());
    expect(local[TARGET].status).toBe("MOVED_CONFIRMED");
  });

  test("tapping the action while still walking there sends nothing and repeats the guidance", async ({ page, context }) => {
    let sent = 0;
    await page.route(REPORT_URL, (route) => { sent += 1; return route.fulfill(json({ ok: true })); });
    await openMovedTree(page, context, "listed");
    await page.locator(".community-moved-verify-btn").click({ force: true });
    await expect(page.locator(".community-moved-status")).toContainText("Walk to the reported spot to verify it");
    expect(sent).toBe(0);
  });

  test("the Nearby list offers it where people say it is, with Reported here and the +10 stars", async ({ page, context }) => {
    await setup(page, "/nearby");
    const spots = await movedSpots(page);
    await walkTo(page, context, spots.reported);
    await pushMoved(page, spots);
    const row = page.locator(".nearest-item.is-moved-offer");
    await expect(row).toBeVisible();
    await expect(row).toContainText("Reported here");
    await expect(row).toContainText("+10");
    await expect(row.getByRole("img", { name: "10 stars" })).toBeVisible();
  });

  test("snapshot: tree page, moved by the community, walker far from the reported spot", async ({ page, context }) => {
    await openMovedTree(page, context, "listed");
    await page.locator(".community-moved").scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-moved-far.png", { fullPage: false });
  });

  test("snapshot: tree page, moved by the community, walker at the reported spot", async ({ page, context }) => {
    await openMovedTree(page, context, "reported");
    await expect(page.locator("[data-moved-guide]")).toContainText("You're at the reported spot");
    await page.locator(".community-moved").scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-moved-at-spot.png", { fullPage: false });
  });

  test("snapshot: nearby, a moved tree offered at its reported spot", async ({ page, context }) => {
    await setup(page, "/nearby");
    const spots = await movedSpots(page);
    await walkTo(page, context, spots.reported);
    await pushMoved(page, spots);
    await expect(page.locator(".nearest-item.is-moved-offer")).toBeVisible();
    await page.locator(".nearest-item.is-moved-offer").scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-moved-offer.png", { fullPage: false });
  });
});
