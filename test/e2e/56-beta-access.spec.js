const { test, expect } = require("@playwright/test");
const { waitForFrames } = require("./helpers");

// /beta/<code> is a standalone page outside the app. Auth0 and the redeem function are mocked at the network edge.
async function mockMe(page, signedIn) {
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(signedIn ? { signedIn: true, name: "Sam" } : { signedIn: false }) })
  );
}
async function mockCommunity(page) {
  await page.route("**/community", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Community stub</title><p>Community</p>" })
  );
}
async function mockNearby(page) {
  await page.route("**/nearby", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Nearby stub</title><p>Nearby</p>" })
  );
}
function trackRedeem(page, status, body) {
  const calls = [];
  page.route("**/api/beta/redeem", (route) => {
    calls.push(route.request().postDataJSON());
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return calls;
}

test.describe("Beta sign-in page", () => {
  test("signed out, the person is offered sign-in that returns to their beta link", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    const signIn = page.getByRole("link", { name: "Sign in to join the beta" });
    await expect(signIn).toBeVisible();
    await expect(signIn).toHaveAttribute("href", "/api/auth/login?return=%2Fbeta%2Fa234e");
  });

  test("signed in with a valid code, the code is redeemed and the person lands on Nearby", async ({ page }) => {
    await mockMe(page, true);
    await mockNearby(page);
    const calls = trackRedeem(page, 200, { ok: true });
    await page.goto("/beta/A234E");
    await page.waitForURL("**/nearby");
    expect(calls).toEqual([{ code: "a234e" }]);
    expect(await page.evaluate(() => localStorage.getItem("ff-beta-welcome-v1"))).toBe("pending");
  });

  test("signed out, the status line invites the person to claim their invite", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toHaveText("Your invite is ready. Sign in to claim it.");
  });

  test("a code already used says what to do next and offers a different account", async ({ page }) => {
    await mockMe(page, true);
    trackRedeem(page, 409, { error: "That beta link has already been used." });
    await page.goto("/beta/a234e");
    const status = page.getByRole("status");
    await expect(status).toContainText("That beta link has already been used.");
    await expect(status).toContainText("It may have been claimed by a different account. Sign in with the account you used first, or ask whoever sent you the link for a new one.");
    await expect(page.getByRole("link", { name: "Switch account" })).toHaveAttribute("href", "/api/auth/logout?return=%2Fbeta%2Fa234e");
    await expect(status).not.toContainText("you're in");
    await expect(page.getByRole("link", { name: "Open Community" })).toHaveCount(0);
  });

  test("a code already used by this very account goes straight to Nearby without the already-used text", async ({ page }) => {
    await mockMe(page, true);
    await mockNearby(page);
    trackRedeem(page, 409, { error: "That beta link has already been used.", member: true });
    await page.goto("/beta/a234e");
    await page.waitForURL("**/nearby");
    await expect(page.getByText("already been used")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("ff-beta-welcome-v1"))).toBeNull();
  });

  test("someone who already has beta access opens a link claimed by another account and goes straight to Nearby", async ({ page }) => {
    await mockMe(page, true);
    await mockNearby(page);
    const calls = trackRedeem(page, 409, { error: "That beta link has already been used.", member: true });
    await page.goto("/beta/b234e");
    await page.waitForURL("**/nearby");
    expect(calls).toEqual([{ code: "b234e" }]);
    await expect(page.getByText("already been used")).toHaveCount(0);
  });

  test("a withdrawn link says to ask for a new one", async ({ page }) => {
    await mockMe(page, true);
    trackRedeem(page, 410, { error: "That beta link has been withdrawn." });
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toContainText("That beta link has been withdrawn.");
    await expect(page.getByRole("status")).toContainText("Ask whoever sent you the link for a new one.");
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  });

  test("a malformed link says to ask for a new one", async ({ page }) => {
    await page.goto("/beta/AB");
    await expect(page.getByRole("status")).toContainText("Ask whoever sent you the link for a new one.");
  });

  test("an unexpected server failure offers Retry, which tries again and moves focus to the message", async ({ page }) => {
    await mockMe(page, true);
    await mockCommunity(page);
    let n = 0;
    await page.route("**/api/beta/redeem", (route) => {
      n++;
      if (n === 1) return route.fulfill({ status: 500, contentType: "text/html", body: "<h1>Bad gateway</h1>" });
      return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "That beta link has already been used." }) });
    });
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toContainText("Could not join the beta. Try again.");
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("status")).toContainText("already been used");
    expect(n).toBe(2);
    await expect(page.locator("#message")).toBeFocused();
  });

  test("a 400 with no text offers Retry", async ({ page }) => {
    await mockMe(page, true);
    await page.route("**/api/beta/redeem", (route) => route.fulfill({ status: 400, contentType: "application/json", body: "{}" }));
    await page.goto("/beta/a234e");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  test("a code already used shows the server's message and stays on the page", async ({ page }) => {
    await mockMe(page, true);
    await mockCommunity(page);
    trackRedeem(page, 409, { error: "That beta link has already been used." });
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toContainText("That beta link has already been used.");
    await waitForFrames(page, 30);
    expect(new URL(page.url()).pathname).toBe("/beta/a234e");
  });

  test("a temporary storage failure offers Retry", async ({ page }) => {
    await mockMe(page, true);
    trackRedeem(page, 503, { error: "Storage unavailable. Try again." });
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toContainText("Storage unavailable. Try again.");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  test("a malformed link says so and calls no API", async ({ page }) => {
    const apiCalls = [];
    page.on("request", (r) => { if (new URL(r.url()).pathname.startsWith("/api/")) apiCalls.push(r.url()); });
    await page.goto("/beta/AB");
    await expect(page.getByRole("status")).toContainText("That beta link isn’t valid.");
    await waitForFrames(page, 20);
    expect(apiCalls).toEqual([]);
  });

  test("the page fits a phone width without sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("signed out at 320px wide, nothing scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test("with reduced motion, the brand mark is fully visible at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    const mark = page.locator(".brand-mark");
    await expect(mark).toBeVisible();
    expect(await mark.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  });

  test("the tree rings pulse gently when motion is allowed", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    const looping = await page.locator(".rings circle").evaluateAll((els) =>
      els.map((el) => el.getAnimations().some((a) => a.effect.getComputedTiming().iterations === Infinity && a.playState === "running"))
    );
    expect(looping.some(Boolean)).toBe(true);
  });

  test("with reduced motion, the tree rings stay still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    const names = await page.locator(".rings circle").evaluateAll((els) => els.map((el) => getComputedStyle(el).animationName));
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(n).toBe("none");
  });

  test("a signed-in visit to another page is not redirected or redeemed by the beta page", async ({ page }) => {
    await mockMe(page, true);
    const calls = trackRedeem(page, 200, { ok: true });
    await page.goto("/community");
    await expect(page).toHaveURL(/\/community$/);
    expect(calls).toEqual([]);
  });

  test("the page has a favicon from the homepage assets", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    const href = await page.locator('link[rel="icon"]').getAttribute("href");
    expect(href).toMatch(/^\/assets\/home\//);
  });

  test("the primary button looks different when hovered", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    const btn = page.getByRole("link", { name: "Sign in to join the beta" });
    await expect(btn).toBeVisible();
    const bg = () => btn.evaluate((el) => getComputedStyle(el).backgroundColor);
    const before = await bg();
    await btn.hover();
    await expect.poll(bg).not.toBe(before);
  });

  test("signed out, the invite explains what the beta adds, which account to use and what is kept", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    await expect(page.getByText("The beta adds Community: check the trees and places you come across, add anything that’s missing and earn stars as you explore the forest.")).toBeVisible();
    await expect(page.getByText("Use the same account every time.")).toBeVisible();
    await expect(page.getByText("We keep a scrambled version of your account ID, and your display name and picture while you’re signed in, to link your stars and points across devices.")).toBeVisible();
    await expect(page.getByText("We never see your password or email address.")).toBeVisible();
    await expect(page.getByText("You’ll go to our sign-in page (Auth0) and come straight back here.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Privacy details" })).toHaveAttribute("href", "/terms.html");
    await expect(page.getByText("You’re invited")).toBeVisible();
  });

  test("the invite explanation is not shown on an error", async ({ page }) => {
    await mockMe(page, true);
    trackRedeem(page, 410, { error: "That beta link has been withdrawn." });
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toContainText("withdrawn");
    await expect(page.getByText("The beta adds Community")).toBeHidden();
  });

  test("the 'You're invited' line is hidden on every error state", async ({ page }) => {
    const invited = page.getByText("You’re invited");
    await page.goto("/beta/AB");
    await expect(page.getByRole("status")).toContainText("isn’t valid");
    await expect(invited).toBeHidden();

    await mockMe(page, true);
    trackRedeem(page, 409, { error: "That beta link has already been used." });
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toContainText("already been used");
    await expect(invited).toBeHidden();

    await page.goto("/beta/a234e?signin=failed");
    await expect(page.getByRole("status")).toContainText("Sign-in didn’t finish");
    await expect(invited).toBeHidden();
  });

  test("the 'You're invited' line shows while checking and while joining", async ({ page }) => {
    await mockMe(page, true);
    await page.route("**/api/beta/redeem", () => new Promise(() => {}));
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toHaveText("Joining the beta…");
    await expect(page.getByText("You’re invited")).toBeVisible();
  });

  test("coming back from a sign-in that did not finish says so, offers another go and redeems nothing", async ({ page }) => {
    await mockMe(page, true);
    const calls = trackRedeem(page, 200, { ok: true });
    await page.goto("/beta/a234e?signin=failed");
    const status = page.getByRole("status");
    await expect(status).toHaveText("Sign-in didn’t finish, so you haven’t joined yet. Your invite is still waiting. If this keeps happening, ask whoever sent you the link.");
    await expect(page.getByRole("link", { name: "Try signing in again" })).toHaveAttribute("href", "/api/auth/login?return=%2Fbeta%2Fa234e");
    await waitForFrames(page, 20);
    expect(calls).toEqual([]);
    expect(new URL(page.url()).pathname).toBe("/beta/a234e");
    expect(new URL(page.url()).search).toBe("");
  });

  test("when sign-in is not set up the invite's sign-in link lands back on a clear message with another go", async ({ page }) => {
    // The real /api/auth/login route answers here: with no Auth0 settings it sends the person back to the beta page.
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    await page.getByRole("link", { name: "Sign in to join the beta" }).click();
    const status = page.getByRole("status");
    await expect(status).toHaveText("Sign-in isn’t available right now, so you can’t join yet. Your invite will still work later, so try again soon. If this keeps happening, ask whoever sent you the link.");
    await expect(page.getByRole("link", { name: "Try again" })).toHaveAttribute("href", "/api/auth/login?return=%2Fbeta%2Fa234e");
    await expect(page.getByText("You’re invited")).toBeHidden();
    expect(new URL(page.url()).search).toBe("");
  });
});
