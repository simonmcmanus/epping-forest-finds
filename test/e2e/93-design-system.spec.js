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
  await expect(page.locator(".nearest-item").first()).toBeVisible();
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
    const box = await tab.boundingBox();
    expect(box && box.height).toBeLessThan(60);
  });

  test("the theme buttons switch the page between light and dark", async ({ page }) => {
    await open(page, "light");
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.getByRole("button", { name: "Light", exact: true }).click();
    const light = await background();
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    expect(await background()).not.toBe(light);
  });

  test("asks search engines not to index it", async ({ page }) => {
    await page.goto("/design-system/");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });

  for (const scheme of ["light", "dark"]) {
    test(`snapshot: design system, ${scheme}`, async ({ page }) => {
      await open(page, scheme);
      await page.getByRole("button", { name: scheme === "dark" ? "Dark" : "Light", exact: true }).click();
      await expect(page).toHaveScreenshot(`design-system-${scheme}.png`, { fullPage: false });
    });
  }
});
