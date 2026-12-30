const { test, expect } = require("@playwright/test");
const { waitForFrames } = require("./helpers");
const { GOOD_NAMES, BAD_NAMES } = require("../helpers/beta-names");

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

  test("signed out, ticking the beta box asks the sign-in to join the waiting list", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    const box = page.getByRole("checkbox", { name: "Do you want to sign up for the beta as well?" });
    await expect(box).not.toBeChecked();
    const signIn = page.getByRole("link", { name: "Sign in to join the beta" });
    const consent = page.getByText("By signing up, you’re on the beta waiting list, and we’ll email you about the beta. Unsubscribe from any email.");
    await expect(consent).toBeHidden();
    await page.getByText("Do you want to sign up for the beta as well?").click();
    await expect(box).toBeChecked();
    await expect(consent).toBeVisible();
    await expect(signIn).toHaveAttribute("href", "/api/auth/login?return=%2Fbeta%2Fa234e&beta=1");
    await box.uncheck();
    await expect(signIn).toHaveAttribute("href", "/api/auth/login?return=%2Fbeta%2Fa234e");
  });

  test("the beta box is offered again after a sign-in that failed or was unavailable", async ({ page }) => {
    await mockMe(page, false);
    for (const result of ["failed", "unavailable"]) {
      await page.goto(`/beta/a234e?signin=${result}`);
      await expect(page.getByRole("checkbox", { name: "Do you want to sign up for the beta as well?" })).toBeVisible();
    }
  });

  test("a signed-in person is not asked about the beta waiting list", async ({ page }) => {
    await mockMe(page, true);
    trackRedeem(page, 410, { error: "That beta link has been withdrawn." });
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toContainText("withdrawn");
    await expect(page.getByRole("checkbox")).toHaveCount(0);
  });

  test("snapshot: beta page, sign-in with beta checkbox", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    await page.getByRole("checkbox", { name: "Do you want to sign up for the beta as well?" }).check();
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot("beta-page-sign-in-checkbox.png", { fullPage: true });
  });

  test("a shared invite link previews with the invite title, description and picture", async ({ page, request }) => {
    const res = await request.get("/beta/a234e");
    expect(res.ok()).toBe(true);
    // Parsed without running scripts, which is how a chat app reads the link.
    const meta = await page.evaluate((html) => {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const get = (sel) => doc.querySelector(sel)?.getAttribute("content") ?? null;
      return {
        title: get('meta[property="og:title"]'),
        description: get('meta[property="og:description"]'),
        plainDescription: get('meta[name="description"]'),
        image: get('meta[property="og:image"]'),
        card: get('meta[name="twitter:card"]'),
        robots: get('meta[name="robots"]'),
        url: doc.querySelectorAll('meta[property="og:url"], link[rel="canonical"]').length
      };
    }, await res.text());
    const description = "Check the forest's veteran trees, follow walks and earn coins. Your invite is for you alone, so please don't pass it on.";
    expect(meta.title).toBe("You’re invited to the Epping Forest Finds beta");
    expect(meta.description).toBe(description);
    expect(meta.plainDescription).toBe(description);
    expect(meta.card).toBe("summary_large_image");
    expect(meta.robots).toBe("noindex");
    // Every invite has its own address: a fixed one would make apps drop the person's code.
    expect(meta.url).toBe(0);
    expect(meta.image).toMatch(/^https:\/\//);
    const image = await request.get(new URL(meta.image).pathname);
    expect(image.ok()).toBe(true);
    expect(image.headers()["content-type"]).toBe("image/jpeg");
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
    await expect(page.getByRole("link", { name: "Switch account" })).toHaveAttribute("href", "/api/auth/login?return=%2Fbeta%2Fa234e&switch=1");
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

  test("the primary button looks different when hovered", { tag: "@desktop" }, async ({ page }) => {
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

  test("signed out, the invite explains what the beta adds and links to the privacy details", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    await expect(page.getByText("Sign in to check trees and earn coins.", { exact: true })).toBeVisible();
    await expect(page.getByText("Other beta testers will see your coins, your rank and a name: the one you choose in Settings, or the name on your invite, or “Walker” and a short code. You can change it in Settings.", { exact: true })).toBeVisible();
    await expect(page.getByText("The person who invited you may have added your name. Other testers see it unless you choose another in Settings.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Privacy details" })).toHaveAttribute("href", "/terms.html");
    await expect(page.getByText("You’re invited")).toBeVisible();
  });

  test("the invite explanation is not shown on an error", async ({ page }) => {
    await mockMe(page, true);
    trackRedeem(page, 410, { error: "That beta link has been withdrawn." });
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toContainText("withdrawn");
    await expect(page.getByText("Sign in to check trees and earn coins.", { exact: true })).toBeHidden();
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

  // "Switch account" on a used invite, then the provider sends the person back without a new sign-in.
  async function switchThatComesBack(page, result) {
    await mockMe(page, true);
    trackRedeem(page, 409, { error: "That beta link has already been used." });
    const logins = [];
    await page.route("**/api/auth/login**", (route) => {
      logins.push(new URL(route.request().url()).search);
      return route.fulfill({ status: 302, headers: { location: `/beta/a234e?signin=${result}` } });
    });
    await page.goto("/beta/a234e");
    await page.getByRole("link", { name: "Switch account" }).click();
    return logins;
  }
  const SWITCH_HREF = "/api/auth/login?return=%2Fbeta%2Fa234e&switch=1";

  test("a switch of account that did not finish says so, and the next go still switches", async ({ page }) => {
    const logins = await switchThatComesBack(page, "failed");
    const status = page.getByRole("status");
    await expect(status).toHaveText("Sign-in didn’t finish, so you haven’t switched account. This invite has already been used, so sign in with the account you used first. If this keeps happening, ask whoever sent you the link.");
    const again = page.getByRole("link", { name: "Try signing in again" });
    await expect(again).toHaveAttribute("href", SWITCH_HREF);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await again.click();
    await expect(again).toHaveAttribute("href", SWITCH_HREF);
    await expect.poll(() => logins).toEqual(["?return=%2Fbeta%2Fa234e&switch=1", "?return=%2Fbeta%2Fa234e&switch=1"]);
    // Opening the invite itself again starts over: an ordinary sign-in that did not finish is not a switch.
    await page.goto("/beta/a234e");
    await expect(status).toContainText("already been used");
    await page.goto("/beta/a234e?signin=failed");
    await expect(status).toContainText("you haven’t joined yet");
    await expect(page.getByRole("link", { name: "Try signing in again" })).toHaveAttribute("href", "/api/auth/login?return=%2Fbeta%2Fa234e");
  });

  test("a switch of account while sign-in is unavailable says so, and the next go still switches", async ({ page }) => {
    await switchThatComesBack(page, "unavailable");
    await expect(page.getByRole("status")).toHaveText("Sign-in isn’t available right now, so you can’t switch account yet. Try again soon. If this keeps happening, ask whoever sent you the link.");
    await expect(page.getByRole("link", { name: "Try again" })).toHaveAttribute("href", SWITCH_HREF);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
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

// On a phone, a fresh join stops on a choice between the map and the app, but only when /app-links.json holds a
// valid https link for that phone's platform. Anything else keeps today's instant redirect.
const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
  desktop: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
};
const TESTFLIGHT = "https://testflight.apple.com/join/abc123";
const PLAY = "https://play.google.com/apps/internaltest/abc123";
async function mockLinks(page, body, status = 200) {
  const calls = [];
  await page.route("**/app-links.json", (route) => {
    calls.push(route.request().headers()["cache-control"] || "");
    if (body === "fail") return route.abort();
    return route.fulfill({ status, contentType: "application/json", body: typeof body === "string" ? body : JSON.stringify(body) });
  });
  return calls;
}
async function join(page, links) {
  await mockMe(page, true);
  await mockNearby(page);
  const redeem = trackRedeem(page, 200, { ok: true });
  const calls = await mockLinks(page, links);
  await page.goto("/beta/a234e");
  return { redeem, calls };
}

test.describe("Beta page: get the app choice on phones", () => {
  test.describe("iPhone", () => {
    test.use({ userAgent: UA.iphone });

    test("with a TestFlight link, a fresh join stops on a choice and sets the welcome only when the map is opened", async ({ page }) => {
      await join(page, { ios: TESTFLIGHT, android: PLAY });
      await expect(page.getByRole("status")).toHaveText("You’re in the beta");
      const get = page.getByRole("link", { name: "Get the app on TestFlight" });
      await expect(get).toHaveAttribute("href", TESTFLIGHT);
      await expect(page.getByRole("link", { name: "Open the map" })).toHaveAttribute("href", "/nearby");
      expect(new URL(page.url()).pathname).toBe("/beta/a234e");
      expect(await page.evaluate(() => localStorage.getItem("ff-beta-welcome-v1"))).toBeNull();
      for (const l of [get, page.getByRole("link", { name: "Open the map" })]) {
        expect((await l.boundingBox()).height).toBeGreaterThanOrEqual(44);
      }
      await page.getByRole("link", { name: "Open the map" }).click();
      await page.waitForURL("**/nearby");
      expect(await page.evaluate(() => localStorage.getItem("ff-beta-welcome-v1"))).toBe("pending");
    });

    test("an Android-only file gives an iPhone no choice and the redirect still sets the welcome", async ({ page }) => {
      await join(page, { ios: "", android: PLAY });
      await page.waitForURL("**/nearby");
      expect(await page.evaluate(() => localStorage.getItem("ff-beta-welcome-v1"))).toBe("pending");
    });

    test("an already-a-member 409 goes straight to Nearby with no choice and no welcome flag", async ({ page }) => {
      await mockMe(page, true);
      await mockNearby(page);
      trackRedeem(page, 409, { error: "That beta link has already been used.", member: true });
      await mockLinks(page, { ios: TESTFLIGHT });
      await page.goto("/beta/a234e");
      await page.waitForURL("**/nearby");
      expect(await page.evaluate(() => localStorage.getItem("ff-beta-welcome-v1"))).toBeNull();
    });

    test("the links request is issued while the redeem is still pending, and is never cached", async ({ page }) => {
      await mockMe(page, true);
      await page.addInitScript(() => {
        const orig = window.fetch;
        window.__linkCache = null;
        window.fetch = function (url, init) {
          if (String(url).includes("app-links.json")) window.__linkCache = init && init.cache;
          return orig.apply(this, arguments);
        };
      });
      let release;
      const held = new Promise((r) => { release = r; });
      let linksSeen = false;
      let linksSeenBeforeRedeemAnswered = false;
      await page.route("**/api/beta/redeem", async (route) => {
        await held;
        linksSeenBeforeRedeemAnswered = linksSeen;
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      });
      await page.route("**/app-links.json", (route) => {
        linksSeen = true;
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ios: TESTFLIGHT }) });
      });
      await page.goto("/beta/a234e");
      await expect.poll(() => linksSeen).toBe(true);
      release();
      await expect(page.getByRole("status")).toHaveText("You’re in the beta");
      expect(linksSeenBeforeRedeemAnswered).toBe(true);
      expect(await page.evaluate(() => window.__linkCache)).toBe("no-store");
    });

    test("the choice does not move focus off the live message, which is the only copy of it, and Get the app leaves the welcome unset", async ({ page }) => {
      await join(page, { ios: TESTFLIGHT });
      await expect(page.getByRole("status")).toHaveText("You’re in the beta");
      expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).not.toBe("message");
      await expect(page.getByText("You’re in the beta")).toHaveCount(1);
      await page.route("https://testflight.apple.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>TestFlight</p>" }));
      await page.getByRole("link", { name: "Get the app on TestFlight" }).click();
      await page.waitForURL("https://testflight.apple.com/**");
      await page.goBack();
      expect(await page.evaluate(() => localStorage.getItem("ff-beta-welcome-v1"))).toBeNull();
    });

    test("a non-https link, a bad file or a failing fetch keeps the instant redirect", async ({ page }) => {
      for (const links of [{ ios: "http://testflight.apple.com/join/x" }, { ios: "javascript:alert(1)" }, { ios: 5 }, "not json", "fail"]) {
        await page.unroute("**/app-links.json").catch(() => {});
        await page.unroute("**/api/beta/redeem").catch(() => {});
        await page.unroute("**/nearby").catch(() => {});
        await join(page, links);
        await page.waitForURL("**/nearby");
      }
    });

    test("a links file that never answers falls back to the redirect after a short wait", async ({ page }) => {
      await mockMe(page, true);
      await mockNearby(page);
      trackRedeem(page, 200, { ok: true });
      await page.route("**/app-links.json", () => new Promise(() => {}));
      await page.goto("/beta/a234e");
      await page.waitForURL("**/nearby", { timeout: 6000 });
    });
  });

  test.describe("iPad asking for the desktop site", () => {
    test.use({ userAgent: UA.desktop.replace("X11; Linux x86_64", "Macintosh; Intel Mac OS X 10_15_7"), hasTouch: true });

    test("is treated as iOS", async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(navigator, "maxTouchPoints", { get: () => 5 }));
      await join(page, { ios: TESTFLIGHT, android: PLAY });
      await expect(page.getByRole("link", { name: "Get the app on TestFlight" })).toBeVisible();
    });
  });

  test.describe("Android", () => {
    test.use({ userAgent: UA.android });

    test("with a Google Play link, the choice offers it", async ({ page }) => {
      await join(page, { ios: TESTFLIGHT, android: PLAY });
      await expect(page.getByRole("status")).toHaveText("You’re in the beta");
      await expect(page.getByRole("link", { name: "Get the app on Google Play" })).toHaveAttribute("href", PLAY);
      await expect(page.getByRole("link", { name: "Open the map" })).toBeVisible();
    });

    test("an iOS-only file gives an Android phone no choice", async ({ page }) => {
      await join(page, { ios: TESTFLIGHT, android: "" });
      await page.waitForURL("**/nearby");
    });
  });

  test.describe("high contrast", () => {
    test.use({ userAgent: UA.android, forcedColors: "active" });

    test("Get the app keeps a visible edge in forced colours", async ({ page }) => {
      await join(page, { android: PLAY });
      const get = page.getByRole("link", { name: "Get the app on Google Play" });
      await expect(get).toBeVisible();
      const w = await get.evaluate((el) => { const c = getComputedStyle(el); return c.borderTopStyle === "none" ? 0 : parseFloat(c.borderTopWidth); });
      expect(w).toBeGreaterThan(0);
    });
  });

  test.describe("desktop", { tag: "@desktop" }, () => {
    test.use({ userAgent: UA.desktop });

    test("never fetches the links and keeps the instant redirect", async ({ page }) => {
      const { calls } = await join(page, { ios: TESTFLIGHT, android: PLAY });
      await page.waitForURL("**/nearby");
      expect(calls).toHaveLength(0);
      expect(await page.evaluate(() => localStorage.getItem("ff-beta-welcome-v1"))).toBe("pending");
    });
  });
});

