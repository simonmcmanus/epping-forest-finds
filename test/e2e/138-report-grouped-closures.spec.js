// Weekly report: a line's planned closures share one card, listed in date order.
const { test, expect } = require("@playwright/test");

const EDITION = "/reports/epping-forest-ledger-2026-12-19.html";

const centralCards = (page) => page.locator("#road .card").filter({ has: page.getByRole("heading", { name: /^Central line/ }) });

test("the report lists all of a line's planned closures on one card", async ({ page }) => {
  await page.goto(EDITION);
  const card = centralCards(page);
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("heading")).toHaveText("Central line: 7 planned closures");
  const items = card.getByRole("listitem");
  await expect(items).toHaveCount(7);
  await expect(items.first()).toContainText("Christmas Day, 25 December");
  await expect(items.last()).toContainText("Sunday 31 January, from 0445");
  await expect(page.locator(".stat").filter({ hasText: "Road & access changes" }).locator(".n")).toHaveText("7");
});

test("snapshot: ledger card listing a line's planned closures", async ({ page }) => {
  await page.goto(EDITION);
  await page.evaluate(() => document.fonts?.ready);
  await expect(centralCards(page)).toHaveScreenshot("ledger-grouped-closures.png");
});
