// @ts-check
const { test, expect } = require("@playwright/test");

const SECTIONS = [
  "Spacing", "Colours", "Typography", "Radii and shadows", "Motion",
  "Panel header", "Section tabs", "Nearby tile", "Walk tile", "Buttons", "Sheets and modals",
];

async function open(page, scheme) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto("/design-system/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // Demos are drawn by script; wait for the last section's real components.
  await expect(page.locator("html[data-ds-ready]")).toBeAttached();
  await page.evaluate(() => document.fonts && document.fonts.ready);
}

test.describe("Design system page", () => {
  test("shows a heading for every foundation and component section", async ({ page }) => {
    await open(page, "light");
    for (const name of SECTIONS) {
      await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeAttached();
    }
  });

  test("keeps the section tab labels on one line", async ({ page }) => {
    await open(page, "light");
    const tab = page.locator(".town-tab", { hasText: "Places" }).first();
    await tab.scrollIntoViewIfNeeded();
    const { height, lineHeight } = await tab.evaluate((el) => ({ height: el.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.5 }));
    // One line of text plus its padding: well under two lines' worth on top of the line itself.
    expect(height).toBeLessThan(lineHeight * 2.5);
  });

  test("the theme buttons switch the page between light and dark", async ({ page }) => {
    await open(page, "light");
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const light = page.getByRole("button", { name: "Light", exact: true });
    const dark = page.getByRole("button", { name: "Dark", exact: true });
    await light.click();
    await expect(light).toHaveAttribute("aria-pressed", "true");
    const lightBg = await background();
    await dark.click();
    await expect(dark).toHaveAttribute("aria-pressed", "true");
    await expect(light).toHaveAttribute("aria-pressed", "false");
    expect(await background()).not.toBe(lightBg);
  });

  test("a section shows one example until it is opened, and a deep link opens it", async ({ page }) => {
    await open(page, "light");
    const toggle = page.getByRole("button", { name: "Section tabs", exact: true });
    const demos = page.locator("#section-tabs .ds-demo");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(demos.first()).toBeVisible();
    await expect(demos.nth(1)).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(demos.nth(1)).toBeVisible();
    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect(demos.nth(1)).toBeHidden();
    await page.goto("/design-system/#nearby-tile");
    await expect(page.locator("html[data-ds-ready]")).toBeAttached();
    await expect(page.getByRole("button", { name: "Nearby tile", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#nearby-tile .ds-demo").nth(1)).toBeVisible();
    await page.getByRole("button", { name: "Collapse all" }).click();
    await page.locator("#nearby-tile").getByRole("button", { name: /Show all \d+ variants/ }).click();
    await expect(page.locator("#nearby-tile .ds-demo").nth(1)).toBeVisible();
    await page.getByRole("button", { name: "Expand all" }).click();
    await expect(demos.nth(1)).toBeVisible();
  });

  test("the URL hash records the section in view and the open sections, and a refresh returns there", async ({ page }) => {
    await open(page, "light");
    await page.getByRole("button", { name: "Section tabs", exact: true }).click();
    await page.getByRole("button", { name: "Nearby tile", exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, document.getElementById("walk-tile").getBoundingClientRect().top + window.scrollY + 150));
    await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#walk-tile&open=section-tabs,nearby-tile&y=\d+$/);
    const walkTop = () => page.evaluate(() => Math.round(document.getElementById("walk-tile").getBoundingClientRect().top));
    const before = await walkTop();
    const historyLength = await page.evaluate(() => history.length);
    await page.reload();
    await expect(page.locator("html[data-ds-ready]")).toBeAttached();
    await expect(page.getByRole("button", { name: "Section tabs", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("button", { name: "Nearby tile", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect.poll(walkTop).toBeGreaterThan(before - 3);
    expect(await walkTop()).toBeLessThan(before + 3);
    // A second refresh must not drift.
    await page.reload();
    await expect(page.locator("html[data-ds-ready]")).toBeAttached();
    await expect.poll(walkTop).toBeGreaterThan(before - 3);
    expect(await walkTop()).toBeLessThan(before + 3);
    expect(await page.evaluate(() => history.length)).toBe(historyLength);
    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect.poll(() => page.evaluate(() => location.hash)).not.toContain("open=");
  });

  test("the Icons section opens from #icons and shows a known icon on both panels with where it is used", async ({ page }) => {
    await page.goto("/design-system/#icons");
    await expect(page.locator("html[data-ds-ready]")).toBeAttached();
    await expect(page.getByRole("button", { name: "Icons", exact: true })).toHaveAttribute("aria-expanded", "true");
    const group = page.getByRole("heading", { level: 3, name: /^Status and rewards/ });
    await expect(group).toBeVisible();
    await expect(page.locator("#icons .ds-icon-where", { hasText: "points coin beside every +N chip" })).toBeVisible();
    const card = page.locator('#icons .ds-icon-card[data-icon="data/icons/tick.png"]');
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator(".ds-icon-panel")).toHaveCount(2);
    await expect(card.locator("img").first()).toBeVisible();
    await expect.poll(() => card.locator("img").first().evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(card).toContainText("Used in");
    // An inline SVG renders as markup, with its source file and where it is used.
    const rail = page.locator('#icons .ds-icon-card[data-icon="rail-chevron"]');
    await rail.scrollIntoViewIfNeeded();
    await expect(rail.locator(".ds-icon-panel svg")).toHaveCount(2);
    await expect(rail).toContainText("js/app.js");
    await expect(rail).toContainText("Nearby category chip");
  });

  const SNAPSHOT_SECTIONS = [
    "spacing", "colours", "typography", "radii-shadows", "motion", "panel-header", "section-tabs", "nearby-tile",
    "walk-tile", "stats", "filters", "buttons", "sheets-modals", "headings", "list-cta", "shields-badges", "icons", "states", "coins-to-earn", "radius-gesture-label",
  ];
  for (const scheme of ["light", "dark"]) {
    for (const id of SNAPSHOT_SECTIONS) {
      test(`snapshot: design system sections, ${scheme}, ${id}`, async ({ page }) => {
        await open(page, scheme);
        await page.getByRole("button", { name: scheme === "dark" ? "Dark" : "Light", exact: true }).click();
        await expect(page.locator("html[data-ds-ready]")).toBeAttached();
        await page.getByRole("button", { name: "Expand all" }).click();
        const section = page.locator(`#${id}`);
        await section.scrollIntoViewIfNeeded();
        await expect(section).toHaveScreenshot(`design-system-${id}-${scheme}.png`);
      });
    }
  }
});