// Google refuses sign-in inside another app's built-in browser, so the invite says where to open it instead.
const IN_APP = {
  "Facebook on iPhone": [UA.iphone.replace("Version/17.5 Mobile/15E148 Safari/604.1", "Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.0]"), "Safari"],
  "Instagram on iPhone": [UA.iphone.replace("Version/17.5 Mobile/15E148 Safari/604.1", "Mobile/15E148 Instagram 340.0.0.0"), "Safari"],
  "Facebook on Android": [UA.android.replace("Pixel 8)", "Pixel 8; wv)") + " [FB_IAB/FB4A;FBAV/470.0.0.0;]", "Chrome"],
  "an Android WebView": [UA.android.replace("Pixel 8)", "Pixel 8; wv)"), "Chrome"],
};

test.describe("Beta page: opened inside another app", () => {
  for (const [where, [userAgent, browser]] of Object.entries(IN_APP)) {
    test.describe(where, () => {
      test.use({ userAgent });

      test(`the invite says to open it in ${browser} for Google, and keeps the sign-in button`, async ({ page }) => {
        await mockMe(page, false);
        await page.goto("/beta/a234e");
        await expect(page.getByText(`Signing in with Google? Open this page in ${browser} first.`, { exact: true })).toBeVisible();
        await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
      });

      test("the sign-in link carries that advice as its description", async ({ page }) => {
        await mockMe(page, false);
        await page.goto("/beta/a234e");
        await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toHaveAccessibleDescription(`Signing in with Google? Open this page in ${browser} first.`);
      });
    });
  }

  test.describe("an error state", () => {
    test.use({ userAgent: IN_APP["Instagram on iPhone"][0] });

    test("the line is only on the invite", async ({ page }) => {
      await mockMe(page, true);
      trackRedeem(page, 410, { error: "That beta link has been withdrawn." });
      await page.goto("/beta/a234e");
      await expect(page.getByRole("status")).toContainText("withdrawn");
      await expect(page.getByText("Signing in with Google?")).toBeHidden();
    });
  });

  for (const [where, userAgent] of [["Safari", UA.iphone], ["Chrome", UA.android]]) {
    test.describe(`in ${where} itself`, () => {
      test.use({ userAgent });

      test("the invite has no open-elsewhere line", async ({ page }) => {
        await mockMe(page, false);
        await page.goto("/beta/a234e");
        await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
        await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toHaveAccessibleDescription("");
        await expect(page.getByText("Signing in with Google?")).toBeHidden();
      });
    });
  }
});

