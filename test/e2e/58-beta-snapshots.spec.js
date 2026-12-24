// @ts-check
// Visual snapshots of every beta screen and state: the /beta/<code> sign-in page (desktop and mobile) and
// the admin Beta page (desktop only). Baselines are written by CI, never by hand. Auth0, the redeem
// function and the admin API are all mocked at the network edge, so nothing depends on time or the network.
const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
const NEVER = () => new Promise(() => {});
// The link text is inline in the status line, so it cannot be masked on its own. Swap the browser origin for a
// fixed one in the text nodes, so the image is the same on every host (local, CI).
async function fixOrigin(panel) {
  await panel.locator("#adminBetaStatus").evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) n.nodeValue = n.nodeValue.split(location.origin).join("https://example.test");
  });
}

async function mockMe(page, signedIn) {
  await page.route("**/api/auth/me", (route) => json(route, 200, signedIn ? { signedIn: true, name: "Sam" } : { signedIn: false }));
}
async function mockRedeem(page, status, body) {
  await page.route("**/api/beta/redeem", (route) => json(route, status, body));
}
async function capture(page, name) {
  await expect(page.locator("#message")).not.toHaveText("");
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

test.describe("Beta sign-in page snapshots", () => {
  test("snapshot: beta page, checking your sign-in", async ({ page }) => {
    await page.route("**/api/auth/me", NEVER);
    await page.goto("/beta/a234e");
    await expect(page.locator("#message")).toHaveText("Checking your sign-in…");
    await capture(page, "beta-checking.png");
  });

  test("snapshot: beta page, signed out", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
    await expect(page.getByText("Sign in to check trees and earn coins.", { exact: true })).toBeVisible();
    await capture(page, "beta-signed-out.png");
  });

  test("snapshot: beta page, invite greeting the tester by name", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e#Mary%20Jane");
    await expect(page.locator("#eyebrow")).toHaveText("You’re invited, Mary Jane");
    await capture(page, "beta-signed-out-greeted.png");
  });

  test.describe("greeting, dark", () => {
    test.use({ colorScheme: "dark" });
    test("snapshot: beta page, invite with a long name, dark", async ({ page }) => {
      await mockMe(page, false);
      await page.goto(`/beta/a234e#${"W".repeat(30)}`);
      await expect(page.locator("#eyebrow")).toHaveText(`You’re invited, ${"W".repeat(30)}`);
      await capture(page, "beta-signed-out-greeted-long-dark.png");
    });
  });

  test.describe("in-app browser", () => {
    test.use({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 340.0.0.0" });

    test("snapshot: beta page, invite in an in-app browser", async ({ page }) => {
      await mockMe(page, false);
      await page.goto("/beta/a234e");
      await expect(page.getByText("Signing in with Google? Open this page in Safari first.", { exact: true })).toBeVisible();
      await capture(page, "beta-signed-out-in-app.png");
    });
  });

  test("snapshot: beta page, joining", async ({ page }) => {
    await mockMe(page, true);
    await page.route("**/api/beta/redeem", NEVER);
    await page.goto("/beta/a234e");
    await expect(page.locator("#message")).toHaveText("Joining the beta…");
    await capture(page, "beta-joining.png");
  });

  test("snapshot: beta page, success opening Nearby", async ({ page }) => {
    await mockMe(page, true);
    await mockRedeem(page, 200, { ok: true });
    // The redirect target answers 204 No Content, which leaves the page where it is on the success message.
    await page.route("**/nearby", (route) => route.fulfill({ status: 204 }));
    await page.goto("/beta/a234e", { waitUntil: "commit" });
    await expect(page.locator("#message")).toHaveText("Opening Nearby…");
    await capture(page, "beta-success.png");
  });

  test("snapshot: beta page, code already used by another account", async ({ page }) => {
    await mockMe(page, true);
    await mockRedeem(page, 409, { error: "That beta link has already been used." });
    await page.goto("/beta/a234e");
    await expect(page.getByRole("link", { name: "Switch account" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open Community" })).toHaveCount(0);
    await expect(page.getByText("You’re invited")).toBeHidden();
    await capture(page, "beta-already-used.png");
  });

  test("snapshot: beta page, link withdrawn", async ({ page }) => {
    await mockMe(page, true);
    await mockRedeem(page, 410, { error: "That beta link has been withdrawn." });
    await page.goto("/beta/a234e");
    await expect(page.locator("#message")).toContainText("withdrawn");
    await capture(page, "beta-withdrawn.png");
  });

  test("snapshot: beta page, invalid link", async ({ page }) => {
    await page.goto("/beta/AB");
    await expect(page.locator("#message")).toContainText("isn’t valid");
    await expect(page.getByText("You’re invited")).toBeHidden();
    await capture(page, "beta-invalid.png");
  });

  test("snapshot: beta page, sign-in did not finish", async ({ page }) => {
    await mockMe(page, true);
    await page.goto("/beta/a234e?signin=failed");
    await expect(page.getByRole("link", { name: "Try signing in again" })).toBeVisible();
    await expect(page.getByText("You’re invited")).toBeHidden();
    await capture(page, "beta-signin-failed.png");
  });

  test("snapshot: beta page, sign-in unavailable", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e?signin=unavailable");
    await expect(page.getByRole("link", { name: "Try again" })).toBeVisible();
    await expect(page.getByText("You’re invited")).toBeHidden();
    await capture(page, "beta-signin-unavailable.png");
  });

  // Back from "Switch account" without a new sign-in (the flag the page leaves when that link is followed).
  for (const [result, button, shot] of [["failed", "Try signing in again", "beta-switch-failed.png"], ["unavailable", "Try again", "beta-switch-unavailable.png"]]) {
    test(`snapshot: beta page, account switch, sign-in ${result}`, async ({ page }) => {
      await page.addInitScript(() => sessionStorage.setItem("ff-beta-switching", "1"));
      await mockMe(page, true);
      await page.goto(`/beta/a234e?signin=${result}`);
      await expect(page.locator("#message")).toContainText("switch");
      await expect(page.getByRole("link", { name: button })).toHaveAttribute("href", /&switch=1$/);
      await capture(page, shot);
    });
  }

  test("snapshot: beta page, server error with Retry", async ({ page }) => {
    await mockMe(page, true);
    await page.route("**/api/beta/redeem", (route) => route.fulfill({ status: 500, contentType: "text/html", body: "<h1>Bad gateway</h1>" }));
    await page.goto("/beta/a234e");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await capture(page, "beta-server-error.png");
  });

  test("snapshot: beta page, too many tries", async ({ page }) => {
    await mockMe(page, true);
    await mockRedeem(page, 429, { error: "Too many tries. Try again in an hour." });
    await page.goto("/beta/a234e");
    await expect(page.locator("#message")).toHaveText("Too many tries. Try again in an hour.");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await capture(page, "beta-too-many-tries.png");
  });

  test("snapshot: beta page, sign-in check failed", async ({ page }) => {
    await page.route("**/api/auth/me", (route) => route.abort());
    await page.goto("/beta/a234e");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await capture(page, "beta-check-failed.png");
  });

  test("snapshot: beta page, storage error", async ({ page }) => {
    await mockMe(page, true);
    await mockRedeem(page, 503, { error: "Storage unavailable. Try again." });
    await page.goto("/beta/a234e");
    await expect(page.locator("#message")).toContainText("Storage unavailable. Try again.");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await capture(page, "beta-storage-error.png");
  });

  test.describe("get the app choice", () => {
    const IOS_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
    const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
    async function openChoice(page, links) {
      await mockMe(page, true);
      await mockRedeem(page, 200, { ok: true });
      await page.route("**/app-links.json", (route) => json(route, 200, links));
      await page.goto("/beta/a234e");
      await expect(page.locator("#message")).toHaveText("You’re in the beta");
    }

    test.describe("iOS", () => {
      test.use({ userAgent: IOS_UA });
      test("snapshot: beta page, get the app choice on iOS", async ({ page }) => {
        await openChoice(page, { ios: "https://testflight.apple.com/join/abc123", android: "" });
        await expect(page.getByRole("link", { name: "Get the app on TestFlight" })).toBeVisible();
        await capture(page, "beta-choice-ios.png");
      });
    });

    test.describe("Android", () => {
      test.use({ userAgent: ANDROID_UA });
      test("snapshot: beta page, get the app choice on Android", async ({ page }) => {
        await openChoice(page, { ios: "", android: "https://play.google.com/apps/internaltest/abc123" });
        await expect(page.getByRole("link", { name: "Get the app on Google Play" })).toBeVisible();
        await capture(page, "beta-choice-android.png");
      });
    });

    test.describe("dark", () => {
      test.use({ userAgent: IOS_UA, colorScheme: "dark" });
      test("snapshot: beta page, get the app choice, dark", async ({ page }) => {
        await openChoice(page, { ios: "https://testflight.apple.com/join/abc123", android: "" });
        await expect(page.getByRole("link", { name: "Get the app on TestFlight" })).toBeVisible();
        await capture(page, "beta-choice-dark.png");
      });
    });
  });

  test.describe("dark", () => {
    test.use({ colorScheme: "dark" });

    test("snapshot: beta page, signed out, dark", async ({ page }) => {
      await mockMe(page, false);
      await page.goto("/beta/a234e");
      await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
      await capture(page, "beta-signed-out-dark.png");
    });

    test("snapshot: beta page, sign-in did not finish, dark", async ({ page }) => {
      await mockMe(page, true);
      await page.goto("/beta/a234e?signin=failed");
      await expect(page.getByRole("link", { name: "Try signing in again" })).toBeVisible();
      await capture(page, "beta-signin-failed-dark.png");
    });

    test("snapshot: beta page, code already used, dark", async ({ page }) => {
      await mockMe(page, true);
      await mockRedeem(page, 409, { error: "That beta link has already been used." });
      await page.goto("/beta/a234e");
      await expect(page.getByRole("link", { name: "Switch account" })).toBeVisible();
      await capture(page, "beta-already-used-dark.png");
    });
  });

  test.describe("no JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("snapshot: beta page, no JavaScript", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "desktop only");
      await page.goto("/beta/a234e");
      await expect(page.locator("noscript p")).toBeVisible();
      await expect(page).toHaveScreenshot("beta-nojs.png", { fullPage: true });
    });
  });
});

