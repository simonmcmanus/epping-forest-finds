// @ts-check
// The beta testers' leaderboard on the Community screen: who sees it, its states and their snapshots.
// The server's gate and name rules are covered by test/community-beta-leaderboard.test.js.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const FROZEN_NOW = new Date("2026-06-15T10:00:00Z");
const SIGNED_IN = { signedIn: true, name: "Sam", account: "acct-sam" };
const BOARD_URL = "**/api/community/leaderboard";
const SCORE = { points: 7, reports: 4, verified: 4, confirmed: 1, validated: 0, fixed: 0, generatedAt: 1 };

const NAMES = ["Priya", "Walker 3fa91c0d", "Tom", "Sam"];
const row = (rank, name, coins, rankName, you = false) => ({ rank, name, coins, rankName, you });
const ROWS = [row(1, NAMES[0], 64, "Woodward"), row(2, NAMES[1], 31, "Sapling"), row(3, NAMES[2], 12, "Sapling"), row(4, NAMES[3], 7, "Seedling", true)];
const board = (rows, total = rows.length) => ({ generatedAt: 1, total, rows });

// `answer` is called for each leaderboard request with its number (from 1).
async function open(page, { me = SIGNED_IN, answer = () => json(board(ROWS)), path = "/community" } = {}) {
  const asked = { count: 0 };
  await page.clock.setFixedTime(FROZEN_NOW);
  await page.route("**/api/community/overlay", (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
  await page.route("**/api/auth/me", (route) => route.fulfill(json(me)));
  await page.route("**/api/auth/link", (route) => route.fulfill(json({ ok: true })));
  await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(new URL(route.request().url()).searchParams.get("list") ? json({ generatedAt: 1, reports: [] }) : json(SCORE)));
  await page.route(BOARD_URL, async (route) => {
    asked.count += 1;
    const response = await answer(asked.count);
    if (response) await route.fulfill(response);
  });
  await setup(page, path);
  return asked;
}

const section = (page) => page.locator("#communityLeaderboard");
// A request held for a shot must not run out of its 8 s bound before the shot is taken.
const neverTimeOut = (page) => page.addInitScript(() => { AbortSignal.timeout = () => new AbortController().signal; });

async function shot(page, name) {
  await section(page).scrollIntoViewIfNeeded();
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(section(page)).toHaveScreenshot(name);
}

test.describe("Testers' leaderboard", () => {
  test("snapshot: leaderboard, populated, with your own row marked in words", async ({ page }) => {
    await open(page);
    const rows = section(page).getByRole("listitem");
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0)).toContainText("Priya");
    await expect(rows.nth(0)).toContainText("64 coins");
    await expect(rows.nth(3)).toContainText("You");
    await expect(rows.nth(3)).toContainText("Seedling");
    // The visible number is hidden from screen readers, which are given it in words.
    await expect(rows.nth(0)).toMatchAriaSnapshot(`- listitem: /Rank 1 Priya/`);
    await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
    await shot(page, "leaderboard-populated.png");
  });

  test("snapshot: leaderboard, populated, dark", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await open(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(section(page).getByRole("listitem")).toHaveCount(4);
    await shot(page, "leaderboard-populated-dark.png");
  });

  test("snapshot: leaderboard, your row below the top twenty", async ({ page }) => {
    const top = Array.from({ length: 20 }, (_, i) => row(i + 1, `Walker ${String(i).padStart(8, "0")}`, 80 - i, "Sapling"));
    await open(page, { answer: () => json(board([...top, row(27, "Sam", 2, "Seedling", true)], 31)) });
    const rows = section(page).getByRole("listitem");
    await expect(rows).toHaveCount(21);
    await expect(rows.last()).toMatchAriaSnapshot(`- listitem: /Rank 27 Sam/`);
    await expect(rows.last()).toContainText("You");
    await rows.last().scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await expect(rows.last()).toHaveScreenshot("leaderboard-own-row-below-top.png");
  });

  test("snapshot: leaderboard, you are not on the board yet", async ({ page }) => {
    await open(page, { answer: () => json(board(ROWS.slice(0, 3))) });
    await expect(section(page)).toContainText("You're not on the board yet. New coins appear within about an hour.");
    await shot(page, "leaderboard-not-on-board.png");
  });

  test("snapshot: leaderboard, empty", async ({ page }) => {
    await open(page, { answer: () => json(board([])) });
    await expect(section(page)).toContainText("No one is on the board yet");
    await shot(page, "leaderboard-empty.png");
  });

  test("snapshot: leaderboard, loading", async ({ page }) => {
    await neverTimeOut(page);
    await open(page, { answer: () => null });
    await expect(section(page)).toHaveAttribute("aria-busy", "true");
    await section(page).scrollIntoViewIfNeeded();
    await expect(section(page)).toHaveScreenshot("leaderboard-loading.png");
  });

  test("snapshot: leaderboard, could not load, and Try again loads it", async ({ page }) => {
    await open(page, { answer: (n) => (n === 1 ? json({ error: "x" }, 503) : json(board(ROWS))) });
    await expect(section(page)).toContainText("Couldn't load the leaderboard just now.");
    await shot(page, "leaderboard-error.png");
    await section(page).getByRole("button", { name: "Try again" }).click();
    await expect(section(page).getByRole("listitem")).toHaveCount(4);
    await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeFocused();
  });

  test("snapshot: leaderboard, offline", async ({ page, context }) => {
    const asked = await open(page, { path: "/nearby" });
    // Nearby's map can be ready while the independent sign-in check is still pending.
    // This is a previously signed-in browser without a loaded board, not a new anonymous one.
    await page.waitForFunction(() => communityIdentityConfirmed && communityIdentitySettled
      && communityReadAccount()?.signedIn && communityReadAccount()?.account === "acct-sam");
    expect(asked.count).toBe(0);
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.click("#reportToggle");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam");
    await expect(section(page)).toBeVisible();
    await expect(section(page)).toContainText("The leaderboard shows when you're back online");
    await expect(section(page).getByRole("listitem")).toHaveCount(0);
    expect(asked.count).toBe(0);
    await shot(page, "leaderboard-offline.png");
    await context.setOffline(false);
    await expect(section(page).getByRole("listitem")).toHaveCount(4);
  });

  test("snapshot: leaderboard, offline with the last list still shown", async ({ page, context }) => {
    await open(page);
    await expect(section(page).getByRole("listitem")).toHaveCount(4);
    await page.click("#settingsToggle");
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.click("#reportToggle");
    await expect(section(page)).toContainText("You're offline. This is the last list loaded.");
    await expect(section(page).getByRole("listitem")).toHaveCount(4);
    await shot(page, "leaderboard-offline-kept.png");
  });

  test("snapshot: leaderboard, could not update, keeping the list, and Try again updates it", async ({ page }) => {
    const later = [row(1, "Robin", 70, "Woodward"), ...ROWS.slice(1)];
    await open(page, { answer: (n) => (n === 1 ? json(board(ROWS)) : n === 2 ? json({ error: "x" }, 503) : json(board(later))) });
    await expect(section(page).getByRole("listitem")).toHaveCount(4);
    await page.click("#settingsToggle");
    await page.click("#reportToggle");
    await expect(section(page)).toContainText("Couldn't update the leaderboard just now.");
    await expect(section(page).getByRole("listitem")).toHaveCount(4);
    await shot(page, "leaderboard-update-failed.png");
    await section(page).getByRole("button", { name: "Try again" }).click();
    await expect(section(page).getByRole("listitem").first()).toContainText("Robin");
  });

  test("a refused board asks again who is signed in", async ({ page }) => {
    let refused = false;
    await open(page, { path: "/nearby", answer: () => { refused = true; return json({ error: "no" }, 401); } });
    await page.route("**/api/auth/me", (route) => route.fulfill(json(refused ? { signedIn: false } : SIGNED_IN)));
    await page.click("#reportToggle");
    await expect(page.locator("#communityAccount")).toContainText("Sign in");
    await expect(section(page)).toBeHidden();
  });

  test("signed out, the board is neither asked for nor shown", async ({ page }) => {
    const asked = await open(page, { me: { signedIn: false } });
    await expect(page.locator("#communityAccount")).toContainText("Sign in");
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    await expect(section(page)).toBeHidden();
    expect(asked.count).toBe(0);
  });

  test("without the beta there is no board and nothing asks for one", async ({ page }) => {
    await page.route("**/api/features", (route) => route.fulfill(json({ community: false })));
    const asked = await open(page);
    await expect(page).toHaveURL(/\/feedback/);
    await expect(section(page)).toHaveCount(0);
    expect(asked.count).toBe(0);
  });

  test("a board the server refuses is not shown", async ({ page }) => {
    const asked = await open(page, { answer: () => json({ error: "no" }, 403) });
    await expect.poll(() => asked.count).toBe(1);
    await expect(section(page)).toBeHidden();
  });

  test("signing out in another tab removes the list", async ({ page }) => {
    await open(page);
    await expect(section(page).getByRole("listitem")).toHaveCount(4);
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "ff-community-account-v1" })));
    await expect(section(page)).toBeHidden();
    await expect(section(page).getByRole("listitem")).toHaveCount(0);
  });
});

