// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, FIXTURE_TREE, waitForFrames } = require("./helpers");

const OVERLAY_URL = "**/api/community/overlay**";
const ME_URL = "**/api/auth/me";
const LINK_URL = "**/api/auth/link";

/**
 * Opens Community without waiting for the map, for tests that hold the server's totals back. The app gives up on
 * them after 6 s, so the hold has to start and end within that: setup()'s wait for the map's data (nothing this
 * screen needs) can use it all up on a busy machine, and the screen then settles on 0 before the answer is let go.
 */
async function openCommunityHeld(page) {
  await skipOnboarding(page);
  await page.goto("/community", { waitUntil: "domcontentloaded" });
}

test.describe("Community sign-in", () => {
  test.beforeEach(async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) })
    );
  });

  for (const [control, me, text, doing] of [
    ["Sign out", { signedIn: true, name: "Sam Walker", account: "acct-sam" }, "You're offline. Signing out needs an internet connection.", "signing out"],
    ["Sign in to take your coins with you", { signedIn: false }, "You're offline. Signing in needs an internet connection.", "signing in"],
    ["Sign in", null, "You're offline. Signing in needs an internet connection.", "signing in after a failed sign-in check"],
  ]) {
    test(`offline, tapping ${control} on Community stays in the app and says ${doing} needs a connection`, async ({ page, context }) => {
      const logins = [];
      page.on("request", (req) => { if (/\/api\/auth\/(login|logout)/.test(req.url())) logins.push(req.url()); });
      if (!me) await page.addInitScript(() => localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" })));
      await page.route(ME_URL, (route) => route.fulfill(me ? { status: 200, contentType: "application/json", body: JSON.stringify(me) } : { status: 500, body: "" }));
      await page.route(LINK_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
      await setup(page, "/community");
      const link = page.getByRole("link", { name: control, exact: true });
      await expect(link).toBeVisible();
      await context.setOffline(true);
      await link.click();
      const note = page.locator("#communityAccount").getByRole("status").filter({ hasText: text });
      await expect(note).toBeVisible();
      await expect(note).toBeInViewport({ ratio: 1 });
      expect(new URL(page.url()).pathname).toBe("/community");
      expect(logins).toEqual([]);
      await context.setOffline(false);
      await expect(note).toBeHidden();
    });
  }

  test("an anonymous visitor is offered sign-in and keeps the anonymous check-ins", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: false }) })
    );
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your coins with you");
    await expect(page.locator("#communityAccount a[href^='/api/auth/login']")).toBeVisible();
    await expect(page.locator(".community-contributions")).toBeVisible();
  });

  test("the screen is drawn once as a skeleton and later renders only update values in place", async ({ page }) => {
    await page.route("https://example.test/avatar.jpg", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"><circle cx=\".5\" cy=\".5\" r=\".5\" fill=\"#789\"/></svg>" }));
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam", picture: "https://example.test/avatar.jpg" }) })
    );
    await page.route(LINK_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await setup(page, "/community");
    // The skeleton as first drawn: every slot is there, empty, and the hero is marked as loading.
    const skeleton = await page.evaluate(() => {
      const box = document.createElement("div");
      box.innerHTML = communityScreenHtml();
      const hero = box.querySelector("#communityContributions");
      return {
        loading: hero.classList.contains("is-loading"),
        slots: [...hero.querySelectorAll("[data-hero]")].map((el) => el.dataset.hero),
        filled: [...hero.querySelectorAll("[data-hero='rank'], [data-hero='points']")].map((el) => el.textContent),
      };
    });
    expect(skeleton.loading).toBe(true);
    expect(skeleton.slots).toEqual(expect.arrayContaining(["rank", "points", "verified", "confirmed", "reports", "bar", "chips"]));
    expect(skeleton.filled).toEqual(["", ""]);
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    const avatar = await page.locator("#inspectorTitleEmoji .title-avatar").boundingBox();
    expect(Math.round(avatar.width)).toBe(40);
    expect(Math.round(avatar.height)).toBe(40);
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    await expect(page.locator("#communityContributions [data-hero='rank']")).toHaveText("Seedling");
    // Rendering again writes into the same elements rather than replacing them.
    await page.evaluate(() => { document.querySelector("#communityContributions [data-hero='points']").dataset.kept = "1"; });
    await page.evaluate(() => communityRenderContributions());
    await expect(page.locator("#communityContributions [data-hero='points'][data-kept='1']")).toHaveCount(1);
  });

  test("a signed-in visitor sees the loading skeleton, not zero points or an empty log, until their server totals arrive", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" }) })
    );
    await page.route(LINK_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    // The account's score and report list are held until the test lets them go.
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    let held = 0;
    await page.route(/\/api\/community\/overlay\?me=/, async (route) => {
      held += 1;
      await gate;
      const list = new URL(route.request().url()).searchParams.get("list");
      const body = list
        ? { generatedAt: 1, reports: [{ id: "acct-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 3000, outcome: "confirmed" }] }
        : { points: 7, reports: 1, verified: 1, confirmed: 1, validated: 0, fixed: 0, generatedAt: 1 };
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await openCommunityHeld(page);
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect.poll(() => held).toBe(2);
    const hero = page.locator("#communityContributions");
    const log = page.locator("#communityLog");
    await expect(hero).toHaveClass(/is-loading/);
    await expect(hero).toHaveAttribute("aria-busy", "true");
    await expect(log).toHaveClass(/is-loading/);
    await expect(log).toHaveAttribute("aria-busy", "true");
    await expect(page.locator(".community-empty")).toHaveCount(0);
    await expect(hero.locator("[data-hero='points']")).toHaveText("");
    release();
    await expect(hero).not.toHaveClass(/is-loading/);
    await expect(log).not.toHaveClass(/is-loading/);
    await expect(hero.locator("[data-hero='points']")).toHaveText("7");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(page.locator(".community-empty")).toHaveCount(0);
  });

  test("a signed-in visitor still leaves the skeleton when the server totals fail", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" }) })
    );
    await page.route(LINK_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill({ status: 500, body: "" }));
    await setup(page, "/community");
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    await expect(page.locator("#communityLog")).not.toHaveClass(/is-loading/);
    await expect(page.locator(".community-empty")).toBeVisible();
  });

  test("a signed-in visitor still leaves the skeleton when the Your Finds list request never answers", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" }) })
    );
    await page.route(LINK_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    // The totals answer, but the report list request is held and never fulfilled.
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    let listHeld = 0;
    await page.route(/\/api\/community\/overlay\?me=/, async (route) => {
      if (new URL(route.request().url()).searchParams.get("list")) {
        listHeld += 1;
        await gate;
        return route.abort().catch(() => {});
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ points: 7, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 }) });
    });
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect.poll(() => listHeld).toBeGreaterThan(0);
    const hero = page.locator("#communityContributions");
    const log = page.locator("#communityLog");
    await expect(log).not.toHaveClass(/is-loading/, { timeout: 15000 });
    await expect(log).toHaveAttribute("aria-busy", "false");
    await expect(hero).not.toHaveClass(/is-loading/);
    await expect(hero).toHaveAttribute("aria-busy", "false");
    await expect(page.locator(".community-empty")).toBeVisible();
    release();
  });

  test("a signed-in visitor keeps the skeleton while an earlier open finishes and a later open is still loading", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" }) })
    );
    await page.route(LINK_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    // Each open's score and list requests wait on that open's own gate: the first is released while the second is held.
    let release1 = () => {};
    let release2 = () => {};
    const gate1 = new Promise((resolve) => { release1 = resolve; });
    const gate2 = new Promise((resolve) => { release2 = resolve; });
    let held = 0;
    await page.route(/\/api\/community\/overlay\?me=/, async (route) => {
      held += 1;
      await (held <= 2 ? gate1 : gate2);
      const list = new URL(route.request().url()).searchParams.get("list");
      const body = list
        ? { generatedAt: 1, reports: [{ id: "acct-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 3000, outcome: "confirmed" }] }
        : { points: 7, reports: 1, verified: 1, confirmed: 1, validated: 0, fixed: 0, generatedAt: 1 };
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await openCommunityHeld(page);
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect.poll(() => held).toBe(2);
    // Open the screen a second time while the first open is still waiting on the server.
    await page.evaluate(() => { communityOpenContributions(); });
    await expect.poll(() => held).toBe(4);
    const hero = page.locator("#communityContributions");
    const log = page.locator("#communityLog");
    release1();
    // Give the first open's answers time to be merged and its render to run; the second open still holds the skeleton.
    await waitForFrames(page, 20);
    await expect(hero).toHaveClass(/is-loading/);
    await expect(hero).toHaveAttribute("aria-busy", "true");
    await expect(log).toHaveClass(/is-loading/);
    await expect(log).toHaveAttribute("aria-busy", "true");
    await expect(hero.locator("[data-hero='points']")).toHaveText("");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    release2();
    await expect(hero).not.toHaveClass(/is-loading/);
    await expect(log).not.toHaveClass(/is-loading/);
    await expect(hero.locator("[data-hero='points']")).toHaveText("7");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
  });

  test("a signed-in visitor still leaves the skeleton when the account score request never answers", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" }) })
    );
    await page.route(LINK_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    // The report list answers, but the score request is held and never fulfilled.
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    let scoreHeld = 0;
    await page.route(/\/api\/community\/overlay\?me=/, async (route) => {
      if (!new URL(route.request().url()).searchParams.get("list")) {
        scoreHeld += 1;
        await gate;
        return route.abort().catch(() => {});
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, reports: [] }) });
    });
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect.poll(() => scoreHeld).toBeGreaterThan(0);
    const hero = page.locator("#communityContributions");
    const log = page.locator("#communityLog");
    await expect(hero).not.toHaveClass(/is-loading/, { timeout: 15000 });
    await expect(hero).toHaveAttribute("aria-busy", "false");
    await expect(log).not.toHaveClass(/is-loading/);
    await expect(log).toHaveAttribute("aria-busy", "false");
    release();
  });

  test("a signed-in visitor sees their name, can sign out, and their device is linked once",async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" }) })
    );
    let links = 0;
    await page.route(LINK_URL, (route) => {
      links += 1;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communitySignOut")).toBeVisible();
    await expect.poll(() => links).toBe(1);
  });

  test("Sign in leaves the app for the login page instead of opening a screen", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: false }) })
    );
    await page.route("**/api/auth/login**", (route) =>
      route.fulfill({ status: 302, headers: { Location: "https://auth.example.test/authorize" }, body: "" })
    );
    await page.route("https://auth.example.test/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/plain", body: "login page" })
    );
    await setup(page, "/community");
    // The click must reach the server. If the in-app link handler swallowed it, the app would open a screen and
    // no request for the login route would ever be made. (The redirect hop to the provider is not asserted: whether
    // a browser lets a mocked cross-origin redirect through differs between Chromium builds.)
    const login = page.waitForRequest(/\/api\/auth\/login/);
    await page.click("#communityAccount a[href^='/api/auth/login']");
    await login;
  });

  test("a device already linked to another account shows why, and the page still works", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam", account: "acct-sam" }) })
    );
    await page.route(LINK_URL, (route) =>
      route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "This device is already linked to another account." }) })
    );
    await setup(page, "/community");
    await expect(page.locator("#communityAccount .community-account-note")).toContainText("already linked to another account");
    await expect(page.locator(".community-contributions")).toBeVisible();
  });
});

