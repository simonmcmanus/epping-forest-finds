// @ts-check
// Nearby's category strip: seven round group icons whose groups open a peek card of subcategories, each with
// its icon. Tapping an icon only opens the card; the card's chips and group switch save the filter set.
// See spec-data-rendering.md "Nearby filter rail".
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, waitForFrames } = require("./helpers");

// A GPS fix inside Epping Forest, with trees, ponds and pubs around it.
const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

// A baseline never moves with the day CI runs: the date-dependent parts of Nearby (events) read a fixed clock.
test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith("snapshot:")) await page.clock.setFixedTime(new Date("2026-06-15T12:00:00Z"));
});

const rail = (page) => page.locator("#inspectorBody .filter-rail");
const icon = (page, key) => page.locator(`#inspectorBody .rail-ico[data-rail-key="${key}"]`);
const card = (page) => page.locator("#inspectorBody .rail-peek:not([hidden])");
const chip = (page, key) => page.locator(`#inspectorBody .rail-chip[data-rail-sub="${key}"]`);
const groupSwitch = (page) => page.locator("#inspectorBody .rail-switch");
const everything = (page) => page.locator('#inspectorBody .rail-link--all[data-rail-key="all-nearby"]');
const cardCount = (page) => page.locator("#inspectorBody .rail-peek-count");
const savedFilters = (page) => page.evaluate(() => loadStoredOverviewFilters().slice().sort());

async function seedFilters(page, filters) {
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("seeded-filters")) return;
    sessionStorage.setItem("seeded-filters", "1");
    localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters: value }));
  }, filters);
}

/** Starts from the show-everything view, so the first chip or switch press is the first narrowing. */
async function showAll(page) {
  await setup(page, "/nearby?filters=false");
  await expect(rail(page)).toBeVisible();
}

/** Presses and holds an icon until the map setup dialog opens, then lets go. */
async function holdIcon(page, key) {
  const target = icon(page, key);
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.locator("#onboardingOverlay")).toBeVisible();
  await page.mouse.up();
}

