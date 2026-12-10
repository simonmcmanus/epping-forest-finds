// @ts-check
// The "How to identify" card on a tree's detail screen: it teaches the walker to recognise the species they are
// standing at, sits before the community check, and is absent when the register's species cannot be resolved.
// Real register trees are used (record numbers, as in FIXTURE_TREE): a beech, a hornbeam recorded under the wrong
// common name, an oak, and a tree whose species is only recorded as "Other".
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const BEECH = "r20647"; // Common Beech / Fagus sylvatica, Veteran Pollard
const MISLABELLED_HORNBEAM = "r19420"; // common name "Common Beech", Latin name Carpinus betulus
const NO_SPECIES = "r4592"; // species recorded as "Other"

async function openTree(page, hashKey) {
  // The overlay never lands, so the community block is the same on every run.
  await page.route("**/api/community/overlay", (route) => route.abort("failed"));
  await setup(page, `/nearby#tree=${hashKey}`);
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
}

test.describe("How to identify card", () => {
  test("a beech shows its name, a cue and an outbound Woodland Trust link", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide).toBeVisible();
    await expect(guide.getByRole("heading", { name: "How to identify" })).toBeVisible();
    await expect(guide).toContainText("Common Beech");
    await expect(guide).toContainText("Fagus sylvatica");
    await expect(guide).toContainText("elephant-skin");
    // This tree is a pollard, so the form is explained in the same card.
    await expect(guide).toContainText("cut back to head height");
    const link = guide.getByRole("link", { name: /Woodland Trust: Beech/ });
    await expect(link).toHaveAttribute("href", /^https:\/\/www\.woodlandtrust\.org\.uk\//);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    await expect(link).toHaveAccessibleName(/opens in a new tab/);
    const box = await link.boundingBox();
    expect(box?.height ?? 0, "a thumb-sized touch target").toBeGreaterThanOrEqual(48);
    await expect(guide.getByRole("link", { name: /Epping Forest, City of London/ })).toBeVisible();
  });

  test("an English oak shows the stalked-acorn cue", async ({ page }) => {
    await openTree(page, FIXTURE_TREE.hashKey);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide).toContainText("English Oak");
    await expect(guide).toContainText("Acorns hang on long stalks");
    await expect(guide).toContainText("pedunculate oak");
    await expect(guide).not.toContainText("robur, the Latin");
  });

  test("the card comes after the tree facts and before the community check", async ({ page }) => {
    await openTree(page, BEECH);
    const order = await page.evaluate(() => {
      const article = document.querySelector("#inspectorBody .tree-detail");
      const index = (selector) => {
        const el = article.querySelector(selector);
        return el ? [...article.querySelectorAll("*")].indexOf(el) : -1;
      };
      return { facts: index(".tree-facts"), guide: index(".tree-guide"), community: index('[data-community-slot="usual"]') };
    });
    expect(order.facts).toBeGreaterThanOrEqual(0);
    expect(order.guide).toBeGreaterThan(order.facts);
    expect(order.community).toBeGreaterThanOrEqual(0);
    expect(order.guide).toBeLessThan(order.community);
  });

  test("a tree whose common name disagrees with its Latin name is taught as the Latin species, with no contradiction", async ({ page }) => {
    await openTree(page, MISLABELLED_HORNBEAM);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide).toContainText("Hornbeam");
    await expect(guide).toContainText("Carpinus betulus");
    await expect(guide).not.toContainText("Common Beech");
    await expect(guide).not.toContainText("Fagus");
    await expect(guide).toContainText("several stems", { ignoreCase: true });
  });

  test("a tree with no recorded species shows no card at all", async ({ page }) => {
    await openTree(page, NO_SPECIES);
    await expect(page.locator(".tree-detail .tree-facts")).toBeVisible();
    await expect(page.locator(".tree-guide")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toContainText("How to identify");
  });

  test("snapshot: tree detail, species not recognised (no how to identify card)", async ({ page }) => {
    await openTree(page, NO_SPECIES);
    await expect(page.locator(".tree-detail .tree-facts")).toBeVisible();
    await expect(page.locator(".tree-guide")).toHaveCount(0);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-no-how-to-identify.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide).toBeVisible();
    await guide.scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify.png", { fullPage: false });
  });
});