test.describe("Community sign-in: history, account switching, storage", () => {
  const LIST_URL = /\/api\/community\/overlay\?me=[^&]*&list=1/;
  const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

  test.beforeEach(async ({ page }) => {
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
  });

  test("on a second device the account's reports from other devices fill the contributions log", async ({ page }) => {
    await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa" })));
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await page.route(LIST_URL, (route) => route.fulfill(json({
      generatedAt: 1,
      reports: [
        { id: "phone-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: Date.now() - 60000, outcome: "confirmed" },
        { id: "phone-report-0002", kind: "tree", target: null, tagNumber: "T-4242", status: "NEW_TREE", ts: Date.now() - 120000, lat: 51.66, lon: 0.04, outcome: "pending" },
        { id: "phone-report-0003", kind: "place", target: "place:id:node/77", status: "CLOSED", ts: Date.now() - 180000, outcome: "confirmed" },
      ],
    })));
    // A brand new browser: nothing on this device yet.
    await setup(page, "/community");
    const rows = page.locator(".community-log-item");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("Verified here");
    await expect(rows.nth(0)).toContainText("Confirmed by others");
    await expect(rows.nth(1)).toContainText("Tree T-4242");
    await expect(rows.nth(2)).toContainText("Reported closed");
    await expect(page.locator(".community-stats")).toContainText("3");
  });

  test("a report made on this device and not yet sent is not replaced by the server's older copy", async ({ page, context }) => {
    await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa" })));
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    const target = `tree:${FIXTURE_TREE.recordNumber}`;
    await page.route(LIST_URL, (route) => route.fulfill(json({ generatedAt: 1, reports: [{ id: "other-device-0001", kind: "tree", target, status: "NOT_HERE", ts: Date.now() - 3600000, outcome: "pending" }] })));
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toContainText("No tree found here");
    // Now this device reports the same tree, offline so it stays unsent, then the screen refreshes.
    await context.setOffline(true);
    await page.evaluate(async (t) => {
      await communitySubmitReport({ kind: "tree", target: t, status: "VERIFIED", targetLat: 51.66, targetLon: 0.04 });
    }, target);
    await context.setOffline(false);
    await page.evaluate(() => communityOpenContributions());
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(page.locator(".community-log-item")).toContainText("Verified here");
  });

  test("switching account or signing out on a browser drops the last account's history and links again", async ({ page }) => {
    let me = { signedIn: true, name: "Sam", account: "acct-aaaa" };
    let reports = [{ id: "sams-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: Date.now() - 1000, outcome: "confirmed" }];
    const linked = [];
    await page.route(ME_URL, (route) => route.fulfill(json(me)));
    await page.route(LINK_URL, (route) => { linked.push(route.request().postDataJSON().deviceId); return route.fulfill(json({ ok: true })); });
    // The server only returns the account's other devices' reports to someone who is signed in.
    await page.route(LIST_URL, (route) => route.fulfill(json({ generatedAt: 1, reports: me.signedIn ? reports : [] })));
    // Unstubbed, the local server's 401 would ask who is signed in again in the middle of the steps below.
    await page.route("**/api/community/leaderboard", (route) => route.fulfill(json({ rows: [] })));
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect.poll(() => linked.length).toBe(1);

    // Same browser, same signed-in account again: the link is remembered, not repeated.
    await page.reload();
    // The row is drawn from this browser's cache before /api/auth/me answers; the name is only drawn once it has,
    // so wait for it before changing who the server says is signed in.
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    expect(linked.length).toBe(1);

    // Another person signs in on this browser: Sam's history goes and this device links to the new account.
    me = { signedIn: true, name: "Alex", account: "acct-bbbb" };
    reports = [];
    await page.reload();
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Alex");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect.poll(() => linked.length).toBe(2);

    // Signed out: nothing of either account is left, and signing back in links once more.
    reports = [{ id: "alexs-report-0001", kind: "tree", target: "tree:9999", status: "VERIFIED", ts: Date.now() - 500, outcome: "pending" }];
    await page.reload();
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    me = { signedIn: false };
    await page.reload();
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your coins with you");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    me = { signedIn: true, name: "Alex", account: "acct-bbbb" };
    await page.reload();
    await expect.poll(() => linked.length).toBe(3);
  });

  test("a second account on a browser already linked to someone else gets its own identity and sees none of the first account's data", async ({ page }) => {
    // A small stand-in for the server: device ownership, the 409 on a taken device, and reads limited to what the
    // signed-in account may see.
    const owners = {};
    const serverReports = {};
    const requested = [];
    const posted = [];
    let me = { signedIn: false };
    const visible = (deviceId) => {
      if (!me.signedIn) return [deviceId];
      const own = Object.keys(owners).filter((d) => owners[d] === me.account);
      if (own.includes(deviceId)) return own;
      if (owners[deviceId] && owners[deviceId] !== me.account) return own;
      return [deviceId];
    };
    await page.route(ME_URL, (route) => route.fulfill(json(me)));
    // Unstubbed, the local server's 401 would ask who is signed in again in the middle of the steps below.
    await page.route("**/api/community/leaderboard", (route) => route.fulfill(json({ rows: [] })));
    await page.route(LINK_URL, (route) => {
      const { deviceId } = route.request().postDataJSON();
      if (owners[deviceId] && owners[deviceId] !== me.account) return route.fulfill(json({ error: "This device is already linked to another account." }, 409));
      owners[deviceId] = me.account;
      return route.fulfill(json({ ok: true }));
    });
    await page.route(/\/api\/community\/overlay\?me=/, (route) => {
      const url = new URL(route.request().url());
      const deviceId = url.searchParams.get("me");
      requested.push(deviceId);
      const devices = visible(deviceId);
      if (url.searchParams.get("list")) {
        return route.fulfill(json({ generatedAt: 1, reports: devices.flatMap((d) => serverReports[d] || []) }));
      }
      return route.fulfill(json({ points: 3 * devices.flatMap((d) => serverReports[d] || []).length, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 }));
    });
    await page.route("**/api/community/report", (route) => {
      const report = route.request().postDataJSON();
      posted.push(report);
      (serverReports[report.deviceId] ||= []).push({ id: report.id, kind: "tree", target: report.target, status: report.status, ts: Date.now(), outcome: "pending" });
      return route.fulfill(json({ ok: true }));
    });

    // 1. Nobody is signed in: this browser makes a report under its own id.
    await setup(page, "/community");
    const primary = await page.evaluate(() => communityDeviceId());
    await page.evaluate(() => communitySubmitReport({ kind: "tree", target: "tree:1", status: "VERIFIED", targetLat: 51.66, targetLon: 0.04 }));
    await expect.poll(() => posted.some((r) => r.target === "tree:1")).toBe(true);
    expect(posted.find((r) => r.target === "tree:1").deviceId).toBe(primary);

    // 2. Account A signs in: this browser links to A and A's history shows.
    me = { signedIn: true, name: "Ada", account: "acct-aaaa" };
    await page.reload();
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Ada");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect.poll(() => owners[primary]).toBe("acct-aaaa");

    // 3. Account B signs in on the same browser: the link is refused (409), so B gets an identity of its own.
    me = { signedIn: true, name: "Ben", account: "acct-bbbb" };
    await page.reload();
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Ben");
    await expect(page.locator("#communityAccount .community-account-note")).toContainText("starting fresh");
    const bens = await page.evaluate(() => communityDeviceId());
    expect(bens).not.toBe(primary);
    expect(owners[bens]).toBe("acct-bbbb");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect(page.locator(".community-rank-points")).toContainText("0 coins");
    // Requests the old page still had in flight when it reloaded can land at any point, so what the
    // new page asks for is checked from here: clear, make the page ask afresh, and look only at that.
    requested.length = 0;
    await page.evaluate(() => Promise.all([communityRefreshScore(true), communityRefreshLog()]));
    await expect.poll(() => requested.length).toBeGreaterThan(0);
    expect(requested.includes(primary)).toBe(false);
    expect(requested.every((id) => id === bens)).toBe(true);
    expect(await page.evaluate((id) => localStorage.getItem(`ff-community-local-v1:${id}`), bens)).toBeNull();
    expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("ff-community-local-v1"))).length)).toBe(1);

    // 4. B reports under B's own id, which the server files under B.
    await page.evaluate(() => communitySubmitReport({ kind: "tree", target: "tree:2", status: "VERIFIED", targetLat: 51.66, targetLon: 0.04 }));
    await expect.poll(() => posted.some((r) => r.target === "tree:2")).toBe(true);
    expect(posted.find((r) => r.target === "tree:2").deviceId).toBe(bens);
    await page.reload();
    await expect(page.locator(".community-log-item")).toHaveCount(1);

    // 5. A signs back in: A's own history is back and B's report is not in it.
    me = { signedIn: true, name: "Ada", account: "acct-aaaa" };
    await page.reload();
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Ada");
    expect(await page.evaluate(() => communityDeviceId())).toBe(primary);
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(page.locator(".community-log-item")).toContainText("Verified here");
    expect(new Set(posted.filter((r) => r.deviceId === primary).map((r) => r.id)).size).toBe(1);
  });

  test("the starting-fresh note stays through later sign-in checks until the account changes or signs out", async ({ page, context }) => {
    const fresh = "you're starting fresh here";
    const ben = { signedIn: true, name: "Ben", account: "acct-bbbb" };
    let me = ben;
    let taken = ""; // the browser's own id, already linked to someone else
    let linkDown = false;
    await page.route(ME_URL, (route) => route.fulfill(json(me)));
    await page.route(LINK_URL, (route) => {
      const { deviceId } = route.request().postDataJSON();
      taken ||= deviceId;
      if (linkDown) return route.fulfill(json({ error: "Linking is down." }, 500));
      return route.fulfill(deviceId === taken && me.account === ben.account ? json({ error: "This device is already linked to another account." }, 409) : json({ ok: true }));
    });
    await page.route(LIST_URL, (route) => route.fulfill(json({ generatedAt: 1, reports: [] })));
    await page.route("**/api/community/leaderboard", (route) => route.fulfill(json({ rows: [] })));
    const checkAgain = () => page.evaluate(() => communityOpenContributions());
    const note = page.locator("#communityAccount .community-account-note");

    await setup(page, "/community");
    await expect(note).toContainText(fresh);
    await checkAgain();
    await expect(note).toContainText(fresh);
    await context.setOffline(true);
    await checkAgain();
    await expect(note).toContainText(fresh);
    await context.setOffline(false);

    // A later check that has to link again and fails shows its own note; the next good one brings this one back.
    linkDown = true;
    await page.evaluate(() => localStorage.removeItem("ff-community-linked-v1"));
    await checkAgain();
    await expect(note).toHaveText("Linking is down.");
    linkDown = false;
    await checkAgain();
    await expect(note).toContainText(fresh);

    for (const other of [{ signedIn: true, name: "Cat", account: "acct-cccc" }, { signedIn: false }]) {
      me = other;
      await checkAgain();
      await expect(page.getByText(fresh)).toHaveCount(0);
      me = ben;
      await checkAgain();
      await expect(page.locator("#inspectorType")).toContainText("Signed in as Ben");
      await expect(page.getByText(fresh)).toHaveCount(0);
      if (other.signedIn) {
        // Back to a browser that has not seen Ben, so the note is there again for the sign-out case.
        await page.evaluate(() => { localStorage.removeItem("ff-community-account-devices-v1"); localStorage.removeItem("ff-community-linked-v1"); });
        await checkAgain();
        await expect(note).toContainText(fresh);
      }
    }
  });

  test("when the browser cannot keep an id, one stable id is used for the whole page and the card says so", async ({ page }) => {
    await page.addInitScript(() => {
      const throwFor = (key) => key === "ff-community-device-v1";
      const get = Storage.prototype.getItem;
      const set = Storage.prototype.setItem;
      Storage.prototype.getItem = function (key) { if (throwFor(key)) throw new Error("blocked"); return get.call(this, key); };
      Storage.prototype.setItem = function (key, value) { if (throwFor(key)) throw new Error("blocked"); return set.call(this, key, value); };
    });
    await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: false })));
    await setup(page, "/community");
    const ids = await page.evaluate(() => [communityDeviceId(), communityDeviceId(), communityDeviceId()]);
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toMatch(/^[a-z0-9]{24}$/);
    expect(await page.evaluate(() => communityDeviceIdIsDurable())).toBe(false);
    await expect(page.locator(".community-recover .community-log-error")).toContainText("can't save your Community code");
    // A report made in this page is filed under that same id.
    const posted = [];
    await page.route("**/api/community/report", (route) => { posted.push(route.request().postDataJSON()); return route.fulfill(json({ ok: true })); });
    await page.evaluate(() => communitySubmitReport({ kind: "tree", target: "tree:1", status: "VERIFIED", targetLat: 51.66, targetLon: 0.04 }));
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0].deviceId).toBe(ids[0]);
  });

  test("the previous account's name is never drawn while a new sign-in is resolving, and its rows are gone once it answers", async ({ page }) => {
    let me = { signedIn: true, name: "Sam", account: "acct-aaaa" };
    const mine = [{ id: "sams-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: Date.now() - 1000, outcome: "confirmed" }];
    let release;
    let hold = false;
    const seenWhileWaiting = [];
    await page.route(ME_URL, async (route) => {
      if (hold) {
        // The identity answer is still on its way; the test samples the screen once its cached view has drawn.
        seenWhileWaiting.push(true);
        await new Promise((resolve) => { release = resolve; });
      }
      return route.fulfill(json(me));
    });
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await page.route(LIST_URL, (route) => route.fulfill(json({ generatedAt: 1, reports: me.account === "acct-aaaa" ? mine : [] })));
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(1);

    me = { signedIn: true, name: "Alex", account: "acct-bbbb" };
    hold = true;
    await page.reload();
    await expect.poll(() => seenWhileWaiting.length).toBe(1);
    // Cache first: Sam's cached view may be drawn now, but nothing names Sam (no account text, header or avatar) until /me answers.
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    const whileHeld = await page.evaluate(() => ({
      account: (document.getElementById("communityAccount") || {}).textContent || "",
      header: document.getElementById("inspectorType").textContent,
      avatars: document.querySelectorAll("#communityAccount img, .title-avatar").length,
    }));
    expect(whileHeld.account).not.toContain("Sam");
    expect(whileHeld.header).not.toContain("Sam");
    expect(whileHeld.avatars).toBe(0);
    release();
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Alex");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
  });

  test("when the browser cannot save the account's device id the card says history will not be remembered", async ({ page }) => {
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "ff-community-account-devices-v1") throw new Error("blocked");
        return set.call(this, key, value);
      };
    });
    await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa" })));
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await setup(page, "/community");
    await expect(page.locator("#communityAccount .community-account-note")).toContainText("can't save your sign-in");
    // Within the page the account's id stays stable.
    const ids = await page.evaluate(() => [communityDeviceId(), communityDeviceId()]);
    expect(ids[0]).toBe(ids[1]);
  });

  test("reopening the screen after the account changed elsewhere leaves no trace of the old account once the check answers", async ({ page }) => {
    let me = { signedIn: true, name: "Sam", account: "acct-aaaa" };
    const mine = [{ id: "sams-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: Date.now() - 1000, outcome: "confirmed" }];
    const releases = [];
    let hold = false;
    await page.route(ME_URL, async (route) => {
      if (hold) await new Promise((resolve) => { releases.push(resolve); });
      return route.fulfill(json(me));
    });
    let holdLink = false;
    const linkReleases = [];
    await page.route(LINK_URL, async (route) => {
      if (holdLink) await new Promise((resolve) => { linkReleases.push(resolve); });
      return route.fulfill(json({ ok: true }));
    });
    await page.route(LIST_URL, (route) => route.fulfill(json({ generatedAt: 1, reports: me.account === "acct-aaaa" ? mine : [] })));
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam");

    // The same page, same DOM: the account changes elsewhere and the screen is opened again.
    me = { signedIn: true, name: "Alex", account: "acct-bbbb" };
    hold = true;
    await page.evaluate(() => { window.__reopen = communityOpenContributions(); });
    // The remembered account's own cached view may stay while the check is held (cache first); it must be gone once the answer names someone else.
    await expect.poll(() => releases.length).toBeGreaterThan(0);
    hold = false;
    holdLink = true;
    releases.forEach((release) => release());
    // The answer is in (someone else) but the device link is not decided: none of Sam's rows may be on screen.
    await expect.poll(() => linkReleases.length).toBeGreaterThan(0);
    await page.evaluate(() => communityRenderContributions());
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect(page.locator("#communityAccount")).not.toContainText("Sam");
    holdLink = false;
    linkReleases.forEach((release) => release());
    await expect(page.locator("#communityContributions")).not.toContainText("Couldn't check");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Alex");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect(page.locator("#communityAccount")).not.toContainText("Sam");
  });

  test("when /api/auth/me fails and a signed-in account is remembered, no score or log request goes out for it", async ({ page }) => {
    const requested = [];
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam", account: "acct-aaaa" }));
    });
    await page.route(ME_URL, (route) => route.fulfill(json({ error: "down" }, 500)));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => {
      requested.push(route.request().url());
      return route.fulfill(json({ generatedAt: 1, reports: [] }));
    });
    await setup(page, "/community");
    await expect(page.locator("#communityContributions")).toContainText("Couldn't check your sign-in");
    // Give the page's own background refreshes (they run about a second after load) time to fire.
    await page.evaluate(() => Promise.all([communityRefreshScore(false), communityRefreshLog()]));
    await waitForFrames(page, 90);
    expect(requested).toEqual([]);
  });

  test("when /api/auth/me fails for a remembered account, Try again and Sign in are offered and Try again recovers", async ({ page }) => {
    let down = true;
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam", account: "acct-aaaa" }));
    });
    await page.route(ME_URL, (route) => down ? route.fulfill(json({ error: "down" }, 500)) : route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa" })));
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    await expect(account.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(account.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/api/auth/login?return=/community");
    down = false;
    await account.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam");
    await expect(page.locator("#communityContributions")).not.toContainText("Couldn't check");
  });

  test("identity check failed: no skeleton rows, 44px controls, and a retry that fails again keeps Try again focused", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam", account: "acct-aaaa" }));
    });
    await page.route(ME_URL, (route) => route.fulfill(json({ error: "down" }, 500)));
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    const retry = account.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    await expect(page.locator("#communityContributions [data-hero='note']")).toHaveAttribute("role", "status");
    await expect(page.locator("#communityLog .community-skel-rows")).toHaveCount(0);
    await expect(page.locator("#communityLog")).not.toHaveClass(/is-loading/);
    for (const control of [retry, account.getByRole("link", { name: "Sign in" })]) {
      expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    await retry.click();
    await expect(retry).toBeFocused();
    await expect(page.locator("#communityContributions")).toContainText("Couldn't check your sign-in");
    await expect(page.locator("#communityLog .community-skel-rows")).toHaveCount(0);
  });

  test("identity check failed: a background redraw keeps keyboard focus on Try again or Sign in, and takes no focus otherwise", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam", account: "acct-aaaa" }));
    });
    await page.route(ME_URL, (route) => route.fulfill(json({ error: "down" }, 500)));
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    const retry = account.getByRole("button", { name: "Try again" });
    await retry.click();
    await expect(retry).toBeFocused();
    await page.evaluate(() => communityRenderContributions());
    await expect(retry).toBeFocused();
    const signIn = account.getByRole("link", { name: "Sign in" });
    await signIn.focus();
    await page.evaluate(() => communityRenderContributions());
    await expect(signIn).toBeFocused();
    await page.evaluate(() => document.activeElement.blur());
    await page.evaluate(() => communityRenderContributions());
    await expect(retry).not.toBeFocused();
    await expect(signIn).not.toBeFocused();
    await expect(page.locator("#communityContributions")).toContainText("Couldn't check your sign-in");
  });

  test("identity check retry shows loading, not the failed buttons, while it is in flight", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam", account: "acct-aaaa" }));
    });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let calls = 0;
    await page.route(ME_URL, async (route) => {
      calls += 1;
      if (calls > 1) await gate;
      return route.fulfill(json({ error: "down" }, 500));
    });
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    await expect(account.getByRole("button", { name: "Try again" })).toBeVisible();
    await account.getByRole("button", { name: "Try again" }).click();
    await page.evaluate(() => communityRenderContributions());
    await expect(account.getByRole("button", { name: "Try again" })).toHaveCount(0);
    release();
    await expect(account.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("Settings has an Account section: Sign in goes to the login page and returns to Settings", async ({ page }) => {
    await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: false })));
    let loginUrl = "";
    await page.route("**/api/auth/login**", (route) => {
      loginUrl = route.request().url();
      return route.fulfill({ status: 200, contentType: "text/html", body: "<h1>provider login</h1>" });
    });
    await setup(page, "/settings");
    const link = page.locator("#settingsAccount #settingsSignIn");
    await expect(link).toBeVisible();
    await expect(link).toHaveText("Sign in");
    await link.click();
    await expect(page.locator("h1")).toHaveText("provider login");
    expect(new URL(loginUrl).searchParams.get("return")).toBe("/settings");
  });

  test("Settings shows who is signed in, with Sign out", async ({ page }) => {
    await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa" })));
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await setup(page, "/settings");
    await expect(page.locator("#settingsAccount")).toContainText("Signed in as Sam");
    await expect(page.locator("#settingsSignOut")).toHaveAttribute("href", "/api/auth/logout?return=/settings");
    await expect(page.locator("#settingsSignIn")).toHaveCount(0);
  });

  const PICTURE = "https://pictures.example.test/sam.png";
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

  async function signedIn(page, extra) {
    await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa", ...extra })));
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
  }

  test("signed in, the title panel shows the picture, the name and Sign out in the top-right corner; signed out it shows the community icon", async ({ page }) => {
    await page.route(PICTURE, (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    await signedIn(page, { picture: PICTURE, name: "Simon <b>McManus</b>" });
    await setup(page, "/community");
    const title = page.locator(".inspector-title-section");
    await expect(page.locator("#inspectorType")).toHaveText("Signed in as Simon <b>McManus</b>");
    await expect(page.locator("#inspectorTitleEmoji img")).toHaveAttribute("src", PICTURE);
    // The provider picture is a 40px identity avatar centred in the shared 84px icon box.
    await expect.poll(async () => Math.round((await page.locator("#inspectorTitleEmoji img").boundingBox())?.width || 0)).toBe(40);
    const signOut = title.getByRole("link", { name: "Sign out" });
    await expect(signOut).toHaveAttribute("href", "/api/auth/logout?return=/community");
    const [box, panel] = [await signOut.boundingBox(), await title.boundingBox()];
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeGreaterThan(panel.x + panel.width - 20);
    expect(box.y).toBeLessThan(panel.y + 30);
    await expect(page.locator("#communityAccount")).not.toContainText("Signed in as");
    await expect(page.locator("#communityAccount").getByRole("link", { name: "Sign out" })).toHaveCount(0);
    // Leaving the screen takes Sign out away with it.
    await page.click("#settingsToggle");
    await expect(signOut).toBeHidden();
  });

  test("the Community header shows the restrained community glyph from the first paint", async ({ page }) => {
    await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: false })));
    await setup(page, "/community");
    const icon = page.locator("#inspectorTitleEmoji svg.header-ui-icon--community");
    await expect(icon).toBeVisible();
    // Half the 84px sign size used by the town and forest panels.
    await expect.poll(async () => Math.round((await icon.boundingBox())?.height || 0)).toBe(42);
    expect(Math.round((await icon.boundingBox())?.width || 0)).toBe(42);
  });

  test("signed out, the title panel keeps the community icon and the plain subtitle with no Sign out", async ({ page }) => {
    await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: false })));
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your coins with you");
    await expect(page.locator("#inspectorType")).toHaveText("Checks, coins and new trees");
    await expect(page.locator("#inspectorTitleEmoji svg.header-ui-icon--community")).toBeVisible();
    await expect(page.locator("#communitySignOut")).toBeHidden();
  });

  test("a signed-in visitor with a provider picture sees it as their icon in Community and Settings", async ({ page }) => {
    await page.route(PICTURE, (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    await signedIn(page, { picture: PICTURE });
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam");
    await expect(page.locator("#inspectorTitleEmoji img")).toHaveAttribute("src", PICTURE);
    const avatar = await page.locator("#inspectorTitleEmoji .title-avatar").boundingBox();
    expect(Math.round(avatar.width)).toBe(40);
    expect(Math.round(avatar.height)).toBe(40);
    await expect(page.locator("#communityAccount img")).toHaveCount(0);
    await expect(page.locator("#communitySignOut")).toBeVisible();
    await setup(page, "/settings");
    await expect(page.locator("#settingsAccount")).toContainText("Signed in as Sam");
    await expect(page.locator("#settingsAccountBody img")).toHaveAttribute("src", PICTURE);
    await expect(page.locator("#settingsSignOut")).toBeVisible();
  });

  test("without a picture there is no image in the account card or Settings", async ({ page }) => {
    await signedIn(page, {});
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam");
    await expect(page.locator("#inspectorTitleEmoji svg.header-ui-icon--community")).toBeVisible();
    await setup(page, "/settings");
    await expect(page.locator("#settingsAccount")).toContainText("Signed in as Sam");
    await expect(page.locator("#settingsAccountBody img")).toHaveCount(0);
  });

  test("a picture that fails to load gives the title icon back to the Community glyph and the signed-in text stays", async ({ page }) => {
    await page.route(PICTURE, (route) => route.fulfill({ status: 404, body: "" }));
    await signedIn(page, { picture: PICTURE });
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam");
    await expect(page.locator("#inspectorTitleEmoji svg.header-ui-icon--community")).toBeVisible();
    // The fallback is the small glyph (42px), not the 40px picture or the 84px sign.
    await expect.poll(async () => Math.round((await page.locator("#inspectorTitleEmoji svg").boundingBox())?.width || 0)).toBe(42);
    await setup(page, "/settings");
    await expect(page.locator("#settingsAccount")).toContainText("Signed in as Sam");
    await expect(page.locator("#settingsAccountBody img")).toHaveCount(0);
  });

  test("Settings offers to merge another sign-in, and says how the merge went once", async ({ page, context }) => {
    await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-bbbb" })));
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await context.addCookies([{ name: "ff_merge_result", value: "merged", url: "http://localhost:8080" }]);
    await setup(page, "/settings");
    const merge = page.locator("#settingsMerge");
    await expect(merge).toHaveText("Merge another sign-in");
    await expect(merge).toHaveAttribute("href", "/api/auth/login?return=/settings&merge=1");
    await expect(page.locator("#settingsAccount")).toContainText("coins and devices are now in this account");
    // Shown once: the outcome cookie is cleared as soon as it has been read.
    expect((await context.cookies()).some((c) => c.name === "ff_merge_result")).toBe(false);
    await page.reload();
    await expect(page.locator("#settingsAccount")).not.toContainText("coins and devices are now in this account");
  });
});

