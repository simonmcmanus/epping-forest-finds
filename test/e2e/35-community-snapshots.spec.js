// @ts-check
// Visual snapshots of the Community screen and its sign-in states, so layout, wrapping and contrast are
// protected alongside the other app screens. Desktop and mobile, like the rest of the app snapshots; the
// baselines are written by CI (never by hand). Everything the screen shows is mocked, so nothing here depends on time or
// on the network.
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const PLACE = require("../../data/business-slugs.json").entries.find((e) => e.key === "pubs" && e.lat != null);

const OVERLAY_ENTRIES = "**/api/community/overlay";
const ME_URL = "**/api/auth/me";
const LINK_URL = "**/api/auth/link";
const MINE_URL = /\/api\/community\/overlay\?me=/;
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const FROZEN_NOW = new Date("2026-06-15T10:00:00Z");
const REPORT_URL = "**/api/community/report";
const SCORE = { points: 7, reports: 4, verified: 4, confirmed: 1, validated: 0, fixed: 0, generatedAt: 1 };

async function mockCommunity(page, { me, link = { status: 200, body: { ok: true } }, reports = [] }) {
  await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
  await page.route(ME_URL, (route) => route.fulfill(json(me)));
  await page.route(LINK_URL, (route) => route.fulfill(json(link.body, link.status)));
  await page.route(MINE_URL, (route) => {
    const url = new URL(route.request().url());
    return route.fulfill(url.searchParams.get("list") ? json({ generatedAt: 1, reports }) : json(SCORE));
  });
}

async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

