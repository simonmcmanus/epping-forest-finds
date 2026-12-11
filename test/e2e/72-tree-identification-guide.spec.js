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

async function waitForGuidePhotos(guide) {
  await expect.poll(() => guide.locator("img").evaluateAll((imgs) => imgs.length > 0 && imgs.every((img) => /** @type {HTMLImageElement} */ (img).complete && /** @type {HTMLImageElement} */ (img).naturalWidth > 0))).toBe(true);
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
    expect(box?.height ?? 999, "the closed card takes little vertical space").toBeLessThan(96);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
  });

  test("the closed card shows a bark and leaf photo fan that is decorative, and still reads as one named control", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const summary = guide.locator("> summary");
    await expect(guide).toHaveJSProperty("open", false);
    const thumbs = summary.locator("img");
    await expect(thumbs).toHaveCount(2);
    await waitForGuidePhotos(summary);
    for (let i = 0; i < 2; i++) {
      await expect(thumbs.nth(i)).toBeVisible();
      await expect(thumbs.nth(i)).toHaveAttribute("alt", "");
      const box = await thumbs.nth(i).boundingBox();
      expect(box?.width ?? 0, "a thumbnail big enough to recognise").toBeGreaterThanOrEqual(44);
    }
    await expect(summary).toHaveAccessibleName(/^How to identify\s*Common Beech/);
    await expect(summary.getByRole("img")).toHaveCount(0);
  });

  test("closed-card thumbnails hide cleanly when photos cannot load and the card still opens", async ({ page }) => {
    await page.route("**/*.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const summary = guide.locator("> summary");
    await expect(summary.locator("img:visible")).toHaveCount(0);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("Common Beech");
    await expect(summary).toContainText("elephant");
    await expandGuide(guide);
    await expect(guide).toContainText("elephant-skin");
  });

  test("with reduced motion the closed-card photos stay still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const thumbs = page.locator(".tree-detail .tree-guide > summary img");
    await expect(thumbs).toHaveCount(2);
    for (let i = 0; i < 2; i++) await expect(thumbs.nth(i)).toHaveCSS("animation-name", "none");
  });

  test("without a reduced-motion preference the closed-card photos nudge a few times, then rest", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const thumbs = page.locator(".tree-detail .tree-guide > summary img");
    await expect(thumbs).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      await expect(thumbs.nth(i)).not.toHaveCSS("animation-name", "none");
      await expect(thumbs.nth(i)).toHaveCSS("animation-iteration-count", "3");
      await expect(thumbs.nth(i)).toHaveCSS("animation-duration", "1.5s"); // 3 x 1.5s: under 5 seconds of auto-start motion
    }
  });

  test("the carousel can be scrolled from the keyboard to reach the leaf photo", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide);
    const strip = guide.getByRole("group", { name: "Bark and leaf photos" });
    await strip.scrollIntoViewIfNeeded();
    await strip.focus();
    await expect(strip).toBeFocused();
    const before = await strip.evaluate((el) => el.scrollLeft);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(before);
    // Let the arrow-key scroll (possibly smooth) finish before the next key interrupts it.
    let last = -1;
    await expect.poll(async () => { const now = await strip.evaluate((el) => el.scrollLeft); const settled = now === last; last = now; return settled; }).toBe(true);
    await page.keyboard.press("End");
    await expect(guide.locator(".tree-guide-photos").getByRole("img", { name: "Common Beech leaf" })).toBeInViewport({ ratio: 0.9 });
  });

  test("focus on the carousel moves to the card summary when a photo fails and it stops being a group", async ({ page }) => {
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/beech-leaf.webp", async (route) => { await gate; await route.abort("failed"); });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    const strip = guide.getByRole("group", { name: "Bark and leaf photos" });
    await strip.focus();
    await expect(strip).toBeFocused();
    release();
    await expect(guide.getByRole("group", { name: "Bark and leaf photos" })).toHaveCount(0);
    await expect(guide.locator("> summary")).toBeFocused();
  });

  test("the closed card stays compact for the longest hooks on a 320px screen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    for (const key of [MISLABELLED_HORNBEAM, "r17338"]) {
      await openTree(page, key);
      const guide = page.locator(".tree-detail .tree-guide");
      await expect(guide).toBeVisible();
      await expect(guide).toHaveJSProperty("open", false);
      const box = await guide.boundingBox();
      expect(box?.height ?? 999, `closed card for ${key}`).toBeLessThan(96);
    }
  });

  test("when one photo fails the lone photo is not a tab stop and the strip is no longer announced as a group", async ({ page }) => {
    await page.route("**/beech-leaf.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await expect(guide.getByRole("img", { name: "Common Beech bark" })).toBeVisible();
    await expect(guide.getByRole("img", { name: "Common Beech leaf" })).toHaveCount(0);
    await expect(guide.getByRole("group", { name: "Bark and leaf photos" })).toHaveCount(0);
    await expect(guide.locator(".tree-guide-photos")).not.toHaveAttribute("tabindex", /.*/);
  });

  test("the open card shows the photos as a labelled, keyboard-reachable carousel where the leaf is a swipe away", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide);
    const strip = guide.getByRole("group", { name: "Bark and leaf photos" });
    await strip.scrollIntoViewIfNeeded();
    await expect(strip).toBeVisible();
    await expect(strip).toHaveAttribute("tabindex", "0");
    const sizes = await strip.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(sizes.scroll, "the second photo peeks in and overflows").toBeGreaterThan(sizes.client);
    await strip.focus();
    await expect(strip).toBeFocused();
    const leaf = guide.locator(".tree-guide-photos").getByRole("img", { name: "Common Beech leaf" });
    await strip.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await expect(leaf).toBeInViewport({ ratio: 0.9 });
    await expect(guide.locator(".tree-guide-photos .tree-guide-photo-label")).toHaveText(["Bark", "Leaf"]);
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
    const forest = guide.getByRole("link", { name: /City of London: Epping Forest wildlife/ });
    await expect(forest).toBeVisible();
    for (const l of [link, forest]) {
      const box = await l.boundingBox();
      expect(box?.height ?? 0, "a thumb-sized touch target").toBeGreaterThanOrEqual(44);
    }
    await guide.locator("> summary").click();
    await expect(guide).toHaveJSProperty("open", false);
    await expect(guide.getByText("elephant-skin")).toBeHidden();
  });

  test("the open card shows a loaded bark and leaf photo strip, credits under a closed disclosure and compact link chips", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide);
    const strip = guide.locator(".tree-guide-photos");
    // The open card is taller than the sheet on a phone: scroll to it as a walker would.
    await strip.scrollIntoViewIfNeeded();
    await expect(strip).toBeInViewport();
    for (const alt of ["Common Beech bark", "Common Beech leaf"]) {
      const photo = guide.getByRole("img", { name: alt });
      await expect(photo).toBeVisible();
      const box = await photo.boundingBox();
      expect(Math.abs((box?.width ?? 0) / (box?.height ?? 1) - 4 / 3), "4:3 photo").toBeLessThan(0.05);
    }
    await expect(guide.locator(".tree-guide-cue img, .tree-guide-cue svg")).toHaveCount(0);
    const credits = guide.locator("details.tree-guide-credits");
    await expect(credits).toHaveJSProperty("open", false);
    await expect(credits.locator("> summary")).toHaveText("Photo credits");
    await credits.locator("> summary").scrollIntoViewIfNeeded();
    await expect(credits.locator("> summary")).toBeInViewport();
    await expect(credits.getByRole("link")).toHaveCount(0);
    await credits.locator("> summary").click();
    await expect(credits).toHaveJSProperty("open", true);
    await expect(credits).toContainText("\u201cOld tree bark patterns, Beech (Fagus sylvatica), Anderson's Mount, Stewarton\u201d by Rosser1954");
    await expect(credits).toContainText("from Wikimedia Commons, cropped and resized");
    await expect(credits).toContainText("Each photo stays under its own licence");
    const title = credits.getByRole("link", { name: /Old tree bark patterns.*photo credit \(opens in a new tab\)/ });
    await expect(title).toHaveAttribute("href", /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    await expect(title).toHaveAttribute("target", "_blank");
    await expect(title).toHaveAttribute("rel", /noopener/);
    const licence = credits.getByRole("link", { name: "CC BY-SA 4.0 licence (opens in a new tab)" });
    await expect(licence).toHaveAttribute("href", "https://creativecommons.org/licenses/by-sa/4.0/");
    await expect(licence).toHaveAttribute("rel", /noopener/);
    // The outbound chips can be scrolled into view.
    const chip = guide.getByRole("link", { name: /Woodland Trust: Beech/ });
    await chip.scrollIntoViewIfNeeded();
    await expect(chip).toBeInViewport();
  });

  test("photos that cannot load leave no broken image: the strip and credits hide and the text cues stay", async ({ page }) => {
    await page.route("**/*.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await expect(guide.locator(".tree-guide-photos")).toBeHidden();
    await expect(guide.locator(".tree-guide-photo-fig")).toHaveCount(2);
    await expect(guide.locator(".tree-guide-photo-fig:visible")).toHaveCount(0);
    await expect(guide.locator("details.tree-guide-credits")).toBeHidden();
    await expect(guide).toContainText("elephant-skin");
    await expect(guide.getByRole("link", { name: /Woodland Trust: Beech/ })).toBeVisible();
    const visibleFigures = await page.evaluate(() => document.querySelectorAll(".tree-guide-photo-fig:not([hidden])").length);
    expect(visibleFigures).toBe(0);
  });

  test("when only one photo fails its figure and credit line go and the other fills the width", async ({ page }) => {
    await page.route("**/beech-leaf.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    const bark = guide.getByRole("img", { name: "Common Beech bark" });
    await expect(bark).toBeVisible();
    await expect(guide.getByRole("img", { name: "Common Beech leaf" })).toHaveCount(0);
    await guide.locator("details.tree-guide-credits > summary").click();
    await expect(guide.locator("details.tree-guide-credits")).toContainText("Old tree bark patterns");
    await expect(guide.locator("details.tree-guide-credits li", { hasText: "Old tree bark patterns" })).toBeVisible();
    await expect(guide.locator("details.tree-guide-credits li", { hasText: "Blad van beuk" })).toBeHidden();
    const [photo, strip] = await Promise.all([bark.boundingBox(), guide.locator(".tree-guide-photos").boundingBox()]);
    expect(photo?.width ?? 0).toBeGreaterThan((strip?.width ?? 0) * 0.9);
  });

  test("keyboard focus inside the photo credits moves to the card summary when the photos fail", async ({ page }) => {
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/*.webp", async (route) => { await gate; await route.abort("failed"); });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await guide.locator("details.tree-guide-credits > summary").click();
    await guide.locator("details.tree-guide-credits a").first().focus();
    release();
    await expect(guide.locator("details.tree-guide-credits")).toBeHidden();
    await expect(guide.locator("> summary")).toBeFocused();
  });

  test("focus in the leaf credit moves to the card summary when only the leaf photo fails", async ({ page }) => {
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/beech-leaf.webp", async (route) => { await gate; await route.abort("failed"); });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    const credits = guide.locator("details.tree-guide-credits");
    await credits.locator("> summary").click();
    const leafCredit = credits.locator("li", { hasText: "Blad van beuk" });
    await leafCredit.getByRole("link").first().focus();
    await expect(leafCredit.getByRole("link").first()).toBeFocused();
    release();
    await expect(leafCredit).toBeHidden();
    await expect(guide.locator(".tree-guide-photo-fig", { has: page.locator("img[alt='Common Beech leaf']") })).toBeHidden();
    await expect(guide.getByRole("img", { name: "Common Beech bark" })).toBeVisible();
    await expect(credits.locator("li", { hasText: "Old tree bark patterns" })).toBeVisible();
    await expect(guide.locator("> summary")).toBeFocused();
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
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, NO_SPECIES);
    await expect(page.locator(".tree-detail .tree-facts")).toBeVisible();
    await expect(page.locator(".tree-guide")).toHaveCount(0);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-no-how-to-identify.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide).toBeVisible();
    await expect(guide).toHaveJSProperty("open", false);
    await guide.scrollIntoViewIfNeeded();
    await waitForGuidePhotos(guide.locator("> summary"));
    await guide.scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card expanded", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide);
    await guide.locator(".tree-guide-photos").scrollIntoViewIfNeeded();
    await expect(guide.locator(".tree-guide-photos")).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-expanded.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, photo credits open", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide);
    const credits = guide.locator("details.tree-guide-credits");
    await credits.locator("> summary").click();
    await expect(credits).toHaveJSProperty("open", true);
    await credits.scrollIntoViewIfNeeded();
    await expect(credits.getByText("Each photo stays under its own licence")).toBeInViewport();
    await expect(credits.getByRole("link", { name: /Old tree bark patterns/ })).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-credits.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, photos unavailable", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/*.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await expect(guide.locator(".tree-guide-photos")).toBeHidden();
    await expect(guide.locator("> summary img:visible")).toHaveCount(0);
    await expect(guide.locator(".tree-guide-fan")).toBeHidden();
    // Scroll to the end of the card so the form note and the last outbound chip are in the baseline.
    const lastChip = guide.getByRole("link", { name: /City of London: Epping Forest wildlife/ });
    await lastChip.scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await expect(guide.locator(".tree-guide-form")).toBeInViewport();
    await expect(lastChip).toBeInViewport();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-photos-unavailable.png", { fullPage: false });
  });
});