// The colour other errors in Settings use, as the browser computes it.
const errorColour = (page) => page.evaluate(() => {
  const probe = document.body.appendChild(document.createElement("p"));
  probe.style.color = "var(--status-error)";
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
});

const NAME_URL = "**/api/community/name";
const DEFAULT_NAME = "Walker 3fa91c0d";
const named = (name) => ({ name, shown: name || DEFAULT_NAME, fallback: DEFAULT_NAME });
const nameSection = (page) => page.locator("#settingsBoardName");
const nameField = (page) => nameSection(page).getByRole("textbox", { name: "Your name" });
const saveName = (page) => nameSection(page).getByRole("button", { name: "Save name" });

// `answer(method, body, n)` answers each name request; a null answer leaves it hanging.
async function openName(page, { answer = (method, body) => json(named(method === "POST" ? body.name.trim() : "Priya")), me = SIGNED_IN, path = "/settings" } = {}) {
  const sent = [];
  await page.route(NAME_URL, async (route) => {
    const request = route.request();
    const body = request.method() === "POST" ? request.postDataJSON() : null;
    sent.push({ method: request.method(), body });
    const response = await answer(request.method(), body, sent.length);
    if (response) await route.fulfill(response);
  });
  await open(page, { me, path });
  return sent;
}

async function nameShot(page, name) {
  await nameSection(page).scrollIntoViewIfNeeded();
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(nameSection(page)).toHaveScreenshot(name);
}