test.describe("Nearby category strip", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed")); // pre-feature pixels: no tree carries the cue
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
  });

  test("seven group icons fit a 340px-wide sheet without sideways scroll, each a 44px target clear of Everything", async ({ page }) => {
    // The sheet sits 10px in from each edge of the phone.
    await page.setViewportSize({ width: 360, height: 800 });
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => Math.round(document.getElementById("inspector").getBoundingClientRect().width))).toBeLessThanOrEqual(340);
    const layout = await page.evaluate(() => {
      const strip = document.querySelector("#inspectorBody .rail-strip");
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      const stripBox = box(strip);
      return {
        scrolls: strip.scrollWidth > strip.clientWidth,
        icons: Array.from(strip.querySelectorAll(".rail-ico"), box),
        stripBox,
        everything: box(document.querySelector("#inspectorBody .rail-link--all")),
      };
    });
    expect(layout.icons).toHaveLength(7);
    expect(layout.scrolls, "the strip does not scroll sideways").toBe(false);
    for (const target of layout.icons) {
      expect(target.width).toBeGreaterThanOrEqual(44);
      expect(target.height).toBeGreaterThanOrEqual(44);
      expect(target.left).toBeGreaterThanOrEqual(layout.stripBox.left - 0.5);
      expect(target.right).toBeLessThanOrEqual(layout.stripBox.right + 0.5);
      expect(target.top, "all seven share one row").toBeCloseTo(layout.icons[0].top, 0);
      const overlaps = target.left < layout.everything.right && target.right > layout.everything.left
        && target.top < layout.everything.bottom && target.bottom > layout.everything.top;
      expect(overlaps, "Everything never overlaps an icon target").toBe(false);
    }
    expect(layout.everything.height).toBeGreaterThanOrEqual(40);
    expect(layout.everything.width).toBeGreaterThanOrEqual(44);
  });

  test("the strip wraps instead of clipping when the sheet is too narrow for seven targets", async ({ page }) => {
    await page.setViewportSize({ width: 240, height: 800 });
    await waitForUiToSettle(page);
    const layout = await page.evaluate(() => {
      const strip = document.querySelector("#inspectorBody .rail-strip");
      const stripBox = strip.getBoundingClientRect();
      const tops = new Set();
      let clipped = false;
      strip.querySelectorAll(".rail-ico").forEach((el) => {
        const r = el.getBoundingClientRect();
        tops.add(Math.round(r.top));
        if (r.left < stripBox.left - 0.5 || r.right > stripBox.right + 0.5) clipped = true;
      });
      return { rows: tops.size, clipped, scrolls: strip.scrollWidth > strip.clientWidth };
    });
    expect(layout.rows).toBeGreaterThan(1);
    expect(layout.clipped).toBe(false);
    expect(layout.scrolls).toBe(false);
  });

  test("each group icon names its group and how much of it is shown", async ({ page }) => {
    // The saved set starts as Trees and Cows out of Nature's three, and Pubs out of Food's four.
    await expect(icon(page, "nature")).toHaveAttribute("aria-label", "Nature: 2 of 3 categories shown");
    await expect(icon(page, "nature")).toHaveClass(/is-on/);
    await expect(icon(page, "nature").locator(".rail-ico-n")).toHaveText("2");
    await expect(icon(page, "food")).toHaveAttribute("aria-label", "Food: 1 of 4 categories shown");
    await expect(icon(page, "transport")).not.toHaveClass(/is-on/);
    await expect(icon(page, "transport").locator(".rail-ico-n")).toHaveCount(0);
  });

  test("tapping a group opens its card with an icon on every subcategory and an 'N of M shown' count, without changing what is shown", async ({ page }) => {
    const before = await savedFilters(page);
    await icon(page, "nature").click();
    await expect(card(page)).toBeVisible();
    await expect(page.getByRole("group", { name: "Nature" })).toBeVisible();
    await expect(card(page).locator(".rail-chip")).toHaveText(["Trees", "Cows", "Ponds & streams"]);
    await expect(card(page).locator(".rail-chip img.app-icon")).toHaveCount(3);
    await expect(cardCount(page)).toHaveText("2 of 3 shown");
    await expect(icon(page, "nature")).toHaveAttribute("aria-expanded", "true");
    await expect(icon(page, "food")).toHaveAttribute("aria-expanded", "false");
    const controls = await icon(page, "nature").getAttribute("aria-controls");
    await expect(page.locator(`#${controls}`)).toContainText("Nature");
    expect(await savedFilters(page)).toEqual(before);
  });

  test("a pointer tap opens the card without moving focus into it", async ({ page }) => {
    await icon(page, "nature").click();
    await expect(card(page)).toBeVisible();
    expect(await page.evaluate(() => document.activeElement && document.activeElement.dataset.railKey)).toBe("nature");
  });

  test("tapping the open group's icon closes its card", async ({ page }) => {
    await icon(page, "nature").click();
    await expect(card(page)).toBeVisible();
    await icon(page, "nature").click();
    await expect(card(page)).toHaveCount(0);
    await expect(icon(page, "nature")).toHaveAttribute("aria-expanded", "false");
  });

  test("a chip toggles just that subcategory and the count, icon badge and list follow", async ({ page }) => {
    await icon(page, "nature").click();
    await chip(page, "ponds_streams").click();
    await expect(chip(page, "ponds_streams")).toHaveAttribute("aria-pressed", "true");
    await expect(cardCount(page)).toHaveText("3 of 3 shown");
    await expect(icon(page, "nature")).toHaveAttribute("aria-label", "Nature: 3 of 3 categories shown");
    await expect(icon(page, "nature").locator(".rail-ico-n")).toHaveText("3");
    await expect(card(page), "the card stays open while its chips are used").toBeVisible();
    expect(await savedFilters(page)).toEqual(expect.arrayContaining(["trees", "cows", "ponds_streams"]));

    await chip(page, "cows").click();
    await expect(chip(page, "cows")).toHaveAttribute("aria-pressed", "false");
    await expect(cardCount(page)).toHaveText("2 of 3 shown");
    expect(await savedFilters(page)).not.toContain("cows");
    await expect(page).toHaveURL(/\/nearby(?:\?radius=30)?$/);
  });

  test("the group switch shows or hides the whole group in one tap", async ({ page }) => {
    await icon(page, "nature").click();
    await expect(groupSwitch(page)).toHaveAttribute("aria-label", "Show all Nature");
    await expect(groupSwitch(page)).toHaveAttribute("aria-checked", "false");
    await groupSwitch(page).click();
    await expect(groupSwitch(page)).toHaveAttribute("aria-checked", "true");
    await expect(cardCount(page)).toHaveText("3 of 3 shown");
    await expect(card(page).locator('.rail-chip[aria-pressed="true"]')).toHaveCount(3);
    await groupSwitch(page).click();
    await expect(groupSwitch(page)).toHaveAttribute("aria-checked", "false");
    await expect(cardCount(page)).toHaveText("0 of 3 shown");
    await expect(icon(page, "nature")).not.toHaveClass(/is-on/);
    await expect(icon(page, "nature").locator(".rail-ico-n")).toHaveCount(0);
    const saved = await savedFilters(page);
    for (const key of ["trees", "cows", "ponds_streams"]) expect(saved).not.toContain(key);
    expect(saved, "other groups are left alone").toContain("pubs");
  });

  test("switching the last shown category off selects Everything and keeps the list populated", async ({ page }) => {
    await seedFilters(page, ["cafes"]);
    await setup(page, "/nearby");
    await icon(page, "food").click();
    await expect(chip(page, "cafes")).toHaveAttribute("aria-pressed", "true");
    await chip(page, "cafes").click();
    await expect(everything(page)).toHaveAttribute("aria-pressed", "true");
    await expect(cardCount(page)).toHaveText("Everything shown · tap one to narrow");
    expect((await savedFilters(page)).length).toBe(await page.evaluate(() => ALL_OVERVIEW_FILTER_KEYS.size));
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  });

  test("from Everything, icons and chips read as not chosen, and a chip then narrows to just that subcategory", async ({ page }) => {
    await showAll(page);
    await expect(everything(page)).toHaveAttribute("aria-pressed", "true");
    await expect(icon(page, "nature")).not.toHaveClass(/is-on/);
    await expect(icon(page, "nature")).toHaveAttribute("aria-label", "Nature: showing everything");
    await expect(page.locator("#inspectorBody .rail-ico-n")).toHaveCount(0);
    await icon(page, "nature").click();
    await expect(cardCount(page)).toHaveText("Everything shown · tap one to narrow");
    await expect(card(page).locator('.rail-chip[aria-pressed="true"]')).toHaveCount(0);
    await chip(page, "cows").click();
    await expect(chip(page, "cows")).toHaveAttribute("aria-pressed", "true");
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "false");
    await expect(cardCount(page)).toHaveText("1 of 3 shown");
    await expect(everything(page)).toHaveAttribute("aria-pressed", "false");
    expect(await savedFilters(page)).toEqual(["cows"]);
  });

  test("from Everything, the group switch narrows to just that group", async ({ page }) => {
    await showAll(page);
    await icon(page, "food").click();
    await expect(groupSwitch(page)).toHaveAttribute("aria-checked", "false");
    await groupSwitch(page).click();
    await expect(groupSwitch(page)).toHaveAttribute("aria-checked", "true");
    await expect(everything(page)).toHaveAttribute("aria-pressed", "false");
    expect(await savedFilters(page)).toEqual(["cafes", "pubs", "restaurants", "shops"]);
  });

  test("Everything brings every category back from a narrowed set and leaves the card open", async ({ page }) => {
    await icon(page, "nature").click();
    await expect(everything(page)).toHaveAttribute("aria-pressed", "false");
    await everything(page).click();
    await expect(everything(page)).toHaveAttribute("aria-pressed", "true");
    await expect(cardCount(page)).toHaveText("Everything shown · tap one to narrow");
    await expect(card(page)).toBeVisible();
    expect((await savedFilters(page)).length).toBe(await page.evaluate(() => ALL_OVERVIEW_FILTER_KEYS.size));
  });

  test("tapping another group while a card is open switches the card to it", async ({ page }) => {
    await icon(page, "nature").click();
    await expect(card(page)).toHaveAttribute("data-rail-peek", "nature");
    await icon(page, "food").click();
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
    await expect(card(page).locator(".rail-chip")).toHaveText(["Pubs & bars", "Restaurants", "Cafés", "Shops"]);
    await expect(cardCount(page)).toHaveText("1 of 4 shown");
    await expect(icon(page, "nature")).toHaveAttribute("aria-expanded", "false");
    await expect(icon(page, "food")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#inspectorBody .rail-peek:not([hidden])")).toHaveCount(1);
    await expect(page.locator("#inspectorBody .rail-peek-chips")).toHaveCount(1);
  });

  test("the close button closes the card and returns focus to its icon", async ({ page }) => {
    await icon(page, "food").click();
    await card(page).getByRole("button", { name: "Close Food categories" }).click();
    await expect(card(page)).toHaveCount(0);
    await expect(icon(page, "food")).toBeFocused();
  });

  test("Escape closes the card from a chip and returns focus to its icon", async ({ page }) => {
    await icon(page, "food").focus();
    await page.keyboard.press("Enter");
    await expect(chip(page, "pubs")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
    await expect(icon(page, "food")).toBeFocused();
  });

  test("Enter or Space on an icon opens its card and moves focus to the first chip", async ({ page }) => {
    await icon(page, "nature").focus();
    await page.keyboard.press("Enter");
    await expect(card(page)).toBeVisible();
    await expect(chip(page, "trees")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "false");
    await expect(chip(page, "trees")).toBeFocused();
    await icon(page, "food").focus();
    await page.keyboard.press("Space");
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
    await expect(chip(page, "pubs")).toBeFocused();
  });

  test("the card starts closed again after opening a place and coming Back", async ({ page }) => {
    await icon(page, "nature").click();
    await expect(card(page)).toBeVisible();
    await page.locator("#inspectorBody .nearest-item").first().evaluate((el) => el.click());
    await expect(page.locator("#inspectorBody .filter-rail")).toHaveCount(0);
    await page.locator(".nav-back").click();
    await expect(rail(page)).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator('#inspectorBody .rail-ico[aria-expanded="true"]')).toHaveCount(0);
  });

  test("the Nearby tab closes an open card", async ({ page }) => {
    await icon(page, "transport").click();
    await expect(card(page)).toBeVisible();
    await page.locator("#nearbyToggle").click();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator('#inspectorBody .rail-ico[aria-expanded="true"]')).toHaveCount(0);
  });

  test("a /nearby/<group>/ landing opens that group's card and a subcategory landing opens its group's", async ({ page }) => {
    await setup(page, "/nearby/food/");
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
    await expect(icon(page, "food")).toHaveAttribute("aria-expanded", "true");
    await expect(cardCount(page)).toHaveText("4 of 4 shown");
    await setup(page, "/nearby/cafes/");
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
    await expect(chip(page, "cafes")).toHaveAttribute("aria-pressed", "true");
    await expect(chip(page, "pubs")).toHaveAttribute("aria-pressed", "false");
    await expect(cardCount(page)).toHaveText("1 of 4 shown");
    await expect(page.locator("#inspectorTitle")).toHaveText("Nearby Cafés");
    // Using a chip is a save: the address moves to plain Nearby, and the card stays.
    await chip(page, "pubs").click();
    await expect(page).toHaveURL(/\/nearby(?:\?radius=30)?$/);
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
  });

  test("holding a group icon opens Map setup at that group without opening its card", async ({ page }) => {
    const before = await savedFilters(page);
    await holdIcon(page, "transport");
    await expect(page.locator("#onboardingOverlay .onboarding-step-title")).toHaveText("Transport");
    await expect(page.locator("#onboardingOverlay .onboarding-chip")).toHaveCount(4);
    await expect(card(page)).toHaveCount(0);
    expect(await savedFilters(page)).toEqual(before);
  });

  test("a long hold on an icon selects no text", async ({ page }) => {
    await holdIcon(page, "food");
    expect(await page.evaluate(() => window.getSelection().toString())).toBe("");
    expect(await icon(page, "food").evaluate((el) => getComputedStyle(el).userSelect)).toBe("none");
  });

  for (const reducedMotion of ["reduce", "no-preference"]) {
    test(`a location update keeps the open card and the focus inside it (${reducedMotion})`, async ({ page, context }) => {
      await page.emulateMedia({ reducedMotion });
      await icon(page, "nature").click();
      await expect(card(page)).toBeVisible();
      await waitForUiToSettle(page);
      await chip(page, "trees").focus();
      await page.evaluate(() => { window.__focusedChip = document.activeElement; });
      const previous = await page.locator("#inspectorBody .nearest-list").innerHTML();
      await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0003 });
      await expect.poll(() => page.locator("#inspectorBody .nearest-list").innerHTML()).not.toBe(previous);
      await waitForUiToSettle(page);
      await expect(card(page)).toBeVisible();
      await expect(chip(page, "trees")).toBeFocused();
      expect(await page.evaluate(() => window.__focusedChip === document.activeElement && window.__focusedChip.isConnected)).toBe(true);
    });
  }

  test("scrolling the list down closes the card and a focused chip hands focus to its icon", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 600 });
    await icon(page, "nature").click();
    await chip(page, "trees").focus();
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      // Make sure there is room to scroll, whatever the data returns.
      const spacer = document.createElement("div");
      spacer.id = "scrollSpacer";
      spacer.style.height = "2000px";
      document.getElementById("inspectorBody").appendChild(spacer);
    });
    // Scrolls made while the sheet is still settling are ignored on purpose, so keep scrolling down until the
    // reader's deliberate scroll is the one that counts.
    await expect.poll(async () => {
      await page.evaluate(() => {
        const scroller = document.querySelector(".inspector-scroll");
        scroller.scrollTop = scroller.scrollTop >= 120 ? 0 : 120;
      });
      return card(page).count();
    }).toBe(0);
    await expect(card(page)).toHaveCount(0);
    await expect(icon(page, "nature")).toBeFocused();
  });

  test("the switch word and the count each sit on one line at 340px, the hint within the 44px row, and the switch says Only under Everything", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await waitForUiToSettle(page);
    const caption = page.locator("#inspectorBody .rail-caption");
    await expect(caption).toHaveText("Tap a group for categories");
    const oneLine = (locator) => locator.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length <= 1;
    });
    await everything(page).click();
    await icon(page, "nature").click();
    await expect(cardCount(page)).toHaveText("Everything shown · tap one to narrow");
    expect(await oneLine(cardCount(page))).toBe(true);
    await expect(groupSwitch(page)).toHaveAccessibleName("Show only Nature");
    await expect(groupSwitch(page)).toContainText("Only");
    expect(await oneLine(groupSwitch(page).locator(".rail-switch-text"))).toBe(true);
    await chip(page, "trees").click();
    await expect(groupSwitch(page)).toHaveAccessibleName("Show all Nature");
    await expect(groupSwitch(page)).toContainText("All");
    await expect(chip(page, "trees").locator(".rail-chip-check")).toBeVisible();
    await expect(chip(page, "ponds_streams").locator(".rail-chip-check")).toBeHidden();
    await card(page).getByRole("button", { name: "Close Nature categories" }).click();
    await expect(card(page)).toHaveCount(0);
    // Neither hint wording fits one line beside Everything, Map setup and the fold button at this width: it wraps
    // to two lines inside the 44px row without growing it.
    expect((await page.locator("#inspectorBody .rail-meta").boundingBox()).height).toBeLessThanOrEqual(46);
  });

  test("group icons carry no pressed state: tapping opens the card, and the name keeps the count", async ({ page }) => {
    await expect(page.locator("#inspectorBody .rail-ico[aria-pressed]")).toHaveCount(0);
    await expect(icon(page, "nature")).toHaveAccessibleName(/\d of \d categories shown|showing everything/);
  });

  test("chip, switch and close targets are at least 44px tall", async ({ page }) => {
    await icon(page, "food").click();
    const heights = await page.evaluate(() => Array.from(
      document.querySelectorAll("#inspectorBody .rail-peek .rail-chip, #inspectorBody .rail-switch, #inspectorBody .rail-peek-x"),
      (el) => el.getBoundingClientRect().height,
    ));
    expect(heights.length).toBeGreaterThan(5);
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
  });

  test("only the card's count is a live region, a persistent node updated in place; the hint is not announced", async ({ page }) => {
    await icon(page, "nature").click();
    await page.evaluate(() => {
      window.__liveCount = document.querySelector("#inspectorBody .rail-peek-count");
      window.__liveCaption = document.querySelector("#inspectorBody .rail-caption");
    });
    await expect(cardCount(page)).toHaveAttribute("aria-live", "polite");
    await expect(page.locator("#inspectorBody .rail-caption")).not.toHaveAttribute("aria-live", /.+/);
    await chip(page, "ponds_streams").click();
    await expect(cardCount(page)).toHaveText("3 of 3 shown");
    await icon(page, "food").click();
    await expect(cardCount(page)).toHaveText("1 of 4 shown");
    await card(page).getByRole("button", { name: "Close Food categories" }).click();
    await expect(card(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.__liveCount === document.querySelector("#inspectorBody .rail-peek-count")
      && window.__liveCaption === document.querySelector("#inspectorBody .rail-caption"))).toBe(true);
  });

  // The default for this suite is reduced motion: the card then appears at once, without a slide.
  test("with reduced motion the card opens and closes without moving the list", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await icon(page, "food").click();
    await expect(card(page)).toBeVisible();
    const moving = await page.evaluate(() => {
      const list = document.querySelector("#inspectorBody .nearest-list, #inspectorBody .rail-meta");
      return getComputedStyle(list).transform;
    });
    expect(moving).toBe("none");
    expect(await page.evaluate(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true })
      .some((anim) => (anim.effect && anim.effect.getKeyframes().some((frame) => frame.transform || frame.clipPath))))).toBe(false);
    await card(page).getByRole("button", { name: "Close Food categories" }).click();
    await expect(card(page)).toHaveCount(0);
  });

  test("snapshot: Nearby category strip, rest", async ({ page }) => {
    await waitForUiToSettle(page);
    await expect(icon(page, "nature")).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-rest.png");
  });

  test("snapshot: Nearby category strip, card open with the group on", async ({ page }) => {
    await seedFilters(page, ["trees", "cows", "ponds_streams"]);
    await setup(page, "/nearby");
    await icon(page, "nature").click();
    await expect(groupSwitch(page)).toHaveAttribute("aria-checked", "true");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-card-group-on.png");
  });

  test("snapshot: Nearby category strip, card open with the group off", async ({ page }) => {
    await icon(page, "transport").click();
    await expect(groupSwitch(page)).toHaveAttribute("aria-checked", "false");
    await expect(cardCount(page)).toHaveText("0 of 4 shown");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-card-group-off.png");
  });

  test("snapshot: Nearby category strip, one subcategory selected", async ({ page }) => {
    await seedFilters(page, ["cafes"]);
    await setup(page, "/nearby");
    await icon(page, "food").click();
    await expect(cardCount(page)).toHaveText("1 of 4 shown");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-one-subcategory.png");
  });

  test("snapshot: Nearby category strip, Everything selected", async ({ page }) => {
    await showAll(page);
    await icon(page, "nature").click();
    await expect(cardCount(page)).toHaveText("Everything shown · tap one to narrow");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-everything.png");
  });

  test("snapshot: Nearby category strip, keyboard focus in the card", async ({ page }) => {
    await icon(page, "food").focus();
    await page.keyboard.press("Enter");
    await expect(chip(page, "pubs")).toBeFocused();
    await expect(chip(page, "pubs")).toHaveCSS("outline-style", "solid");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-keyboard-focus.png");
  });
});

