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

async function expandGuide(guide) {
  await guide.locator("> summary").click();
  await expect(guide).toHaveJSProperty("open", true);
}

test.describe("How to identify card", () => {
  test("a beech is collapsed by default: a short summary with the species and hook, cues hidden", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const summary = guide.locator("> summary");
    await expect(guide).toBeVisible();
    await expect(guide).toHaveJSProperty("open", false);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("How to identify");
    await expect(summary).toContainText("Common Beech");
    await expect(summary).toContainText("elephant");
    await expect(summary).toHaveAccessibleName(/How to identify\s*Common Beech/);
    await expect(guide.getByText("elephant-skin")).toBeHidden();
    await expect(guide.getByRole("link")).toHaveCount(0);
    const box = await guide.boundingBox();
    expect(box?.height ?? 999, "the closed card takes little vertical space").toBeLessThan(90);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
  });

  test("tapping the summary reveals the cues, form note and outbound links", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await expect(guide).toContainText("Fagus sylvatica");
    await expect(guide).toContainText("elephant-skin");
    // This tree is a pollard, so the form is explained in the same card.
    await expect(guide).toContainText("cut back to head height");
    const link = guide.getByRole("link", { name: /Woodland Trust: Beech/ });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", /^https:\/\/www\.woodlandtrust\.org\.uk\//);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    await expect(link).toHaveAccessibleName(/opens in a new tab/);
    const forest = guide.getByRole("link", { name: /Epping Forest, City of London/ });
    await expect(forest).toBeVisible();
    for (const l of [link, forest]) {
      const box = await l.boundingBox();
      expect(box?.height ?? 0, "a thumb-sized touch target").toBeGreaterThanOrEqual(44);
    }
    await guide.locator("> summary").click();
    await expect(guide).toHaveJSProperty("open", false);
    await expect(guide.getByText("elephant-skin")).toBeHidden();
  });

  test("the open card shows loaded bark and leaf photos and credits the photographers", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("img")).toHaveCount(2);
    await expandGuide(guide);
    for (const alt of ["Common Beech bark", "Common Beech leaf"]) {
      const photo = guide.getByRole("img", { name: alt });
      await photo.scrollIntoViewIfNeeded();
      await expect(photo).toBeVisible();
      await expect.poll(() => photo.evaluate((img) => /** @type {HTMLImageElement} */ (img).naturalWidth)).toBeGreaterThan(0);
    }
    const credit = guide.locator(".tree-guide-credit");
    await expect(credit).toContainText("Cropped and resized");
    const rosser = credit.getByRole("link", { name: "Rosser1954, photo credit (opens in a new tab)" });
    await expect(rosser).toHaveAttribute("href", /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    await expect(rosser).toHaveAttribute("target", "_blank");
    await expect(rosser).toHaveAttribute("rel", /noopener/);
  });

  test("the summary toggles from the keyboard", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.locator("> summary").focus();
    await page.keyboard.press("Enter");
    await expect(guide).toHaveJSProperty("open", true);
    await expect(guide.getByText("elephant-skin")).toBeVisible();
    await page.keyboard.press("Space");
    await expect(guide).toHaveJSProperty("open", false);
  });

  test("an English oak shows the stalked-acorn cue", async ({ page }) => {
    await openTree(page, FIXTURE_TREE.hashKey);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("> summary")).toContainText("English Oak");
    await expandGuide(guide);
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
    await expandGuide(guide);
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
    await expect(guide).toHaveJSProperty("open", false);
    await guide.scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card expanded", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await guide.scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-expanded.png", { fullPage: false });
  });
});