const GET_BACK = "To get back in on another phone or browser, open this link again and sign in with the same account.";

test.describe("Beta page: links, limits and slow connections", () => {
  test("a ten-character link offers sign-in, and redeems that code", async ({ page }) => {
    await mockMe(page, true);
    await mockNearby(page);
    const calls = trackRedeem(page, 200, { ok: true });
    await page.goto("/beta/ABCDEFGHJK");
    await page.waitForURL("**/nearby");
    expect(calls).toEqual([{ code: "abcdefghjk" }]);
  });

  test("a link of any other length says it isn't valid", async ({ page }) => {
    for (const code of ["abcdefg", "abcdefghjkm"]) {
      await page.goto(`/beta/${code}`);
      await expect(page.getByRole("status")).toContainText("That beta link isn’t valid.");
    }
  });

  test("after too many tries the page says to wait an hour and offers Retry", async ({ page }) => {
    await mockMe(page, true);
    await page.route("**/api/beta/redeem", (route) => route.fulfill({ status: 429, contentType: "text/plain", body: "slow down" }));
    await page.goto("/beta/a234e");
    await expect(page.getByRole("status")).toHaveText("Too many tries. Try again in an hour.");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByText("You’re invited")).toBeHidden();
  });

  test("a sign-in check that never answers ends in a message with Retry", async ({ page }) => {
    await page.clock.install();
    let asked = 0;
    await page.route("**/api/auth/me", (route) => {
      asked++;
      if (asked === 1) return;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: false }) });
    });
    await page.goto("/beta/a234e");
    await expect.poll(() => asked).toBe(1);
    await expect(page.getByRole("status")).toHaveText("Checking your sign-in…");
    await page.clock.fastForward(16000);
    await expect(page.getByRole("status")).toContainText("Could not check your sign-in.");
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
  });

  test("joining that never answers offers Retry, and if the join had gone through, Retry lands on Nearby", async ({ page }) => {
    await page.clock.install();
    await mockMe(page, true);
    await mockNearby(page);
    let asked = 0;
    await page.route("**/api/beta/redeem", (route) => {
      asked++;
      if (asked === 1) return;
      return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "That beta link has already been used.", member: true }) });
    });
    await page.goto("/beta/a234e");
    await expect.poll(() => asked).toBe(1);
    await page.clock.fastForward(16000);
    await expect(page.getByRole("status")).toHaveText("Could not join the beta. Try again.");
    await page.getByRole("button", { name: "Retry" }).click();
    await page.waitForURL("**/nearby");
  });

  test("the invite says how to get back in on another phone or browser", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e");
    await expect(page.getByText(GET_BACK, { exact: true })).toBeVisible();
  });

  test.describe("on a phone, once joined", () => {
    test.use({ userAgent: UA.iphone });

    test("the choice screen says how to get back in, without the invite's other lines", async ({ page }) => {
      await join(page, { ios: TESTFLIGHT });
      await expect(page.getByRole("status")).toHaveText("You’re in the beta");
      await expect(page.getByText(GET_BACK, { exact: true })).toBeVisible();
      await expect(page.getByText("Sign in to check trees and earn coins.", { exact: true })).toBeHidden();
      await expect(page.getByRole("link", { name: "Privacy details" })).toBeHidden();
    });
  });
});