test.describe("Community screen snapshots", () => {
  test("snapshot: community screen, signed out", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your points with you");
    // The Your Finds section is always open, with its heading on show.
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    await page.getByRole("heading", { name: /Your Finds/ }).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-out.png", { fullPage: false });
  });

  test("snapshot: community screen, signed in with history from other devices", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, {
      me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot" },
      reports: [
        { id: "snap-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 3000, outcome: "confirmed" },
        { id: "snap-report-0002", kind: "tree", target: null, tagNumber: "T-4242", status: "NEW_TREE", ts: 2000, lat: 51.66, lon: 0.04, outcome: "pending" },
        { id: "snap-report-0003", kind: "place", target: "place:id:node/77", status: "CLOSED", ts: 1000, outcome: "confirmed" },
      ],
    });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Sam Walker");
    await expect(page.locator(".community-log-item")).toHaveCount(3);
    await expect(page.locator(".community-rank-points")).toContainText("7 points");
    await page.getByRole("heading", { name: /Your Finds/ }).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-in-history.png", { fullPage: false });
  });

  test("snapshot: community screen, Your Finds with a report needing attention", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now }) => {
      if (localStorage.getItem("seeded-attention")) return;
      localStorage.setItem("seeded-attention", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:1": { id: "snap-failed-01", status: "NOT_HERE", ts: now - 60_000, failed: "That report was refused." },
        "tree:2": { id: "snap-waiting-02", status: "VERIFIED", ts: now - 120_000 },
        "tree:3": { id: "snap-review-003", status: "VERIFIED", ts: now - 180_000 },
        "tree:4": { id: "snap-pending-04", status: "VERIFIED", ts: now - 86_400_000 },
      }));
      // A queued report that cannot be sent right now (the request below is refused), so it shows as waiting.
      localStorage.setItem("ff-outbox-fallback-v1", JSON.stringify([
        { id: "snap-waiting-02", url: "/api/community/report", payload: { status: "VERIFIED" }, createdAt: now - 120_000 },
      ]));
    }, { now });
    await page.route(REPORT_URL, (route) => route.abort());
    // The server's list says the third report is under review; the other outcomes come from this device.
    await mockCommunity(page, {
      me: { signedIn: false },
      reports: [{ id: "snap-review-003", kind: "tree", target: "tree:3", status: "VERIFIED", ts: now - 180_000, outcome: "review" }],
    });
    await setup(page, "/community");
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    // Needs-attention rows are pinned to the top, newest first; the rest follow.
    const pills = page.locator(".community-log-item .community-pill");
    await expect(pills).toHaveText(["Couldn't send", "Waiting to send", "Being reviewed", "Awaiting a second opinion"]);
    await expect(page.locator("[data-action='community-log-filter'][data-filter='attention']")).toHaveText("Needs attention (3)");
    // Shot of the whole log, so every pinned row is in the capture whatever the viewport height.
    const log = page.locator("#communityLog");
    await log.scrollIntoViewIfNeeded();
    await settle(page);
    await expect(log).toHaveScreenshot("community-your-finds-attention.png");
  });

  test("snapshot: community screen, Your Finds with tree, place and feedback rows", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now, treeKey, placeKey }) => {
      if (localStorage.getItem("seeded-category-icons")) return;
      localStorage.setItem("seeded-category-icons", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [treeKey]: { id: "snap-icon-tree-01", kind: "tree", status: "VERIFIED", ts: now - 60_000 },
        [placeKey]: { id: "snap-icon-place-01", kind: "place", status: "OPEN_CONFIRMED", name: "Bald Faced Stag", ts: now - 120_000 },
        "feedback:snap-icon-fb-01": { id: "snap-icon-fb-01", kind: "feedback", status: "FEEDBACK", name: "A note", ts: now - 180_000 },
      }));
    }, { now, treeKey: `tree:${FIXTURE_TREE.recordNumber}`, placeKey: `place:id:${PLACE.id}` });
    await mockCommunity(page, { me: { signedIn: false } });
    // Open a tree first so the tree and place data are loaded, then go to the Community screen.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.click("#reportToggle");
    const rows = page.locator(".community-log-item");
    await expect(rows).toHaveCount(3);
    const treeRow = rows.filter({ hasText: "English Oak" });
    await expect(treeRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(treeRow.locator("img")).toBeVisible();
    const placeRow = rows.filter({ hasText: "Bald Faced Stag" });
    await expect(placeRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(placeRow.locator("img")).toBeVisible();
    const feedbackRow = rows.filter({ hasText: "A note" });
    await expect(feedbackRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(feedbackRow.locator("img")).toHaveCount(0);
    const log = page.locator("#communityLog");
    await log.scrollIntoViewIfNeeded();
    await settle(page);
    await expect(log).toHaveScreenshot("community-your-finds-category-icons.png");
  });

  test("snapshot: community screen, Your Finds loading", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    // Who is signed in never answers: the auth request is dropped and left pending, without its own give-up
    // signal, so the section stays on its loading skeleton for as long as the shot takes. Every other request
    // (including /api/features and its 6 s give-up) runs as in production.
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input && input.url;
        if (url && new URL(url, location.href).pathname === "/api/auth/me") return new Promise(() => {});
        return realFetch(input, init);
      };
    });
    await setup(page, "/community");
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    await expect(page.locator("#communityLog.is-loading")).toBeVisible();
    await expect(page.locator("#communityLog .community-skel-rows")).toBeVisible();
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await page.getByRole("heading", { name: /Your Finds/ }).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-your-finds-loading.png", { fullPage: false, animations: "disabled" });
  });

  test("snapshot: community screen, device already linked to another account", async ({ page }) => {
    await mockCommunity(page, {
      me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot" },
      link: { status: 409, body: { error: "This device is already linked to another account." } },
    });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount .community-account-note")).toContainText("already linked to another account");
    await settle(page);
    await expect(page).toHaveScreenshot("community-link-conflict.png", { fullPage: false });
  });
});