// The admin dashboard is a desk tool: desktop only, apart from the create form.
const TRACKS = { locations: [], clicks: [], meta: { storeName: "tracking-test", context: "test", windowDays: 30 } };
const CODES = [
  { code: "a234e", note: "Simon", createdAt: "2026-11-01T10:00:00.000Z", status: "claimed", claimedAt: "2026-11-02T09:00:00.000Z" },
  { code: "b345f", note: "Ann", createdAt: "2026-10-30T10:00:00.000Z", status: "open" },
  { code: "c456g", note: "", createdAt: "2026-10-29T10:00:00.000Z", status: "revoked" },
];

async function openBeta(page, handler) {
  await skipOnboarding(page);
  await page.route(/\/api\/admin\/me/, (route) => json(route, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, TRACKS));
  await page.route(/\/api\/beta\/codes/, (route) => {
    const req = route.request();
    return handler(route, req.method() === "POST" ? JSON.parse(req.postData() || "{}") : null);
  });
  await page.goto("/admin");
  await expect(page.locator("#loginScreen")).toBeHidden();
  await expect(page.locator("#adminUserList")).toContainText("All users");
  await page.getByRole("link", { name: "Beta", exact: true }).click();
  return page.locator("#adminBeta");
}
const okHandler = (extra) => (route, body) => {
  if (route.request().method() === "GET") return json(route, 200, { codes: CODES });
  if (extra) { const r = extra(route, body); if (r) return r; }
  return json(route, 200, { ok: true });
};

