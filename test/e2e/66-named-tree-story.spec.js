// @ts-check
// A veteran tree with a known name and story (Bedford's Oak, register record 23941) tells that story in its
// details panel, with a link back to where it comes from. The story file is a separate, optional download:
// when it cannot be fetched the tree still opens, just without the story.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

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
    await expect(section.locator(`a[href="${SOURCE_URL}"]`)).toBeVisible();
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
    await page.route("**/data/named-trees.json", () => { /* never answered */ });
    await setup(page, `/nearby#tree=${BEDFORDS_OAK_HASH}`);
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible({ timeout: 10_000 });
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

  test("snapshot: tree details, named tree story", async ({ page }) => {
    await setup(page, `/nearby#tree=${BEDFORDS_OAK_HASH}`);
    await expect(page.locator("#inspectorBody .named-tree")).toBeVisible();
    await page.locator("#inspectorBody .named-tree").scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-named-tree-story.png", { fullPage: false });
  });
});