// A signed-in person changing the name shown next to their points: the inline editor in the account section and
// every state it reaches. Each shot is the account section itself, so the line, the editor and any note show.
test.describe("Community display name snapshots", () => {
  const NAME_URL = "**/api/auth/name";
  const ME = { signedIn: true, name: "Sam Walker", defaultName: "Sam Walker", custom: false, account: "acct-snapshot" };
  const CHOSEN = { ...ME, name: "Robin Hood", custom: true };

  async function openEditor(page, me, options = {}) {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me, ...options });
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    await expect(account).toContainText(`Signed in as ${me.name}`);
    await account.getByRole("button", { name: "Change name" }).click();
    const input = account.getByLabel("Display name");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(me.name);
    return { account, input };
  }

  async function shoot(page, account, name) {
    await settle(page);
    await expect(account).toHaveScreenshot(name);
  }

  test("snapshot: community screen, signed in, editing the display name", async ({ page }) => {
    const { account } = await openEditor(page, ME);
    await expect(account.getByText("Only the Epping Forest Finds team can see this, next to your points on their leaderboard.")).toBeVisible();
    await expect(account.getByRole("button", { name: "Save" })).toBeEnabled();
    await expect(account.getByRole("button", { name: /^Reset to "/ })).toHaveCount(0);
    await shoot(page, account, "community-name-editing.png");
  });

  test("snapshot: community screen, signed in, editing a chosen display name", async ({ page }) => {
    const { account } = await openEditor(page, CHOSEN);
    await expect(account.getByRole("button", { name: 'Reset to "Sam Walker"' })).toBeVisible();
    await shoot(page, account, "community-name-editing-chosen.png");
  });

  test("snapshot: community screen, signed in, editing a long display name", async ({ page }) => {
    const longName = "Bartholomew Featherstonehaugh-Cholmond";
    const { account, input } = await openEditor(page, { ...CHOSEN, name: longName, defaultName: "Maximilian Featherstonehaugh Smith-Jones" });
    await expect(input).toHaveValue(longName);
    await expect(account.getByRole("button", { name: /^Reset to "Maximilian/ })).toBeVisible();
    await shoot(page, account, "community-name-editing-long.png");
  });

  test("snapshot: community screen, signed in, display name empty, Save disabled", async ({ page }) => {
    const { account, input } = await openEditor(page, ME);
    await input.fill("");
    await expect(account.getByRole("button", { name: "Save" })).toBeDisabled();
    await expect(account.locator("#communityNameError")).toBeEmpty();
    await shoot(page, account, "community-name-empty.png");
  });

  test("snapshot: community screen, signed in, lost sign-in on save", async ({ page }) => {
    let me = ME;
    const { account, input } = await openEditor(page, ME);
    // The session has ended: the save is refused and the next identity check says nobody is signed in.
    await page.route(ME_URL, (route) => route.fulfill(json(me)));
    await page.route(NAME_URL, (route) => { me = { signedIn: false }; return route.fulfill(json({ error: "Sign in first." }, 401)); });
    await input.fill("Robin Hood");
    await account.getByRole("button", { name: "Save" }).click();
    await expect(account.getByRole("link", { name: "Sign in to take your points with you" })).toBeVisible();
    await expect(account.getByText("You've been signed out. Sign in again to change your name.")).toBeVisible();
    await expect(account.getByLabel("Display name")).toHaveCount(0);
    await shoot(page, account, "community-name-signed-out.png");
  });

  test("snapshot: community screen, signed in, display name saved beside a note", async ({ page }) => {
    await page.route(NAME_URL, (route) => route.fulfill(json({ ok: true, name: "Robin Hood", defaultName: "Sam Walker", custom: true })));
    const { account, input } = await openEditor(page, ME, { link: { status: 409, body: { error: "This device is already linked to another account." } } });
    await expect(account.getByText("This device is already linked to another account.")).toBeVisible();
    await input.fill("Robin Hood");
    await account.getByRole("button", { name: "Save" }).click();
    await expect(account).toContainText("Signed in as Robin Hood");
    await expect(account.getByText("This device is already linked to another account.")).toBeVisible();
    await expect(account.getByText("Display name saved.")).toBeVisible();
    await shoot(page, account, "community-name-saved-with-note.png");
  });

  test("snapshot: community screen, signed in, saving the display name", async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(NAME_URL, async (route) => {
      await held;
      return route.fulfill(json({ ok: true, name: "Robin Hood", defaultName: "Sam Walker", custom: true }));
    });
    const { account, input } = await openEditor(page, ME);
    await input.fill("Robin Hood");
    await account.getByRole("button", { name: "Save" }).click();
    await expect(account.getByRole("button", { name: "Saving…" })).toBeDisabled();
    await expect(account.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await shoot(page, account, "community-name-saving.png");
    release();
    await expect(account).toContainText("Signed in as Robin Hood");
  });

  test("snapshot: community screen, signed in, display name refused", async ({ page }) => {
    await page.route(NAME_URL, (route) => route.fulfill(json({ error: "Names can't contain @, so email addresses stay private." }, 400)));
    const { account, input } = await openEditor(page, ME);
    await input.fill("sam@example.com");
    await account.getByRole("button", { name: "Save" }).click();
    await expect(account.getByRole("alert")).toHaveText("Names can't contain @, so email addresses stay private.");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await shoot(page, account, "community-name-refused.png");
  });

  test("snapshot: community screen, signed in, display name not saved", async ({ page }) => {
    await page.route(NAME_URL, (route) => route.abort("failed"));
    const { account, input } = await openEditor(page, ME);
    await input.fill("Robin Hood");
    await account.getByRole("button", { name: "Save" }).click();
    await expect(account.getByRole("alert")).toHaveText("Couldn't save your name. Check your connection and try again.");
    await expect(account.getByRole("button", { name: "Save" })).toBeEnabled();
    await shoot(page, account, "community-name-not-saved.png");
  });

  test("snapshot: community screen, signed in, display name saved", async ({ page }) => {
    await page.route(NAME_URL, (route) => route.fulfill(json({ ok: true, name: "Robin Hood", defaultName: "Sam Walker", custom: true })));
    const { account, input } = await openEditor(page, ME);
    await input.fill("Robin Hood");
    await account.getByRole("button", { name: "Save" }).click();
    await expect(account).toContainText("Signed in as Robin Hood");
    await expect(account.locator("[data-account='note'] [role='status']")).toHaveText("Display name saved.");
    await shoot(page, account, "community-name-saved.png");
  });
});

// The account section while a remembered signed-in person is being checked (it holds the height their line will take),
// and a resting signed-in card with the provider's picture.
test.describe("Community account line snapshots", () => {
  const REMEMBERED = { signedIn: true, name: "Sam Walker", defaultName: "Sam Walker", custom: false, account: "acct-snapshot" };
  const PICTURE = "https://pictures.example.test/sam.png";
  const TINY_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

  test("snapshot: community screen, loading with a remembered signed-in account", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: REMEMBERED });
    await page.addInitScript((remembered) => {
      localStorage.setItem("ff-community-account-v1", JSON.stringify(remembered));
      // Who is signed in never answers (dropped, with no give-up signal of its own), so the account line stays
      // on its loading skeleton for as long as the shot takes. Everything else runs as in production.
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input && input.url;
        if (url && new URL(url, location.href).pathname === "/api/auth/me") return new Promise(() => {});
        return realFetch(input, init);
      };
    }, REMEMBERED);
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    await expect(account.locator("[data-account='line'].is-loading.is-expecting-account")).toBeVisible();
    await expect(account.locator(".community-skel-text")).toBeVisible();
    await expect(account).not.toContainText("Sam Walker");
    await settle(page);
    await expect(account).toHaveScreenshot("community-account-loading-remembered.png");
  });

  test("snapshot: community screen, signed in with a picture", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.route(PICTURE, (route) => route.fulfill({ status: 200, contentType: "image/png", body: TINY_PNG }));
    await mockCommunity(page, { me: { ...REMEMBERED, picture: PICTURE } });
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    await expect(account).toContainText("Signed in as Sam Walker");
    await expect(account.locator("img")).toBeVisible();
    await expect.poll(() => account.locator("img").evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    await settle(page);
    await expect(account).toHaveScreenshot("community-account-picture.png");
  });

  // A name is never cut off: with wide letters and a picture beside it the sentence takes several lines and the line
  // grows (the picture stays centred beside the block). It wraps at the phone width and at the desktop panel's.
  test("snapshot: community screen, signed in with a long name and a picture", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.route(PICTURE, (route) => route.fulfill({ status: 200, contentType: "image/png", body: TINY_PNG }));
    const name = "W".repeat(40);
    await mockCommunity(page, { me: { ...REMEMBERED, name, defaultName: name, picture: PICTURE } });
    await setup(page, "/community");
    const account = page.locator("#communityAccount");
    await expect(account).toContainText(`Signed in as ${name}`);
    await expect(account.locator("img")).toBeVisible();
    await expect.poll(() => account.locator("img").evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    // Precondition: the sentence really does wrap onto several lines, and none of it is hidden.
    const sentence = await account.locator(".community-account-sentence").evaluate((el) => ({ height: el.clientHeight, line: parseFloat(getComputedStyle(el).lineHeight), hidden: el.scrollHeight - el.clientHeight }));
    expect(sentence.height).toBeGreaterThan(sentence.line * 1.5);
    expect(sentence.hidden).toBeLessThanOrEqual(0);
    await settle(page);
    await expect(account).toHaveScreenshot("community-account-long-name-picture.png");
  });
});