// Motion enabled: the card grows out of its icon and the list below moves with it as one piece.
test.describe("Nearby category strip motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
    await waitForUiToSettle(page);
  });

  /** Samples, inside the page, where the rail's meta row sits on every frame until `done` says stop. */
  async function sampleMetaTop(page, trigger) {
    await page.evaluate(() => {
      const meta = document.querySelector("#inspectorBody .rail-meta");
      window.__tops = [meta.getBoundingClientRect().top];
      window.__sampling = true;
      const tick = () => {
        window.__tops.push(document.querySelector("#inspectorBody .rail-meta").getBoundingClientRect().top);
        if (window.__sampling) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await trigger();
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    await waitForFrames(page, 3);
    return page.evaluate(() => { window.__sampling = false; return window.__tops; });
  }

  test("opening a card moves the list and meta row down in one continuous glide, never in a step", async ({ page }) => {
    const tops = await sampleMetaTop(page, () => icon(page, "food").click());
    const start = tops[0];
    const end = tops[tops.length - 1];
    expect(end - start, "the card made room").toBeGreaterThan(80);
    const jumps = tops.slice(1).map((top, index) => Math.abs(top - tops[index]));
    expect(Math.max(...jumps), "no frame jumps by most of the move").toBeLessThan((end - start) * 0.6);
    expect(tops.filter((top) => top > start + 2 && top < end - 2).length, "frames in between").toBeGreaterThanOrEqual(3);
    for (const top of tops) expect(top).toBeLessThanOrEqual(end + 0.5);
  });

  test("closing a card moves everything back up in one continuous glide", async ({ page }) => {
    await icon(page, "food").click();
    await waitForUiToSettle(page);
    const tops = await sampleMetaTop(page, () => icon(page, "food").click());
    const start = tops[0];
    const end = tops[tops.length - 1];
    expect(start - end).toBeGreaterThan(80);
    expect(tops.filter((top) => top < start - 2 && top > end + 2).length).toBeGreaterThanOrEqual(3);
    await expect(card(page)).toHaveCount(0);
  });

  test("switching groups morphs the card height by the difference instead of snapping", async ({ page }) => {
    await icon(page, "food").click();
    await waitForUiToSettle(page);
    // Food's four chips take two rows; Events has one chip: the card gets a row shorter.
    const shrink = await sampleMetaTop(page, () => icon(page, "events").click());
    expect(shrink[0] - shrink[shrink.length - 1]).toBeGreaterThan(30);
    expect(shrink.filter((top) => top < shrink[0] - 2 && top > shrink[shrink.length - 1] + 2).length, "frames in between").toBeGreaterThanOrEqual(2);
    await expect(card(page)).toHaveAttribute("data-rail-peek", "events");
    // And back: a row taller.
    const grow = await sampleMetaTop(page, () => icon(page, "food").click());
    expect(grow[grow.length - 1] - grow[0]).toBeGreaterThan(30);
    expect(grow.filter((top) => top > grow[0] + 2 && top < grow[grow.length - 1] - 2).length, "frames in between").toBeGreaterThanOrEqual(2);
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
  });

  test("rapid taps settle on the last state with nothing left animating or held", async ({ page }) => {
    await icon(page, "nature").click();
    await icon(page, "food").click();
    await icon(page, "food").click();
    await icon(page, "transport").click();
    await icon(page, "transport").click();
    await icon(page, "stories").click();
    await expect(card(page)).toHaveAttribute("data-rail-peek", "stories");
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    const held = await page.evaluate(() => ({
      minHeight: document.querySelector("#inspectorBody .rail-peek-wrap").style.minHeight,
      leaving: document.querySelectorAll("#inspectorBody .rail-peek-chips.is-leaving").length,
      chipRows: document.querySelectorAll("#inspectorBody .rail-peek-chips").length,
    }));
    expect(held).toEqual({ minHeight: "", leaving: 0, chipRows: 1 });
    await icon(page, "stories").click();
    await expect(card(page)).toHaveCount(0);
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#inspectorBody .rail-meta")).transform)).toBe("none");
  });

  test("a chip tap during the card's own animation still saves and settles open", async ({ page }) => {
    await icon(page, "nature").click();
    await chip(page, "ponds_streams").click();
    await expect(chip(page, "ponds_streams")).toHaveAttribute("aria-pressed", "true");
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    await expect(card(page)).toBeVisible();
    await expect(cardCount(page)).toHaveText("3 of 3 shown");
  });

  test("a chip tap and a GPS refresh while a card is opening never make the list step", async ({ page }) => {
    // One in-page frame loop: open the card, tap a chip a few frames in, refresh the position a few frames later.
    const tops = await page.evaluate(() => new Promise((resolve) => {
      const topOfList = () => document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top;
      const samples = [topOfList()];
      let frame = 0;
      const tick = () => {
        samples.push(topOfList());
        frame += 1;
        if (frame === 1) document.querySelector('#inspectorBody .rail-ico[data-rail-key="food"]').click();
        if (frame === 4) document.querySelector('#inspectorBody .rail-chip[data-rail-sub="cafes"]').click();
        if (frame === 7) {
          state.userLocation = { ...state.userLocation, latitude: state.userLocation.latitude + 0.0004 };
          selectOverview(false);
        }
        if (frame < 50) requestAnimationFrame(tick); else resolve(samples);
      };
      requestAnimationFrame(tick);
    }));
    const start = tops[0];
    const end = tops[tops.length - 1];
    expect(end - start, "the card made room").toBeGreaterThan(80);
    const steps = tops.slice(1).map((top, index) => top - tops[index]);
    expect(Math.min(...steps), "the list only ever moves down while the card opens").toBeGreaterThanOrEqual(-0.5);
    expect(Math.max(...steps), "no single frame carries most of the move").toBeLessThan((end - start) * 0.45);
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
  });

  test("the open-icon indicator slides to the newly opened icon", async ({ page }) => {
    await icon(page, "nature").click();
    await waitForUiToSettle(page);
    const xOf = (key) => page.evaluate((railKey) => {
      const r = document.querySelector(`#inspectorBody .rail-ico[data-rail-key="${railKey}"]`).getBoundingClientRect();
      return r.left + r.width / 2;
    }, key);
    const indicatorX = () => page.evaluate(() => {
      const r = document.querySelector("#inspectorBody .rail-ind").getBoundingClientRect();
      return r.left + r.width / 2;
    });
    expect(await indicatorX()).toBeCloseTo(await xOf("nature"), 0);
    await page.evaluate(() => {
      window.__indicator = [];
      const tick = () => {
        window.__indicator.push(document.querySelector("#inspectorBody .rail-ind").getBoundingClientRect().left);
        if (window.__indicatorRun) requestAnimationFrame(tick);
      };
      window.__indicatorRun = true;
      requestAnimationFrame(tick);
    });
    await icon(page, "transport").click();
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    const samples = await page.evaluate(() => { window.__indicatorRun = false; return window.__indicator; });
    expect(await indicatorX()).toBeCloseTo(await xOf("transport"), 0);
    const first = samples[0];
    const last = samples[samples.length - 1];
    expect(samples.filter((x) => x > first + 2 && x < last - 2).length, "indicator passes between the two icons").toBeGreaterThanOrEqual(2);
  });
});

// The whole strip folds to a slim bar and unfolds again; the choice is remembered on the device. Map setup has
// its own link in the rail's meta row (the old Map setup button beside the heading is gone).
const FOLD_KEY = "forest-finds-rail-collapsed-v1";
const fold = (page) => page.locator("#inspectorBody .rail-fold");
const summary = (page) => page.locator("#inspectorBody .rail-summary");
const mapSetupLink = (page) => page.locator("#inspectorBody .rail-link--setup");

/** Remembers a folded rail before the app boots (once per page, so a reload keeps whatever the reader did). */
async function seedFolded(page) {
  await page.addInitScript((key) => {
    if (sessionStorage.getItem("seeded-fold")) return;
    sessionStorage.setItem("seeded-fold", "1");
    localStorage.setItem(key, "1");
  }, FOLD_KEY);
}

async function railHeight(page) {
  return page.evaluate(() => Math.round(document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect().height));
}

test.describe("Nearby category rail fold", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
  });

  test("folding the rail leaves a slim summary bar, and a tap anywhere on the bar unfolds it", async ({ page }) => {
    await seedFilters(page, ["trees", "cafes", "bus", "events"]);
    await setup(page, "/nearby");
    await expect(fold(page)).toHaveAccessibleName("Categories");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    const open = await railHeight(page);
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(icon(page, "nature")).toBeHidden();
    await expect(everything(page)).toBeHidden();
    await expect(summary(page)).toHaveText("Nature 1/3, Food 1/4 · 2 more");
    await expect(fold(page)).toHaveAccessibleName("Nature 1/3, Food 1/4 · 2 more");
    await waitForUiToSettle(page);
    const slim = await railHeight(page);
    expect(slim, "a slim bar, not the strip").toBeLessThan(open * 0.65);
    const box = await fold(page).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width, "the whole bar is the target").toBeGreaterThan(250);
    // Far from the chevron, on the summary's left edge.
    await page.mouse.click(box.x + 14, box.y + box.height / 2);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await expect(icon(page, "nature")).toBeVisible();
    await waitForUiToSettle(page);
    expect(await railHeight(page)).toBe(open);
  });

  test("the fold button works from the keyboard and keeps focus through both moves", async ({ page }) => {
    await setup(page, "/nearby");
    await fold(page).focus();
    await page.keyboard.press("Enter");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(fold(page)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await expect(fold(page)).toBeFocused();
    await expect(fold(page)).toHaveAttribute("aria-controls", "railFold");
    await expect(page.locator("#railFold")).toBeVisible();
  });

  test("the folded bar says what is selected: groups, a count of the rest, or Everything", async ({ page }) => {
    await seedFilters(page, ["cafes"]);
    await seedFolded(page);
    await setup(page, "/nearby");
    await expect(summary(page)).toHaveText("Food 1/4");
    await fold(page).click();
    await icon(page, "nature").click();
    await chip(page, "trees").click();
    await fold(page).click();
    await expect(summary(page)).toHaveText("Nature 1/3, Food 1/4");
    await fold(page).click();
    await everything(page).click();
    await fold(page).click();
    await expect(summary(page)).toHaveText("Everything");
  });

  test("the folded state is remembered across a reload and the rail paints folded", async ({ page }) => {
    await setup(page, "/nearby");
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await page.reload();
    await expect(rail(page)).toBeVisible();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(icon(page, "nature")).toBeHidden();
    await fold(page).click();
    await page.reload();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await expect(icon(page, "nature")).toBeVisible();
  });

  test("a folded rail still works when storage is unavailable", async ({ page }) => {
    await page.addInitScript(() => {
      const failing = () => { throw new Error("storage blocked"); };
      Storage.prototype.setItem = new Proxy(Storage.prototype.setItem, {
        apply(target, self, args) { if (String(args[0]).includes("rail-collapsed")) failing(); return Reflect.apply(target, self, args); },
      });
    });
    await setup(page, "/nearby");
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
  });

  test("the loading skeleton is the height of the rail the reader will get, folded or not", async ({ page }) => {
    const skeletonHeight = () => page.evaluate(() => {
      const body = document.getElementById("inspectorBody");
      const real = body.innerHTML;
      body.innerHTML = nearbySkeletonHtml();
      const height = Math.round(document.querySelector(".nearby-skel-rail").getBoundingClientRect().height);
      body.innerHTML = real;
      return height;
    });
    await seedFolded(page);
    await setup(page, "/nearby");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    expect(await skeletonHeight()).toBe(await railHeight(page));
    await fold(page).click();
    await waitForUiToSettle(page);
    expect(await skeletonHeight()).toBe(await railHeight(page));
  });

  test("a /nearby/<group>/ arrival unfolds the rail to show its card, and the remembered fold applies again on plain Nearby", async ({ page }) => {
    await seedFolded(page);
    await setup(page, "/nearby/food/");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
    expect(await page.evaluate((key) => localStorage.getItem(key), FOLD_KEY), "the remembered choice is not rewritten").toBe("1");
    await page.goto("/nearby");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
  });

  test("a remembered fold comes back on in-app return to plain Nearby after a category landing, with no reload", async ({ page }) => {
    await seedFolded(page);
    await setup(page, "/nearby/food/");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    // Closing the landing's card keeps the rail unfolded for this visit.
    await card(page).locator('[data-rail-act="peek-close"]').click();
    await expect(card(page)).toHaveCount(0);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await page.locator("#nearbyToggle").click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(icon(page, "nature")).toBeHidden();
  });

  test("folding while a card is open closes the card with it, and unfolding brings the strip back with no card", async ({ page }) => {
    await setup(page, "/nearby");
    await icon(page, "food").click();
    await expect(card(page)).toBeVisible();
    await fold(page).click();
    await expect(card(page)).toHaveCount(0);
    await expect(fold(page)).toBeFocused();
    await fold(page).click();
    await expect(icon(page, "food")).toHaveAttribute("aria-expanded", "false");
    await expect(card(page)).toHaveCount(0);
  });

  test("a filter save from Map setup and a GPS refresh keep the rail folded and the fold button focused", async ({ page, context }) => {
    await seedFolded(page);
    await setup(page, "/nearby");
    await fold(page).focus();
    await page.evaluate(() => { window.__fold = document.querySelector("#inspectorBody .rail-fold"); });
    const previous = await page.locator("#inspectorBody .nearest-list").innerHTML();
    await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0003 });
    await expect.poll(() => page.locator("#inspectorBody .nearest-list").innerHTML()).not.toBe(previous);
    await waitForUiToSettle(page);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(fold(page)).toBeFocused();
    expect(await page.evaluate(() => window.__fold === document.querySelector("#inspectorBody .rail-fold"))).toBe(true);
    // A save while folded updates the bar's summary without unfolding it.
    await page.evaluate(() => { saveFilterSet(["pubs"], { railTap: true }); });
    await expect(summary(page)).toHaveText("Food 1/4");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(fold(page)).toBeFocused();
  });

  test("with reduced motion the rail folds at once, with no clip or slide running", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setup(page, "/nearby");
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    expect(await page.evaluate(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true })
      .some((anim) => anim.effect && anim.effect.getKeyframes().some((frame) => frame.transform || frame.clipPath)))).toBe(false);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#inspectorBody .rail-meta")).transform)).toBe("none");
  });
});

