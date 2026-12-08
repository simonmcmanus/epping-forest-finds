// @ts-check
// TEMPORARY EXPERIMENT: collapsible Nearby category rail variants C0-C4, switched on with ?rail=<id> on
// local and Netlify preview hosts. Delete this spec together with the experiment once a variant is chosen.
// See spec-data-rendering.md "Nearby rail variants (temporary experiment)".
const { test, expect } = require("@playwright/test");
const { setup, gotoAndWaitForMap, waitForUiToSettle, waitForFrames, settleMapIconsAndDraw } = require("./helpers");

// A GPS fix inside Epping Forest, with trees, ponds and pubs around it.
const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

const FILTER_KEY = "forest-finds-filter-state-v1";
const GROUPS = ["nature", "food", "transport", "history", "locations", "stories", "events"];
// What a first visit saves: Nature 2/3, Food 1/4, Locations 2/4, Events 1/1.
const DEFAULT_SET = ["campsites", "churches", "cows", "events", "pubs", "trees"];
const VARIANTS = ["c0", "c1", "c2", "c3", "c4"];

const rail = (page) => page.locator("#inspectorBody .filter-rail");
const ico = (page, key) => page.locator(`#inspectorBody .rail-ico[data-rail-key="${key}"]`);
const everything = (page) => page.locator('#inspectorBody [data-rail-key="all-nearby"]');
const peek = (page) => page.locator("#inspectorBody .rail-peek");
const chip = (page, name) => peek(page).getByRole("button", { name, exact: true });
const switcher = (page) => page.locator("#railSwitcher");

async function open(page, query) {
  await setup(page, `/nearby?${query}`);
  await expect(rail(page)).toBeVisible();
}
const saved = (page) => page.evaluate((key) => {
  const stored = JSON.parse(localStorage.getItem(key) || "null");
  return stored && stored.filters ? stored.filters.slice().sort() : null;
}, FILTER_KEY);
const scrollListTo = (page, top) => page.evaluate((value) => { document.querySelector(".inspector-scroll").scrollTop = value; }, top);
const railHeight = (page) => rail(page).evaluate((el) => el.getBoundingClientRect().height);
/** A scroll right after the strip changed height is ignored on purpose; wait until the strip is listening again. */
const railListening = (page) => page.waitForFunction(() => performance.now() >= railExp.freezeUntil);