// Every Nearby row clue state, shown as the clue's own row so the name, the clue and the row layout all show.
test.describe("Nearby row clue snapshots", () => {
  const treeKey = `tree:${FIXTURE_TREE.recordNumber}`;
  const mine = (status) => ({ id: "a", status, ts: Date.now() });

  async function standAt(page, lat, lon) {
    await page.evaluate(({ lat, lon }) => {
      state.userLocation = { latitude: lat, longitude: lon, accuracy: 5, isDefault: false };
      state.overviewFilters = [];
      selectOverview();
    }, { lat, lon });
  }

  async function openRow(page, { local = {}, entries = {}, place = false }) {
    await page.addInitScript((local) => {
      if (localStorage.getItem("seeded-clue")) return;
      localStorage.setItem("seeded-clue", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
    }, local);
    await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries })));
    await setup(page, "/nearby");
    if (place) {
      await standAt(page, PLACE.lat, PLACE.lon);
      return page.locator(`.nearest-item[data-overview-type="landmark"][data-overview-key="id:${PLACE.id}"]`);
    }
    const at = await page.evaluate((rn) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      return { lat: Number(tree.latitude), lon: Number(tree.longitude) };
    }, FIXTURE_TREE.recordNumber);
    await standAt(page, at.lat, at.lon);
    return page.locator(`.nearest-item[data-overview-type="tree"][data-overview-key="${FIXTURE_TREE.hashKey}"]`);
  }

  async function shoot(page, row, name, expected) {
    await expect(row).toBeVisible();
    if (expected) await expect(row.locator(".nearest-community-slot")).toContainText(expected);
    await waitForUiToSettle(page);
    await expect(row).toHaveScreenshot(name);
  }

  test("snapshot: Nearby clue, you verified a tree", async ({ page }) => {
    const row = await openRow(page, { local: { [treeKey]: mine("VERIFIED") } });
    await shoot(page, row, "nearby-clue-you-verified.png", "Verified by you");
  });

  test("snapshot: Nearby clue, you reported a problem", async ({ page }) => {
    const row = await openRow(page, { local: { [treeKey]: mine("NOT_HERE") } });
    await shoot(page, row, "nearby-clue-you-problem.png", "Problem reported by you");
  });

  test("snapshot: Nearby clue, others verified a tree", async ({ page }) => {
    const row = await openRow(page, { entries: { [treeKey]: { s: "verified", n: 3, t: 1 } } });
    await shoot(page, row, "nearby-clue-others-verified.png", "Verified by 3 people");
  });

  test("snapshot: Nearby clue, others reported a problem", async ({ page }) => {
    const row = await openRow(page, { entries: { [treeKey]: { s: "questioned", st: "NOT_HERE", n: 2, t: 1 } } });
    await shoot(page, row, "nearby-clue-others-problem.png", "Problem reported by 2 people");
  });

  test("snapshot: Nearby clue, you and others", async ({ page }) => {
    const row = await openRow(page, { local: { [treeKey]: mine("VERIFIED") }, entries: { [treeKey]: { s: "verified", n: 3, t: 1 } } });
    await shoot(page, row, "nearby-clue-you-and-others.png", "Verified by you");
  });

  test("snapshot: Nearby clue, you confirmed a place", async ({ page }) => {
    const row = await openRow(page, { local: { [`place:id:${PLACE.id}`]: mine("OPEN_CONFIRMED") }, place: true });
    await shoot(page, row, "nearby-clue-place-confirmed.png", "Verified by you");
  });

  test("snapshot: Nearby clue, no report", async ({ page }) => {
    const row = await openRow(page, {});
    await shoot(page, row, "nearby-clue-none.png");
  });
});