test.describe("Map setup from the Nearby rail", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
  });

  test("the Map setup link opens the guided setup over Nearby, and closing it with no change saves nothing", async ({ page }) => {
    const before = await savedFilters(page);
    await mapSetupLink(page).click();
    await expect(page.getByRole("dialog", { name: "Set up Epping Forest Finds" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    expect(await savedFilters(page)).toEqual(before);
    await expect(mapSetupLink(page)).toBeVisible();
  });

  test("the Map setup link is a 44px target clear of Everything and the fold button", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await waitForUiToSettle(page);
    const boxes = await page.evaluate(() => {
      const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      return { setup: box("#inspectorBody .rail-link--setup"), all: box("#inspectorBody .rail-link--all"), fold: box("#inspectorBody .rail-fold") };
    });
    expect(boxes.setup.width).toBeGreaterThanOrEqual(44);
    expect(boxes.setup.height).toBeGreaterThanOrEqual(44);
    expect(boxes.fold.width).toBeGreaterThanOrEqual(44);
    expect(boxes.setup.left, "clear of Everything").toBeGreaterThanOrEqual(boxes.all.right - 0.5);
    expect(boxes.fold.left, "clear of Map setup").toBeGreaterThanOrEqual(boxes.setup.right - 0.5);
  });

  test("closing Map setup returns focus to the Map setup link, and closing a held icon's setup returns it to that icon", async ({ page }) => {
    await mapSetupLink(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(mapSetupLink(page)).toBeFocused();
    await holdIcon(page, "food");
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(icon(page, "food")).toBeFocused();
  });

  test("at a 320px viewport with 200% text the meta row wraps without clipping or overlap and the list stays reachable", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await waitForUiToSettle(page);
    const layout = await page.evaluate(() => {
      const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      return { width: window.innerWidth, caption: box("#inspectorBody .rail-caption"), all: box("#inspectorBody .rail-link--all"), setup: box("#inspectorBody .rail-link--setup"), fold: box("#inspectorBody .rail-fold"), list: document.querySelector("#inspectorBody .nearest-list") !== null };
    });
    const overlaps = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
    for (const name of ["all", "setup", "fold"]) {
      expect(layout[name].left, `${name} inside the viewport`).toBeGreaterThanOrEqual(0);
      expect(layout[name].right, `${name} inside the viewport`).toBeLessThanOrEqual(layout.width + 0.5);
    }
    expect(overlaps(layout.all, layout.setup), "Everything and Map setup").toBe(false);
    expect(overlaps(layout.setup, layout.fold), "Map setup and fold").toBe(false);
    expect(overlaps(layout.all, layout.fold), "Everything and fold").toBe(false);
    expect(overlaps(layout.caption, layout.all) || overlaps(layout.caption, layout.setup) || overlaps(layout.caption, layout.fold), "caption clear of the controls").toBe(false);
    expect(layout.caption.right).toBeLessThanOrEqual(layout.width + 0.5);
    expect(layout.list).toBe(true);
  });

  test("the first-visit Map setup hint unfolds a folded rail for this visit without forgetting the fold", async ({ page }) => {
    await seedFolded(page);
    await setup(page, "/nearby");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await page.evaluate(() => { setMapSetupGuidance(true); });
    await expect(mapSetupLink(page)).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), FOLD_KEY)).toBe("1");
  });

  test("holding a group icon still opens Map setup at that group, and no Map setup button sits by the heading", async ({ page }) => {
    await holdIcon(page, "food");
    await expect(page.locator("#onboardingOverlay .onboarding-step-title")).toHaveText("Food");
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#inspectorTitle").last().locator("xpath=ancestor::*[contains(@class,'inspector-title-section')]").getByRole("button")).toHaveCount(0);
  });

  test("Map setup is reachable from a category landing's rail too", async ({ page }) => {
    await setup(page, "/nearby/pubs/");
    await mapSetupLink(page).click();
    await expect(page.getByRole("dialog", { name: "Set up Epping Forest Finds" })).toBeVisible();
  });

  test("snapshot: Nearby category rail, folded", async ({ page }) => {
    await seedFilters(page, ["trees", "cafes", "bus", "events"]);
    await seedFolded(page);
    await setup(page, "/nearby");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(summary(page)).toHaveText("Nature 1/3, Food 1/4 · 2 more");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-rail-folded.png");
  });

  test("snapshot: Nearby category rail, folded to Everything", async ({ page }) => {
    await seedFolded(page);
    await setup(page, "/nearby?filters=false");
    await expect(summary(page)).toHaveText("Everything");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-rail-folded-everything.png");
  });

  test("snapshot: Nearby category rail, expanded with Map setup and fold controls", async ({ page }) => {
    await seedFilters(page, ["trees", "cafes", "bus", "events"]);
    await setup(page, "/nearby");
    await expect(mapSetupLink(page)).toBeVisible();
    await expect(fold(page)).toHaveAccessibleName("Categories");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-rail-expanded-controls.png");
  });

  test("snapshot: Nearby rail, Map setup link guided on first visit", async ({ page }) => {
    await page.evaluate(() => { setMapSetupGuidance(true); });
    await expect(page.locator("html")).toHaveClass(/map-setup-guided/);
    await expect(mapSetupLink(page)).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-rail-map-setup-guided.png", { animations: "disabled" });
  });

  test("snapshot: Nearby category rail, keyboard focus on the fold button", async ({ page }) => {
    await fold(page).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(fold(page)).toBeFocused();
    await expect(fold(page)).toHaveCSS("outline-style", "solid");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-rail-fold-focus.png");
  });
});

