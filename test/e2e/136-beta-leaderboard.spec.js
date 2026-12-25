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
    await expect(rows.last()).toContainText("27");
    await expect(rows.last()).toContainText("You");
    await rows.last().scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await expect(rows.last()).toHaveScreenshot("leaderboard-own-row-below-top.png");
  });

  test("snapshot: leaderboard, you are not on the board yet", async ({ page }) => {
    await open(page, { answer: () => json(board(ROWS.slice(0, 3))) });
    await expect(section(page)).toContainText("You're not on the board yet");
    await shot(page, "leaderboard-not-on-board.png");
  });

  test("snapshot: leaderboard, empty", async ({ page }) => {
    await open(page, { answer: () => json(board([])) });
    await expect(section(page)).toContainText("No one is on the board yet");
    await shot(page, "leaderboard-empty.png");
  });

  test("snapshot: leaderboard, loading", async ({ page }) => {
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
    await context.setOffline(true);
    await page.click("#reportToggle");
    await expect(section(page)).toContainText("The leaderboard shows when you're back online");
    expect(asked.count).toBe(0);
    await shot(page, "leaderboard-offline.png");
    await context.setOffline(false);
    await expect(section(page).getByRole("listitem")).toHaveCount(4);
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