// The reward a Nearby row plays after a tree check, frozen part-way through so the picture does not depend on
// timing. Reached the way a walker reaches it: the tree's screen, then Verify or a problem report.
test.describe("Nearby row reward snapshots", () => {
  // The frame is a paused animation, so motion must be on (the project default is reduced motion).
  test.use({ reducedMotion: "no-preference" });
  const ROW = `.nearest-item[data-overview-type="tree"][data-overview-key="${FIXTURE_TREE.hashKey}"]`;

  async function rewardRow(page, { status, state: rowState, at }) {
    await page.route(REPORT_URL, (route) => route.fulfill(json({ ok: true })));
    await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.evaluate((rn) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      const latitude = Number(tree.latitude);
      const longitude = Number(tree.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.overviewFilters = [];
    }, FIXTURE_TREE.recordNumber);
    await page.locator("#inspectorBody .community-check").first().waitFor({ state: "attached" });
    const toggle = page.locator("#inspectorBody .community-quiet-toggle");
    if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    if (status !== "VERIFIED") await page.click(".community-or");
    await page.click(`[data-action='community-report'][data-status='${status}']`);
    const row = page.locator(ROW);
    await expect(row).toHaveClass(new RegExp(rowState));
    // Hold the sequence at a fixed moment: the animations are paused, so the class stays too.
    await row.evaluate((el, time) => el.getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = time; }), at);
    return row;
  }

  test("snapshot: Nearby row just verified", async ({ page }) => {
    const row = await rewardRow(page, { status: "VERIFIED", state: "is-just-verified", at: 700 });
    await expect(row).toHaveScreenshot("nearby-row-just-verified.png", { animations: "allow" });
  });

  test("snapshot: Nearby row just reported", async ({ page }) => {
    const row = await rewardRow(page, { status: "NOT_HERE", state: "is-just-reported", at: 360 });
    await expect(row).toHaveScreenshot("nearby-row-just-reported.png", { animations: "allow" });
  });
});