test.describe("Admin beta page snapshots", () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "the admin dashboard is desktop only");
  });

  test("snapshot: admin beta codes, loading", async ({ page }) => {
    const panel = await openBeta(page, (route) => (route.request().method() === "GET" ? NEVER() : json(route, 200, { ok: true })));
    await expect(panel.locator("#adminBetaStatus")).toHaveText("Loading…");
    await expect(panel).toHaveScreenshot("admin-beta-loading.png");
  });

  test("snapshot: admin beta codes, open, claimed and revoked", async ({ page }) => {
    const panel = await openBeta(page, okHandler());
    await expect(panel.locator("li")).toHaveCount(3);
    await expect(panel.locator("li").nth(0)).toContainText(/claimed/i);
    await expect(panel.locator("li").nth(1)).toContainText(/open/i);
    await expect(panel.locator("li").nth(2)).toContainText(/revoked/i);
    await expect(panel).toHaveScreenshot("admin-beta-list.png");
  });

  test("snapshot: admin beta codes, row greeting the tester by name", async ({ page }) => {
    const panel = await openBeta(page, (route) => json(route, 200, { codes: [{ ...CODES[1], greeting: "Annie" }] }));
    const row = panel.locator("li");
    await expect(row.getByText("Greets them as Annie")).toBeVisible();
    await expect(row).toHaveScreenshot("admin-beta-row-greeting.png");
  });

  test("snapshot: admin beta codes, empty list", async ({ page }) => {
    const panel = await openBeta(page, (route) => json(route, 200, { codes: [] }));
    await expect(panel.locator("#adminBetaNote")).toBeEnabled();
    await expect(panel.locator("li")).toHaveCount(0);
    await expect(panel).toHaveScreenshot("admin-beta-empty.png");
  });

  test("snapshot: admin beta codes, after create", async ({ page }) => {
    const panel = await openBeta(page, okHandler((route, body) => {
      if (body.action === "create") return json(route, 200, { code: "z999q", note: body.note, createdAt: "2026-11-22T10:00:00.000Z", status: "open" });
    }));
    await expect(panel.locator("li")).toHaveCount(3);
    await panel.getByLabel("Name").fill("For Bob");
    await panel.getByRole("button", { name: "Create code" }).click();
    await expect(panel.locator("li")).toHaveCount(4);
    const status = panel.locator("#adminBetaStatus");
    await expect(status).toContainText("/beta/z999q");
    await expect(status.getByRole("button", { name: "Share link for z999q" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Copy link for z999q" })).toBeVisible();
    await fixOrigin(panel);
    await expect(panel).toHaveScreenshot("admin-beta-created.png");
  });

  test("snapshot: admin beta codes, copy fallback message", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) }, configurable: true });
    });
    const panel = await openBeta(page, okHandler());
    await expect(panel.locator("li")).toHaveCount(3);
    await panel.locator("li").nth(1).getByRole("button", { name: /Copy link/ }).click();
    await expect(panel.locator("#adminBetaStatus")).toContainText("Could not copy automatically. Copy this link:");
    await expect(panel.locator("#adminBetaStatus")).toContainText("/beta/b345f");
    await fixOrigin(panel);
    await expect(panel).toHaveScreenshot("admin-beta-copy-fallback.png");
  });

  test("snapshot: admin beta codes, revoke armed", async ({ page }) => {
    const panel = await openBeta(page, okHandler());
    await expect(panel.locator("li")).toHaveCount(3);
    await panel.getByRole("button", { name: "Revoke code b345f" }).click();
    await expect(panel.getByRole("button", { name: "Confirm revoke code b345f" })).toBeVisible();
    await expect(panel.locator("#adminBetaStatus")).toContainText(/sure|confirm/i);
    await expect(panel).toHaveScreenshot("admin-beta-revoke-armed.png");
  });

  test("snapshot: admin beta codes, load error with Retry", async ({ page }) => {
    const panel = await openBeta(page, (route) => json(route, 503, { error: "x" }));
    await expect(panel.locator("#adminBetaStatus")).toContainText("Could not load");
    await expect(panel.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(panel).toHaveScreenshot("admin-beta-load-error.png");
  });

  test("snapshot: admin beta codes, name field empty and disabled", async ({ page }) => {
    const panel = await openBeta(page, (route) => json(route, 503, { error: "x" }));
    await expect(panel.locator("#adminBetaStatus")).toContainText("Could not load");
    await expect(panel.locator("label[for=adminBetaNote]")).toHaveText("Name (required)");
    await expect(panel.getByLabel("Name")).toBeDisabled();
    await expect(panel.getByLabel("Name")).toHaveValue("");
    await expect(panel.getByRole("button", { name: "Create code" })).toBeDisabled();
    await expect(panel.locator(".admin-beta-create")).toHaveScreenshot("admin-beta-name-disabled.png");
  });
});

test.describe("Admin beta create form snapshot", () => {
  test("snapshot: admin beta codes, create form with Greet them as", async ({ page }) => {
    const panel = await openBeta(page, okHandler());
    await expect(panel.locator("li")).toHaveCount(3);
    await panel.getByLabel("Name").fill("Sam from the walking group");
    await panel.getByLabel("Greet them as").fill("Sam");
    await expect(panel.locator(".admin-beta-create")).toHaveScreenshot("admin-beta-create-form.png");
  });
});