test.describe("Community screen draws from the device first", () => {
  const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
  const SAM = { signedIn: true, name: "Sam Walker", account: "acct-sam" };
  const CACHED_REPORT = { id: "cached-report-0001", status: "VERIFIED", ts: 3000, remote: true, counted: true };

  // A return visit: this device already holds Sam's score and one report from the server.
  async function seedReturnVisit(page) {
    await page.addInitScript(({ sam, report, tree }) => {
      localStorage.setItem("ff-community-account-v1", JSON.stringify(sam));
      localStorage.setItem("ff-community-linked-v1", `${localStorage.getItem("ff-community-device-v1") || ""}|${sam.account}`);
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ points: 5, verified: 1, confirmed: 1, generatedAt: 1 }));
      localStorage.setItem("ff-community-log-v1", JSON.stringify({ [report.id]: "confirmed" }));
      localStorage.setItem("ff-community-local-v1", JSON.stringify({ [`tree:${tree}`]: report }));
    }, { sam: SAM, report: CACHED_REPORT, tree: FIXTURE_TREE.recordNumber });
  }

  async function hold(page, answers) {
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await page.route(ME_URL, async (route) => { await gate; return route.fulfill(json(answers.me)); });
    await page.route(/\/api\/community\/overlay\?me=/, async (route) => {
      await gate;
      return route.fulfill(json(new URL(route.request().url()).searchParams.get("list") ? answers.list : answers.score));
    });
    return release;
  }

  test("a returning signed-in visitor sees their cached points and finds at once, then they update in place", async ({ page }) => {
    await seedReturnVisit(page);
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    const release = await hold(page, {
      me: SAM,
      score: { points: 9, reports: 2, verified: 2, confirmed: 1, validated: 0, fixed: 0, generatedAt: 2 },
      list: { generatedAt: 2, reports: [
        { id: "cached-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 3000, outcome: "confirmed" },
        { id: "fresh-report-0002", kind: "place", target: "place:id:fresh", status: "OPEN_CONFIRMED", ts: 4000 },
      ] },
    });
    // Looked at while the page is still loading: the held answers must not outlast their 6 s bound before we do.
    const loaded = setup(page, "/community");
    const hero = page.locator("#communityContributions");
    // Nothing from the network has answered, yet the cached totals and rows are already on screen.
    await expect(hero.locator("[data-hero='points']")).toHaveText("5");
    await expect(hero).not.toHaveClass(/is-loading/);
    await expect(page.locator("#communityLog")).not.toHaveClass(/is-loading/);
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    release();
    await loaded;
    await expect(hero.locator("[data-hero='points']")).toHaveText("9");
    await expect(page.locator(".community-log-item")).toHaveCount(2);
    await expect(hero).not.toHaveClass(/is-loading/);
  });

  test("when the background sign-in check finds nobody signed in, the cached finds are gone straight away", async ({ page }) => {
    await seedReturnVisit(page);
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    const release = await hold(page, { me: { signedIn: false }, score: { points: 0, reports: 0, verified: 0, confirmed: 0, generatedAt: 2 }, list: { generatedAt: 2, reports: [] } });
    // Looked at while the page is still loading: the held answers must not outlast their 6 s bound before we do.
    const loaded = setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    release();
    await loaded;
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect(page.locator("#communityContributions [data-hero='points']")).toHaveText("0");
    await expect(page.locator(".community-empty")).toBeVisible();
  });

  test("when the background check shows a different account, the first person's finds are never left on screen", async ({ page }) => {
    await seedReturnVisit(page);
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    const release = await hold(page, { me: { signedIn: true, name: "Alex Doe", account: "acct-alex" }, score: { points: 0, reports: 0, verified: 0, confirmed: 0, generatedAt: 2 }, list: { generatedAt: 2, reports: [] } });
    // Looked at while the page is still loading: the held answers must not outlast their 6 s bound before we do.
    const loaded = setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    release();
    await loaded;
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Alex Doe");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect(page.locator("#communityContributions [data-hero='points']")).toHaveText("0");
  });

  // Everything drawn in the window between /api/auth/me answering with a different account and its device link being decided.
  for (const [label, links] of [["its device link is held", ["hold"]], ["its first link is refused and the retry is held", [409, "hold"]]]) {
    test(`nothing of the previous account is drawn from storage while ${label}`, async ({ page }) => {
      await seedReturnVisit(page);
      await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
      await page.route(ME_URL, (route) => route.fulfill(json({ signedIn: true, name: "Alex Doe", account: "acct-alex" })));
      await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json(new URL(route.request().url()).searchParams.get("list") ? { generatedAt: 2, reports: [] } : { points: 0, reports: 0, verified: 0, confirmed: 0, generatedAt: 2 })));
      let calls = 0;
      const releases = [];
      await page.route(LINK_URL, async (route) => {
        const step = links[Math.min(calls, links.length - 1)];
        calls += 1;
        if (step === 409) return route.fulfill(json({ error: "taken" }, 409));
        await new Promise((resolve) => { releases.push(resolve); });
        return route.fulfill(json({ ok: true }));
      });
      const loaded = setup(page, "/community");
      await expect.poll(() => releases.length).toBeGreaterThan(0);
      // Every route back into a redraw: a plain render, an outbox change, and a second open.
      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent("outbox:change", { detail: { pending: 0, ids: [] } }));
        communityRenderContributions();
        communityOpenContributions();
      });
      // The second open has put the screen back to its skeleton while the link is still held: this is the window.
      await expect(page.locator("#communityContributions")).toHaveClass(/is-loading/);
      expect(releases.length).toBeGreaterThan(0);
      await expect(page.locator(".community-log-item")).toHaveCount(0);
      await expect(page.locator("#communityContributions [data-hero='points']")).not.toHaveText("5");
      releases.forEach((release) => release());
      await loaded;
      await expect(page.locator("#inspectorType")).toContainText("Signed in as Alex Doe");
      await expect(page.locator(".community-log-item")).toHaveCount(0);
    });
  }

  test("a signed-in first visit with nothing cached keeps the skeleton until the account's data arrives", async ({ page }) => {
    await page.addInitScript((sam) => localStorage.setItem("ff-community-account-v1", JSON.stringify(sam)), SAM);
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    const release = await hold(page, { me: SAM, score: { points: 3, reports: 0, verified: 0, confirmed: 0, generatedAt: 2 }, list: { generatedAt: 2, reports: [] } });
    const loaded = setup(page, "/community");
    await expect(page.locator("#communityContributions")).toHaveClass(/is-loading/);
    await expect(page.locator("#communityLog")).toHaveClass(/is-loading/);
    await expect(page.locator(".community-empty")).toHaveCount(0);
    release();
    await loaded;
    await expect(page.locator("#communityContributions [data-hero='points']")).toHaveText("3");
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
  });

  test("when the sign-in check fails behind a cached view, the cached rows give way to the failure note", async ({ page }) => {
    await seedReturnVisit(page);
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route(ME_URL, (route) => route.fulfill({ status: 500, body: "" }));
    await setup(page, "/community");
    await expect(page.locator("#communityContributions")).toContainText("Couldn't check your sign-in just now.");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect(page.locator("#communityContributions [data-hero='points']")).toHaveText("");
  });

  test("overlapping opens behind a cached view leave one consistent screen", async ({ page }) => {
    await seedReturnVisit(page);
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    const release = await hold(page, { me: SAM, score: { points: 9, reports: 1, verified: 1, confirmed: 1, generatedAt: 2 }, list: { generatedAt: 2, reports: [{ id: "cached-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 3000, outcome: "confirmed" }] } });
    const loaded = setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await page.evaluate(() => { communityOpenContributions(); communityOpenContributions(); });
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    release();
    await loaded;
    await expect(page.locator("#communityContributions [data-hero='points']")).toHaveText("9");
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    await expect(page.locator("#communityLog")).not.toHaveClass(/is-loading/);
    await expect(page.locator(".community-log-item")).toHaveCount(1);
  });

  test("an open find panel and its focus survive the background refresh", async ({ page }) => {
    await seedReturnVisit(page);
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    const release = await hold(page, { me: SAM, score: { points: 9, reports: 2, verified: 2, confirmed: 1, generatedAt: 2 }, list: { generatedAt: 2, reports: [
      { id: "cached-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 3000, outcome: "confirmed" },
      { id: "fresh-report-0002", kind: "place", target: "place:id:fresh", status: "OPEN_CONFIRMED", ts: 4000 },
    ] } });
    const loaded = setup(page, "/community");
    const toggle = page.locator(".community-find-toggle").first();
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.focus();
    release();
    await loaded;
    await expect(page.locator(".community-log-item")).toHaveCount(2);
    await expect(page.locator(".community-find-toggle[aria-expanded='true']")).toHaveCount(1);
    await expect(page.locator(".community-find-toggle[aria-expanded='true']")).toBeFocused();
  });

  test("keyboard focus on a Send again or filter button survives a redraw of Your Finds", async ({ page }) => {
    await seedReturnVisit(page);
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    const release = await hold(page, { me: SAM, score: { points: 9, reports: 3, verified: 3, confirmed: 1, generatedAt: 2 }, list: { generatedAt: 2, reports: [
      { id: "cached-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 3000, outcome: "confirmed" },
      { id: "fresh-report-0002", kind: "place", target: "place:id:fresh", status: "OPEN_CONFIRMED", ts: 4000 },
      { id: "fresh-report-0003", kind: "place", target: "place:id:other", status: "OPEN_CONFIRMED", ts: 5000 },
    ] } });
    const loaded = setup(page, "/community");
    release();
    await loaded;
    await expect(page.locator(".community-log-item")).toHaveCount(3);
    const redraw = () => page.evaluate(() => communityRenderContributions());
    const filter = page.locator(".community-filter-btn[data-filter='attention']");
    await filter.focus();
    await redraw();
    await expect(page.locator(".community-filter-btn[data-filter='attention']")).toBeFocused();
    await page.evaluate(() => {
      const local = communityReadLocal();
      const key = Object.keys(local)[0];
      local[key] = { ...local[key], failed: "not accepted" };
      communityWriteLocal(local);
    });
    await redraw();
    const retry = page.locator("[data-action='community-retry']").first();
    await expect(retry).toBeVisible();
    await retry.focus();
    await redraw();
    await expect(page.locator("[data-action='community-retry']").first()).toBeFocused();
  });

  test("going offline just after a cached open starts leaves the remembered account drawn, not a skeleton", async ({ page }) => {
    await seedReturnVisit(page);
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route(ME_URL, (route) => route.fulfill(json(SAM)));
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    // Reopen, and lose the network in the same breath: the open is still waiting on its first read when /me would be asked.
    await page.evaluate(async () => {
      const opened = communityOpenContributions();
      Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true });
      await opened;
    });
    await expect(page.locator("#communityAccount [data-account='line']")).not.toHaveClass(/is-loading/);
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    await expect(page.locator(".community-log-item")).toHaveCount(1);
  });

  // A page that has settled as Sam, then finds a different account while its device link is still undecided: in that
  // window the device id is still Sam's, so no request naming a device may go out and no answer may be written.
  const ALEX = { signedIn: true, name: "Alex Doe", account: "acct-alex" };
  const SCORE_BODY = { points: 0, reports: 0, verified: 0, confirmed: 0, generatedAt: 2 };

  async function settledAsSam(page, { links, holdList = false }) {
    await seedReturnVisit(page);
    const state = { me: SAM, overlay: [], calls: 0, releases: [], listGate: null, listHeld: 0 };
    let openList = () => {};
    state.listGate = new Promise((resolve) => { openList = resolve; });
    state.openList = openList;
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route(ME_URL, async (route) => {
      if (state.meGate) await state.meGate;
      if (state.meFails) return route.fulfill({ status: 500, body: "" });
      return route.fulfill(json(state.me));
    });
    await page.route(/\/api\/community\/overlay\?me=/, async (route) => {
      const url = new URL(route.request().url());
      const isList = Boolean(url.searchParams.get("list"));
      state.overlay.push({ me: url.searchParams.get("me"), list: isList });
      if (!isList && state.holdScore) {
        state.holdScore = false;
        state.scoreHeld = (state.scoreHeld || 0) + 1;
        await state.scoreGate;
        return route.fulfill(json({ ...SCORE_BODY, points: 77 }));
      }
      if (isList && holdList && state.overlay.filter((r) => r.list).length === 2) {
        state.listHeld += 1;
        await state.listGate;
        return route.fulfill(json({ generatedAt: 3, reports: [{ id: "sam-report-0001", kind: "place", target: "place:id:sam", status: "OPEN_CONFIRMED", ts: 4000, outcome: "confirmed" }] }));
      }
      return route.fulfill(json(isList ? { generatedAt: 2, reports: [] } : SCORE_BODY));
    });
    await page.route(LINK_URL, async (route) => {
      if (state.me === SAM) return route.fulfill(json({ ok: true }));
      const step = links[Math.min(state.calls, links.length - 1)];
      state.calls += 1;
      if (step === 409) return route.fulfill(json({ error: "taken" }, 409));
      await new Promise((resolve) => { state.releases.push(resolve); });
      return route.fulfill(json({ ok: true }));
    });
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    return state;
  }

  for (const [label, links] of [["its device link is held", ["hold"]], ["its first link is refused and the retry is held", [409, "hold"]]]) {
    test(`no score or list request names a device while an account switch is undecided: ${label}`, async ({ page }) => {
      const state = await settledAsSam(page, { links });
      const before = state.overlay.length;
      state.me = ALEX;
      await page.evaluate(() => { window.__switch = communityRefreshAccount(); });
      await expect.poll(() => state.releases.length).toBeGreaterThan(0);
      await page.evaluate(() => { window.__log = communityRefreshLog(); window.__score = communityRefreshScore(); });
      // A round trip through the page: anything the two refreshes were going to send is on the wire by now.
      await page.evaluate(() => fetch("/api/auth/me").then((r) => r.json()));
      expect(state.overlay.slice(before)).toEqual([]);
      state.releases.forEach((release) => release());
      // The retry's own link is held too: let it go as it arrives.
      await expect.poll(() => { state.releases.forEach((release) => release()); return state.overlay.length; }).toBeGreaterThan(before);
      await page.evaluate(() => Promise.all([window.__switch, window.__log, window.__score]));
      const device = await page.evaluate(() => communityDeviceId());
      const sent = state.overlay.slice(before);
      expect(sent.length).toBe(2);
      expect(sent.every((r) => r.me === device)).toBe(true);
    });
  }

  test("an answer that arrives after the account changed is not written into the new account's scope", async ({ page }) => {
    const state = await settledAsSam(page, { links: [409, "hold"], holdList: true });
    // Sam's list is in flight (the second list request of the page; the first was the open's own).
    await page.evaluate(() => { window.__log = communityRefreshLog(); });
    await expect.poll(() => state.listHeld).toBe(1);
    state.me = ALEX;
    await page.evaluate(() => { window.__switch = communityRefreshAccount(); });
    await expect.poll(() => state.releases.length).toBeGreaterThan(0);
    state.releases.forEach((release) => release());
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Alex Doe");
    await page.evaluate(() => window.__switch);
    state.openList();
    await page.evaluate(() => window.__log);
    await page.evaluate(() => communityRenderContributions());
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    const stored = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]))));
    expect(stored).not.toContain("sam-report-0001");
  });

  test("a score answer dropped after the account changed leaves no score in the new scope and does not mark it fresh", async ({ page }) => {
    const state = await settledAsSam(page, { links: [409, "hold"] });
    let openScore = () => {};
    state.scoreGate = new Promise((resolve) => { openScore = resolve; });
    state.holdScore = true;
    await page.evaluate(() => { window.__score = communityRefreshScore(); });
    await expect.poll(() => state.scoreHeld).toBe(1);
    state.me = ALEX;
    await page.evaluate(() => { window.__switch = communityRefreshAccount(); });
    await expect.poll(() => state.releases.length).toBeGreaterThan(0);
    state.releases.forEach((release) => release());
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Alex Doe");
    await page.evaluate(() => window.__switch);
    openScore();
    await page.evaluate(() => window.__score);
    const stored = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]))));
    expect(stored).not.toContain(":77");
    const before = state.overlay.length;
    await page.evaluate(() => communityRefreshScore(false));
    expect(state.overlay.length).toBe(before + 1);
  });

  test("no device-named request goes out while a later account check is in flight and then fails", async ({ page }) => {
    const state = await settledAsSam(page, { links: ["hold"] });
    let openMe = () => {};
    state.meGate = new Promise((resolve) => { openMe = resolve; });
    state.meFails = true;
    const before = state.overlay.length;
    await page.evaluate(() => { window.__switch = communityRefreshAccount(); });
    await page.evaluate(() => { window.__log = communityRefreshLog(); window.__score = communityRefreshScore(); });
    openMe();
    await page.evaluate(() => Promise.all([window.__switch, window.__log, window.__score]));
    expect(state.overlay.slice(before)).toEqual([]);
  });
});