const IOS_WEBVIEW = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const MORE_IN_APP = {
  "an unnamed app": IOS_WEBVIEW,
  Snapchat: `${IOS_WEBVIEW} Snapchat/12.90.0.40 Safari/604.1`,
  LinkedIn: `${IOS_WEBVIEW} Safari/604.1 [LinkedInApp]`,
  Line: `${IOS_WEBVIEW} Safari Line/14.5.0`,
  TikTok: `${IOS_WEBVIEW} musical_ly_35.0.0 Safari/604.1`,
  Twitter: `${IOS_WEBVIEW} Safari/604.1 Twitter for iPhone/10.40`,
};
const OWN_BROWSER = {
  "Chrome on iPhone": `${IOS_WEBVIEW.replace("Mobile/15E148", "CriOS/126.0.6478.54 Mobile/15E148")} Safari/604.1`,
  "Firefox on iPhone": `${IOS_WEBVIEW} FxiOS/127.0 Mobile/15E148 Safari/605.1.15`,
};
const OPEN_ELSEWHERE = "Signing in with Google? Open this page in Safari first.";

async function showInvite(page) {
  await mockMe(page, false);
  await page.goto("/beta/a234e");
  await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
}

test.describe("Beta page: which iPhone browser it is", () => {
  for (const [where, userAgent] of Object.entries(MORE_IN_APP)) {
    test.describe(`inside ${where}`, () => {
      test.use({ userAgent });
      test("the invite says to open it in Safari", async ({ page }) => {
        await showInvite(page);
        await expect(page.getByText(OPEN_ELSEWHERE, { exact: true })).toBeVisible();
      });
    });
  }

  for (const [where, userAgent] of Object.entries(OWN_BROWSER)) {
    test.describe(`in ${where}`, () => {
      test.use({ userAgent });
      test("the invite has no open-elsewhere line", async ({ page }) => {
        await showInvite(page);
        await expect(page.getByText("Signing in with Google?")).toBeHidden();
      });
    });
  }

  test.describe("in the home screen app", () => {
    test.use({ userAgent: IOS_WEBVIEW });
    test("the invite has no open-elsewhere line", async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));
      await showInvite(page);
      await expect(page.getByText("Signing in with Google?")).toBeHidden();
    });
  });
});