test.describe("Choosing your leaderboard name in Settings", () => {
  test("snapshot: settings leaderboard name, with the name testers see", async ({ page }) => {
    await openName(page);
    await expect(nameSection(page)).toContainText("Other testers see you as Priya");
    await expect(page.locator("h3.settings-section-title").filter({ visible: true }).nth(1)).toHaveText("Leaderboard name");
    await expect(nameField(page)).toHaveValue("Priya");
    await expect(nameField(page)).toHaveAttribute("placeholder", DEFAULT_NAME);
    await nameShot(page, "settings-name.png");
  });

  test("snapshot: settings leaderboard name, none chosen, dark", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await openName(page, { answer: () => json(named("")) });
    await expect(nameSection(page)).toContainText(`Other testers see you as ${DEFAULT_NAME}`);
    await expect(nameField(page)).toHaveValue("");
    await nameShot(page, "settings-name-dark.png");
  });

  test("snapshot: settings leaderboard name, saved, and the leaderboard shows it without a reload", async ({ page }) => {
    let boardName = "Sam";
    const sent = [];
    await page.route(NAME_URL, async (route) => {
      const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
      if (body) sent.push(body);
      await route.fulfill(json(named(body ? body.name : "")));
    });
    let boardAsked = 0;
    // The second board request never answers: the new name must already be on screen.
    await open(page, { answer: () => (++boardAsked === 1 ? json(board([row(1, boardName, 7, "Seedling", true)])) : null) });
    await expect(section(page).getByRole("listitem")).toHaveCount(1);
    await section(page).getByRole("button", { name: "Change your name" }).click();
    await expect(page.getByRole("heading", { name: "Leaderboard name" })).toBeFocused();
    await expect(page.getByRole("heading", { name: "Leaderboard name" })).toBeInViewport();
    await nameField(page).fill("Robin");
    await saveName(page).click();
    await expect(nameSection(page).getByRole("status")).toHaveText("Saved. Testers now see you as Robin.");
    await expect(nameSection(page)).toContainText("Other testers see you as Robin");
    expect(sent).toEqual([{ name: "Robin" }]);
    await expect(nameSection(page).getByRole("status")).not.toHaveCSS("color", await errorColour(page));
    await nameShot(page, "settings-name-saved.png");
    await page.click("#reportToggle");
    await expect(section(page).getByRole("listitem")).toContainText("Robin");
  });

  test("snapshot: settings leaderboard name, too many changes", async ({ page }) => {
    const reason = "Too many name changes. Try again in an hour.";
    await openName(page, { answer: (method) => (method === "POST" ? json({ error: reason }, 429) : json(named("Priya"))) });
    await nameField(page).fill("Robin");
    await saveName(page).click();
    await expect(nameSection(page).getByRole("status")).toHaveText(reason);
    await expect(nameSection(page).getByRole("status")).toHaveCSS("color", await errorColour(page));
    await expect(nameField(page)).toHaveValue("Robin");
    await expect(nameField(page)).not.toHaveAttribute("aria-invalid", "true");
    await nameShot(page, "settings-name-rate-limited.png");
  });

  test("a failed sign-in check keeps the name typed and not saved", async ({ page }) => {
    await openName(page);
    await nameField(page).fill("Robin");
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ error: "x" }, 503)));
    await page.click("#reportToggle");
    await expect(page.getByText("Couldn't check your sign-in just now.").first()).toBeVisible();
    await page.route("**/api/auth/me", (route) => route.fulfill(json(SIGNED_IN)));
    await page.click("#settingsToggle");
    await expect(nameField(page)).toHaveValue("Robin");
  });

  test("leaving before the name loads does not move focus the next time Settings is opened", async ({ page }) => {
    await neverTimeOut(page);
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await openName(page, { path: "/community", answer: async () => { await held; return json(named("Priya")); } });
    await section(page).getByRole("button", { name: "Change your name" }).click();
    await expect(nameSection(page)).toContainText("Loading your name");
    await page.click("#reportToggle");
    await expect(section(page)).toBeVisible();
    await page.click("#settingsToggle");
    release();
    await expect(nameField(page)).toHaveValue("Priya");
    await waitForUiToSettle(page);
    await expect(page.getByRole("heading", { name: "Leaderboard name" })).not.toBeFocused();
  });

  test("clearing the field goes back to the usual name", async ({ page }) => {
    const sent = await openName(page);
    await nameField(page).fill("");
    await saveName(page).click();
    await expect(nameSection(page).getByRole("status")).toHaveText(`Saved. Testers now see you as ${DEFAULT_NAME}.`);
    await expect(nameField(page)).toHaveValue("");
    expect(sent.at(-1)).toEqual({ method: "POST", body: { name: "" } });
  });

  test("snapshot: settings leaderboard name, refused as not a plain name", async ({ page }) => {
    const reason = "Use up to 30 letters, with spaces, apostrophes, hyphens or full stops. Email and web addresses can't be used.";
    await openName(page, { answer: (method) => (method === "POST" ? json({ error: reason, field: "name" }, 400) : json(named("Priya"))) });
    await nameField(page).fill("priya@example.test");
    await saveName(page).click();
    await expect(nameSection(page).getByRole("status")).toHaveText(reason);
    await expect(nameSection(page).getByRole("status")).toHaveCSS("color", await errorColour(page));
    await expect(nameField(page)).toHaveValue("priya@example.test");
    await expect(nameField(page)).toHaveAttribute("aria-invalid", "true");
    await expect(nameSection(page)).toContainText("Other testers see you as Priya");
    await nameShot(page, "settings-name-invalid.png");
    await nameField(page).fill("Priya S");
    await expect(nameField(page)).not.toHaveAttribute("aria-invalid", "true");
  });

  test("snapshot: settings leaderboard name, not saved, keeps what was typed", async ({ page }) => {
    await openName(page, { answer: (method) => (method === "POST" ? json({ error: "x" }, 503) : json(named("Priya"))) });
    await nameField(page).fill("Robin");
    await saveName(page).click();
    await expect(nameSection(page).getByRole("status")).toHaveText("Couldn't save your name just now. Try again.");
    await expect(nameSection(page).getByRole("status")).toHaveCSS("color", await errorColour(page));
    await expect(nameField(page)).toHaveValue("Robin");
    await nameShot(page, "settings-name-save-failed.png");
    // Leaving Settings and coming back keeps the unsaved name.
    await page.click("#reportToggle");
    await page.click("#settingsToggle");
    await expect(nameField(page)).toHaveValue("Robin");
  });

  test("snapshot: settings leaderboard name, offline on save", async ({ page, context }) => {
    const sent = await openName(page);
    await expect(nameField(page)).toHaveValue("Priya");
    await context.setOffline(true);
    await nameField(page).fill("Robin");
    await saveName(page).click();
    await expect(nameSection(page).getByRole("status")).toHaveText("You're offline. Your name has not been saved. Try again when you're online.");
    await expect(nameSection(page).getByRole("status")).toHaveCSS("color", await errorColour(page));
    await expect(nameField(page)).toHaveValue("Robin");
    expect(sent.filter((s) => s.method === "POST")).toHaveLength(0);
    await nameShot(page, "settings-name-offline-save.png");
  });

  test("snapshot: settings leaderboard name, offline before it was loaded", async ({ page, context }) => {
    const sent = await openName(page, { path: "/nearby" });
    // This is a signed-in tester whose name has never been requested, not a device that went offline
    // before learning who was signed in. Wait for the real mocked sign-in to finish before disconnecting.
    await page.waitForFunction((account) => communityIdentitySettled && communityIdentityConfirmed &&
      communityLeaderboardAccount() === account, SIGNED_IN.account);
    expect(sent).toHaveLength(0);
    await context.setOffline(true);
    await page.click("#settingsToggle");
    await expect(nameSection(page)).toContainText("You're offline. Your leaderboard name shows when you're back online.");
    await expect(nameField(page)).toBeHidden();
    expect(sent).toHaveLength(0);
    await nameShot(page, "settings-name-offline.png");
    await context.setOffline(false);
    await expect(nameField(page)).toHaveValue("Priya");
  });

  test("snapshot: settings leaderboard name, loading", async ({ page }) => {
    await neverTimeOut(page);
    await openName(page, { answer: () => null });
    await expect(nameSection(page)).toContainText("Loading your name");
    await nameShot(page, "settings-name-loading.png");
  });

  test("snapshot: settings leaderboard name, saving", async ({ page }) => {
    await neverTimeOut(page);
    await openName(page, { answer: (method) => (method === "POST" ? null : json(named("Priya"))) });
    await nameField(page).fill("Robin");
    await saveName(page).click();
    await expect(nameSection(page).getByRole("button", { name: "Saving…" })).toHaveAttribute("aria-disabled", "true");
    await nameShot(page, "settings-name-saving.png");
  });

  test("snapshot: settings leaderboard name, could not load, and Try again loads it", async ({ page }) => {
    await openName(page, { answer: (method, body, n) => (n === 1 ? json({ error: "x" }, 503) : json(named("Priya"))) });
    await expect(nameSection(page)).toContainText("Couldn't load your name just now.");
    await expect(nameField(page)).toBeHidden();
    await nameShot(page, "settings-name-load-failed.png");
    await nameSection(page).getByRole("button", { name: "Try again" }).click();
    await expect(nameField(page)).toHaveValue("Priya");
    await expect(page.getByRole("heading", { name: "Leaderboard name" })).toBeFocused();
  });

  test("signed out, there is no name setting and nothing asks for one", async ({ page }) => {
    const sent = await openName(page, { me: { signedIn: false } });
    await expect(page.locator("#settingsSignIn")).toBeVisible();
    await expect(nameSection(page)).toBeHidden();
    expect(sent).toHaveLength(0);
  });

  test("without the beta there is no name setting", async ({ page }) => {
    await page.route("**/api/features", (route) => route.fulfill(json({ community: false })));
    const sent = await openName(page);
    await expect(page.locator("#settingsSignOut")).toBeVisible();
    await expect(nameSection(page)).toBeHidden();
    expect(sent).toHaveLength(0);
  });

  test("an account the server refuses is shown no name setting", async ({ page }) => {
    const sent = await openName(page, { answer: () => json({ error: "no" }, 403) });
    await expect.poll(() => sent.length).toBeGreaterThan(0);
    await expect(nameSection(page)).toBeHidden();
  });

  test("a refused name request shows the sign-in the account check finds", async ({ page }) => {
    let refused = false;
    await openName(page, { path: "/nearby", answer: () => { refused = true; return json({ error: "no" }, 401); } });
    await page.route("**/api/auth/me", (route) => route.fulfill(json(refused ? { signedIn: false } : SIGNED_IN)));
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsSignIn")).toBeVisible();
    await expect(nameSection(page)).toBeHidden();
  });

  test("a name refused while a sign-in check is still on its way ends signed out", async ({ page }) => {
    const sent = await openName(page, { path: "/nearby", answer: () => json({ error: "no" }, 401) });
    let refused = false;
    let answerEarlier;
    const held = new Promise((resolve) => { answerEarlier = resolve; });
    // The check sent on opening Settings was asked while still signed in, and is answered only after the refusal.
    await page.route("**/api/auth/me", async (route) => {
      if (refused) return route.fulfill(json({ signedIn: false }));
      await held;
      await route.fulfill(json(SIGNED_IN));
    });
    await page.click("#settingsToggle");
    await expect.poll(() => sent.length).toBeGreaterThan(0);
    await expect(nameSection(page)).toBeHidden();
    refused = true;
    answerEarlier();
    await expect(page.locator("#settingsSignIn")).toBeVisible();
    await expect(nameSection(page)).toBeHidden();
  });

  test("signing out in another tab removes the name", async ({ page }) => {
    await openName(page);
    await expect(nameField(page)).toHaveValue("Priya");
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "ff-community-account-v1" })));
    await expect(nameSection(page)).toBeHidden();
    await expect(nameSection(page).locator("input")).toHaveValue("");
    await expect(nameSection(page)).not.toContainText("Priya");
  });
});