// A report made while a sign-in answer is in but the device link is still undecided must wait for the decided
// device id (here the fresh id a refused first link gives the new account), never carry the previous account's.
test.describe("Community reports during an undecided account switch", () => {
  const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
  const ALEX = { signedIn: true, name: "Alex Doe", account: "acct-alex" };
  const PREVIOUS_ACCOUNT = { signedIn: true, name: "Sam Walker", account: "acct-sam" };
  const PREVIOUS_DEVICE = "previousaccountdevice001";

  // Sam was signed in on this browser with its primary device id; Alex now signs in, the first link is refused (the
  // browser's id belongs to Sam), so Alex's own new id is only decided once the retry is answered: held here.
  async function holdSwitch(page) {
    const sent = [];
    const state = { links: [], releases: [], reports: sent };
    await page.addInitScript(({ sam, device }) => {
      // The app gives up on a link that gets no answer after 6 s of real time (communityPostLink) and then files the report
      // under the previous account's device. This route holds the answer on purpose, for as long as the test takes, and a
      // loaded runner draws frames slowly enough for those 6 s to pass before the test looks. The hold is the thing under
      // test, not the timeout, so it is never cut short here.
      AbortSignal.timeout = () => new AbortController().signal;
      localStorage.setItem("ff-community-device-v1", device);
      localStorage.setItem("ff-community-account-v1", JSON.stringify(sam));
      localStorage.setItem("ff-community-linked-v1", `${device}|${sam.account}`);
    }, { sam: PREVIOUS_ACCOUNT, device: PREVIOUS_DEVICE });
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json(new URL(route.request().url()).searchParams.get("list") ? { generatedAt: 2, reports: [] } : { points: 0, reports: 0, verified: 0, confirmed: 0, generatedAt: 2 })));
    await page.route(ME_URL, (route) => route.fulfill(json(ALEX)));
    await page.route(LINK_URL, async (route) => {
      state.links.push(route.request().postDataJSON().deviceId);
      if (state.links.length === 1) return route.fulfill(json({ error: "taken" }, 409));
      await new Promise((resolve) => { state.releases.push(resolve); });
      return route.fulfill(json({ ok: true }));
    });
    await page.route("**/api/community/report", (route) => { sent.push(route.request().postDataJSON()); return route.fulfill(json({ ok: true })); });
    await page.route("**/.netlify/functions/report-missing-data", (route) => { sent.push(route.request().postDataJSON()); return route.fulfill(json({ ok: true })); });
    return state;
  }

  test("a tree check made while the device link is held is filed under the decided device id, not the previous account's", async ({ page }) => {
    const state = await holdSwitch(page);
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.evaluate(() => { window.__refresh = communityRefreshAccount(); });
    await expect.poll(() => state.releases.length).toBe(1);
    await page.evaluate((recordNumber) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === String(recordNumber));
      window.__submitted = communitySubmitReport({ kind: "tree", target: `tree:${recordNumber}`, status: "NOT_HERE", targetLat: Number(tree.latitude), targetLon: Number(tree.longitude) });
    }, FIXTURE_TREE.recordNumber);
    await waitForFrames(page, 20);
    expect(state.reports, "nothing is filed while whose device this is is undecided").toHaveLength(0);
    state.releases.forEach((release) => release());
    await expect.poll(() => state.reports.length).toBe(1);
    const decided = state.links[1];
    expect(decided).not.toBe(PREVIOUS_DEVICE);
    expect(state.reports[0].deviceId).toBe(decided);
    // The optimistic local record is kept in the decided scope too.
    expect(await page.evaluate((id) => Object.keys(JSON.parse(localStorage.getItem(`ff-community-local-v1:${id}`) || "{}")).length, decided)).toBeGreaterThan(0);
  });

  test("tapping Verify repeatedly while the device link is held files exactly one report", async ({ page }) => {
    const state = await holdSwitch(page);
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.evaluate((recordNumber) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === String(recordNumber));
      const latitude = Number(tree.latitude);
      const longitude = Number(tree.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.overviewFilters = [];
      communityUpdatePresentation();
      window.__refresh = communityRefreshAccount();
    }, FIXTURE_TREE.recordNumber);
    await expect.poll(() => state.releases.length).toBe(1);
    const verify = page.locator("#inspectorBody .community-check [data-action='community-report'][data-status='VERIFIED']");
    await expect(verify).toBeVisible();
    await page.evaluate(() => {
      const button = document.querySelector("#inspectorBody .community-check [data-action='community-report'][data-status='VERIFIED']");
      for (let i = 0; i < 3; i += 1) button.click();
    });
    await waitForFrames(page, 20);
    expect(state.reports, "nothing is filed while whose device this is is undecided").toHaveLength(0);
    state.releases.forEach((release) => release());
    await expect.poll(() => state.reports.length).toBeGreaterThan(0);
    // The answered check leaves the card: the re-render is the observable end of the one report.
    await expect(page.locator("#inspectorBody .community-check [data-action='community-report']")).toHaveCount(0);
    await waitForFrames(page, 20);
    expect(state.reports, "three taps file one report").toHaveLength(1);
  });

  test("a feedback report sent while the device link is held carries the decided device id", async ({ page }) => {
    const state = await holdSwitch(page);
    await setup(page, "/nearby");
    await page.evaluate(() => { window.__refresh = communityRefreshAccount(); });
    await expect.poll(() => state.releases.length).toBe(1);
    await page.evaluate(() => { window.__sent = sendOrQueueReport({ reportType: "feedback", details: "held", requestId: "held-feedback-0001" }); });
    await waitForFrames(page, 20);
    expect(state.reports).toHaveLength(0);
    state.releases.forEach((release) => release());
    await expect.poll(() => state.reports.length).toBe(1);
    expect(state.reports[0].deviceId).toBe(state.links[1]);
  });

  test("a place report made while the device link is held is queued under the decided device id", async ({ page }) => {
    const state = await holdSwitch(page);
    await setup(page, "/nearby");
    await page.evaluate(() => { window.__refresh = communityRefreshAccount(); });
    await expect.poll(() => state.releases.length).toBe(1);
    await page.evaluate(() => { communityQueuePlaceLedgerReport({ id: "held-place-0001", status: "CLOSED", target: "place:id:held", lat: 51.64, lon: 0.02 }); });
    await waitForFrames(page, 20);
    expect(state.reports).toHaveLength(0);
    state.releases.forEach((release) => release());
    await expect.poll(() => state.reports.length).toBe(1);
    expect(state.reports[0].deviceId).toBe(state.links[1]);
  });

  test("a Restore started during the held link does not write reports into the wrong scope", async ({ page }) => {
    const state = await holdSwitch(page);
    await setup(page, "/nearby");
    await page.evaluate(() => { window.__refresh = communityRefreshAccount(); });
    await expect.poll(() => state.releases.length).toBe(1);
    await page.evaluate(() => { window.__adopted = communityAdoptServerReports("restoredcodedevice0000001"); });
    await waitForFrames(page, 20);
    // Nothing written under the previous account's scope while the link was undecided.
    expect(await page.evaluate((id) => localStorage.getItem("ff-community-local-v1") !== null || localStorage.getItem(`ff-community-local-v1:${id}`) !== null, PREVIOUS_DEVICE)).toBe(false);
    state.releases.forEach((release) => release());
    await page.evaluate(() => window.__adopted);
  });
});

