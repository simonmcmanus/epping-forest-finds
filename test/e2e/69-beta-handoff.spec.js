// @ts-check
// Hand-offs from pages outside the app: the one-time "You're in the beta" welcome (beta.html leaves
// localStorage ff-beta-welcome-v1 = "pending") and the "Sign-in didn't work" notice (auth-callback sets the
// ff_signin_result=failed cookie). Baselines for the snapshot tests are written by CI, never by hand.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

const KEY = "ff-beta-welcome-v1";
const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

// Seeds once per tab (the init script runs on every load, and a reload must not re-arm the welcome).
async function seedWelcome(page, { community = true } = {}) {
  await page.route("**/api/features**", (route) => route.fulfill(json({ community })));
  await page.addInitScript((enabled) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("forest-finds-onboarding-v1", "done");
    localStorage.setItem("ff-features-v1", JSON.stringify({ community: enabled }));
    localStorage.setItem("ff-beta-welcome-v1", "pending");
  }, community);
  await mockCowApi(page);
}

async function open(page, path = "/nearby") {
  await gotoAndWaitForMap(page, path);
}

test.describe("beta welcome", () => {
  test("shows once with Community, focuses Open Community, and never returns", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    const dialog = page.getByRole("dialog", { name: "You're in the beta" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Community is now in your menu: star the finds you spot, see what others have found and earn points as you explore.");
    await expect(page.getByRole("button", { name: "Open Community" })).toBeFocused();
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe("shown");
    await page.getByRole("button", { name: "Got it" }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await page.waitForLoadState("load");
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test("Open Community goes to the Community screen", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await page.getByRole("button", { name: "Open Community" }).click();
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    await expect(page).toHaveURL(/\/community/);
    await expect(page.locator("#inspectorTitle")).toHaveText("Community");
  });

  test("Escape closes it", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await expect(page.getByRole("dialog", { name: "You're in the beta" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test("without Community it only offers Got it", async ({ page }) => {
    await seedWelcome(page, { community: false });
    await open(page);
    const dialog = page.getByRole("dialog", { name: "You're in the beta" });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("button", { name: "Open Community" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Got it" })).toBeFocused();
  });

  test("a device that was never sent from an invite sees nothing", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await open(page);
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test("a first visit still in onboarding does not get it, and keeps it for the next boot", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-beta-welcome-v1", "pending"));
    await mockCowApi(page);
    await open(page);
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe("pending");
  });

  test("snapshot: beta welcome, with Community", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await expect(page.getByRole("dialog", { name: "You're in the beta" })).toBeVisible();
    await expect(page).toHaveScreenshot("beta-welcome-community.png");
  });

  test("snapshot: beta welcome, without Community", async ({ page }) => {
    await seedWelcome(page, { community: false });
    await open(page);
    await expect(page.getByRole("dialog", { name: "You're in the beta" })).toBeVisible();
    await expect(page).toHaveScreenshot("beta-welcome-no-community.png");
  });
});

test.describe("sign-in failed notice", () => {
  async function seedFailure(page, context, baseURL) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await context.addCookies([{ name: "ff_signin_result", value: "failed", url: baseURL }]);
  }

  for (const path of ["/nearby", "/settings", "/community"]) {
    test(`shows once on ${path}, offers Try again to that screen, and clears the cookie`, async ({ page, context, baseURL }) => {
      await seedFailure(page, context, baseURL);
      await open(page, path);
      const notice = page.getByRole("alert").filter({ hasText: "Sign-in didn't work. Please try again." });
      await expect(notice).toBeVisible();
      await expect(notice.getByRole("link", { name: "Try again" })).toHaveAttribute("href", `/api/auth/login?return=${path}`);
      expect((await context.cookies()).some((c) => c.name === "ff_signin_result")).toBe(false);
      await page.reload();
      await page.waitForLoadState("load");
      await expect(page.locator("#signinFailedNotice")).toHaveCount(0);
    });
  }

  test("Dismiss removes it", async ({ page, context, baseURL }) => {
    await seedFailure(page, context, baseURL);
    await open(page);
    await page.getByRole("button", { name: "Dismiss" }).click();
    await expect(page.locator("#signinFailedNotice")).toHaveCount(0);
  });

  test("snapshot: sign-in failed notice", async ({ page, context, baseURL }) => {
    await seedFailure(page, context, baseURL);
    await open(page, "/settings");
    await expect(page.getByRole("alert").filter({ hasText: "Sign-in didn't work" })).toBeVisible();
    await expect(page).toHaveScreenshot("signin-failed-notice.png");
  });
});