// The same reward and resting border for a place a walker confirmed from its page.
test.describe("Nearby place row snapshots", () => {
  test.use({ reducedMotion: "no-preference" });
  const PLACE_ROW = ".nearest-item[data-overview-type='landmark']";

  async function openPlacePage(page) {
    await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await setup(page);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await page.locator("#mapSearchResults .nearest-item").first().click();
    await expect(page.locator(".community-check-place")).toBeVisible();
    // Stand at the place so its row is in the Nearby list the check returns to.
    await page.evaluate(() => {
      const place = state.selected.item;
      const latitude = Number(place.latitude);
      const longitude = Number(place.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.overviewFilters = [];
    });
    const toggle = page.locator("#inspectorBody .community-quiet-toggle");
    if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  }

  test("snapshot: Nearby place row just confirmed", async ({ page }) => {
    await openPlacePage(page);
    await page.click("[data-action='community-place-choose'][data-status='OPEN_CONFIRMED']");
    const row = page.locator(`${PLACE_ROW}.is-just-verified`);
    await expect(row).toHaveCount(1);
    // Hold the sequence 700 ms in, with the border at full strength: the animations are paused, so the class stays too.
    await row.evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = 700; }));
    await expect(row).toHaveScreenshot("nearby-place-row-just-confirmed.png", { animations: "allow" });
  });

  test("snapshot: Nearby place row just reported", async ({ page }) => {
    await openPlacePage(page);
    await page.click(".community-check-place .community-or");
    await page.click("[data-action='community-place-choose'][data-status='CLOSED']");
    await page.fill(".community-note-input", "Shutters down since September");
    await page.click("[data-action='community-send-place']");
    const row = page.locator(`${PLACE_ROW}.is-just-reported`);
    await expect(row).toHaveCount(1);
    // The same fixed point as the tree's reported frame.
    await row.evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = 360; }));
    await expect(row).toHaveScreenshot("nearby-place-row-just-reported.png", { animations: "allow" });
  });
});