// What a signed-in person checked on another device must show without them opening Community first.
test.describe("Reports made on another device", () => {
  const PLACE = require("../../data/business-slugs.json").entries.find((e) => e.key === "pubs" && e.lat != null);
  const PLACE_KEY = `place:id:${PLACE.id}`;
  // As the server lists a confirmation: it was sent with no walker position.
  const REPORT = { id: "otherdevicecheck00000001", kind: "place", status: "OPEN_CONFIRMED", target: PLACE_KEY, ts: Date.now() - 60000, outcome: "pending" };
  const EARLIER = { [PLACE_KEY]: { id: "confirmedbefore000000001", status: "OPEN_CONFIRMED", ts: 1, kind: "place", lat: PLACE.lat, lon: PLACE.lon } };

  test.use({ permissions: ["geolocation"], geolocation: { latitude: PLACE.lat, longitude: PLACE.lon, accuracy: 5 } });

  // `server.reports` is what the account's log holds; `lists` and `posted` are what the app asked for and sent.
  async function mockServer(page, { signedIn = true, meDown = false } = {}) {
    const server = { reports: [], lists: 0, scores: 0, overlays: 0, points: 0, posted: [], hang: 0, fail: 0, signedIn };
    const json = (route, body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (signedIn) await page.addInitScript(() => localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" })));
    await page.route(ME_URL, (route) => meDown ? route.abort() : json(route, server.signedIn ? { signedIn: true, name: "Sam Walker", account: "acct-sam" } : { signedIn: false }));
    await page.route(LINK_URL, (route) => json(route, { ok: true }));
    await page.route("https://api.github.com/**", (route) => json(route, { total_count: 0, items: [] }));
    await page.route("**/api/community/report", (route) => { server.posted.push(route.request().postDataJSON()); return json(route, { ok: true }); });
    await page.route(OVERLAY_URL, (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.get("list")) {
        server.lists += 1;
        if (server.hang > 0) { server.hang -= 1; return undefined; } // never answered
        if (server.fail > 0) { server.fail -= 1; return route.fulfill({ status: 500, body: "" }); }
        return json(route, { generatedAt: 1, reports: server.reports });
      }
      if (query.get("me")) { server.scores += 1; return json(route, { points: server.points }); }
      server.overlays += 1;
      return json(route, { generatedAt: 1, entries: {} });
    });
    return server;
  }
  // Boot has started its own sync once the refresh listeners are bound; this then waits for any sync under way.
  const synced = async (page) => {
    await page.waitForFunction(() => communityOverlayRefreshBound);
    await page.evaluate(() => communitySyncAccount());
  };
  const openPlace = (page) => setup(page, `/nearby#place=id:${PLACE.id}`);
  const marker = (page) => page.locator("#inspectorBody .community-place-confirmed-marker");
  const later = (page) => page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 5 * 60 * 1000 + 1000; });
  const comeBack = (page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const confirm = async (page) => {
    await page.locator("#inspectorBody [data-action='community-place-choose'][data-status='OPEN_CONFIRMED']").click();
    await expect(page.getByText("Confirmed. Thanks, that's one more checked.").first()).toBeAttached();
  };
  const queued = (page) => page.evaluate(async () => (await outboxList()).filter((item) => item.id.endsWith("-ledger")).length);
  const flushed = (page) => page.evaluate(() => outboxFlush());

  test("a place checked elsewhere shows as verified on its page, without opening Community", async ({ page }) => {
    const server = await mockServer(page);
    server.reports = [REPORT];
    await openPlace(page);
    await expect(marker(page)).toContainText("You have verified this location");
    const chip = page.locator("#inspectorBody .detail-top-row .community-verified-chip");
    await expect(chip).toContainText("1");
    await chip.click();
    const detail = page.locator("#inspectorBody #communityPlaceStatusDetail");
    await expect(detail).toContainText("You confirmed this is still right.");
    await expect(detail).not.toContainText("on this device");
  });

  test("a place checked elsewhere is marked at the place on the Community map", async ({ page }) => {
    const server = await mockServer(page);
    server.reports = [REPORT];
    await setup(page, "/community");
    await expect.poll(() => page.evaluate((key) => Object.values(activeIconLookup()).flatMap((set) => [...set])
      .filter((item) => item.key === key)
      .map((item) => {
        const place = findPlaceByHashKey(key.slice(6));
        return item.latitude === Number(place.latitude) && item.longitude === Number(place.longitude);
      }), PLACE_KEY)).toEqual([true]);
  });

  // What this page reads after another tab has deleted the account (removed) or found it signed out.
  for (const [name, stored] of [["deleted", null], ["signed out of", { signedIn: false }]]) {
    test(`once the account is ${name} in another tab, this one neither pulls its reports nor sends a check for it`, async ({ page }) => {
      const server = await mockServer(page);
      await openPlace(page);
      await synced(page);
      const before = server.lists;
      server.reports = [REPORT];
      await page.evaluate((value) => {
        if (value) localStorage.setItem("ff-community-account-v1", JSON.stringify(value));
        else localStorage.removeItem("ff-community-account-v1");
      }, stored);
      await later(page);
      await comeBack(page);
      await page.evaluate(() => communitySyncAccount({ force: true }));
      expect(server.lists).toBe(before);
      await expect(marker(page)).toHaveCount(0);
      await confirm(page);
      await waitForFrames(page, 20);
      expect(await queued(page)).toBe(0);
      expect(server.posted).toHaveLength(0);
    });
  }

  test("returning to the app picks up a place checked elsewhere since, on the page already open", async ({ page }) => {
    const server = await mockServer(page);
    await openPlace(page);
    await synced(page);
    expect(server.lists).toBe(1);
    await expect(marker(page)).toHaveCount(0);
    server.reports = [REPORT];
    // Past the five-minute limit.
    await later(page);
    await comeBack(page);
    await expect(marker(page)).toContainText("You have verified this location");
    await expect(page.locator("#inspectorBody .detail-top-row .community-verified-chip")).toContainText("1");
    await synced(page);
    expect(server.lists).toBe(2);
    await comeBack(page);
    await comeBack(page);
    await synced(page);
    expect(server.lists, "no more than once every five minutes").toBe(2);
  });

  test("reloading or relaunching within five minutes does not ask for the reports again", async ({ page }) => {
    await page.clock.install();
    const server = await mockServer(page);
    server.reports = [REPORT];
    await openPlace(page);
    await synced(page);
    expect(server.lists).toBe(1);
    await page.reload();
    await synced(page);
    await expect(marker(page), "what was pulled is still shown").toContainText("You have verified this location");
    expect(server.lists).toBe(1);
    await page.clock.fastForward("05:01");
    await page.reload();
    await synced(page);
    expect(server.lists).toBe(2);
  });

  test("a report list that failed does not hold off the next launch", async ({ page }) => {
    const server = await mockServer(page);
    server.fail = 1;
    server.reports = [REPORT];
    await openPlace(page);
    await synced(page);
    await page.reload();
    await expect(marker(page)).toContainText("You have verified this location");
  });

  test("an app left open refreshes the public overlay but does not ask for the account's reports again", async ({ page }) => {
    await page.clock.install();
    const server = await mockServer(page);
    await openPlace(page);
    await synced(page);
    const overlays = server.overlays;
    await page.clock.fastForward("16:00");
    await expect.poll(() => server.overlays).toBeGreaterThan(overlays);
    await waitForFrames(page, 20);
    expect(server.lists).toBe(1);
  });

  test("the coins are asked for again only when the reports have changed", async ({ page }) => {
    const server = await mockServer(page);
    await openPlace(page);
    await synced(page);
    expect(server.scores).toBe(1);
    await later(page);
    await comeBack(page);
    await synced(page);
    expect(server.lists).toBe(2);
    expect(server.scores, "nothing new, so no score request").toBe(1);
    server.reports = [REPORT];
    server.points = 7;
    await later(page);
    await comeBack(page);
    await expect(page.locator("#navPointsText")).toHaveText("7 coins");
    expect(server.scores).toBe(2);
  });

  test("coins that could not be fetched after a change are asked for at the next launch", async ({ page }) => {
    const server = await mockServer(page);
    server.reports = [REPORT];
    server.points = 7;
    let down = true;
    let refused = 0;
    await openPlace(page);
    await synced(page);
    await page.route(/\/api\/community\/overlay\?me=[^&]*$/, (route) => {
      if (!down) return route.fallback();
      refused += 1;
      return route.fulfill({ status: 500, body: "" });
    });
    server.reports = [REPORT, { ...REPORT, id: "otherdevicecheck00000002", outcome: "confirmed" }];
    server.points = 9;
    await later(page);
    await comeBack(page);
    await expect.poll(() => refused).toBe(1);
    await waitForFrames(page, 20);
    down = false;
    await page.reload();
    await expect(page.locator("#navPointsText")).toHaveText("9 coins");
  });

  test("signing out and back in asks for the reports straight away", async ({ page }) => {
    const server = await mockServer(page);
    await openPlace(page);
    await synced(page);
    server.signedIn = false;
    await page.reload();
    await page.waitForFunction(() => communityReadAccount()?.signedIn === false);
    server.signedIn = true;
    server.reports = [REPORT];
    await page.reload();
    await expect(marker(page)).toContainText("You have verified this location");
  });

  test("a report list that never answers is given up, so returning to the app still picks up new checks", async ({ page }) => {
    const server = await mockServer(page);
    server.hang = 1;
    await openPlace(page);
    await synced(page);
    server.reports = [REPORT];
    await comeBack(page);
    await expect(marker(page)).toContainText("You have verified this location");
  });

  test("a report list slower than the sync waits for still shows when it arrives", async ({ page }) => {
    const server = await mockServer(page);
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(/\/api\/community\/overlay\?me=[^&]*&list=1/, async (route) => {
      await held;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, reports: [REPORT] }) });
    });
    await openPlace(page);
    await synced(page); // the sync has stopped waiting
    await expect(marker(page)).toHaveCount(0);
    release();
    await expect(marker(page)).toContainText("You have verified this location");
  });

  test("signed in, confirming a place sends one report with the place's position and none of the walker's", async ({ page }) => {
    const server = await mockServer(page);
    await openPlace(page);
    await synced(page);
    await page.waitForFunction(() => hasRealLocation());
    await confirm(page);
    await expect.poll(() => server.posted.length).toBe(1);
    await flushed(page);
    expect(server.posted).toHaveLength(1);
    expect(server.posted[0]).toMatchObject({ kind: "place", status: "OPEN_CONFIRMED", target: PLACE_KEY });
    expect(Number.isFinite(server.posted[0].targetLat)).toBe(true);
    for (const field of ["lat", "lon", "accuracy"]) expect(server.posted[0]).not.toHaveProperty(field);
  });

  test("signed in, a confirmation is still sent when the sign-in check cannot be reached", async ({ page }) => {
    const server = await mockServer(page, { meDown: true });
    await openPlace(page);
    await synced(page);
    await confirm(page);
    await expect.poll(() => server.posted.length).toBe(1);
  });

  test("a place confirmed offline is sent once when the connection returns", async ({ page, context }) => {
    const server = await mockServer(page);
    await openPlace(page);
    await synced(page);
    await context.setOffline(true);
    await confirm(page);
    await expect.poll(() => queued(page)).toBe(1);
    expect(server.posted).toEqual([]);
    await context.setOffline(false);
    await expect.poll(() => server.posted.length).toBe(1);
    await expect.poll(() => queued(page)).toBe(0);
    await flushed(page);
    expect(server.posted).toHaveLength(1);
  });

  test("a place confirmed earlier on this device is not uploaded", async ({ page }) => {
    const server = await mockServer(page);
    await page.addInitScript((value) => localStorage.setItem("ff-community-local-v1", JSON.stringify(value)), EARLIER);
    await openPlace(page);
    await synced(page);
    await flushed(page);
    expect(server.lists).toBe(1);
    expect(await queued(page)).toBe(0);
    expect(server.posted).toEqual([]);
  });

  test("signed out, nothing of one's own is asked for or sent: at launch, on returning or on confirming", async ({ page }) => {
    const server = await mockServer(page, { signedIn: false });
    await openPlace(page);
    await synced(page);
    await comeBack(page);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await synced(page);
    await confirm(page);
    await synced(page);
    await flushed(page);
    expect(server.lists).toBe(0);
    expect(await queued(page)).toBe(0);
    expect(server.posted).toEqual([]);
  });
});
