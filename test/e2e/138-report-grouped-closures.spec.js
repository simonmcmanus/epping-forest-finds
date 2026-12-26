// Weekly report: a line's planned closures share one card, listed in date order.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");

const EDITION = "/reports/epping-forest-ledger-2026-12-19.html";

// The edition with a strike among its Weaver line closures, marked up as render_report.py writes it.
const strikeEdition = () => fs.readFileSync(path.join(__dirname, "../..", EDITION), "utf8")
  .replace(/(<h3>Weaver line \(London Overground\): 7 planned closures<\/h3>)(<\/div><ul class="closures">(?:<li>.*?<\/li>)??<li>)/s,
    '$1<span class="status-label warning">Strike</span>$2Strike: ');

// The cookie question is already answered, so its banner cannot sit over the card.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ff-cookie-consent", "denied"));
});

const centralCards = (page) => page.locator("#road .card").filter({ has: page.getByRole("heading", { name: /^Central line/ }) });
const weaverCards = (page) => page.locator("#road .card").filter({ has: page.getByRole("heading", { name: /^Weaver line/ }) });
const WEAVER_TITLE = "Weaver line (London Overground): 7 planned closures";

test("the report lists all of a line's planned closures on one card", async ({ page }) => {
  await page.goto(EDITION);
  const card = weaverCards(page);
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("heading")).toHaveText(WEAVER_TITLE);
  const items = card.getByRole("listitem");
  await expect(items).toHaveCount(7);
  await expect(items.first()).toContainText("Monday 21 and Tuesday 22 December");
  await expect(items.last()).toContainText("Monday 15, Tuesday 16");
  await expect(page.locator(".stat").filter({ hasText: "Road & access changes" }).locator(".n")).toHaveText("7");
});

test("the report leaves out Central line closures west of Tottenham Court Road", async ({ page }) => {
  await page.goto(EDITION);
  const card = centralCards(page);
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Christmas Day, 25 December, no service on any line");
  await expect(page.locator("#road")).not.toContainText(/Marble Arch|Ealing Broadway|West Ruislip|Northolt/);
});

test("snapshot: ledger card listing a line's planned closures", async ({ page }) => {
  await page.goto(EDITION);
  await page.evaluate(() => document.fonts?.ready);
  const card = weaverCards(page);
  await expect(card.getByRole("heading")).toHaveText(WEAVER_TITLE);
  await expect(card.getByRole("listitem")).toHaveCount(7);
  await expect(page.locator("#cookieConsentBanner")).toHaveCount(0);
  await expect(card).toHaveScreenshot("ledger-grouped-closures.png");
});

test("snapshot: ledger grouped closures card, with a strike", async ({ page }) => {
  await page.route(`**${EDITION}`, (route) => route.fulfill({ contentType: "text/html", body: strikeEdition() }));
  await page.goto(EDITION);
  await page.evaluate(() => document.fonts?.ready);
  const card = weaverCards(page);
  await expect(card.getByText("Strike", { exact: true })).toBeVisible();
  await expect(card.getByRole("heading")).toHaveText(WEAVER_TITLE);
  await expect(card.getByRole("listitem")).toHaveCount(7);
  await expect(card.getByRole("listitem").first()).toContainText("Strike: ");
  await expect(page.locator("#cookieConsentBanner")).toHaveCount(0);
  await expect(card).toHaveScreenshot("ledger-grouped-closures-strike.png");
});