// Motion enabled: the fold glides the list and meta row up or down as one piece.
test.describe("Nearby category rail fold motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
    await waitForUiToSettle(page);
  });

  async function sampleListTop(page, trigger) {
    await page.evaluate(() => {
      const top = () => document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top;
      window.__tops = [top()];
      window.__sampling = true;
      const tick = () => { window.__tops.push(top()); if (window.__sampling) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    await trigger();
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    await waitForFrames(page, 3);
    return page.evaluate(() => { window.__sampling = false; return window.__tops; });
  }

  test("folding glides the list up in one continuous move, and unfolding glides it back down", async ({ page }) => {
    const up = await sampleListTop(page, () => fold(page).click());
    const startUp = up[0];
    const endUp = up[up.length - 1];
    expect(startUp - endUp, "the strip's room was given back").toBeGreaterThan(40);
    expect(up.filter((top) => top < startUp - 2 && top > endUp + 2).length, "frames in between").toBeGreaterThanOrEqual(3);
    expect(Math.max(...up.slice(1).map((top, index) => Math.abs(top - up[index]))), "no frame jumps by most of the move").toBeLessThan((startUp - endUp) * 0.6);
    for (const top of up) expect(top).toBeLessThanOrEqual(startUp + 0.5);

    const down = await sampleListTop(page, () => fold(page).click());
    const startDown = down[0];
    const endDown = down[down.length - 1];
    expect(endDown - startDown).toBeGreaterThan(40);
    expect(down.filter((top) => top > startDown + 2 && top < endDown - 2).length).toBeGreaterThanOrEqual(3);
    for (const top of down) expect(top).toBeLessThanOrEqual(endDown + 0.5);
    await expect(fold(page)).toBeFocused();
  });

  test("folding with a card open is one move that ends folded with nothing left animating or held", async ({ page }) => {
    await icon(page, "food").click();
    await waitForUiToSettle(page);
    await fold(page).click();
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    await expect(card(page)).toHaveCount(0);
    expect(await page.evaluate(() => {
      const nav = document.querySelector("#inspectorBody .filter-rail");
      return { display: document.querySelector("#railFold").style.display, minHeight: document.querySelector("#railFold").style.minHeight, meta: getComputedStyle(nav.querySelector(".rail-meta")).transform };
    })).toEqual({ display: "", minHeight: "", meta: "none" });
  });

  test("tapping the fold button twice quickly settles on the last state", async ({ page }) => {
    await fold(page).click();
    await fold(page).click();
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await expect(icon(page, "nature")).toBeVisible();
  });
});
