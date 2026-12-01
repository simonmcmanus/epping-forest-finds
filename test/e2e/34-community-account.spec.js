// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, waitForFrames, skipOnboarding, mockCowApi } = require("./helpers");

const OVERLAY_URL = "**/api/community/overlay**";
const ME_URL = "**/api/auth/me";
const LINK_URL = "**/api/auth/link";

test.describe("Community sign-in", () => {
  test.beforeEach(async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) })
    );
  });

  test("an anonymous visitor is offered sign-in and keeps the anonymous check-ins", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: false }) })
    );
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your points with you");
    await expect(page.locator("#communityAccount a[href^='/api/auth/login']")).toBeVisible();
    await expect(page.locator(".community-contributions")).toBeVisible();
  });

  test("the screen is drawn once as a skeleton and later renders only update values in place", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" }) })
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
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    await expect(page.locator("#communityContributions [data-hero='rank']")).toHaveText("Seedling");
    // Rendering again writes into the same elements rather than replacing them.
    await page.evaluate(() => { document.querySelector("#communityContributions [data-hero='points']").dataset.kept = "1"; });
    await page.evaluate(() => communityRenderContributions());
    await expect(page.locator("#communityContributions [data-hero='points'][data-kept='1']")).toHaveCount(1);
  });

  test("a signed-in visitor sees their name, can sign out, and their device is linked once", async ({ page }) => {
    await page.route(ME_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" }) })
    );
    let links = 0;
    await page.route(LINK_URL, (route) => {
      links += 1;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communityAccount a[href^='/api/auth/logout']")).toBeVisible();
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
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect.poll(() => linked.length).toBe(1);

    // Same browser, same signed-in account again: the link is remembered, not repeated.
    await page.reload();
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    expect(linked.length).toBe(1);

    // Another person signs in on this browser: Sam's history goes and this device links to the new account.
    me = { signedIn: true, name: "Alex", account: "acct-bbbb" };
    reports = [];
    await page.reload();
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Alex");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect.poll(() => linked.length).toBe(2);

    // Signed out: nothing of either account is left, and signing back in links once more.
    reports = [{ id: "alexs-report-0001", kind: "tree", target: "tree:9999", status: "VERIFIED", ts: Date.now() - 500, outcome: "pending" }];
    await page.reload();
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    me = { signedIn: false };
    await page.reload();
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your points with you");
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
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Ada");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect.poll(() => owners[primary]).toBe("acct-aaaa");

    // 3. Account B signs in on the same browser: the link is refused (409), so B gets an identity of its own.
    me = { signedIn: true, name: "Ben", account: "acct-bbbb" };
    await page.reload();
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Ben");
    await expect(page.locator("#communityAccount .community-account-note")).toContainText("starting fresh");
    const bens = await page.evaluate(() => communityDeviceId());
    expect(bens).not.toBe(primary);
    expect(owners[bens]).toBe("acct-bbbb");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect(page.locator(".community-rank-points")).toContainText("0 points");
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
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Ada");
    expect(await page.evaluate(() => communityDeviceId())).toBe(primary);
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(page.locator(".community-log-item")).toContainText("Verified here");
    expect(new Set(posted.filter((r) => r.deviceId === primary).map((r) => r.id)).size).toBe(1);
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

  test("the previous account's rows and name are never drawn while a new sign-in is still being resolved", async ({ page }) => {
    let me = { signedIn: true, name: "Sam", account: "acct-aaaa" };
    const mine = [{ id: "sams-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: Date.now() - 1000, outcome: "confirmed" }];
    let release;
    let hold = false;
    const seenWhileWaiting = [];
    await page.route(ME_URL, async (route) => {
      if (hold) {
        // The identity answer is still on its way: record what the screen shows right now.
        seenWhileWaiting.push(await page.evaluate(() => ({
          rows: document.querySelectorAll(".community-log-item").length,
          text: (document.getElementById("communityAccount") || {}).textContent || "",
        })));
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
    expect(seenWhileWaiting[0].rows).toBe(0);
    expect(seenWhileWaiting[0].text).not.toContain("Sam");
    release();
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Alex");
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

  test("reopening the screen after the account changed elsewhere clears the old account at once", async ({ page }) => {
    let me = { signedIn: true, name: "Sam", account: "acct-aaaa" };
    const mine = [{ id: "sams-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: Date.now() - 1000, outcome: "confirmed" }];
    const releases = [];
    let hold = false;
    await page.route(ME_URL, async (route) => {
      if (hold) await new Promise((resolve) => { releases.push(resolve); });
      return route.fulfill(json(me));
    });
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await page.route(LIST_URL, (route) => route.fulfill(json({ generatedAt: 1, reports: me.account === "acct-aaaa" ? mine : [] })));
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(page.locator("#communityAccount")).toContainText("Sam");

    // The same page, same DOM: the account changes elsewhere and the screen is opened again.
    me = { signedIn: true, name: "Alex", account: "acct-bbbb" };
    hold = true;
    await page.evaluate(() => { window.__reopen = communityOpenContributions(); });
    // Read the DOM in one step: the held request is aborted by the app after 6 s, so slow assertions here would race it.
    const whileHeld = await page.evaluate(() => ({ rows: document.querySelectorAll(".community-log-item").length, account: document.getElementById("communityAccount").textContent }));
    expect(whileHeld.rows).toBe(0);
    expect(whileHeld.account).not.toContain("Sam");
    await expect.poll(() => releases.length).toBeGreaterThan(0);
    hold = false;
    releases.forEach((release) => release());
    await expect(page.locator("#communityContributions")).not.toContainText("Couldn't check");
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Alex");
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
    await expect(account).toContainText("Signed in as Sam");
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

  test("a signed-in visitor with a provider picture sees it as their icon in Community and Settings", async ({ page }) => {
    await page.route(PICTURE, (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    await signedIn(page, { picture: PICTURE });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Sam");
    await expect(page.locator("#communityAccount img")).toHaveAttribute("src", PICTURE);
    await expect(page.locator("#communityAccount a[href^='/api/auth/logout']")).toBeVisible();
    await setup(page, "/settings");
    await expect(page.locator("#settingsAccount")).toContainText("Signed in as Sam");
    await expect(page.locator("#settingsAccountBody img")).toHaveAttribute("src", PICTURE);
    await expect(page.locator("#settingsSignOut")).toBeVisible();
  });

  test("without a picture there is no image in the account card or Settings", async ({ page }) => {
    await signedIn(page, {});
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Sam");
    await expect(page.locator("#communityAccount img")).toHaveCount(0);
    await setup(page, "/settings");
    await expect(page.locator("#settingsAccount")).toContainText("Signed in as Sam");
    await expect(page.locator("#settingsAccountBody img")).toHaveCount(0);
  });

  test("a picture that fails to load is removed and the signed-in text stays", async ({ page }) => {
    await page.route(PICTURE, (route) => route.fulfill({ status: 404, body: "" }));
    await signedIn(page, { picture: PICTURE });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Sam");
    await expect(page.locator("#communityAccount img")).toHaveCount(0);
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
    await expect(page.locator("#settingsAccount")).toContainText("points and devices are now in this account");
    // Shown once: the outcome cookie is cleared as soon as it has been read.
    expect((await context.cookies()).some((c) => c.name === "ff_merge_result")).toBe(false);
    await page.reload();
    await expect(page.locator("#settingsAccount")).not.toContainText("points and devices are now in this account");
  });
});

// A signed-in person can see and change how their name is displayed. The sign-in provider's name is the default;
// a chosen name is kept by the server (stood in for here, at the network boundary).
test.describe("Community display name", () => {
  const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
  const NAME_URL = "**/api/auth/name";
  const PROVIDER_NAME = "Sam Walker";

  // A small stand-in for the server: who is signed in, the chosen name, and POST /api/auth/name.
  // `server.custom` is the chosen name (null = none). `server.next` answers the next POST instead of the default.
  async function nameServer(page, { custom = null } = {}) {
    const server = { custom, me: null, posts: [], next: null, meCalls: 0, meDown: false };
    const signedInMe = () => ({ signedIn: true, name: server.custom || PROVIDER_NAME, defaultName: PROVIDER_NAME, custom: Boolean(server.custom), account: "acct-sam" });
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route(ME_URL, (route) => {
      server.meCalls += 1;
      if (server.meDown) return route.fulfill(json({ error: "down" }, 500));
      return route.fulfill(json(server.me || signedInMe()));
    });
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await page.route(NAME_URL, async (route) => {
      const { name } = route.request().postDataJSON();
      server.posts.push({ name });
      if (server.next) {
        const answer = server.next;
        server.next = null;
        return answer(route);
      }
      if (String(name).includes("@")) return route.fulfill(json({ error: "Names can't contain @, so email addresses stay private." }, 400));
      server.custom = name.trim() || null;
      return route.fulfill(json({ ok: true, name: server.custom || PROVIDER_NAME, defaultName: PROVIDER_NAME, custom: Boolean(server.custom) }));
    });
    return server;
  }

  async function openEditor(page) {
    const account = page.locator("#communityAccount");
    await account.getByRole("button", { name: "Change name" }).click();
    const input = account.getByLabel("Display name");
    await expect(input).toBeFocused();
    return { account, input, save: account.getByRole("button", { name: /^Save|^Saving/ }), alert: account.locator("#communityNameError") };
  }

  test("Change name is offered when signed in, beside Sign out, and not when signed out", async ({ page }) => {
    await nameServer(page);
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    const change = account.getByRole("button", { name: "Change name" });
    await expect(account).toContainText("Signed in as Sam Walker");
    await expect(change).toBeVisible();
    await expect(account.getByRole("link", { name: "Sign out" })).toBeVisible();
    expect((await change.boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Signed out: nothing to change.
    await page.evaluate(() => { communityAccountMemory = { signedIn: false }; communityRenderAccount(communityAccountMemory); });
    await expect(account).toContainText("Sign in to take your points with you");
    await expect(account.getByRole("button", { name: "Change name" })).toHaveCount(0);
  });

  test("Change name opens a labelled editor on the current name, focused with the name selected", async ({ page }) => {
    await nameServer(page);
    await setup(page, "/community");
    await page.evaluate(() => { document.getElementById("communityAccount").dataset.kept = "1"; });
    const { account, input } = await openEditor(page);
    await expect(input).toHaveValue("Sam Walker");
    await expect(account.getByText("Only the Epping Forest Finds team can see this, next to your points on their leaderboard.")).toBeVisible();
    await expect(account.getByRole("button", { name: "Save" })).toBeEnabled();
    await expect(account.getByRole("button", { name: "Cancel" })).toBeVisible();
    // No chosen name yet, so there is nothing to go back to.
    await expect(account.getByRole("button", { name: /^Reset to "/ })).toHaveCount(0);
    await expect(account.getByRole("button", { name: "Change name" })).toHaveAttribute("aria-expanded", "true");
    // The name is selected, so typing replaces it.
    await page.keyboard.type("Rob");
    await expect(input).toHaveValue("Rob");
    // The section is written into, never replaced.
    await expect(page.locator("#communityAccount[data-kept='1']")).toHaveCount(1);
  });

  test("Saving sends the new name, updates the card in place, returns focus and says it was saved", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    await page.evaluate(() => { document.getElementById("communityAccount").dataset.kept = "1"; });
    const { account, input } = await openEditor(page);
    await input.fill("Robin Hood");
    await account.getByRole("button", { name: "Save" }).click();
    await expect(account).toContainText("Signed in as Robin Hood");
    expect(server.posts).toEqual([{ name: "Robin Hood" }]);
    await expect(account.getByLabel("Display name")).toHaveCount(0);
    await expect(account.getByRole("button", { name: "Change name" })).toBeFocused();
    await expect(account.getByRole("button", { name: "Change name" })).toHaveAttribute("aria-expanded", "false");
    await expect(account.locator("[data-account='note'] [role='status']")).toHaveText("Display name saved.");
    await expect(page.locator("#communityAccount[data-kept='1']")).toHaveCount(1);
    // The cached account carries the new name, and nothing else about the account changed.
    const cached = await page.evaluate(() => JSON.parse(localStorage.getItem("ff-community-account-v1")));
    expect(cached).toMatchObject({ signedIn: true, name: "Robin Hood", defaultName: "Sam Walker", custom: true, account: "acct-sam" });
    // The next account render clears the note.
    await page.evaluate(() => communityRenderAccount(communityReadAccount()));
    await expect(account.locator("[data-account='note'] [role='status']")).toHaveCount(0);
    await expect(account).toContainText("Signed in as Robin Hood");
  });

  test("Settings shows the saved name straight away, without asking the server again", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input } = await openEditor(page);
    await input.fill("Robin Hood");
    await account.getByRole("button", { name: "Save" }).click();
    await expect(account).toContainText("Signed in as Robin Hood");
    // Settings is drawn from what this browser last knew; with the server unreachable it is all it has.
    server.meDown = true;
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsAccount")).toContainText("Signed in as Robin Hood");
    await expect(page.locator("#settingsSignOut")).toBeVisible();
  });

  test("Cancel and Escape throw away the typed name and put focus back on Change name", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    let { account, input } = await openEditor(page);
    await input.fill("Nobody");
    await account.getByRole("button", { name: "Cancel" }).click();
    await expect(account.getByLabel("Display name")).toHaveCount(0);
    await expect(account.getByRole("button", { name: "Change name" })).toBeFocused();
    await expect(account).toContainText("Signed in as Sam Walker");

    ({ account, input } = await openEditor(page));
    await expect(input).toHaveValue("Sam Walker");
    await input.fill("Nobody Again");
    await page.keyboard.press("Escape");
    await expect(account.getByLabel("Display name")).toHaveCount(0);
    await expect(account.getByRole("button", { name: "Change name" })).toBeFocused();
    await expect(account).toContainText("Signed in as Sam Walker");
    expect(server.posts).toEqual([]);
  });

  test("Enter in the field saves the name", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input } = await openEditor(page);
    await input.fill("  Robin  ");
    await page.keyboard.press("Enter");
    await expect(account).toContainText("Signed in as Robin");
    expect(server.posts).toEqual([{ name: "Robin" }]);
  });

  test("with a chosen name, Reset to the default sends an empty name and brings the default back", async ({ page }) => {
    const server = await nameServer(page, { custom: "Robin Hood" });
    await setup(page, "/community");
    const { account } = await openEditor(page);
    await expect(account.getByLabel("Display name")).toHaveValue("Robin Hood");
    const reset = account.getByRole("button", { name: 'Reset to "Sam Walker"' });
    await expect(reset).toBeVisible();
    await reset.click();
    await expect(account).toContainText("Signed in as Sam Walker");
    expect(server.posts).toEqual([{ name: "" }]);
    await expect(account.getByRole("button", { name: "Change name" })).toBeFocused();
    const cached = await page.evaluate(() => JSON.parse(localStorage.getItem("ff-community-account-v1")));
    expect(cached).toMatchObject({ name: "Sam Walker", custom: false });
    // And now there is no chosen name to go back to.
    await openEditor(page);
    await expect(account.getByLabel("Display name")).toHaveValue("Sam Walker");
    await expect(account.getByRole("button", { name: /^Reset to "/ })).toHaveCount(0);
  });

  test("clearing the field and saving, when a name was chosen, goes back to the default", async ({ page }) => {
    const server = await nameServer(page, { custom: "Robin Hood" });
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    await input.fill("");
    await expect(save).toBeEnabled();
    await save.click();
    await expect(account).toContainText("Signed in as Sam Walker");
    expect(server.posts).toEqual([{ name: "" }]);
  });

  test("with no chosen name, Save is blocked for an empty field and Enter sends nothing", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    await input.fill("");
    await expect(save).toBeDisabled();
    await page.keyboard.press("Enter");
    await input.fill("   ");
    await expect(save).toBeDisabled();
    await input.fill("Robin");
    await expect(save).toBeEnabled();
    await input.fill("");
    await expect(save).toBeDisabled();
    // Nothing was sent, and the editor is still there.
    expect(server.posts).toEqual([]);
    await expect(account.getByLabel("Display name")).toBeVisible();
  });

  test("Save with the name unchanged just closes the editor and sends nothing", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account } = await openEditor(page);
    await account.getByRole("button", { name: "Save" }).click();
    await expect(account.getByLabel("Display name")).toHaveCount(0);
    await expect(account.getByRole("button", { name: "Change name" })).toBeFocused();
    await expect(account.locator("[data-account='note'] [role='status']")).toHaveCount(0);
    expect(server.posts).toEqual([]);
  });

  test("a refused name shows the server's message, keeps the editor and the typed value, and a corrected retry saves", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save, alert } = await openEditor(page);
    await input.fill("sam@example.com");
    await save.click();
    await expect(alert).toHaveText("Names can't contain @, so email addresses stay private.");
    await expect(account.getByRole("alert")).toHaveText("Names can't contain @, so email addresses stay private.");
    await expect(input).toHaveValue("sam@example.com");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toHaveAccessibleDescription(/can't contain @/);
    await expect(input).toBeFocused();
    await expect(save).toHaveText("Save");
    await expect(save).toBeEnabled();
    await expect(account.getByLabel("Display name")).toBeVisible();
    // Typing again clears the complaint; the corrected name goes through.
    await input.fill("Robin W");
    await expect(alert).toBeEmpty();
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
    await save.click();
    await expect(account).toContainText("Signed in as Robin W");
    expect(server.posts).toEqual([{ name: "sam@example.com" }, { name: "Robin W" }]);
  });

  for (const sentence of ["Use 40 characters or fewer.", "Names can't contain @, so email addresses stay private.", "That name has characters we can't show.", "We couldn't read that name. Try again."]) {
    test(`a refusal reads as the server says it: ${sentence}`, async ({ page }) => {
      const server = await nameServer(page);
      await setup(page, "/community");
      const { account, input, save, alert } = await openEditor(page);
      await input.fill("Robin Hood");
      server.next = (route) => route.fulfill(json({ error: sentence }, 400));
      await save.click();
      await expect(alert).toHaveText(sentence);
      await expect(account.getByLabel("Display name")).toHaveValue("Robin Hood");
      await expect(input).toHaveAttribute("aria-invalid", "true");
    });
  }

  test("when the name cannot be sent, the editor stays with a generic message and a retry saves", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save, alert } = await openEditor(page);
    await input.fill("Robin Hood");
    server.next = (route) => route.abort("failed");
    await save.click();
    await expect(alert).toHaveText("Couldn't save your name. Check your connection and try again.");
    await expect(input).toHaveValue("Robin Hood");
    await expect(input).toBeFocused();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(account).toContainText("Signed in as Robin Hood");
    expect(server.posts).toEqual([{ name: "Robin Hood" }, { name: "Robin Hood" }]);
  });

  test("a server error gives the generic message and a lost sign-in asks to sign in again, each keeping the editor", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { input, save, alert } = await openEditor(page);
    await input.fill("Robin Hood");
    server.next = (route) => route.fulfill(json({ error: "Couldn't save your name just now. Try again." }, 503));
    await save.click();
    await expect(alert).toHaveText("Couldn't save your name. Check your connection and try again.");
    await expect(input).toHaveValue("Robin Hood");
    server.next = (route) => route.fulfill(json({ error: "Sign in first." }, 401));
    await save.click();
    await expect(alert).toHaveText("Sign in again to change your name.");
    await expect(input).toHaveValue("Robin Hood");
    await expect(save).toBeEnabled();
    // No automatic retry: one request per press.
    expect(server.posts).toHaveLength(2);
  });

  test("while saving the buttons are off, Save reads Saving, and a second press sends nothing more", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    await input.fill("Robin Hood");
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    server.next = async (route) => {
      await held;
      server.custom = "Robin Hood";
      return route.fulfill(json({ ok: true, name: "Robin Hood", defaultName: PROVIDER_NAME, custom: true }));
    };
    await save.click();
    await expect(save).toHaveText("Saving…");
    await expect(save).toBeDisabled();
    await expect(account.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await expect(account.locator("#communityNameEditor [role='status']")).toHaveText("Saving your display name…");
    await input.press("Enter");
    await page.keyboard.press("Escape");
    // A second Save that reaches the page anyway (a double tap, a script) is ignored too.
    await page.evaluate(() => communitySubmitName());
    await expect(account.getByLabel("Display name")).toBeVisible();
    release();
    await expect(account).toContainText("Signed in as Robin Hood");
    expect(server.posts).toEqual([{ name: "Robin Hood" }]);
  });

  test("a background account refresh keeps an open editor, its typed text and its focus", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input } = await openEditor(page);
    await input.fill("Rob");
    const before = server.meCalls;
    await page.evaluate(() => communityRefreshAccount());
    expect(server.meCalls).toBeGreaterThan(before);
    await expect(input).toHaveValue("Rob");
    await expect(input).toBeFocused();
    await expect(account.getByRole("button", { name: "Change name" })).toHaveAttribute("aria-expanded", "true");
    // A chosen name appearing elsewhere is reflected (the way back to the default shows) without touching the text.
    server.custom = "Robin Hood";
    await page.evaluate(() => communityRefreshAccount());
    await expect(account.getByRole("button", { name: 'Reset to "Sam Walker"' })).toBeVisible();
    await expect(input).toHaveValue("Rob");
    await expect(input).toBeFocused();
    server.custom = null;
    await page.evaluate(() => communityRefreshAccount());
    await expect(account.getByRole("button", { name: /^Reset to "/ })).toHaveCount(0);
    await expect(input).toHaveValue("Rob");
  });

  test("a refresh that finds another account or nobody signed in closes the editor and drops what was typed", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    let { account, input } = await openEditor(page);
    await input.fill("Half typed");
    server.me = { signedIn: true, name: "Alex Quinn", defaultName: "Alex Quinn", custom: false, account: "acct-alex" };
    await page.evaluate(() => communityRefreshAccount());
    await expect(account).toContainText("Signed in as Alex Quinn");
    await expect(account.getByLabel("Display name")).toHaveCount(0);
    ({ account, input } = await openEditor(page));
    await expect(input).toHaveValue("Alex Quinn");

    await input.fill("Typed for Alex");
    server.me = { signedIn: false };
    await page.evaluate(() => communityRefreshAccount());
    await expect(account).toContainText("Sign in to take your points with you");
    await expect(account.getByLabel("Display name")).toHaveCount(0);
    await expect(account.getByRole("button", { name: "Change name" })).toHaveCount(0);
  });

  test("going back to loading closes the editor, and reopening it starts from the current name", async ({ page }) => {
    await nameServer(page);
    await setup(page, "/community");
    const { account, input } = await openEditor(page);
    await input.fill("Half typed");
    await page.evaluate(() => communityResetAccount());
    await expect(account.getByLabel("Display name")).toHaveCount(0);
    await expect(account.getByRole("button", { name: "Change name" })).toHaveCount(0);
    await page.evaluate(() => communityRefreshAccount());
    await expect(account).toContainText("Signed in as Sam Walker");
    const reopened = await openEditor(page);
    await expect(reopened.input).toHaveValue("Sam Walker");
  });

  test("a 401 on save, when the session has ended, closes the editor and offers Sign in with a note", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    await input.fill("Robin Hood");
    server.next = (route) => { server.me = { signedIn: false }; return route.fulfill(json({ error: "Sign in first." }, 401)); };
    await save.click();
    await expect(account.getByLabel("Display name")).toHaveCount(0);
    await expect(account.getByRole("button", { name: "Change name" })).toHaveCount(0);
    await expect(account.getByRole("link", { name: "Sign in to take your points with you" })).toBeVisible();
    await expect(account.locator("[data-account='note'] [role='status']")).toHaveText("You've been signed out. Sign in again to change your name.");
    expect(server.posts).toHaveLength(1);
  });

  test("saving a name keeps the account's own note and adds Display name saved beside it", async ({ page }) => {
    await nameServer(page);
    await page.route(LINK_URL, (route) => route.fulfill(json({ error: "This device is already linked to another account." }, 409)));
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    await expect(account.locator("[data-account='note']")).toContainText("already linked to another account");
    await input.fill("Robin Hood");
    await save.click();
    await expect(account).toContainText("Signed in as Robin Hood");
    const note = account.locator("[data-account='note']");
    await expect(note).toContainText("already linked to another account");
    await expect(note).toContainText("Display name saved.");
    // The next account render clears them together.
    await page.evaluate(() => communityRenderAccount(communityReadAccount()));
    await expect(note.locator("p")).toHaveCount(0);
  });

  test("a failed save leaves focus alone when the person has moved on", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save, alert } = await openEditor(page);
    await input.fill("Robin Hood");
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    server.next = async (route) => { await held; return route.fulfill(json({ error: "down" }, 503)); };
    await save.click();
    await expect(save).toHaveText("Saving…");
    await account.getByRole("link", { name: "Sign out" }).focus();
    release();
    await expect(alert).toHaveText("Couldn't save your name. Check your connection and try again.");
    await expect(account.getByRole("link", { name: "Sign out" })).toBeFocused();
    await expect(input).toHaveValue("Robin Hood");
  });

  test("a failed save puts focus back in the field when it was still in the editor", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { input, save, alert } = await openEditor(page);
    await input.fill("Robin Hood");
    server.next = (route) => route.fulfill(json({ error: "down" }, 503));
    await save.click();
    await expect(alert).not.toBeEmpty();
    await expect(input).toBeFocused();
  });

  test("when the server cannot read the chosen names, the name already known for that account stays", async ({ page }) => {
    const server = await nameServer(page);
    server.me = { signedIn: true, name: PROVIDER_NAME, defaultName: PROVIDER_NAME, custom: false, namesUnavailable: true, account: "acct-sam" };
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Robin Hood", defaultName: "Sam Walker", custom: true, account: "acct-sam" }));
    });
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    await expect(account).toContainText("Signed in as Robin Hood");
    const cached = await page.evaluate(() => JSON.parse(localStorage.getItem("ff-community-account-v1")));
    expect(cached).toMatchObject({ name: "Robin Hood", defaultName: "Sam Walker", custom: true, account: "acct-sam" });
    expect(cached).not.toHaveProperty("namesUnavailable");
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsAccount")).toContainText("Signed in as Robin Hood");
  });

  test("when the server cannot read the chosen names for an account not seen before, the sign-in name is used", async ({ page }) => {
    const server = await nameServer(page);
    server.me = { signedIn: true, name: PROVIDER_NAME, defaultName: PROVIDER_NAME, custom: false, namesUnavailable: true, account: "acct-sam" };
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Alex Quinn", defaultName: "Alex Quinn", custom: true, account: "acct-alex" }));
    });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Sam Walker");
    const cached = await page.evaluate(() => JSON.parse(localStorage.getItem("ff-community-account-v1")));
    expect(cached).not.toHaveProperty("namesUnavailable");
    expect(cached.custom).toBe(false);
  });

  test("an editor opened while a save is still in flight shows it busy and settles when the save ends", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    await input.fill("Robin Hood");
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    server.next = async (route) => {
      await held;
      server.custom = "Robin Hood";
      return route.fulfill(json({ ok: true, name: "Robin Hood", defaultName: PROVIDER_NAME, custom: true }));
    };
    await save.click();
    await expect(save).toHaveText("Saving…");
    // The screen goes back to loading (which closes the editor) and is drawn again; a new editor is opened.
    await page.evaluate(() => communityResetAccount());
    await expect(account.getByLabel("Display name")).toHaveCount(0);
    await page.evaluate(() => communityRefreshAccount());
    const reopened = await openEditor(page);
    await expect(reopened.save).toHaveText("Saving…");
    await expect(reopened.save).toBeDisabled();
    await expect(account.getByRole("button", { name: "Cancel" })).toBeDisabled();
    release();
    await expect(reopened.save).toHaveText("Save");
    await expect(reopened.save).toBeEnabled();
    await expect(account.getByRole("button", { name: "Cancel" })).toBeEnabled();
    await expect(account).toContainText("Signed in as Robin Hood");
    await expect(reopened.input).toHaveValue("Robin Hood");
    expect(server.posts).toEqual([{ name: "Robin Hood" }]);
  });

  test("the editor ends with Cancel then Save, right-aligned, and a field with no error leaves no gap before the hint", async ({ page }) => {
    await nameServer(page);
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    const cancel = account.getByRole("button", { name: "Cancel" });
    const [s, c, f, hint, form] = await Promise.all([save.boundingBox(), cancel.boundingBox(), input.boundingBox(), account.locator("#communityNameHint").boundingBox(), account.locator("#communityNameEditor").boundingBox()]);
    expect(c.x + c.width).toBeLessThanOrEqual(s.x);
    expect(Math.abs(c.y + c.height / 2 - (s.y + s.height / 2))).toBeLessThan(2);
    expect(form.x + form.width - (s.x + s.width)).toBeLessThan(20);
    // The alert exists (empty) so its text is announced when it arrives, but it takes no room.
    await expect(account.getByRole("alert")).toHaveCount(1);
    expect(hint.y - (f.y + f.height)).toBeLessThanOrEqual(8);
    // Tab order follows the picture: field, Cancel, Save.
    await page.keyboard.press("Tab");
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(save).toBeFocused();
  });

  test("Change name and Sign out show the same visible focus ring", async ({ page }) => {
    await nameServer(page);
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    const change = account.getByRole("button", { name: "Change name" });
    const ring = (locator) => locator.evaluate((el) => { const s = getComputedStyle(el); return `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor} ${s.outlineOffset}`; });
    await change.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(change).toBeFocused();
    const first = await ring(change);
    await page.keyboard.press("Tab");
    const signOut = account.getByRole("link", { name: "Sign out" });
    await expect(signOut).toBeFocused();
    expect(first).toMatch(/^solid 2px/);
    expect(await ring(signOut)).toBe(first);
  });

  test("on a 320px phone with text at 200% the account line and editor do not scroll sideways", async ({ page }) => {
    const server = await nameServer(page, { custom: "Bartholomew Featherstonehaugh-Cholmond" });
    server.me = { signedIn: true, name: "Bartholomew Featherstonehaugh-Cholmond", defaultName: "Maximilian Featherstonehaugh Smith-Jones", custom: true, account: "acct-sam" };
    await page.setViewportSize({ width: 320, height: 640 });
    await setup(page, "/community");
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const account = page.locator("#communityAccount");
    await expect(account.getByRole("button", { name: "Change name" })).toBeVisible();
    // The account section (not the rest of the screen, which has its own text at this size) stays inside the
    // panel's visible edge: nothing of it sits past the right edge, and it needs no sideways scrolling of its own.
    const sideways = () => account.evaluate((host) => {
      const edge = host.closest(".inspector-scroll").getBoundingClientRect().right;
      const outside = [host, ...host.querySelectorAll("*")].filter((el) => el.getClientRects().length).filter((el) => { const b = el.getBoundingClientRect(); return b.right > edge + 0.5 || b.left < -0.5; }).length;
      const scrolls = [host, ...host.querySelectorAll("*")].filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === "visible").length;
      return { outside, scrolls };
    });
    expect(await sideways()).toEqual({ outside: 0, scrolls: 0 });
    await account.getByRole("button", { name: "Change name" }).click();
    await expect(account.getByLabel("Display name")).toBeFocused();
    expect(await sideways()).toEqual({ outside: 0, scrolls: 0 });
  });

  // The screen is drawn once and later renders only fill it in: when a remembered signed-in account resolves, the
  // account line takes exactly the room it reserved (it is the same height for any name or picture), so the hero
  // below it does not jump.
  const LONG_NAME = "Bartholomew Featherstonehaugh-Cholmond";
  const TINY_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const PICTURE_URL = "https://pictures.example.test/sam.png";
  const VIEWPORTS = [["360px phone", { width: 360, height: 740 }], ["393px phone", { width: 393, height: 851 }], ["desktop panel", { width: 1280, height: 720 }]];
  for (const [label, viewport] of VIEWPORTS) {
    for (const [what, extra, name] of [["a short name", {}, "Sam Walker"], ["a 40-character name and a picture", { picture: PICTURE_URL }, LONG_NAME], ["a 27-character name and a picture", { picture: PICTURE_URL }, "Alexandria Featherstone-Hol"]]) {
      test(`the hero does not move when a remembered signed-in account resolves on a reload: ${what}, ${label}`, async ({ page }) => {
        const me = { signedIn: true, name, defaultName: name, custom: false, account: "acct-sam", ...extra };
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        await skipOnboarding(page);
        await mockCowApi(page);
        await page.addInitScript((remembered) => localStorage.setItem("ff-community-account-v1", JSON.stringify(remembered)), me);
        await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
        await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
        await page.route(PICTURE_URL, (route) => route.fulfill({ status: 200, contentType: "image/png", body: TINY_PNG }));
        await page.route(ME_URL, async (route) => { await held; return route.fulfill(json(me)); });
        await page.setViewportSize(viewport);
        await page.goto("/community", { waitUntil: "domcontentloaded" });
        await expect(page.locator("#communityAccount [data-account='line']")).toHaveClass(/is-loading/);
        const heroTop = () => page.locator("#communityContributions").evaluate((el) => el.getBoundingClientRect().top);
        const before = await heroTop();
        release();
        await expect(page.locator("#communityAccount")).toContainText("Signed in as");
        if (extra.picture) await expect(page.locator("#communityAccount img")).toBeVisible();
        expect(Math.abs((await heroTop()) - before)).toBeLessThanOrEqual(1);
      });
    }
  }

  // The same for many names, with and without a picture, at three widths and with the text at 200%. A name that fits
  // in two lines (the ordinary case) leaves the hero where it was; a name that needs more (a wide unbroken word, large
  // text) is never cut off, so the line grows to show all of it. The screen goes back to loading with that person
  // remembered, then their account arrives.
  const SWEEP_NAMES = [16, 26, 27, 30, 40].map((n) => "Bartholomew Featherstonehaugh-Cholmondeley".slice(0, n).trim()).concat(["W".repeat(40)]);
  for (const [label, viewport, rootSize] of [...VIEWPORTS.map(([l, v]) => [l, v, null]), ["360px phone with text at 200%", { width: 360, height: 740 }, "200%"]]) {
    test(`a name that fits in two lines leaves the hero still, and a longer one is shown in full: ${label}`, async ({ page }) => {
      const server = await nameServer(page);
      await page.route(PICTURE_URL, (route) => route.fulfill({ status: 200, contentType: "image/png", body: TINY_PNG }));
      await page.setViewportSize(viewport);
      await setup(page, "/community");
      if (rootSize) await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, rootSize);
      const account = page.locator("#communityAccount");
      await expect(account).toContainText("Signed in as");
      const heroTop = () => page.locator("#communityContributions").evaluate((el) => el.getBoundingClientRect().top);
      const moves = [];
      let fits = 0;
      let longer = 0;
      for (const name of SWEEP_NAMES) {
        for (const picture of [undefined, PICTURE_URL]) {
          const me = { signedIn: true, name, defaultName: name, custom: false, account: "acct-sam", ...(picture ? { picture } : {}) };
          server.me = me;
          await page.evaluate((remembered) => { communityAccountMemory = remembered; communityResetAccount(); }, me);
          await expect(page.locator("#communityAccount [data-account='line']")).toHaveClass(/is-loading/);
          const before = await heroTop();
          await page.evaluate(() => communityRefreshAccount());
          const sentence = account.locator(".community-account-sentence");
          await expect(sentence).toContainText(name.slice(0, 8));
          if (picture) await expect(account.locator("img")).toBeVisible();
          const delta = (await heroTop()) - before;
          const box = await sentence.evaluate((el) => ({ lines: Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)), hidden: el.scrollHeight - el.clientHeight, text: el.textContent }));
          // Nothing is ever cut off.
          expect(box.hidden, `${name.length} characters${picture ? " with a picture" : ""}: nothing hidden`).toBeLessThanOrEqual(0);
          expect(box.text).toContain(name);
          if (box.lines <= 2) {
            fits += 1;
            expect(Math.abs(delta), `${name.length} characters${picture ? " with a picture" : ""} in ${box.lines} line(s)`).toBeLessThanOrEqual(1);
          } else {
            longer += 1;
          }
          moves.push(`${name.length}${picture ? "+pic" : ""}:${box.lines}L:${delta.toFixed(1)}`);
        }
      }
      test.info().annotations.push({ type: "sweep", description: moves.join(" ") });
      expect(fits).toBeGreaterThan(0);
      if (rootSize || label.startsWith("360") || label.startsWith("393")) expect(longer).toBeGreaterThan(0);
    });
  }

  test("a failed picture does not move the screen either: the line keeps its height when the picture removes itself", async ({ page }) => {
    const server = await nameServer(page);
    await page.route(PICTURE_URL, (route) => route.fulfill({ status: 404, body: "" }));
    server.me = { signedIn: true, name: "Sam Walker", defaultName: "Sam Walker", custom: false, account: "acct-sam", picture: PICTURE_URL };
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    await expect(account).toContainText("Signed in as Sam Walker");
    await expect(account.locator("img")).toHaveCount(0);
    const line = await account.locator("[data-account='line']").evaluate((el) => el.getBoundingClientRect().height);
    // The same height as with a picture that loaded.
    const WORKING_PICTURE = "https://pictures.example.test/sam-working.png";
    await page.route(WORKING_PICTURE, (route) => route.fulfill({ status: 200, contentType: "image/png", body: TINY_PNG }));
    server.me = { ...server.me, picture: WORKING_PICTURE };
    await page.evaluate(() => communityRefreshAccount());
    await expect(account.locator("img")).toBeVisible();
    expect(await account.locator("[data-account='line']").evaluate((el) => el.getBoundingClientRect().height)).toBe(line);
  });

  test("with a chosen name Tab goes Cancel, Save, then Reset, which sits on its own row below the buttons", async ({ page }) => {
    await nameServer(page, { custom: "Robin Hood" });
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    const cancel = account.getByRole("button", { name: "Cancel" });
    const reset = account.getByRole("button", { name: /^Reset to "/ });
    await page.keyboard.press("Tab");
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(save).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(reset).toBeFocused();
    const [c, s, r] = await Promise.all([cancel.boundingBox(), save.boundingBox(), reset.boundingBox()]);
    expect(r.y - (s.y + s.height)).toBeGreaterThanOrEqual(4);
    expect(Math.abs(c.y + c.height / 2 - (s.y + s.height / 2))).toBeLessThan(2);
    await expect(input).toHaveValue("Robin Hood");
  });

  test("Cancel and Save stay on one row even when the name to reset to is very long", async ({ page }) => {
    const server = await nameServer(page, { custom: "Robin Hood" });
    server.me = { signedIn: true, name: "Robin Hood", defaultName: "Maximilian Featherstonehaugh Smith-Jones", custom: true, account: "acct-sam" };
    await page.setViewportSize({ width: 320, height: 640 });
    await setup(page, "/community");
    const { account, save } = await openEditor(page);
    const cancel = account.getByRole("button", { name: "Cancel" });
    const [c, s] = await Promise.all([cancel.boundingBox(), save.boundingBox()]);
    expect(Math.abs(c.y + c.height / 2 - (s.y + s.height / 2))).toBeLessThan(2);
    expect(c.x + c.width).toBeLessThanOrEqual(s.x);
  });

  test("while saving, Save stays legible on its pale fill with a progress cursor; for an empty field it looks plainly disabled", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    const look = () => save.evaluate((el) => {
      const rgb = (value) => value.match(/[\d.]+/g).slice(0, 3).map(Number);
      const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const style = getComputedStyle(el);
      const [a, b] = [lum(rgb(style.color)), lum(rgb(style.backgroundColor))].sort((x, y) => y - x);
      return { opacity: style.opacity, cursor: style.cursor, contrast: (a + 0.05) / (b + 0.05) };
    });
    await input.fill("");
    await expect(save).toBeDisabled();
    const empty = await look();
    expect(Number(empty.opacity)).toBeLessThan(0.8);
    expect(empty.cursor).toBe("not-allowed");
    await input.fill("Robin Hood");
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    server.next = async (route) => { await held; return route.fulfill(json({ ok: true, name: "Robin Hood", defaultName: PROVIDER_NAME, custom: true })); };
    await save.click();
    await expect(save).toHaveText("Saving…");
    const saving = await look();
    expect(saving.opacity).toBe("1");
    expect(saving.contrast).toBeGreaterThanOrEqual(4.5);
    expect(saving.cursor).toBe("progress");
    expect(saving.opacity).not.toBe(empty.opacity);
    release();
    await expect(account).toContainText("Signed in as Robin Hood");
  });

  test("the name field shows a clear focus ring, valid or refused", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { input, save, alert } = await openEditor(page);
    const ring = () => input.evaluate((el) => { const style = getComputedStyle(el); return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) }; });
    expect(await ring()).toEqual({ style: "solid", width: 2 });
    await input.fill("sam@example.com");
    server.next = (route) => route.fulfill(json({ error: "Names can't contain @, so email addresses stay private." }, 400));
    await save.click();
    await expect(alert).not.toBeEmpty();
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute("aria-invalid", "true");
    expect(await ring()).toEqual({ style: "solid", width: 2 });
  });

  test("a lost sign-in draws the signed-out line once, with the note, and redraws the points and log for nobody", async ({ page }) => {
    const server = await nameServer(page);
    const LIST = /\/api\/community\/overlay\?me=[^&]*&list=1/;
    const reports = [{ id: "sams-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: Date.now() - 1000, outcome: "confirmed" }];
    await page.route(LIST, (route) => route.fulfill(json({ generatedAt: 1, reports: server.me && !server.me.signedIn ? [] : reports })));
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    const { account, input, save } = await openEditor(page);
    await input.fill("Robin Hood");
    await page.evaluate(() => {
      window.__lineRenders = 0;
      new MutationObserver((records) => { window.__lineRenders += records.length; }).observe(document.querySelector("#communityAccount [data-account='line']"), { childList: true });
    });
    server.next = (route) => { server.me = { signedIn: false }; return route.fulfill(json({ error: "Sign in first." }, 401)); };
    await save.click();
    await expect(account.locator("[data-account='note'] [role='status']")).toHaveText("You've been signed out. Sign in again to change your name.");
    await expect(account.getByRole("link", { name: "Sign in to take your points with you" })).toBeVisible();
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect(page.locator("#communityLog")).toContainText("No reports yet");
    expect(await page.evaluate(() => window.__lineRenders)).toBe(1);
  });

  test("saving a name leaves the account's own note where it is instead of drawing it again", async ({ page }) => {
    await nameServer(page);
    await page.route(LINK_URL, (route) => route.fulfill(json({ error: "This device is already linked to another account." }, 409)));
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    await page.evaluate(() => { document.querySelector("#communityAccount [data-account='note'] .community-account-note").dataset.kept = "1"; });
    await input.fill("Robin Hood");
    await save.click();
    await expect(account).toContainText("Signed in as Robin Hood");
    await expect(account.locator("[data-account='note'] [data-kept='1']")).toContainText("already linked to another account");
    await expect(account.locator("[data-account='note']")).toContainText("Display name saved.");
  });

  test("a name of ZWJ emoji, which is longer in UTF-16 than in characters, can be typed and saved", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    // Four families: 28 characters but 44 UTF-16 units, which a 40-unit maxlength would have cut.
    const family = "👨‍👩‍👧‍👦".repeat(4);
    await input.fill(family);
    await expect(input).toHaveValue(family);
    await save.click();
    await expect(account.locator(".community-account-sentence")).toContainText(family);
    expect(server.posts).toEqual([{ name: family }]);
  });

  test("exactly 40 characters outside the basic plane save; 41 shows the server's sentence and sends nothing until corrected", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save, alert } = await openEditor(page);
    const forty = "𝒜".repeat(40);
    await input.fill(forty + "𝒜");
    await expect(alert).toHaveText("Use 40 characters or fewer.");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(save).toBeEnabled();
    await save.click();
    await expect(alert).toHaveText("Use 40 characters or fewer.");
    await expect(input).toBeFocused();
    expect(server.posts).toEqual([]);
    await input.fill(forty);
    await expect(alert).toBeEmpty();
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
    await save.click();
    await expect(account.locator(".community-account-sentence")).toContainText(forty.slice(0, 20));
    expect(server.posts).toEqual([{ name: forty }]);
  });

  test("with nothing remembered and the identity check failing, the line offers Try again and Sign in, the anonymous screen carries on, and Try again recovers", async ({ page }) => {
    let down = true;
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await page.route(ME_URL, (route) => down ? route.fulfill(json({ error: "down" }, 503)) : route.fulfill(json({ signedIn: true, name: PROVIDER_NAME, defaultName: PROVIDER_NAME, custom: false, account: "acct-sam" })));
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    await expect(account.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(account.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/api/auth/login?return=/community");
    await expect(account).toContainText("Couldn't check your sign-in just now.");
    await expect(account.locator("[data-account='line']")).not.toHaveClass(/is-loading/);
    await expect(account.locator(".community-skel-text")).toHaveCount(0);
    // Nobody is remembered here, so the contributions below carry on as anonymous.
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    await expect(page.locator("#communityContributions [data-hero='rank']")).toHaveText("Seedling");
    down = false;
    await account.getByRole("button", { name: "Try again" }).click();
    await expect(account).toContainText("Signed in as Sam Walker");
    await expect(account.getByRole("button", { name: "Try again" })).toHaveCount(0);
  });

  test("a score and log answer begun for the account that then lost its sign-in is not written under the signed-out person", async ({ page }) => {
    const server = await nameServer(page);
    const LIST = /\/api\/community\/overlay\?me=[^&]*&list=1/;
    const SCORE = /\/api\/community\/overlay\?me=[^&]*$/;
    const signedOut = () => Boolean(server.me && !server.me.signedIn);
    const reports = [{ id: "sams-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: Date.now() - 1000, outcome: "confirmed" }];
    const seen = { score: false, log: false };
    let hold = false;
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    // The first request of each kind begun after the hold is for the signed-in account, whatever happens meanwhile.
    await page.route(LIST, async (route) => {
      if (hold && !seen.log) { seen.log = true; await held; return route.fulfill(json({ generatedAt: 1, reports })); }
      return route.fulfill(json({ generatedAt: 1, reports: signedOut() ? [] : reports }));
    });
    await page.route(SCORE, async (route) => {
      if (hold && !seen.score) { seen.score = true; await held; return route.fulfill(json({ points: 99, reports: 1, verified: 1, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 })); }
      return route.fulfill(json({ points: signedOut() ? 0 : 99, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 }));
    });
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(page.locator(".community-rank-points")).toContainText("99 points");
    // A refresh for the signed-in account is in flight (its answers are held) ...
    hold = true;
    await page.evaluate(() => { window.__pending = Promise.all([communityRefreshScore(true), communityRefreshLog()]); });
    await expect.poll(() => seen.score && seen.log).toBe(true);
    // ... when saving a name finds the session has ended.
    const { account, input, save } = await openEditor(page);
    await input.fill("Robin Hood");
    server.next = (route) => { server.me = { signedIn: false }; return route.fulfill(json({ error: "Sign in first." }, 401)); };
    await save.click();
    await expect(account.getByRole("link", { name: "Sign in to take your points with you" })).toBeVisible();
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    // The old answers now arrive: they belong to the person who is gone.
    release();
    await page.evaluate(() => window.__pending);
    await page.evaluate(() => communityRenderContributions());
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect(page.locator(".community-rank-points")).toContainText("0 points");
    await expect(page.locator(".community-rank-points")).not.toContainText("99");
  });

  test("30 accented letters typed as a letter plus a combining mark are 30 characters, so they save, sent in their normal form", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save, alert } = await openEditor(page);
    await input.fill("e\u0301".repeat(30));
    await expect(alert).toBeEmpty();
    await save.click();
    await expect(account.locator(".community-account-sentence")).toContainText("\u00e9".repeat(30));
    expect(server.posts).toEqual([{ name: "\u00e9".repeat(30) }]);
  });

  test("long runs of spaces count as one, so a name of 40 characters or fewer after that is accepted and sent with single spaces", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { account, input, save, alert } = await openEditor(page);
    await input.fill(`Robin${" ".repeat(45)}Hood`);
    await expect(alert).toBeEmpty();
    await save.click();
    await expect(account).toContainText("Signed in as Robin Hood");
    expect(server.posts).toEqual([{ name: "Robin Hood" }]);
  });

  test("41 characters after normalising still shows the server's sentence and sends nothing", async ({ page }) => {
    const server = await nameServer(page);
    await setup(page, "/community");
    const { input, save, alert } = await openEditor(page);
    await input.fill("e\u0301".repeat(41));
    await expect(alert).toHaveText("Use 40 characters or fewer.");
    await save.click();
    await expect(alert).toHaveText("Use 40 characters or fewer.");
    expect(server.posts).toEqual([]);
  });

  test("typing past the limit writes the alert once, not on every key", async ({ page }) => {
    await nameServer(page);
    await setup(page, "/community");
    const { input, alert } = await openEditor(page);
    await input.fill("");
    await page.evaluate(() => {
      window.__alertWrites = 0;
      new MutationObserver((records) => { window.__alertWrites += records.length; }).observe(document.getElementById("communityNameError"), { childList: true });
    });
    await input.pressSequentially("a".repeat(45));
    await expect(alert).toHaveText("Use 40 characters or fewer.");
    expect(await page.evaluate(() => window.__alertWrites)).toBeLessThanOrEqual(1);
  });

  test("opening the editor again removes a stale Display name saved but keeps the account's own note", async ({ page }) => {
    await nameServer(page);
    await page.route(LINK_URL, (route) => route.fulfill(json({ error: "This device is already linked to another account." }, 409)));
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    await input.fill("Robin Hood");
    await save.click();
    const note = account.locator("[data-account='note']");
    await expect(note).toContainText("Display name saved.");
    await account.getByRole("button", { name: "Change name" }).click();
    await expect(account.getByLabel("Display name")).toBeFocused();
    await expect(note).not.toContainText("Display name saved.");
    await expect(note).toContainText("already linked to another account");
  });

  test("on a 360px phone the editor fits with a long name, with 44px controls and a field that does not zoom", async ({ page }) => {
    const longName = "Bartholomew Featherstonehaugh-Cholmondeley";
    const server = await nameServer(page, { custom: longName.slice(0, 40) });
    server.me = { signedIn: true, name: longName.slice(0, 40), defaultName: "Maximilian Featherstonehaugh Smith-Jones", custom: true, account: "acct-sam" };
    await page.setViewportSize({ width: 360, height: 740 });
    await setup(page, "/community");
    const { account, input, save } = await openEditor(page);
    const reset = account.getByRole("button", { name: /^Reset to "/ });
    await expect(reset).toBeVisible();
    const cancel = account.getByRole("button", { name: "Cancel" });
    for (const control of [save, cancel, reset, input]) {
      expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    const fits = await page.evaluate(() => {
      const edge = document.documentElement.clientWidth;
      const boxes = [...document.querySelectorAll("#communityAccount .community-account-line *, #communityAccount form, #communityAccount form *")]
        .filter((el) => el.getClientRects().length)
        .map((el) => el.getBoundingClientRect());
      return {
        overflowX: document.documentElement.scrollWidth > edge,
        outside: boxes.filter((b) => b.right > edge + 0.5 || b.left < -0.5).length,
      };
    });
    expect(fits).toEqual({ overflowX: false, outside: 0 });
    // The line keeps Change name and Sign out reachable too.
    await page.keyboard.press("Escape");
    await expect(account.getByRole("button", { name: "Change name" })).toBeVisible();
    await expect(account.getByRole("link", { name: "Sign out" })).toBeVisible();
    expect((await account.getByRole("link", { name: "Sign out" }).boundingBox()).height).toBeGreaterThanOrEqual(44);
  });
});