test.describe("Nearby rail variants (preview experiment)", () => {
  test("with no ?rail the Nearby rail is today's pill rail and no switcher is on screen", async ({ page }) => {
    await open(page, "");
    await expect(page.locator("#inspectorBody .rail-pill").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .rail-exp")).toHaveCount(0);
    await expect(switcher(page)).toHaveCount(0);
  });

  for (const variant of VARIANTS) {
    test(`?rail=${variant} shows all seven categories at once, each a 44px touch target with a real name`, async ({ page }) => {
      await open(page, `rail=${variant}`);
      await expect(page.locator(`#inspectorBody .rail-exp--${variant}`)).toBeVisible();
      await expect(page.locator("#inspectorBody .rail-ico")).toHaveCount(GROUPS.length);
      const strip = await page.locator("#inspectorBody .rail-strip").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right }));
      expect(strip.scroll, "no sideways scrolling").toBeLessThanOrEqual(strip.client);
      for (const key of GROUPS) {
        const box = await ico(page, key).boundingBox();
        expect(box.width, `${key} width`).toBeGreaterThanOrEqual(44);
        expect(box.height, `${key} height`).toBeGreaterThanOrEqual(44);
        expect(box.x, `${key} inside the strip`).toBeGreaterThanOrEqual(strip.left - 1);
        expect(box.x + box.width, `${key} inside the strip`).toBeLessThanOrEqual(strip.right + 1);
      }
      for (const control of [everything(page), ...(variant === "c0" ? [page.getByRole("button", { name: /Labels/ })] : [])]) {
        const box = await control.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
      }
      await expect(ico(page, "nature")).toHaveAccessibleName("Nature: 2 of 3 categories shown");
      await expect(ico(page, "nature")).toHaveAttribute("aria-pressed", "true");
      await expect(ico(page, "transport")).toHaveAccessibleName("Transport: 0 of 4 categories shown");
      await expect(ico(page, "transport")).toHaveAttribute("aria-pressed", "false");
      await expect(switcher(page)).toBeVisible();
    });

    test(`${variant}: tapping an icon hides then shows its group, the Nearby list follows and the saved set matches`, async ({ page }) => {
      await open(page, `rail=${variant}`);
      await expect(page.locator('#inspectorBody [data-overview-type="tree"]').first()).toBeVisible();
      await ico(page, "nature").click();
      await expect(ico(page, "nature")).toHaveAttribute("aria-pressed", "false");
      await expect(ico(page, "nature")).toHaveAccessibleName("Nature: 0 of 3 categories shown");
      await expect(page.locator('#inspectorBody [data-overview-type="tree"], #inspectorBody [data-overview-type="cow"]')).toHaveCount(0);
      expect(await saved(page)).toEqual(["campsites", "churches", "events", "pubs"]);
      await ico(page, "nature").click();
      await expect(ico(page, "nature")).toHaveAttribute("aria-pressed", "true");
      await expect(ico(page, "nature")).toHaveAccessibleName("Nature: 3 of 3 categories shown");
      await expect(page.locator('#inspectorBody [data-overview-type="tree"]').first()).toBeVisible();
      expect(await saved(page)).toEqual(["campsites", "churches", "cows", "events", "ponds_streams", "pubs", "trees"]);
    });

    test(`${variant}: the keyboard toggles a group with Enter and Space, and Everything selects every category`, async ({ page }) => {
      await open(page, `rail=${variant}`);
      await ico(page, "food").focus();
      await page.keyboard.press("Enter");
      await expect(ico(page, "food")).toHaveAttribute("aria-pressed", "false");
      await expect(ico(page, "food")).toBeFocused();
      await page.keyboard.press("Space");
      await expect(ico(page, "food")).toHaveAttribute("aria-pressed", "true");
      await everything(page).click();
      await expect(everything(page)).toHaveAttribute("aria-pressed", "true");
      await expect(ico(page, "transport")).toHaveAttribute("aria-pressed", "true");
      expect(await saved(page)).toHaveLength(await page.evaluate(() => ALL_OVERVIEW_FILTER_KEYS.size));
    });
  }

  test("C0 names the group last tapped and swaps the strip for the full pill grid with Labels, and back", async ({ page }) => {
    await open(page, "rail=c0");
    const caption = page.locator("#inspectorBody .rail-caption");
    await expect(caption).toHaveText("Tap an icon to show or hide a category");
    await ico(page, "nature").click();
    await expect(caption).toHaveText("Nature · 0 of 3 shown");
    await page.getByRole("button", { name: "Labels ▼" }).click();
    await expect(page.locator("#inspectorBody .rail-ico")).toHaveCount(0);
    const pills = page.locator("#inspectorBody .rail-pills--wrap .rail-pill");
    await expect(pills).toHaveCount(GROUPS.length + 1);
    const railBox = await rail(page).boundingBox();
    for (let index = 0; index < GROUPS.length + 1; index += 1) {
      const box = await pills.nth(index).boundingBox();
      expect(box.x + box.width, `pill ${index} fits without sideways scrolling`).toBeLessThanOrEqual(railBox.x + railBox.width + 1);
    }
    await expect(page.getByRole("button", { name: "Hide labels ▲" })).toBeFocused();
    await pills.filter({ hasText: "Nature" }).click();
    expect(await saved(page)).toEqual(["campsites", "churches", "cows", "events", "ponds_streams", "pubs", "trees"]);
    await page.getByRole("button", { name: "Hide labels ▲" }).click();
    await expect(page.locator("#inspectorBody .rail-ico")).toHaveCount(GROUPS.length);
    await expect(page.getByRole("button", { name: "Labels ▼" })).toBeVisible();
  });

  for (const variant of ["c1", "c4"]) {
    test(`${variant}: labels sit under the icons, fold away when the list scrolls down and return when it scrolls up`, async ({ page }) => {
      await open(page, `rail=${variant}`);
      const labels = page.locator("#inspectorBody .rail-ico-lbl");
      await expect(labels.first()).toBeVisible();
      await expect(labels.nth(0)).toHaveText("Nature");
      const resting = await railHeight(page);
      await scrollListTo(page, 400);
      await expect(rail(page)).toHaveClass(/is-compact/);
      await expect(labels.first()).toBeHidden();
      await expect.poll(() => railHeight(page)).toBeLessThan(resting - 8);
      // The change of height must not scroll the list again: it holds still, and stays compact.
      const held = await page.evaluate(() => document.querySelector(".inspector-scroll").scrollTop);
      await waitForFrames(page, 30);
      expect(await page.evaluate(() => document.querySelector(".inspector-scroll").scrollTop)).toBe(held);
      await expect(rail(page)).toHaveClass(/is-compact/);
      for (const key of GROUPS) expect((await ico(page, key).boundingBox()).height).toBeGreaterThanOrEqual(44);
      // A small step back is not enough to bring the labels back; a deliberate scroll up is.
      await railListening(page);
      await scrollListTo(page, held - 10);
      await waitForFrames(page, 5);
      await expect(rail(page)).toHaveClass(/is-compact/);
      await scrollListTo(page, held - 60);
      await expect(rail(page)).not.toHaveClass(/is-compact/);
      await expect(labels.first()).toBeVisible();
      await expect.poll(() => railHeight(page)).toBeGreaterThan(resting - 2);
    });
  }

  for (const variant of ["c2", "c4"]) {
    test(`${variant}: tapping an icon toggles the group and opens a card whose chips switch single subtypes`, async ({ page }) => {
      await open(page, `rail=${variant}`);
      await expect(peek(page)).toHaveCount(0);
      await ico(page, "nature").click();
      // The group went off, yet its card is open and still lets the reader switch single subtypes on.
      await expect(ico(page, "nature")).toHaveAttribute("aria-pressed", "false");
      await expect(peek(page)).toBeVisible();
      await expect(peek(page)).toHaveAccessibleName("Nature categories");
      await expect(peek(page).locator("b")).toHaveText("Nature");
      await expect(peek(page).locator(".rail-peek-count")).toHaveText("0 of 3 shown");
      await expect(ico(page, "nature").locator(".rail-ico-dot")).toBeVisible();
      await expect(peek(page).getByRole("button")).toHaveText(["×", "Trees", "Cows", "Ponds & streams"]);
      await chip(page, "Cows").click();
      await expect(chip(page, "Cows")).toHaveAttribute("aria-pressed", "true");
      await expect(chip(page, "Trees")).toHaveAttribute("aria-pressed", "false");
      await expect(peek(page).locator(".rail-peek-count")).toHaveText("1 of 3 shown");
      await expect(ico(page, "nature")).toHaveAttribute("aria-pressed", "true");
      await expect(ico(page, "nature")).toHaveAccessibleName("Nature: 1 of 3 categories shown");
      expect(await saved(page)).toEqual(["campsites", "churches", "cows", "events", "pubs"]);
      await expect(page.locator('#inspectorBody [data-overview-type="cow"]').first()).toBeVisible();
      await expect(page.locator('#inspectorBody [data-overview-type="tree"]')).toHaveCount(0);
      await chip(page, "Cows").click();
      await expect(peek(page).locator(".rail-peek-count")).toHaveText("0 of 3 shown");
      expect(await saved(page)).toEqual(["campsites", "churches", "events", "pubs"]);
    });

    test(`${variant}: the card closes with ×, with Escape, and when the list scrolls down, and its controls take focus`, async ({ page }) => {
      await open(page, `rail=${variant}`);
      await ico(page, "food").click();
      await expect(peek(page)).toBeVisible();
      await peek(page).getByRole("button", { name: "Close Food categories" }).click();
      await expect(peek(page)).toHaveCount(0);
      await expect(ico(page, "food")).toBeFocused();
      await ico(page, "food").click();
      await expect(peek(page)).toBeVisible();
      // Tapping Food on again switched all four of its subcategories on.
      await expect(chip(page, "Cafés")).toHaveAttribute("aria-pressed", "true");
      await chip(page, "Cafés").focus();
      await expect(chip(page, "Cafés")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(chip(page, "Cafés")).toHaveAttribute("aria-pressed", "false");
      await expect(chip(page, "Cafés")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(peek(page)).toHaveCount(0);
      await expect(ico(page, "food")).toBeFocused();
      await ico(page, "locations").click();
      await expect(peek(page)).toBeVisible();
      await scrollListTo(page, 400);
      await expect(peek(page)).toHaveCount(0);
      await expect(ico(page, "locations")).toHaveAttribute("aria-pressed", "false");
    });
  }

  test("C2: switching the last subtype of the only chosen category off selects Everything rather than saving an empty set", async ({ page }) => {
    // The card's chips are only reachable with other categories on, so this drives the chip's own handler
    // from a saved set of one subtype, the state a shared ?show= link or an old session can leave behind.
    await page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ filters: ["trees"] })), FILTER_KEY);
    await open(page, "rail=c2");
    await expect(ico(page, "nature")).toHaveAccessibleName("Nature: 1 of 3 categories shown");
    await expect(ico(page, "transport")).toHaveAttribute("aria-pressed", "false");
    await page.evaluate(() => toggleRailSubfilter("trees"));
    await expect(everything(page)).toHaveAttribute("aria-pressed", "true");
    await expect(ico(page, "transport")).toHaveAttribute("aria-pressed", "true");
    expect(await saved(page)).toHaveLength(await page.evaluate(() => ALL_OVERVIEW_FILTER_KEYS.size));
  });

  test("C3: pressing and sliding names each category under the finger and toggles nothing on release, while a tap toggles", async ({ page }) => {
    await open(page, "rail=c3");
    const bubble = page.locator("#inspectorBody .rail-bubble");
    await expect(page.locator("#inspectorBody .rail-caption")).toHaveText("Tap to show or hide · press and slide to read the names");
    await expect(page.locator("#inspectorBody .rail-strip")).toHaveCSS("touch-action", "pan-y");
    await expect(bubble).toBeHidden();
    const centre = async (key) => { const box = await ico(page, key).boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
    const nature = await centre("nature");
    const history = await centre("history");
    await page.mouse.move(nature.x, nature.y);
    await page.mouse.down();
    await expect(bubble).toHaveText("Nature · 2/3 shown");
    await page.mouse.move(history.x, history.y, { steps: 8 });
    await expect(bubble).toHaveText("History · off");
    // The bubble floats above the icon under the finger.
    const bubbleBox = await bubble.boundingBox();
    expect(bubbleBox.y + bubbleBox.height).toBeLessThanOrEqual((await ico(page, "history").boundingBox()).y);
    await page.mouse.up();
    await expect(bubble).toBeHidden();
    await expect(ico(page, "history")).toHaveAttribute("aria-pressed", "false");
    await expect(ico(page, "nature")).toHaveAttribute("aria-pressed", "true");
    expect(await saved(page)).toBeNull();
    // Sliding away and back to where the press began still toggles nothing.
    await page.mouse.move(nature.x, nature.y);
    await page.mouse.down();
    await page.mouse.move(history.x, history.y, { steps: 6 });
    await page.mouse.move(nature.x, nature.y, { steps: 6 });
    await page.mouse.up();
    await expect(ico(page, "nature")).toHaveAttribute("aria-pressed", "true");
    expect(await saved(page)).toBeNull();
    // A plain tap toggles.
    await ico(page, "history").click();
    await expect(ico(page, "history")).toHaveAttribute("aria-pressed", "true");
    expect(await saved(page)).toContain("historic");
    await ico(page, "history").focus();
    await page.keyboard.press("Enter");
    await expect(ico(page, "history")).toHaveAttribute("aria-pressed", "false");
  });

  test("a subcategory landing keeps today's rail whichever variant is chosen", async ({ page }) => {
    await open(page, "rail=c1");
    await expect(page.locator("#inspectorBody .rail-exp--c1")).toBeVisible();
    await page.evaluate(() => navigateInApp("/nearby/nature/"));
    await expect(page.locator('#inspectorBody .rail-pill[data-rail-key="trees"]')).toBeVisible();
    await expect(page.locator("#inspectorBody .rail-exp")).toHaveCount(0);
  });

  test("the choice survives reload and moving between screens, and ?rail=default clears it and the switcher", async ({ page }) => {
    await open(page, "rail=c2");
    await expect(page.locator("#inspectorBody .rail-exp--c2")).toBeVisible();
    await page.reload();
    await expect(page.locator("#inspectorBody .rail-exp--c2")).toBeVisible();
    await expect(switcher(page)).toBeVisible();
    await page.locator("#settingsToggle").click();
    await page.locator("#nearbyToggle").click();
    await expect(page.locator("#inspectorBody .rail-exp--c2")).toBeVisible();
    await gotoAndWaitForMap(page, "/nearby?rail=default");
    await expect(page.locator("#inspectorBody .rail-pill").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .rail-exp")).toHaveCount(0);
    await expect(switcher(page)).toHaveCount(0);
    await page.reload();
    await expect(page.locator("#inspectorBody .rail-pill").first()).toBeVisible();
    await expect(switcher(page)).toHaveCount(0);
  });

  test("the floating switcher steps through default and C0-C4 above the bottom nav, and keeps the pills' own behaviour on default", async ({ page }) => {
    await open(page, "rail=c0");
    const label = switcher(page).locator(".rail-switcher-label");
    await expect(label).toHaveText("C0 · Icon strip");
    await switcher(page).getByRole("button", { name: "Next rail variant" }).click();
    await expect(label).toHaveText("C1 · Labelled tab-bar");
    await expect(page.locator("#inspectorBody .rail-exp--c1")).toBeVisible();
    await switcher(page).getByRole("button", { name: "Next rail variant" }).click();
    await expect(label).toHaveText("C2 · Icon strip + peek card");
    await switcher(page).getByRole("button", { name: "Previous rail variant" }).click();
    await switcher(page).getByRole("button", { name: "Previous rail variant" }).click();
    await switcher(page).getByRole("button", { name: "Previous rail variant" }).click();
    await expect(label).toHaveText("Default · Pill rail");
    await expect(page.locator("#inspectorBody .rail-pill").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .rail-exp")).toHaveCount(0);
    await expect(switcher(page)).toBeVisible();
    await page.locator('#inspectorBody .rail-pill[data-rail-key="food"]').click();
    await expect(page.locator('#inspectorBody .rail-pill[data-rail-key="food"]')).toHaveAttribute("aria-pressed", "false");
    await switcher(page).getByRole("button", { name: "Next rail variant" }).click();
    await expect(ico(page, "food")).toHaveAttribute("aria-pressed", "false");
    const bar = await page.locator(".inspector-actions").boundingBox();
    const pill = await switcher(page).boundingBox();
    const viewport = page.viewportSize();
    expect(Math.abs(pill.x + pill.width / 2 - viewport.width / 2)).toBeLessThan(2);
    // On the phone layout the bottom nav sits under it; on desktop the nav is at the top. Either way they never overlap.
    expect(pill.y >= bar.y + bar.height || pill.y + pill.height <= bar.y, "switcher does not cover the nav").toBe(true);
  });

  test.describe("screen states", () => {
    const shot = async (page, name) => {
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(name, { fullPage: false });
    };

    test("snapshot: nearby rail variant C0 icon strip", async ({ page }) => {
      await open(page, "rail=c0");
      await expect(page.locator("#inspectorBody .rail-ico")).toHaveCount(GROUPS.length);
      await shot(page, "nearby-rail-c0-icon-strip.png");
    });

    test("snapshot: nearby rail variant C0 labels expanded", async ({ page }) => {
      await open(page, "rail=c0");
      await page.getByRole("button", { name: "Labels ▼" }).click();
      await expect(page.locator("#inspectorBody .rail-pills--wrap .rail-pill")).toHaveCount(GROUPS.length + 1);
      await shot(page, "nearby-rail-c0-labels-expanded.png");
    });

    test("snapshot: nearby rail variant C1 labelled tab-bar", async ({ page }) => {
      await open(page, "rail=c1");
      await expect(page.locator("#inspectorBody .rail-ico-lbl").first()).toBeVisible();
      await shot(page, "nearby-rail-c1-labelled.png");
    });

    test("snapshot: nearby rail variant C1 compact after scrolling the list", async ({ page }) => {
      await open(page, "rail=c1");
      await scrollListTo(page, 400);
      await expect(rail(page)).toHaveClass(/is-compact/);
      await expect(page.locator("#inspectorBody .rail-ico-lbl").first()).toBeHidden();
      await railListening(page);
      await shot(page, "nearby-rail-c1-compact.png");
    });

    test("snapshot: nearby rail variant C2 icon strip", async ({ page }) => {
      await open(page, "rail=c2");
      await expect(page.locator("#inspectorBody .rail-ico")).toHaveCount(GROUPS.length);
      await shot(page, "nearby-rail-c2-icon-strip.png");
    });

    test("snapshot: nearby rail variant C2 peek card open", async ({ page }) => {
      await open(page, "rail=c2");
      await ico(page, "nature").click();
      await expect(peek(page)).toBeVisible();
      await shot(page, "nearby-rail-c2-peek-open.png");
    });

    test("snapshot: nearby rail variant C3 press and slide strip", async ({ page }) => {
      await open(page, "rail=c3");
      await expect(page.locator("#inspectorBody .rail-caption")).toHaveText("Tap to show or hide · press and slide to read the names");
      await shot(page, "nearby-rail-c3-strip.png");
    });

    test("snapshot: nearby rail variant C3 name bubble while sliding", async ({ page }) => {
      await open(page, "rail=c3");
      const box = await ico(page, "history").boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await expect(page.locator("#inspectorBody .rail-bubble")).toHaveText("History · off");
      await shot(page, "nearby-rail-c3-name-bubble.png");
      await page.mouse.up();
    });

    test("snapshot: nearby rail variant C4 labelled tab-bar", async ({ page }) => {
      await open(page, "rail=c4");
      await expect(page.locator("#inspectorBody .rail-ico-lbl").first()).toBeVisible();
      await shot(page, "nearby-rail-c4-labelled.png");
    });

    test("snapshot: nearby rail variant C4 peek card open", async ({ page }) => {
      await open(page, "rail=c4");
      await ico(page, "food").click();
      await expect(peek(page)).toBeVisible();
      await shot(page, "nearby-rail-c4-peek-open.png");
    });
  });
});
