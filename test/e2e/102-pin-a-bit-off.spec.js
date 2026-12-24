// @ts-check
// "Pin a bit off": the tree is there but its pin is a little out. The walker's own fix is sent with the check.
// Baselines for the "snapshot:" tests are written by CI, never by hand.
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, waitForUiToSettle } = require("./helpers");

const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
const FROZEN_NOW = new Date("2026-06-15T10:00:00Z");

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(FROZEN_NOW);
  await page.route("**/api/community/overlay", (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
});

// Opens the tree with the walker `metres` north of its listed pin, and unfolds the alternatives.
async function openChoices(page, context, metres, accuracy = 8) {
  await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  const listed = await page.evaluate((record) => {
    const tree = state.trees.find((t) => String(t.recordNumber) === record);
    return { latitude: tree.latitude, longitude: tree.longitude };
  }, FIXTURE_TREE.recordNumber);
  const here = { latitude: listed.latitude + metres / 110540, longitude: listed.longitude };
  await context.setGeolocation({ ...here, accuracy });
  await page.waitForFunction((lat) => Math.abs((state.rawUserLocation || {}).latitude - lat) < 1e-6, here.latitude);
  const card = page.locator("#inspectorBody .community-check");
  const quiet = card.locator(".community-quiet-toggle");
  if (await quiet.isVisible()) await quiet.click();
  await waitForUiToSettle(page);
  await card.locator(".community-or").click();
  await waitForUiToSettle(page);
  return { card, here, choice: card.getByRole("button", { name: /Pin a bit off/ }) };
}

test.describe("Pin a bit off", () => {
  test("a walker beside the tree sends their own position with the check", async ({ page, context }) => {
    const posted = [];
    await page.route("**/api/community/report", (route) => { posted.push(route.request().postDataJSON()); return route.fulfill(json({ ok: true })); });
    const { choice, here } = await openChoices(page, context, 18);
    await choice.click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toMatchObject({ status: "VERIFIED_OFFSET", accuracy: 8 });
    expect(posted[0].newLat).toBeCloseTo(here.latitude, 5);
    expect(posted[0].lat).toBe(posted[0].newLat);
    await expect(page.locator(".nearest-item.is-verified")).toBeVisible();
  });

  test("says it works within 30m of the pin and logs your position", async ({ page, context }) => {
    const { choice } = await openChoices(page, context, 8);
    await expect(choice).toContainText("Tree is here, within 30m (logs your position)");
  });

  test("on a small phone the refusal is on screen without scrolling", async ({ page, context }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const { card, choice } = await openChoices(page, context, 80);
    await choice.click();
    await expect(card.locator(".community-status")).toContainText("more than 30m from the pin");
    await expect(card.locator(".community-status")).toBeInViewport({ ratio: 0.95 });
    const uncovered = await card.locator(".community-status").evaluate((el) => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    });
    expect(uncovered).toBe(true);
  });

  test("too far from the listed spot sends nothing and points at the correction", async ({ page, context }) => {
    let sent = 0;
    await page.route("**/api/community/report", (route) => { sent += 1; return route.fulfill(json({ ok: true })); });
    const { card, choice } = await openChoices(page, context, 80);
    await choice.click();
    await expect(card.locator(".community-status")).toContainText("Use “I'm standing next to this tree” instead.");
    expect(sent).toBe(0);
  });

  test("snapshot: tree check, the choices including Pin a bit off", async ({ page, context }) => {
    const { card } = await openChoices(page, context, 8);
    await expect(card).toHaveScreenshot("community-pin-off-choices.png");
  });

  test("snapshot: tree check, Pin a bit off refused too far from the listed spot", async ({ page, context }) => {
    const { card, choice } = await openChoices(page, context, 80);
    await choice.click();
    await expect(card.locator(".community-status")).not.toBeEmpty();
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("community-pin-off-too-far.png");
  });

  test("snapshot: tree page after reporting Pin a bit off", async ({ page, context }) => {
    await page.route("**/api/community/report", (route) => route.fulfill(json({ ok: true })));
    const { choice } = await openChoices(page, context, 18);
    await choice.click();
    await expect(page.locator(".nearest-item.is-verified")).toBeVisible();
    await page.evaluate((hash) => { location.hash = `tree=${hash}`; }, FIXTURE_TREE.hashKey);
    await expect(page.locator("#inspectorBody .community-mine")).toContainText("Verified here, pin a bit off");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .community-check")).toHaveScreenshot("community-pin-off-reported.png");
  });
});