// The invite greets the tester by the name in the link's fragment, which never reaches a server.
test.describe("Beta page: greeting by name", () => {
  const eyebrow = (page) => page.locator("#eyebrow");
  const stored = (page) => page.evaluate(() => localStorage.getItem("ff-beta-name-v1"));

  async function signInRoundTrip(page, redeemBody) {
    let signedIn = false;
    await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn }) }));
    await page.route("**/api/auth/login**", (route) => { signedIn = true; return route.fulfill({ status: 302, headers: { Location: "/beta/a234e" } }); });
    await mockNearby(page);
    // Hold the redeem so the joining screen can be read before the page moves on.
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/api/beta/redeem", async (route) => { await held; await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(redeemBody) }); });
    return release;
  }

  test("the invite greets the tester, through sign-in, and hands the name to the app", async ({ page }) => {
    const release = await signInRoundTrip(page, { ok: true });
    await page.goto("/beta/a234e#Mary%20Jane");
    await expect(eyebrow(page)).toHaveText("You’re invited, Mary Jane");
    await page.getByRole("link", { name: "Sign in to join the beta" }).click();
    await expect(page.getByRole("status")).toHaveText("Joining the beta…");
    expect(new URL(page.url()).hash).toBe("");
    await expect(eyebrow(page)).toHaveText("You’re invited, Mary Jane");
    release();
    await page.waitForURL("**/nearby");
    expect(await stored(page)).toBe("Mary Jane");
  });

  test("the server's greeting wins over the link's name", async ({ page }) => {
    await mockMe(page, true);
    await mockNearby(page);
    trackRedeem(page, 200, { ok: true, greeting: "Samantha" });
    await page.goto("/beta/a234e#Sam");
    await page.waitForURL("**/nearby");
    expect(await stored(page)).toBe("Samantha");
  });

  test("a join with no name removes one left from before", async ({ page }) => {
    await mockMe(page, true);
    await mockNearby(page);
    trackRedeem(page, 200, { ok: true });
    await page.addInitScript(() => { if (location.pathname.startsWith("/beta/")) localStorage.setItem("ff-beta-name-v1", "Old"); });
    await page.goto("/beta/a234e");
    await page.waitForURL("**/nearby");
    expect(await stored(page)).toBeNull();
  });

  test("a name is kept for its own code only", async ({ page }) => {
    await mockMe(page, false);
    await page.goto("/beta/a234e#Sam");
    await expect(eyebrow(page)).toHaveText("You’re invited, Sam");
    await page.goto("/beta/b345f");
    await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
    await expect(eyebrow(page)).toHaveText("You’re invited");
  });

  for (const [what, fragment] of [
    ["HTML", "%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E"],
    ["a URL", "https%3A%2F%2Fevil.example"],
    ["digits", "Call%20999"],
    ["over 30 characters", "a".repeat(31)],
    ["a broken escape", "%E0%A4%A"],
    ["nothing", ""],
  ]) {
    test(`a crafted link holding ${what} shows no name`, async ({ page }) => {
      await mockMe(page, false);
      await page.goto(`/beta/a234e#${fragment}`);
      await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
      await expect(eyebrow(page)).toHaveText("You’re invited");
      await expect(page.locator("#eyebrow *")).toHaveCount(0);
    });
  }

  test("greets by the same names the server accepts and no others", async ({ page }) => {
    await mockMe(page, false);
    let load = 0;
    for (const name of [...GOOD_NAMES, ...BAD_NAMES]) {
      // A new query makes each a real load, and a new code keeps one name from standing in for the next.
      const letters = "abcdefghjkmnpqrstuvwxyz";
      await page.goto(`/beta/a23${letters[Math.floor(load / letters.length)]}${letters[load % letters.length]}?n=${load++}#${encodeURIComponent(name)}`);
      await expect(page.getByRole("link", { name: "Sign in to join the beta" })).toBeVisible();
      await expect(eyebrow(page)).toHaveText(GOOD_NAMES.includes(name) ? `You’re invited, ${name}` : "You’re invited");
    }
  });

  test("an invalid code and a withdrawn one show no name", async ({ page }) => {
    await page.goto("/beta/AB#Sam");
    await expect(page.getByRole("status")).toContainText("isn’t valid");
    await expect(page.getByText(/You’re invited|Sam/)).toBeHidden();
    await mockMe(page, true);
    trackRedeem(page, 410, { error: "That beta link has been withdrawn." });
    await page.goto("/beta/a234e#Sam");
    await expect(page.getByRole("status")).toContainText("withdrawn");
    await expect(page.getByText(/You’re invited|Sam/)).toBeHidden();
    expect(await stored(page)).toBeNull();
  });

  test("with site storage blocked, the invite still greets the tester and joining works", async ({ page }) => {
    await page.addInitScript(() => {
      for (const name of ["localStorage", "sessionStorage"]) Object.defineProperty(window, name, { get() { throw new DOMException("blocked", "SecurityError"); }, configurable: true });
    });
    await mockMe(page, false);
    await page.goto("/beta/a234e#Sam");
    await expect(eyebrow(page)).toHaveText("You’re invited, Sam");
    await mockMe(page, true);
    await mockNearby(page);
    trackRedeem(page, 200, { ok: true, greeting: "Sam" });
    await page.reload();
    await page.waitForURL("**/nearby");
  });

  test("a long name fits a 320px screen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await mockMe(page, false);
    await page.goto(`/beta/a234e#${"W".repeat(30)}`);
    await expect(eyebrow(page)).toHaveText(`You’re invited, ${"W".repeat(30)}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});
