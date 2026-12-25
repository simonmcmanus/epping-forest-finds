// @ts-check
// A veteran tree with a known name and story (Bedford's Oak, register record 23941) tells that story in its
// details panel, with a link back to where it comes from. The story file is a separate, optional download:
// when it cannot be fetched the tree still opens, just without the story.
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const BEDFORDS_OAK_HASH = "r23941";
const SOURCE_URL = "https://efht.org.uk/discover-epping-forest/about-the-forest/into-the-trees-dominant-species-and-notable-specimens/";

test.describe("Named tree story", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
  });

  test("opening Bedford's Oak shows its story and a link to the Heritage Trust page", async ({ page }) => {
    await setup(page, `/nearby#tree=${BEDFORDS_OAK_HASH}`);
    const section = page.locator("#inspectorBody .named-tree");
    await expect(page.locator("#inspectorBody .detail-section-heading", { hasText: "Named tree & folklore" })).toBeVisible();
    await expect(section).toContainText("Bedford's Oak");
    await expect(section).toContainText("Grimston's Oak");
    await expect(section).toContainText("Cuckoo Oak");
    await expect(section).not.toContainText("Distance to source");
    // the Heritage Trust link is a row of the Sources block at the foot of the panel, after the story
    await expect(page.locator("#inspectorBody .tree-detail .sources-block").locator(`a[href="${SOURCE_URL}"]`)).toBeVisible();
  });

  test("a tree inside a town links to that town's page, and a tree outside every town has no link", async ({ page }) => {
    await setup(page, "/nearby#tree=r18753");
    await expect(page.locator("#inspectorBody .tree-detail").getByRole("heading", { name: "Located in" })).toBeVisible();
    const link = page.locator("#inspectorBody .tree-detail").getByRole("link", { name: /Loughton/ });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/places/loughton/");
    await link.click();
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody article.tree-detail")).toHaveCount(0); // the town page's royal card also wears .tree-detail, so the tree itself is the article
    // A tree outside every town: an oak east of Epping, about 500 m beyond the town's border. The town borders are
    // waited for first, so the missing section cannot just be a file that has not landed yet.
    await setup(page, "/nearby#tree=r15722");
    await page.waitForFunction(() => Boolean(loadedTowns()));
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Located in" })).toHaveCount(0);
  });

  test("a tree with no story has no named tree section", async ({ page }) => {
    await setup(page, "/nearby#tree=r17338");
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator("#inspectorBody .named-tree")).toHaveCount(0);
  });

  test("Bedford's Oak still opens, without a story, when the story file cannot be fetched", async ({ page }) => {
    await page.route("**/data/named-trees.json", (route) => route.abort("failed"));
    await setup(page, `/nearby#tree=${BEDFORDS_OAK_HASH}`);
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator("#inspectorBody .named-tree")).toHaveCount(0);
  });

  test("Bedford's Oak opens without a story when the story file stalls, without holding the trees back", async ({ page }) => {
    // Playwright raises no `requestfailed` for an aborted request whose route was never answered, so the page's own
    // fetch is watched instead: the moment its signal aborts is the moment the app abandons the story file.
    await page.exposeFunction("recordStoryGiveUp", (ms) => { gaveUpAfter = ms; });
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        if (String(url).endsWith("data/named-trees.json") && init && init.signal) {
          const startedAt = Date.now();
          init.signal.addEventListener("abort", () => window.recordStoryGiveUp(Date.now() - startedAt));
        }
        return realFetch(input, init);
      };
    });
    let gaveUpAfter = 0;
    await page.route("**/data/named-trees.json", () => { /* never answered */ });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto(`/nearby#tree=${BEDFORDS_OAK_HASH}`);
    await page.waitForFunction(() => typeof state !== "undefined" && state.selected?.type === "tree", null, { timeout: 30_000 });
    // The app stops waiting for the story file after 2.5 s. Timed from the request to the moment the app abandons
    // it, so a slow machine's boot does not matter; the old 8 s wait would fail here.
    await expect.poll(() => gaveUpAfter, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(gaveUpAfter).toBeGreaterThanOrEqual(2000);
    expect(gaveUpAfter).toBeLessThan(5000);
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator("#inspectorBody .named-tree")).toHaveCount(0);
  });

  for (const status of [404, 500]) {
    test(`Bedford's Oak opens without a story when the story file answers ${status}`, async ({ page }) => {
      await page.route("**/data/named-trees.json", (route) => route.fulfill({ status, body: "nope" }));
      await setup(page, `/nearby#tree=${BEDFORDS_OAK_HASH}`);
      await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
      await expect(page.locator("#inspectorBody .named-tree")).toHaveCount(0);
    });
  }

  test("snapshot: tree details, located in town", async ({ page }) => {
    await setup(page, "/nearby#tree=r18753");
    await expect(page.locator("#inspectorBody .tree-detail").getByRole("heading", { name: "Located in" })).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-located-in-town.png", { fullPage: false });
  });

  test("snapshot: tree details, named tree story", async ({ page }) => {
    await setup(page, `/nearby#tree=${BEDFORDS_OAK_HASH}`);
    await expect(page.locator("#inspectorBody .named-tree")).toBeVisible();
    await page.locator("#inspectorBody .named-tree").scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-named-tree-story.png", { fullPage: false });
  });
});