test("deleting your account in Settings takes the name setting away, under Your account until then", async ({ page }) => {
  let gone = false;
  await page.route("**/api/auth/delete-account", (route) => { gone = true; return route.fulfill(json({ deleted: true, accounts: [SIGNED_IN.account] })); });
  await openName(page);
  await expect(nameField(page)).toHaveValue("Priya");
  const remove = page.locator("#settingsAccount").getByRole("button", { name: "Delete account" });
  const [removeBox, nameBox] = [await remove.boundingBox(), await nameSection(page).boundingBox()];
  expect(removeBox.y + removeBox.height).toBeLessThanOrEqual(nameBox.y);
  await page.route("**/api/auth/me", (route) => route.fulfill(json(gone ? { signedIn: false } : SIGNED_IN)));
  await remove.click();
  await page.getByRole("button", { name: "Yes, delete it" }).click();
  await expect(page.locator("#settingsDeleteNote")).toHaveText("Your account has been deleted and you have been signed out.");
  await expect(nameSection(page)).toBeHidden();
  await page.click("#reportToggle");
  await expect(section(page)).toHaveCount(0);
});

test("Change your name still arrives at the name setting after the screen has slid in", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openName(page, { path: "/community" });
  await section(page).getByRole("button", { name: "Change your name" }).click();
  await expect(nameField(page)).toHaveValue("Priya");
  await waitForUiToSettle(page);
  await page.evaluate(() => Promise.all(document.querySelector(".inspector-screen").getAnimations().map((a) => a.finished)));
  await expect(page.getByRole("heading", { name: "Leaderboard name" })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Leaderboard name" })).toBeFocused();
});
