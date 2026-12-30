/**
 * The in-app town context: /places/<slug>/walks/ (the town sheet with the Walks chip), the walk cards and their progress
 * ring, the "Located in" and "On the <walk>" rows on a place, and the town picker.
 * spec/spec-data-rendering.md "Town sheet and Walks", spec/spec-marketing.md section 6.8.
 */

const { test, expect } = require("@playwright/test");
const { contrastOver } = require("./contrast-audit");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, settleCamera, expectAbove } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const SHEET_TITLE = "#inspectorTitle";

async function open(page, urlPath, { progress = null, onlyWalks = null } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  if (onlyWalks) {
    // Every town now has a walk through it: a "no walks" town needs a smaller walks file.
    await page.route("**/data/walks-trails.json", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ walks: [] }) }));
    await page.route("**/data/walks.json", async (route) => {
      const response = await route.fetch();
      const doc = await response.json();
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...doc, walks: doc.walks.filter((walk) => onlyWalks.includes(walk.id)) }) });
    });
  }
  if (progress) {
    await page.addInitScript((value) => localStorage.setItem("ff-walk-progress-v1", JSON.stringify(value)), progress);
  }
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

async function openCarpenters(page) {
  await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((candidate) => placeTitle(candidate) === "Carpenters Arms"))));
}

test.describe("town sheet and walks", () => {
  test("the Loughton walk list shows its cards, their pictures and chips, and a tile opens the walk with the same coin count", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    await test.step("/places/loughton/walks/ shows the town sheet with the Walks tab current and the walk cards", async () => {
      await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
      await expect(page.locator("#inspectorBody .nearby-walks h3")).toHaveText("Walks in Loughton");
      // The Walks tab of the town's About | Nearby | Walks strip is the current one (the rail has no Walks chip).
      await expect(page.locator("#inspectorBody .town-tab[data-town-tab='walks']")).toHaveAttribute("aria-current", "page");
      await expect(page.locator("#inspectorBody .town-tab[data-town-tab='places']")).not.toHaveAttribute("aria-current", "page");
      const titles = await page.locator("#inspectorBody .walk-card-title").allTextContents();
      expect(titles).toContain("Loughton pub crawl");
      expect(titles).not.toContain("Epping pub crawl");
      await expect(page.locator("#inspectorBody .walk-card-meta").first()).toHaveText(/^\d+ stops · [\d.]+ km · about (\d+ min|\d+ hr)/);
      // A walk nobody has started shows no progress at all (no "Not started" pill).
      await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
      await expect(page.locator("#inspectorBody .walk-progress")).toHaveCount(0);
      await expect(page.getByText("Not started")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Place page" })).toHaveCount(0);
      await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
    });
    await test.step("a walk card's preview draws a thin route over a faded map backdrop", async () => {
      const style = await page.locator("#inspectorBody .walk-card").first().evaluate((card) => {
        const route = getComputedStyle(card.querySelector(".walk-map-route"));
        const casing = getComputedStyle(card.querySelector(".walk-map-route-casing"));
        return { routeWidth: parseFloat(route.strokeWidth), casingWidth: parseFloat(casing.strokeWidth), backdrop: parseFloat(getComputedStyle(card.querySelector(".walk-map-back")).opacity) };
      });
      expect(style.routeWidth, "the route line is thin: narrower than its casing").toBeLessThan(style.casingWidth);
      expect(style.routeWidth, "and thinner than the old heavy line").toBeLessThan(3);
      expect(style.backdrop, "the backdrop is faded").toBeLessThan(0.6);
    });
    await test.step("each walk card is full width with a map preview drawn from the forest's own data, the walk icon on it, and its towns", async () => {
      const card = page.locator("#inspectorBody .walk-card", { hasText: "Loughton pub crawl" });
      await expect(card).toBeVisible();
      const sizes = await card.evaluate((el) => {
        const list = el.closest(".walk-list").getBoundingClientRect();
        const map = el.querySelector(".walk-card-map").getBoundingClientRect();
        return { cardWidth: el.getBoundingClientRect().width, listWidth: list.width, mapWidth: map.width, mapHeight: map.height };
      });
      expect(sizes.cardWidth).toBeGreaterThanOrEqual(sizes.listWidth - 1);
      expect(sizes.mapWidth).toBeGreaterThanOrEqual(sizes.cardWidth - 3);
      expect(sizes.mapHeight).toBeGreaterThan(100);
      await expect(card.locator(".walk-card-icon .app-icon")).toBeVisible();
      // The icon sits in the foot beside the title, not over the map's route.
      const iconBox = await card.locator(".walk-card-icon").boundingBox();
      const mapBox = await card.locator(".walk-card-map").boundingBox();
      expect(iconBox.y, "the badge starts on the map preview").toBeLessThan(mapBox.y + mapBox.height);
      expect(iconBox.y + iconBox.height, "and runs on below its bottom edge, onto the foot").toBeGreaterThan(mapBox.y + mapBox.height);
      expect(iconBox.x + iconBox.width / 2, "the badge sits on the right").toBeGreaterThan(mapBox.x + mapBox.width / 2);
      expect(iconBox.y + iconBox.height / 2, "its centre is exactly on the map's bottom edge").toBeCloseTo(mapBox.y + mapBox.height, 0);
      const titleBox = await card.locator(".walk-card-title").boundingBox();
      expect(titleBox.y - (mapBox.y + mapBox.height), "the walk name sits directly below the map").toBeLessThan(20);
      await expect(card.locator(".walk-card-title")).toHaveText("Loughton pub crawl");
      // Real background detail: shapes from the forest, water, road and path data sit behind the route.
      await page.waitForFunction(() => document.querySelectorAll('.walk-card[data-walk-id="loughton-pub-crawl"] .walk-map-back path').length > 3);
    });
    await test.step("a walk crossing several places shows no place shields or names on its card", async () => {
      const card = page.locator('#inspectorBody .walk-card[data-walk-id="turpins-trail"]');
      await card.scrollIntoViewIfNeeded();
      await expect(card.locator(".walk-card-title")).toContainText("Turpin");
      await expect(card.locator(".walk-card-meta")).toBeVisible();
      // The card foot carries only the walk's coin chip (coin image and its +N); no place shield images or names.
      await expect(card.locator(".walk-card-foot img:not(.walk-coin-img)"), "no shield images in the card foot").toHaveCount(0);
      await expect(card).not.toContainText("High Beach");
      await expect(card).not.toContainText("Loughton");
      await expect(card.locator(".walk-card-foot .walk-card-coin-total")).toHaveText(/^\+\d+$/);
      const fit = await card.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(fit.scroll).toBeLessThanOrEqual(fit.client);
    });
    await test.step("a walk tile's difficulty and coin chips are the same size as each other", async () => {
      await coinTileReady(page);
      const boxes = await page.locator(`${GOLDEN_HILL} .walk-card-chips > span`).evaluateAll((chips) => chips.map((chip) => {
        const box = chip.getBoundingClientRect();
        return { cls: chip.className, h: Math.round(box.height), text: chip.textContent.trim() };
      }));
      const difficulty = boxes.find((chip) => /difficulty/.test(chip.cls));
      const coins = boxes.find((chip) => /walk-card-coin-total/.test(chip.cls));
      expect(difficulty.text).toBe("Moderate");
      expect(coins.h).toBe(difficulty.h);
    });
    await test.step("a walk tile shows the coin total with the coin image, and the walk's page shows the same count", async () => {
      await coinTileReady(page);
      const chip = page.locator(`${GOLDEN_HILL} .walk-card-coin-total`);
      await expect(chip.locator("img.walk-coin-img")).toBeVisible();
      const tileText = (await chip.innerText()).trim();
      expect(tileText).toMatch(/^\+3$/);
      await page.locator(GOLDEN_HILL).click();
      const badge = page.locator("#inspectorBody .walk-coins-badge");
      await expect(badge).toBeVisible();
      await expect(badge.locator("img.walk-coin-img")).toBeVisible();
      await expect(badge).toContainText(tileText);
    });
  });

  for (const [visitor, keys] of [
    ["a fresh visitor", {}],
    ["a returning visitor who declined location and cookies", { "forest-finds-onboarding-v1": "done", "ff-location-v1": "declined", "ff-cookie-consent": "denied" }],
  ]) {
    test(`the places map frames the towns to fill the open map above the sheet on a phone (${visitor})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript((entries) => {
        for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
      }, keys);
      await open(page, "/places/");
      await waitForUiToSettle(page);
      const sheetBox = await page.locator("#inspector").boundingBox();
      const sheetTop = sheetBox.y;
      expect(sheetBox.height / 844, "the sheet is about half the screen").toBeGreaterThan(0.45);
      expect(sheetBox.height / 844).toBeLessThan(0.55);
      const frame = await page.evaluate(() => {
        const dpr = pixelRatio();
        const open = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        const points = allTownsFitPoints().map((point) => worldToScreen(point));
        const xs = points.map((point) => point.x / dpr);
        const ys = points.map((point) => point.y / dpr);
        return {
          minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys),
          openTop: open.y / dpr, openBottom: (open.y + open.height) / dpr, openLeft: open.x / dpr, openRight: (open.x + open.width) / dpr, openHeight: open.height / dpr,
        };
      });
      expect((frame.maxY - frame.minY) / frame.openHeight, "towns fill the open height").toBeGreaterThanOrEqual(0.75);
      expect(frame.minY, "the towns sit inside the visible map").toBeGreaterThanOrEqual(frame.openTop - 1);
      expect(frame.maxY, "the towns sit above the sheet").toBeLessThanOrEqual(Math.min(frame.openBottom, sheetTop) + 1);
      expect(frame.minX).toBeGreaterThanOrEqual(frame.openLeft - 1);
      expect(frame.maxX).toBeLessThanOrEqual(frame.openRight + 1);
    });
  }

  test.describe("with a location", () => {
    test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });

  test("the town sheet opens at about half the screen, with the header, rail and first walk card in view, and keeps its height when a filter is tapped", async ({ page }) => {
    for (const size of [{ width: 390, height: 844 }, { width: 360, height: 640 }]) {
      await page.setViewportSize(size);
      await open(page, "/places/loughton/walks/");
      // The first-run location card is out of the way here (the sheet has the same height with or without it).
      await page.evaluate(() => { const card = document.getElementById("consentBanner"); if (card) card.hidden = true; });
      const sheet = page.locator("#inspector");
      await expect(sheet).toBeVisible();
      if (size.width > 760) continue;
      const fraction = async () => (await sheet.evaluate((el) => el.getBoundingClientRect().height)) / size.height;
      await expect.poll(fraction, `${size.width}x${size.height}: about half the screen`).toBeGreaterThan(0.4);
      expect(await fraction()).toBeLessThan(0.6);
      const within = async (locator) => {
        const box = await locator.boundingBox();
        const frame = await sheet.boundingBox();
        expect(box, "visible").not.toBeNull();
        expect(box.y).toBeGreaterThanOrEqual(frame.y - 0.5);
        expect(box.y + Math.min(box.height, 24), "at least the top of it is inside the sheet").toBeLessThanOrEqual(frame.y + frame.height + 0.5);
      };
      await within(page.locator(SHEET_TITLE));
      await within(page.locator("#inspectorBody .filter-rail"));
      // On the short phone the first card may begin below the half-height sheet and is reached by scrolling.
      // The tab strip (About | Nearby | Walks) is part of the first view at both phone sizes.
      await within(page.locator("#inspectorBody .town-tab").first());
      const before = await sheet.evaluate((el) => el.getBoundingClientRect().height);
      await page.locator('#inspectorBody .rail-ico[data-rail-key="food"]').click();
      await settleCamera(page);
      expect(await sheet.evaluate((el) => el.getBoundingClientRect().height), "tapping a filter leaves the sheet's height alone").toBeCloseTo(before, 0);
    }
  });

  for (const size of [{ width: 390, height: 844 }, { width: 360, height: 640 }, { width: 1280, height: 900 }]) {
    test(`the town header's sign and name are not covered by the drag handle (${size.width}x${size.height})`, { tag: size.width === 1280 ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, "/places/loughton/");
      const hit = await page.evaluate(() => {
        const topmost = (selector) => {
          const el = document.querySelector(selector);
          const box = el.getBoundingClientRect();
          const found = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return { reachable: found === el || el.contains(found), top: box.top };
        };
        const handle = document.getElementById("inspectorDragHandle").getBoundingClientRect();
        return { name: topmost("#inspectorTitle .town-sheet-name"), sign: topmost(".inspector-title-section .town-sheet-icon"), handleBottom: handle.bottom };
      });
      expect(hit.name.reachable, "the town name takes the tap").toBe(true);
      expect(hit.sign.reachable, "the sign is not under the handle").toBe(true);
      expect(hit.sign.top, "the whole sign sits below the handle").toBeGreaterThanOrEqual(hit.handleBottom - 0.5);
      // The click opens the town picker (a navigation): only the phone sizes, where the handle could have covered the name, need it.
      if (size.width < 600) await page.locator("#inspectorTitle .town-sheet-name").click({ timeout: 3000, noWaitAfter: true });
    });
  }

  test("arriving at a town from the towns map centres on that town alone, and the header does not say how far you are", async ({ page }) => {
    await open(page, "/places/loughton/");
    await page.locator("#inspectorTitle .town-sheet-name").click();
    await tapTown(page, "epping");
    await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
    await expect(page.locator("#inspectorType [data-town-away]")).toHaveCount(0);
    await page.evaluate(() => draw());
    await settleMapIconsAndDraw(page);
    const offset = await page.evaluate(() => {
      const town = loadedTownBySlug("epping");
      const box = els.canvas.getBoundingClientRect();
      const factor = box.width / state.canvasLogicalWidth;
      const sheet = els.inspector.getBoundingClientRect();
      const bottomSheet = isBottomSheetLayout();
      const visible = bottomSheet ? { left: 0, top: 0, right: window.innerWidth, bottom: sheet.top } : { left: 0, top: 0, right: sheet.left, bottom: window.innerHeight };
      const at = worldToScreen(projectLonLat(town.centre.lon, town.centre.lat));
      const x = box.left + at.x * factor;
      const y = box.top + at.y * factor;
      return { dx: Math.abs(x - (visible.left + visible.right) / 2) / (visible.right - visible.left), dy: Math.abs(y - (visible.top + visible.bottom) / 2) / (visible.bottom - visible.top) };
    });
    expect(offset.dx, "the town centre sits mid-screen across").toBeLessThan(0.2);
    expect(offset.dy, "the town centre sits mid-screen down").toBeLessThan(0.2);
  });

  test("the way back from a browsed spot on a town view says 'Back to <Town>', not 'Use my location'", async ({ page }) => {
    await open(page, "/places/loughton/");
    await page.evaluate(() => {
      const town = loadedTownBySlug("loughton");
      setNearbyAnchor(town.centre.lat + 0.004, town.centre.lon + 0.004, projectLonLat(town.centre.lon + 0.004, town.centre.lat + 0.004), "a spot");
      updateNearbyAnchorBar();
    });
    const reset = page.locator('#nearbyAnchorBar [data-action="reset-nearby-anchor"]');
    await expect(reset).toBeVisible();
    await expect(reset).toContainText("Back to Loughton");
  });

  test("the header shows no distance chip, inside the town's area or outside it", async ({ page, context }) => {
    // About 1 km north of Loughton's centre, still inside its border.
    await context.setGeolocation({ latitude: 51.6572, longitude: 0.0556, accuracy: 10 });
    await open(page, "/places/loughton/");
    await expect(page.locator("#inspectorType [data-town-away]")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .town-about .list-cta-link[data-explore-forest]")).toBeVisible();
    await expect(page.locator("#inspectorType .list-cta-link[data-explore-forest]")).toHaveCount(0);
    // Outside the area there is still no distance in the header.
    await context.setGeolocation({ latitude: 51.6415, longitude: 0.0780, accuracy: 10 });
    await open(page, "/places/epping/");
    await expect(page.locator("#inspectorType [data-town-away]")).toHaveCount(0);
  });
  });

  test("the /places/loughton/walks/ address opens the live walks list, with progress on the walk you started", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-walk-progress-v1", JSON.stringify({ "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } })));
    await page.goto("/places/loughton/walks/");
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks() && loadedTowns());
    await waitForUiToSettle(page);
    await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    await expect(page.locator("#inspectorBody .walk-card-title", { hasText: "Loughton pub crawl" })).toBeVisible();
    await expect(page.locator("#inspectorBody .walk-progress-ring").first()).toBeVisible();
  });

  test("an unknown town's address, and the old ?town= query, are ordinary Nearby", async ({ page }) => {
    for (const address of ["/places/atlantis/walks/", "/nearby?town=loughton"]) {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, address);
      await page.waitForFunction(() => loadedTowns());
      await waitForUiToSettle(page);
      // Forest-wide Nearby: the app's title, with the shared section strip on its Nearby tab.
      await expect(page.locator(SHEET_TITLE)).toHaveText("Epping Forest Finds");
      await expect(page.locator("#inspectorBody [aria-current=page]").first()).toHaveText("Nearby");
      await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
    }
  });

  test("a walk card's progress ring reads the stored progress", async ({ page }) => {
    await open(page, "/places/loughton/walks/", { progress: { "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } } });
    const card = page.locator('#inspectorBody .walk-card[data-walk-id="loughton-pub-crawl"]');
    await expect(card.locator(".walk-progress-text")).toHaveText("1/5");
    // The ring sits in the map's top-right corner, clear of the title block.
    const corner = await card.evaluate((el) => {
      const map = el.querySelector(".walk-card-map").getBoundingClientRect();
      const ring = el.querySelector(".walk-progress-ring").getBoundingClientRect();
      return { right: map.right - ring.right, top: ring.top - map.top, inside: ring.bottom <= map.bottom };
    });
    expect(corner.inside).toBe(true);
    expect(corner.right).toBeLessThan(20);
    expect(corner.top).toBeLessThan(20);
    await expect(card.locator(".walk-progress-ring")).toHaveAttribute("aria-label", "1 of 5 stops reached");
  });

  test("a town with no walks says so on its Walks tab", async ({ page }) => {
    await open(page, "/places/theydon-bois/walks/", { onlyWalks: ["loughton-pub-crawl"] });
    await test.step("a town with no walks says so and offers the picker and links nowhere else", async () => {
      await expect(page.locator("#inspectorBody .nearby-walks .empty")).toHaveText("No walks pass through Theydon Bois yet.");
      await expect(page.locator("#inspectorBody .nearby-walks a")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Choose another place" })).toBeVisible();
    });
    await test.step("an empty town's walks tab shows the forest sign and a friendly line, and an error sits on the town notice surface", async () => {
      const section = page.locator("#inspectorBody .nearby-walks");
      await expect(section.locator("h3")).toHaveText("Walks in Theydon Bois");
      await expect(section.locator(".walks-empty img")).toHaveAttribute("src", /epping-forest-sign/);
      await expect(section.locator(".walks-empty-hint")).toContainText("Try another place");
    });
  });

  // Woodford is served only by trail walks, so without their file it has none to list.
  async function openTrailOnlyTown(page) {
    await skipOnboarding(page);
    await mockCowApi(page);
    let up = false;
    await page.route("**/data/walks-trails.json", (route) => (up ? route.continue() : route.abort()));
    await gotoAndWaitForMap(page, "/places/woodford/walks/");
    await page.waitForFunction(() => loadedTowns() && loadedWalks());
    await waitForUiToSettle(page);
    return { release: () => { up = true; } };
  }

  // Loughton has quest walks of its own, so without the trail file it still has cards to open.
  async function openTownOfflineWithoutTrails(page) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }));
    await page.route("**/data/walks-trails.json", (route) => route.abort());
    await gotoAndWaitForMap(page, "/places/loughton/walks/");
    await page.waitForFunction(() => loadedTowns() && loadedWalks());
    await waitForUiToSettle(page);
  }

  const SOME_MISSING_OFFLINE = "You're offline. Some walks may be missing until you're back online.";

  test("offline, a town's Walks tab with walks to open says some may be missing, not that walk details are waiting", async ({ page }) => {
    await openTownOfflineWithoutTrails(page);
    const body = page.locator("#inspectorBody");
    await expect(body.getByText(SOME_MISSING_OFFLINE)).toBeVisible();
    await expect(body).not.toContainText("Walk details load when you're back online.");
    await expect(body.locator(".walk-card[data-walk-id]").first()).toBeVisible();
  });

  test("snapshot: town walks list offline with some walks missing", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openTownOfflineWithoutTrails(page);
    await expect(page.locator("#inspectorBody").getByText(SOME_MISSING_OFFLINE)).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-town-offline-some-missing.png");
  });

  test("a town served only by trail walks says some walks could not be loaded, not that there are none, and Retry brings them", async ({ page }) => {
    const data = await openTrailOnlyTown(page);
    const section = page.locator("#inspectorBody .nearby-walks");
    await expect(section.getByText("Some walks couldn't be loaded.")).toBeVisible();
    await expect(section).not.toContainText("No walks pass through");
    data.release();
    await section.getByRole("button", { name: "Retry" }).click();
    await expect(section.locator(".walk-card").first()).toBeVisible();
    await expect(section).not.toContainText("couldn't be loaded");
  });

  test("Retry on a town's Walks tab says it is looking, and says again that the walks could not be loaded", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    let reads = 0;
    await page.route("**/data/walks.json", (route) => { reads += 1; return route.abort(); });
    await gotoAndWaitForMap(page, "/places/loughton/walks/");
    const spoken = page.locator("#inspectorStatus");
    await expect(spoken).toHaveText("Walks couldn't be loaded.");
    // The first read and the background one after it have both failed.
    await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
    await waitForUiToSettle(page);
    await spoken.evaluate((node) => {
      window.__spoken = [];
      new MutationObserver(() => { const text = node.textContent.trim(); if (text && window.__spoken.at(-1) !== text) window.__spoken.push(text); })
        .observe(node, { subtree: true, childList: true, characterData: true });
    });
    await page.locator("#inspectorBody").getByRole("button", { name: "Retry" }).click();
    // The panel's heading is said through the same region; only the walks lines matter here.
    await expect.poll(() => page.evaluate(() => window.__spoken.filter((text) => /walks/i.test(text)))).toEqual(["Finding walks\u2026", "Walks couldn't be loaded."]);
  });

  test("snapshot: town walks list with the trail walks missing, Woodford", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openTrailOnlyTown(page);
    await expect(page.locator("#inspectorBody").getByText("Some walks couldn't be loaded.")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-trails-missing-woodford.png");
  });

  test("a place inside a town links to the town page, and a walk stop links to its walk", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    await openCarpenters(page);
    await expect(page.locator(".place-detail").getByRole("heading", { name: "Located in" })).toBeVisible();
    const locatedIn = page.locator(".place-detail").getByRole("link", { name: /^Loughton/ });
    await expect(locatedIn).toContainText("Loughton");
    await expect(locatedIn).toHaveAttribute("href", "/places/loughton/");
    await expect(page.locator(".place-walk-row")).toContainText("On the Loughton pub crawl");
    await expect(page.locator(".place-walk-row")).toContainText(/Stop 4 of 5/);
    // The Walks section sits above Nearest, not at the foot of the screen.
    const walksHeading = page.locator(".place-detail h3.detail-section-heading", { hasText: "Walks" });
    const nearestHeading = page.locator(".place-detail h3.detail-section-heading", { hasText: "Nearest" });
    await expectAbove(walksHeading, nearestHeading);
    // Non-vacuous: the same scope does hold real controls (the walk row is one), and none of them is a save control.
    await expect(page.locator(".place-detail").getByRole("link", { name: /On the Loughton pub crawl/ })).toHaveCount(1);
    await expect(page.locator(".place-detail").getByText("See this walk")).toHaveCount(0);
    await expect(page.locator(".place-detail").getByRole("button", { name: /^(save|bookmark|favourite)/i })).toHaveCount(0);
    await Promise.all([page.waitForURL("**/places/loughton/"), page.locator(".place-detail").getByRole("link", { name: /^Loughton/ }).click()]);
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    await expect(page.locator(SHEET_TITLE)).not.toContainText("Carpenters Arms");
    await expect(page.locator(".place-detail")).toHaveCount(0);
  });

  const dialogName = { name: "Choose a place" };
  // Choosing a town is a map view: the bar is a region, and a tap inside a town's drawn area chooses it.
  async function tapTown(page, slug) {
    await page.waitForFunction(() => state.townChoosing === true);
    // The cookie banner sits over the map until it is answered.
    const decline = page.locator("#consentBannerDecline");
    if (await decline.isVisible()) await decline.evaluate((el) => el.click());
    await page.evaluate(() => draw());
    // A point inside the town's drawn area that the map really shows (not behind the panel or the bar), nearest its centre.
    const findArea = (townSlug) => {
      const town = loadedTownBySlug(townSlug);
      const centre = worldToScreen(projectLonLat(town.centre.lon, town.centre.lat));
      const rect = (els.mapStage || els.canvas).getBoundingClientRect();
      const dpr = pixelRatio();
      let best = null;
      for (let x = rect.left + 4; x < rect.right; x += 12) {
        for (let y = rect.top + 4; y < rect.bottom; y += 12) {
          const top = document.elementFromPoint(x, y);
          if (top !== els.canvas) continue;
          const hit = townAtScreenPoint({ x: (x - rect.left) * dpr, y: (y - rect.top) * dpr });
          if (!hit || hit.slug !== townSlug) continue;
          const distance = Math.hypot((x - rect.left) * dpr - centre.x, (y - rect.top) * dpr - centre.y);
          if (!best || distance < best.distance) best = { x, y, distance };
        }
      }
      return best;
    };
    await expect.poll(() => page.evaluate(findArea, slug), { message: `${slug}'s area is on show` }).not.toBeNull();
    const at = await page.evaluate(findArea, slug);
    await page.mouse.click(at.x, at.y);
  }

  test("choosing another town is a map view: Escape cancels, a tap on a town's area chooses it, the address follows", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    const opener = page.locator("#inspectorTitle .town-sheet-name");
    await opener.click();
    await expect(page.locator("body"), "the choosing map is open").toHaveClass(/town-choosing/);
    await expect(page.getByRole("button", { name: "Cancel" }), "no Cancel button: the tab strip is the way out").toHaveCount(0);
    await expect(page.getByRole("button", { name: "Show the whole forest" })).toHaveCount(0);
    await expect(page.getByRole("dialog", dialogName)).toHaveCount(0);
    await expect(page.getByText("Pick by name")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("body"), "the choosing map is closed").not.toHaveClass(/town-choosing/);
    await opener.click();
    await tapTown(page, "epping");
    await expect(page.locator("body"), "the choosing map is closed").not.toHaveClass(/town-choosing/);
    await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
    await expect(page).toHaveURL(/\/places\/epping\/$/);
  });

  test("Back closes the choosing map, and Forward opens it again", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    await test.step("Back from the choosing map restores the same town sheet and address with no extra history entry", async () => {
      const before = await page.evaluate(() => history.length);
      await page.locator("#inspectorTitle .town-sheet-name").click();
      await expect(page.locator("body"), "the choosing map is open").toHaveClass(/town-choosing/);
      await page.goBack();
      await expect(page.locator("body"), "the choosing map is closed").not.toHaveClass(/town-choosing/);
      await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
      await expect(page.locator("#inspectorBody .nearby-walks h3")).toHaveText("Walks in Loughton");
      await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
      await expect.poll(() => page.evaluate(() => history.length)).toBeLessThanOrEqual(before + 1);
    });
    await test.step("Forward onto the picker's own history entry opens the picker again rather than showing nothing", async () => {
      await page.locator("#inspectorTitle .town-sheet-name").click();
      await expect(page.locator("body"), "the choosing map is open").toHaveClass(/town-choosing/);
      await page.goBack();
      await expect(page.locator("body"), "the choosing map is closed").not.toHaveClass(/town-choosing/);
      await page.goForward();
      // The picker has no bar of its own (the places list beside the map is the choice), so it is the places list on the map.
      await expect(page).toHaveURL(/\/places\/$/);
      await expect(page.locator("[data-forest-town]").first()).toBeVisible();
      await expect(page.locator("body"), "the choosing map is open").toHaveClass(/town-choosing/);
    });
  });

  test("Escape on the Places map reached by Back from a chosen town returns to the town before it, not to a towns map over Nearby", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    await page.locator("#inspectorTitle .town-sheet-name").click();
    await tapTown(page, "epping");
    await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
    await waitForUiToSettle(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(page.locator("body")).toHaveClass(/town-choosing/);
    await waitForUiToSettle(page);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
    await expect(page.locator("body")).not.toHaveClass(/town-choosing/);
    await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    // Forward is the Places map again, and Back the town: no entry in between reopens the map over another address.
    await waitForUiToSettle(page);
    await page.goForward();
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(page.locator("body")).toHaveClass(/town-choosing/);
    await waitForUiToSettle(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
    await expect(page.locator("body")).not.toHaveClass(/town-choosing/);
  });

  test("with the location card showing, a place about to open inside a chosen town is fitted for the same half-screen sheet as everywhere else", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/");
    await page.evaluate(() => { const card = document.getElementById("consentBanner"); if (card) card.hidden = false; });
    await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((candidate) => placeTitle(candidate) === "Carpenters Arms"))));
    await expect(page.locator(".place-detail").getByRole("heading", { name: "Located in" })).toBeVisible();
    await waitForUiToSettle(page);
    // The place sheet is about to be drawn fresh (its town header not on it yet): the camera aims at the sheet it will have.
    const fraction = await page.evaluate(() => {
      document.querySelectorAll("#inspector .town-sheet-line").forEach((el) => el.remove());
      return settledExpandedInspectorRect().height / window.innerHeight;
    });
    expect(fraction, "about half the screen under the first-run card, the one shared height").toBeGreaterThan(0.4);
    expect(fraction).toBeLessThan(0.6);
  });

  test("tapping a town on the towns map moves the camera once, straight to that town", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    await page.locator("#inspectorTitle .town-sheet-name").click();
    await page.waitForFunction(() => state.townChoosing === true);
    await page.evaluate(() => {
      window.__moves = [];
      const original = moveCamera;
      moveCamera = function (...args) { window.__moves.push(args[0]); return original.apply(this, args); };
    });
    await tapTown(page, "epping");
    await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
    await waitForUiToSettle(page);
    const moves = await page.evaluate(() => window.__moves.length);
    expect(moves, "one camera move, not a refit to the forest and then another to the town").toBe(1);
  });

  test("the Loughton sheet frames its town, a town chosen on the map adds its history entries, and Back and Forward move between towns", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    await test.step("the town sheet frames the whole town above the sheet and draws the town's border", async () => {
      await page.evaluate(() => draw());
      await settleMapIconsAndDraw(page);
      const result = await page.evaluate(() => {
        const town = loadedTownBySlug("loughton");
        const canvas = els.canvas;
        const scale = state.canvasMotion.scale;
        const ctx = canvas.getContext("2d");
        const sheet = els.inspector.getBoundingClientRect();
        // The canvas can be larger than the screen and offset from it: measure in viewport coordinates.
        const box = canvas.getBoundingClientRect();
        const factor = box.width / state.canvasLogicalWidth;
        const toView = (point) => ({ x: box.left + point.x * factor, y: box.top + point.y * factor });
        const view = { width: window.innerWidth, height: window.innerHeight };
        // The part of the viewport the sheet does not cover: above it on a phone, beside it on a wide screen.
        const bottomSheet = isBottomSheetLayout();
        const visible = bottomSheet ? { left: 0, top: 0, right: view.width, bottom: sheet.top } : { left: 0, top: 0, right: sheet.left, bottom: view.height };
        const [west, south, east, north] = town.bounds;
        const corners = [[west, south], [east, south], [east, north], [west, north]].map(([lon, lat]) => toView(worldToScreen(projectLonLat(lon, lat))));
        const cornersInside = corners.filter((p) => p.x >= visible.left && p.x <= visible.right && p.y >= visible.top && p.y <= visible.bottom).length;
        let inView = 0;
        let painted = 0;
        for (const [lon, lat] of town.border) {
          const canvasPoint = worldToScreen(projectLonLat(lon, lat));
          const p = toView(canvasPoint);
          if (p.x < visible.left + 3 || p.x > visible.right - 3 || p.y < visible.top + 3 || p.y > visible.bottom - 3) continue;
          inView += 1;
          const [r, g, b] = ctx.getImageData(Math.round(canvasPoint.x * scale), Math.round(canvasPoint.y * scale), 1, 1).data;
          if (Math.abs(r - 134) < 30 && Math.abs(g - 102) < 30 && Math.abs(b - 12) < 45) painted += 1;
        }
        // The town should fill the free area, not sit as a speck in it.
        const widths = corners.map((p) => p.x);
        const heights = corners.map((p) => p.y);
        const fill = Math.max((Math.max(...widths) - Math.min(...widths)) / (visible.right - visible.left), (Math.max(...heights) - Math.min(...heights)) / (visible.bottom - visible.top));
        return { cornersInside, inView, painted, fill, borderVertices: town.border.length };
      });
      expect(result.cornersInside, "all four corners of the town's bounds are on screen above or beside the sheet").toBe(4);
      expect(result.fill).toBeGreaterThan(0.4);
      expect(result.inView).toBeGreaterThan(result.borderVertices * 0.9);
      expect(result.painted / Math.max(1, result.inView), "the town's border is drawn").toBeGreaterThan(0.6);
    });
    await test.step("choosing a town from the picker adds one history entry above Places, and Back goes to Places, then the town before", async () => {
      const before = await page.evaluate(() => history.length);
      await page.locator("#inspectorTitle .town-sheet-name").click();
      await tapTown(page, "epping");
      await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => history.length), "one entry for Places and one for the town").toBe(before + 2);
      await page.goBack();
      await expect(page).toHaveURL(/\/places\/$/);
      await expect(page.locator("[data-forest-town='epping']").first()).toBeVisible();
      await waitForUiToSettle(page);
      await page.goBack();
      await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
      await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    });
    await test.step("Back and Forward move between the towns chosen on the map", async () => {
      await page.locator("#inspectorTitle .town-sheet-name").click();
      await tapTown(page, "epping");
      await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
      await page.goBack();
      await expect(page).toHaveURL(/\/places\/$/);
      await waitForUiToSettle(page);
      await page.goBack();
      await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
      await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
      await page.goForward();
      await expect(page).toHaveURL(/\/places\/$/);
      await waitForUiToSettle(page);
      await page.goForward();
      await expect(page).toHaveURL(/\/places\/epping\/$/);
      await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
    });
  });

  test("a walk page shows its figures, keeps still when a filter is tapped and gives a stop its Did you know box", async ({ page }) => {
    await open(page, "/walks/save-the-forest");
    await test.step("a walk page's figures sit in a row of the place page's square-cornered stat chips across the full width, each with an icon, and the title badge is large enough to read", async () => {
      const stats = page.locator("#inspectorBody .walk-stats");
      await expect(stats).toBeVisible();
      const items = stats.locator(".walk-stat");
      expect(await items.count()).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < await items.count(); i++) {
        await expect(items.nth(i).locator("img")).toBeVisible();
        // The place page's stat chip: small rounded corners (8px), never the pill the walk tile's chips used to be.
        expect(await items.nth(i).evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius))).toBe(8);
      }
      const body = await page.locator("#inspectorBody .walk-detail").boundingBox();
      const row = await stats.boundingBox();
      const first = await items.first().boundingBox();
      // The coin tile is the row's last tile (a sibling of the figure tiles), so the row's last tile closes the right edge.
      const last = await stats.locator("> li").last().boundingBox();
      expect(row.width).toBeGreaterThan(body.width - 2);
      expect(first.x).toBeLessThan(body.x + 4);
      expect(last.x + last.width).toBeGreaterThan(body.x + body.width - 4);
      // The walk's own badge in the header was 44px wide; it is at least 1.5 times that.
      const badge = await page.locator("#inspector .title-icon").first().boundingBox();
      expect(badge.width).toBeGreaterThanOrEqual(66);
    });
    await test.step("toggling a walk page's filter leaves the panel where it is and fills the full width", async () => {
      const panel = page.locator("#inspectorBody .walk-detail");
      const rail = page.locator("#inspectorBody .filter-rail");
      await expect(rail).toBeVisible();
      const body = await page.locator("#inspectorBody .walk-detail").boundingBox();
      const bar = await rail.boundingBox();
      expect(bar.width, "the filter row spans the whole panel").toBeGreaterThanOrEqual(body.width + 30);
      const fold = page.locator("#inspectorBody .rail-fold");
      if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
      // The walk page now opens with its Share and Maps row above the filter, so on a short phone sheet the first filter icon sits at the
      // sheet's lower edge and the browser scrolls the sheet 2px to tap it. Bring it into view first: the check is that the filter
      // itself moves nothing, not that a tap on a half-hidden icon does not scroll.
      const icon = page.locator("#inspectorBody .rail-ico").first();
      await icon.scrollIntoViewIfNeeded();
      const before = await panel.boundingBox();
      await icon.click();
      // sample during the would-be slide
      for (const wait of [0, 30, 120, 250]) {
        await page.waitForTimeout(wait);
        await expect(page.locator(".inspector-screen-ghost"), "no outgoing copy slides away").toHaveCount(0);
        const now = await panel.boundingBox();
        expect(Math.abs(now.x - before.x), "the panel does not slide sideways").toBeLessThanOrEqual(1);
        expect(Math.abs(now.y - before.y)).toBeLessThanOrEqual(1);
      }
    });
    await test.step("a walk stop's Did you know box has a small icon on its right", async () => {
      await page.locator("[data-walk-stop]").first().click();
      const fact = page.locator(".walk-stop-panel .walk-fact");
      await expect(fact).toBeVisible();
      const icon = fact.locator(".walk-fact-icon");
      await expect(icon).toBeVisible();
      const box = await fact.boundingBox();
      const at = await icon.boundingBox();
      expect(at.x + at.width / 2, "the icon is in the box's right half").toBeGreaterThan(box.x + box.width / 2);
      expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
      expect(at.width, "the icon is big enough to read as a lightbulb").toBeGreaterThanOrEqual(36);
      expect(at.width).toBeLessThanOrEqual(48);
    });
  });
  test("a walk stop's Did you know lightbulb glows on a loop, and does not animate when reduced motion is set", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "/walks/save-the-forest");
    await page.locator("[data-walk-stop]").first().click();
    const icon = page.locator(".walk-stop-panel .walk-fact .walk-fact-icon");
    await expect(icon).toBeVisible();
    await expect.poll(() => icon.evaluate((el) => getComputedStyle(el).animationName)).toBe("walk-fact-bulb-glow");
    await expect.poll(() => icon.evaluate((el) => getComputedStyle(el).animationIterationCount)).toBe("infinite");
    // The first flash comes half a second after the stop has loaded, then once a minute.
    const timing = await icon.evaluate((el) => { const c = getComputedStyle(el); return { delay: parseFloat(c.animationDelay) * 1000, period: parseFloat(c.animationDuration) * 1000 }; });
    expect(timing.delay).toBeGreaterThanOrEqual(400);
    expect(timing.delay).toBeLessThanOrEqual(700);
    expect(timing.period).toBeGreaterThanOrEqual(59000);
    expect(timing.period).toBeLessThanOrEqual(61000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => icon.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  });
  test("moving between stops keeps the progress bar in place and slides only the highlighted section along it", async ({ page }) => {
    await open(page, "/walks/save-the-forest");
    await page.locator("[data-walk-stop]").first().click();
    const bars = page.locator("#inspectorBody .walk-segments");
    await expect(bars).toBeVisible();
    const marker = page.locator("#inspectorBody .walk-segments-marker");
    await expect(marker).toBeVisible();
    const before = await marker.boundingBox();
    await page.locator("[data-walk-segment]").nth(1).click();
    await expect.poll(async () => (await marker.boundingBox()).x).toBeGreaterThan(before.x + 4);
    await expect(bars).toBeVisible();
  });
  test("snapshot: app on load with a town, Loughton walks", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/walks/");
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-sheet-loughton-walks.png");
  });

  for (const size of [{ name: "phone", width: 390, height: 844 }, { name: "desktop", width: 1280, height: 900 }]) {
    test(`a walk's page shows a standard place tile for each place it goes through, ahead of the other walks (${size.name})`, { tag: size.name === "desktop" ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await open(page, "/walks/turpins-trail");
      const row = page.locator(".walk-detail .walk-places");
      await row.scrollIntoViewIfNeeded();
      const links = row.getByRole("link");
      await expect(links).toHaveCount(2);
      await expect(row.getByRole("link", { name: "High Beach" })).toHaveAttribute("href", "/places/high-beach/");
      await expect(row.getByRole("link", { name: "Loughton" })).toHaveAttribute("href", "/places/loughton/");
      for (const link of await links.all()) {
        await expect(link).toHaveClass(/nearest-item/);
        await expect(link.locator(".nearest-icon img").first()).toBeVisible();
        await expect(link.locator(".town-row-chevron")).toBeVisible();
      }
      const bottom = await page.evaluate(() => {
        const row = document.querySelector(".walk-detail .walk-places").getBoundingClientRect();
        const next = document.querySelector(".walk-detail .walk-other-walks, .walk-detail .list-cta").getBoundingClientRect();
        return { gap: next.top - row.bottom, fits: row.right <= document.documentElement.clientWidth && document.scrollingElement.scrollWidth <= document.documentElement.clientWidth };
      });
      expect(bottom.gap, "the tiles sit directly above the other walks at the foot of the page").toBeLessThanOrEqual(24);
      expect(bottom.fits, "no sideways overflow").toBe(true);
    });
  }

  test("snapshot: walks list with map previews, dark mode", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/walks/");
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-dark-loughton.png");
  });

  test("a town's Walks tab ends with a See all walks link to /walks, not a list of further walks", async ({ page }) => {
    await open(page, "/places/epping/walks/");
    const link = page.locator("#inspectorBody a.list-cta-link[data-all-walks]");
    await expect(link).toHaveCount(1);
    await expect(link).toContainText("See all walks");
    await expect(link).toHaveAttribute("href", "/walks");
    await expect(page.locator("#inspectorBody .walks-more")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .walk-row")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toContainText("More walks to explore");
  });

  test("on a phone a walk card lists no places", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/buckhurst-hill/walks/");
    const card = (title) => page.locator("#inspectorBody .walk-card", { has: page.locator(".walk-card-title", { hasText: title }) });
    const turpin = card("Turpin tradition");
    await turpin.scrollIntoViewIfNeeded();
    await expect(turpin.locator(".walk-card-foot img"), "no shield images").toHaveCount(0);
    await expect(turpin.locator(".walk-card-meta")).not.toContainText("Buckhurst Hill");
    await expect(turpin).not.toContainText(/\+\d/);
    const rowan = card("Rowan");
    await rowan.scrollIntoViewIfNeeded();
    await expect(rowan.locator(".walk-card-difficulty")).toBeVisible();
  });

  test("snapshot: town panel with the Walks button, Loughton hub", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/");
    await expect(page.locator("#inspectorBody .town-tab[data-town-tab='walks']")).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to Epping Forest" })).toBeEnabled();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-hub-walks-button.png");
  });

  for (const scheme of ["light", "dark"]) {
    test(`snapshot: town Walks tab bottom with the See all walks row, Epping, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.clock.setFixedTime(FIXED_NOW);
      await open(page, "/places/epping/walks/");
      const link = page.locator("#inspectorBody a.list-cta-link[data-all-walks]");
      await expect(link).toBeVisible();
      await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 1e6; });
      await link.scrollIntoViewIfNeeded();
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`town-walks-see-all-row-epping-${scheme}.png`);
    });
  }

  test("snapshot: town back button, Back to Epping Forest", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/");
    const back = page.getByRole("button", { name: "Back to Epping Forest" });
    await expect(back).toBeEnabled();
    await settleMapIconsAndDraw(page);
    await expect(page.locator(".inspector-actions")).toHaveScreenshot("town-back-button.png");
  });

  test("snapshot: choose a town on the map, dark mode, names with sign-post icons", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/");
    await page.locator("#inspectorTitle .town-sheet-name").click();
    await expect(page.locator("body"), "the choosing map is open").toHaveClass(/town-choosing/);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-choose-dark.png");
  });

  // The coin total on a tile needs the checkpoints file; a tile is read only once it has arrived.
  const GOLDEN_HILL = '#inspectorBody .walk-card[data-walk-id="golden-hill-trail"]';
  async function coinTileReady(page) {
    await expect(page.locator(`${GOLDEN_HILL} .walk-card-coin-total`)).toBeVisible();
  }

  test("the difficulty and coin chips on a walk tile and a walk page are the place page's stat chip: its corners and type size, and a real chip height", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.665, longitude: 0.045, accuracy: 10 });
    await open(page, "/places/loughton/walks/");
    await coinTileReady(page);
    const measure = (locator) => locator.evaluateAll((els) => els.map((el) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return { h: box.height, w: box.width, radius: parseFloat(style.borderTopLeftRadius), font: parseFloat(style.fontSize) };
    }));
    // The reference: the place page's walking-distance chip, once it has its figure.
    await openCarpenters(page);
    const place = page.locator(".place-detail .walk-chip--ready").first();
    await expect(place).toBeVisible();
    const [stat] = await measure(place);
    expect(stat.h, "the place page's stat chip has a real size").toBeGreaterThan(20);
    await open(page, "/places/loughton/walks/");
    await coinTileReady(page);
    const tile = await measure(page.locator(`${GOLDEN_HILL} .walk-card-difficulty, ${GOLDEN_HILL} .walk-card-coin-total`));
    expect(tile.length, "the tile shows both chips").toBe(2);
    await page.locator(GOLDEN_HILL).click();
    await expect(page.locator(".walk-coins-badge")).toBeVisible();
    const walkPage = await measure(page.locator(".walk-detail-chips .walk-chip, .walk-detail .walk-stats .walk-chip"));
    expect(walkPage.length, "the walk page shows difficulty, coins and its figures").toBeGreaterThanOrEqual(4);
    // Corners and type size are the place chip's everywhere. Height is the shared minimum, grown by each chip's own icon (the tile's 20px, the walk page's 28px, the place's walker), so it must be a real chip height, not identical.
    for (const chip of [...tile, ...walkPage]) {
      expect(chip.h, "chip height is at least the shared minimum").toBeGreaterThanOrEqual(36);
      expect(Math.abs(chip.h - stat.h), `chip height ${chip.h} vs the place page's ${stat.h}`).toBeLessThanOrEqual(5);
      expect(chip.radius, "corner radius").toBe(stat.radius);
      expect(Math.abs(chip.font - stat.font), "type size").toBeLessThanOrEqual(0.5);
    }
  });

  test("a walk with no coin-paying checkpoints shows no coin chip on its tile", async ({ page }) => {
    await open(page, "/places/wanstead/walks/");
    await coinTileReady(page).catch(() => {});
    await expect(page.locator('#inspectorBody .walk-card[data-walk-id="chestnut-trail"] .walk-card-coin-total')).toHaveCount(0);
  });

  test("snapshot: walks list with coin totals, Loughton", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/walks/");
    await coinTileReady(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-coins-loughton.png");
  });

  test("snapshot: walks list with progress, Loughton", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/walks/", { progress: { "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } } });
    await expect(page.locator(".walk-progress-ring")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-progress-loughton.png");
  });

  test("snapshot: walks list with earned coins and Walk progress, Loughton", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), ["ff-community-local-v1", JSON.stringify({ "tree:20828": { id: "r1", status: "VERIFIED", ts: 1 } })]);
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), ["ff-walk-checkpoints-v1", JSON.stringify({ "golden-hill-trail": ["golden-hill-trail#4"] })]);
    await open(page, "/places/loughton/walks/", { progress: { "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } } });
    await coinTileReady(page);
    await expect(page.locator(".walk-score-line")).toContainText("1 coin earned");
    await expect(page.locator(".walk-score-line")).toContainText("0 of");
    await expect(page.locator(`${GOLDEN_HILL} .walk-card-coin-line`)).toContainText("1 coin earned");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-coins-earned-loughton.png");
  });

  test("snapshot: walks list empty, Theydon Bois", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    // Every town now has a walk through it: an empty list needs a walks file with only a walk that misses the town.
    await open(page, "/places/theydon-bois/walks/", { onlyWalks: ["loughton-pub-crawl"] });
    await expect(page.locator("#inspectorBody .nearby-walks .empty")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-empty-theydon-bois.png");
  });

  test("snapshot: town picker", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/walks/");
    await page.locator("#inspectorTitle .town-sheet-name").click();
    await expect(page.locator("body"), "the choosing map is open").toHaveClass(/town-choosing/);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-picker.png");
  });

  // A towns file that arrives, with the walks file held, failed or slow. The clock is installed so the loader's 4 s bound
  // only passes when the test says so (page.clock.runFor).
  async function openWalks(page, { walks, offline = false }) {
    await skipOnboarding(page);
    await mockCowApi(page);
    if (offline) await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }));
    await page.clock.install();
    await page.route("**/data/walks.json", walks);
    // The walks are fetched once the beta answer is in: the 4 s bound only starts then, so the fake clock waits for the request.
    const requested = page.waitForRequest("**/data/walks.json");
    await page.goto("/places/loughton/walks/");
    await requested;
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
  }
  const hang = () => {};
  const abort = (route) => route.abort();

  // The loader's 4 s bound can pass while a slow phone is still booting, so the loading view is put on screen directly: the
  // registry says no attempt has settled (as it does for the first seconds of every boot) and the list redraws.
  // The loader gives up after its 4 s bound (the fake clock is run past it first, so nothing flips the state again), then the
  // loading view is put back on screen directly: no attempt has settled, as in the first seconds of every boot.
  const showWalksLoading = async (page) => {
    await page.clock.runFor(5000);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Walks couldn't be loaded.");
    await page.evaluate(() => { walksRegistry.walks = null; walksRegistry.settled = false; selectOverview(); });
  };

  test("walks still loading say 'Finding walks…'; a file that never arrives ends as 'Walks couldn't be loaded.' with Retry, which recovers the list", async ({ page }) => {
    await openWalks(page, { walks: hang });
    await showWalksLoading(page);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Finding walks…");
    await page.evaluate(() => { setLoadedWalks(null); selectOverview(); });
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Walks couldn't be loaded.");
    await expect(page.locator("#inspectorBody .nearby-walks").getByRole("button", { name: "Retry" })).toBeVisible();
    // The loader's one slower background retry (60 s bound) also hangs; once it has run out, Retry looks again.
    await page.clock.runFor(61000);
    await page.unroute("**/data/walks.json");
    await page.locator("#inspectorBody .nearby-walks").getByRole("button", { name: "Retry" }).click();
    await expect(page.locator("#inspectorBody .walk-card-title")).toContainText(["Loughton pub crawl"]);
  });

  test("a walks file that fails online says it could not be loaded; the browser coming back online recovers it", async ({ page }) => {
    await openWalks(page, { walks: abort });
    await page.clock.runFor(5000);
    const section = page.locator("#inspectorBody .nearby-walks");
    await expect(section).toContainText("Walks couldn't be loaded.");
    await expect(section).not.toContainText("offline");
    await page.unroute("**/data/walks.json");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.locator("#inspectorBody .walk-card-title")).toContainText(["Loughton pub crawl"]);
  });

  test("the one slower background retry brings a late walks file in without any tap", async ({ page }) => {
    let attempts = 0;
    await openWalks(page, { walks: (route) => { attempts += 1; return attempts === 1 ? route.abort() : route.continue(); } });
    await expect(page.locator("#inspectorBody .walk-card-title")).toContainText(["Loughton pub crawl"]);
    expect(attempts).toBe(2);
  });

  test("a walks file that fails while the device is offline says the walks need a connection", async ({ page }) => {
    await openWalks(page, { walks: abort, offline: true });
    await page.clock.runFor(5000);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Walks aren't available offline.");
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  });

  // PE1/PE2: a generated town page keeps its own server content until the town sheet can render for real: no "Finding places"
  // skeleton, no swap to a loading line while towns.json and walks.json are on their way.
  async function openHeld(page, urlPath) {
    await skipOnboarding(page);
    await mockCowApi(page);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.clock.install();
    for (const file of ["towns", "walks"]) await page.route(`**/data/${file}.json`, async (route) => { await gate; await route.continue(); });
    await page.goto(urlPath);
    return release;
  }

  // Real time, no fake clock: both files are released inside the loader's 4 s bound, so they arrive late but in time.
  async function openHeldRealTime(page, urlPath) {
    await skipOnboarding(page);
    await mockCowApi(page);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    for (const file of ["towns", "walks"]) await page.route(`**/data/${file}.json`, async (route) => { await gate; await route.continue(); });
    await page.goto(urlPath);
    return release;
  }

  test("delayed arrival: the hub keeps its server content, then the live town sheet takes over with the Walks button and walks panel, no skeleton in between", async ({ page }) => {
    const release = await openHeldRealTime(page, "/places/loughton/");
    const body = page.locator("#inspectorBody");
    await expect(body.locator(".town-about")).toBeVisible();
    await expect(body).not.toContainText("Finding places");
    await page.evaluate(() => { window.__sawSkeleton = false; new MutationObserver(() => { if (document.querySelector("#inspectorBody .nearby-skeleton, #inspectorBody .nearby-locating")) window.__sawSkeleton = true; }).observe(document.getElementById("inspectorBody"), { childList: true, subtree: true }); });
    release();
    await expect(page.locator("#inspectorTitle .town-sheet-name")).toHaveText("Loughton");
    await expect(body.locator(".town-tab.is-on")).toHaveText("About");
    await expect(body.locator(".town-tab[data-town-tab='walks']")).toBeVisible();
    await expect(body.locator(".town-hub-walks")).toHaveCount(0);
    expect(await page.evaluate(() => window.__sawSkeleton), "no loading skeleton between the server content and the live sheet").toBe(false);
  });

  test("walks.json failing with a server error says the walks could not be loaded, with Retry, which recovers the list", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route("**/data/walks.json", (route) => route.fulfill({ status: 500, body: "boom" }));
    await page.goto("/places/loughton/walks/");
    await page.waitForFunction(() => walksRegistry.settled && !loadedWalks());
    const body = page.locator("#inspectorBody");
    await expect(body.locator(".nearby-walks")).toContainText("Walks couldn't be loaded.");
    await expect(body.locator(".nearby-walks").getByRole("button", { name: "Retry" })).toBeVisible();
    await page.unroute("**/data/walks.json");
    await body.getByRole("button", { name: "Retry" }).click();
    await expect(body.locator(".nearby-walks")).not.toContainText("couldn't be loaded");
    await expect(body.locator(".nearby-walks .walk-card-title")).toContainText(["Loughton pub crawl"]);
  });

  test("the town hub keeps its server content (the About tab and its way on to Nearby), and no loading skeleton, while towns.json and walks.json are on their way", async ({ page }) => {
    const release = await openHeld(page, "/places/loughton/");
    await page.waitForFunction(() => document.querySelector("#mapCanvas") && typeof state !== "undefined");
    await page.clock.runFor(1500);
    const body = page.locator("#inspectorBody");
    await expect(body.locator(".town-about")).toBeVisible();
    await expect(body.locator(".town-about")).toHaveAttribute("aria-label", "About Loughton");
    await expect(body).not.toContainText("Finding places");
    await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
    release();
  });

  test("snapshot: walks list loading", async ({ page }) => {
    await openWalks(page, { walks: hang });
    await showWalksLoading(page);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Finding walks…");
    await page.clock.setFixedTime(FIXED_NOW);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-loading.png");
  });

  test("snapshot: walks list unavailable", async ({ page }) => {
    await openWalks(page, { walks: abort });
    await page.clock.runFor(5000);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Walks couldn't be loaded.");
    await expect(page.locator("#inspectorBody .nearby-walks").getByRole("button", { name: "Retry" })).toBeVisible();
    await page.clock.setFixedTime(FIXED_NOW);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-unavailable.png");
  });

  test("snapshot: walks list offline", async ({ page }) => {
    await openWalks(page, { walks: abort, offline: true });
    await page.clock.runFor(5000);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Walks aren't available offline.");
    await page.clock.setFixedTime(FIXED_NOW);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-offline.png");
  });

  test("the first-run consent card steps aside while a town is being chosen on the map, and comes back after", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => { try { localStorage.clear(); } catch (error) { /* first visit */ } });
    await mockCowApi(page);
    await page.goto("/places/loughton/");
    const accept = page.locator("#consentBannerAccept");
    await expect(accept).toBeVisible();
    // Through the real controls: the town's name in the panel header opens the map choice.
    await page.locator("#inspectorTitle .town-sheet-name").click();
    await expect(page.locator("body"), "the choosing map is open").toHaveClass(/town-choosing/);
    await expect(accept, "the bar is not covered by the card").toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("body"), "the choosing map is closed").not.toHaveClass(/town-choosing/);
    await expect(accept).toBeVisible();
  });

  test("a town address whose towns file cannot be read says so with Retry, and Retry brings the town back", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.clock.install();
    await page.route("**/data/towns.json", (route) => route.abort());
    await page.goto("/places/loughton/walks/");
    await page.waitForFunction(() => typeof loadedTowns === "function" && state.dataLoaded);
    await page.clock.runFor(5000);
    const notice = page.locator("#inspectorBody .town-notice");
    await expect(notice).toContainText("Couldn't load place details. Showing the whole forest.");
    await page.unroute("**/data/towns.json");
    await notice.getByRole("button", { name: "Retry" }).click();
    await page.clock.runFor(500);
    await expect(page.locator("#inspectorTitle .town-sheet-name")).toHaveText("Loughton");
    await expect(page.locator("#inspectorBody .town-notice")).toHaveCount(0);
  });

  test("an address naming no town says so rather than showing plain Nearby silently", async ({ page }) => {
    await open(page, "/places/nowhere/walks/");
    await expect(page.locator("#inspectorBody .town-notice")).toContainText("We don't have a place called that. Showing the whole forest.");
  });

  test("snapshot: town page, unknown town notice", async ({ page }) => {
    await open(page, "/places/nowhere/walks/");
    await expect(page.locator("#inspectorBody .town-notice")).toContainText("We don't have a place called that. Showing the whole forest.");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-page-unknown-town-notice.png");
  });

  test("snapshot: town page, towns file couldn't load, Retry", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.clock.install();
    await page.route("**/data/towns.json", (route) => route.abort());
    await page.goto("/places/loughton/walks/");
    await page.waitForFunction(() => typeof loadedTowns === "function" && state.dataLoaded);
    await page.clock.runFor(5000);
    const notice = page.locator("#inspectorBody .town-notice");
    await expect(notice).toContainText("Couldn't load place details. Showing the whole forest.");
    await expect(notice.getByRole("button", { name: "Retry" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-page-towns-file-failed-retry.png");
  });

  test("the town name opens the picker and choosing another town sets it", async ({ page }) => {
    await open(page, "/places/loughton/");
    await page.locator(".town-sheet-name").click();
    await expect(page.locator("body"), "the choosing map is open").toHaveClass(/town-choosing/);
    await tapTown(page, "epping");
    await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
    await expect(page).toHaveURL(/\/places\/epping\/$/);
  });

  test("the town address with ?show= keeps the link's own categories instead of the Walks default", async ({ page }) => {
    await open(page, "/places/loughton/nearby/?show=pubs");
    await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    expect(await page.evaluate(() => state.overviewFilters)).toEqual(["pubs"]);
  });

  test("the all-walks page heads the forest's walks and has no 'More walks to explore' section", async ({ page }) => {
    await open(page, "/walks");
    await test.step("the all-walks page, with no town, lists the walks under a 'Walks in Epping Forest' heading, with no ordering caption", async () => {
      // The list's own heading is read aloud only; each place's group is headed by its name in the shared section heading.
      await expect(page.locator("#inspectorBody #nearbyWalksHeading")).toHaveText("Walks in Epping Forest");
      await expect(page.locator("#inspectorBody .nearby-walks .detail-section-heading").first()).toBeVisible();
      await expect(page.locator("#inspectorBody .walks-caption")).toHaveCount(0);
      await expect(page.locator("#inspectorBody")).not.toContainText(/nearest .* first/i);
      expect(await page.locator("#inspectorBody .walk-card").count()).toBeGreaterThan(1);
    });
    await test.step("the all-walks page has no 'More walks to explore' section", async () => {
      await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
      await expect(page.locator("#inspectorBody details.walks-more")).toHaveCount(0);
    });
  });

  test("a place outside every town has no 'Located in' row", async ({ page }) => {
    await open(page, "/nearby");
    const found = await page.evaluate(() => {
      const outside = state.landmarks.find((place) => !townForPoint(loadedTowns(), Number(place.longitude), Number(place.latitude)));
      if (!outside) return false;
      focusOverviewItem("landmark", placeHashKey(outside));
      return true;
    });
    expect(found).toBe(true);
    await expect(page.locator(".place-detail")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Located in" })).toHaveCount(0);
  });

  test("the town is named by /places/<slug>/walks/ only: a category landing keeps its category and a place sets no town", async ({ page }) => {
    await open(page, "/nearby/pubs/?town=loughton");
    expect(await page.evaluate(() => state.townSlug)).toBeNull();
    expect(await page.evaluate(() => state.overviewFilters)).toEqual(["pubs"]);
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
    await page.goto("/find/042/?town=loughton");
    await page.waitForFunction(() => loadedTowns());
    expect(await page.evaluate(() => state.townSlug)).toBeNull();
  });

  test("the town frame follows the reader: on Nearby and on a place in that town, gone on Search and on a place elsewhere", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    const framed = () => page.evaluate(() => Boolean(townFrameScope()));
    expect(await framed()).toBe(true);
    await openCarpenters(page);
    expect(await framed(), "a place inside the town keeps its frame").toBe(true);
    await page.evaluate(() => goToInitialView());
    expect(await framed()).toBe(true);
    await page.evaluate(() => openSearchScreen());
    await expect(page).toHaveURL(/\/nearby\/search/);
    expect(await framed(), "Search leaves the town frame").toBe(false);
    await expect(page).not.toHaveURL(/places\/loughton/);
    await page.goBack();
    await expect(page).toHaveURL(/\/places\/loughton\//);
    expect(await framed(), "Back onto the sheet's address restores it").toBe(true);
    const elsewhere = await page.evaluate(() => {
      const outside = state.landmarks.find((place) => { const town = townForPoint(loadedTowns(), Number(place.longitude), Number(place.latitude)); return !town || town.slug !== "loughton"; });
      focusOverviewItem("landmark", placeHashKey(outside));
      return Boolean(townFrameScope());
    });
    expect(elsewhere, "a place in another town is not framed as Loughton").toBe(false);
  });

  test("snapshot: place screen, located in town and on a walk", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/walks/");
    await openCarpenters(page);
    await expect(page.locator(".place-detail").getByRole("heading", { name: "Located in" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("place-screen-located-in-loughton.png");
  });
});


test.describe("the towns page", () => {
  test("the Places page opens a town and Back returns, and Escape leaves for Nearby", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/places/");
    await page.waitForFunction(() => loadedTowns());
    await test.step("/places/ opens the towns map with no Cancel button", async () => {
      // The places page has no bar of its own (no Cancel, nothing to pick by name): the places list is the choice, beside the map.
      await expect(page.locator("[data-forest-town]").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Choose a place" })).toBeHidden();
    });
    await test.step("Back from a town opened on the Places page returns to /places/ (header Back button)", async () => {
      await page.locator("[data-forest-town='loughton']").first().click();
      await expect(page).toHaveURL(/\/places\/loughton\/$/);
      await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
      await page.locator("#inspectorBack").click();
      await expect(page).toHaveURL(/\/places\/$/);
      await expect(page.locator("[data-forest-town='loughton']").first()).toBeVisible();
    });
    await test.step("browser Back from a town opened on the Places page returns to /places/", async () => {
      await page.locator("[data-forest-town='loughton']").first().click();
      await expect(page).toHaveURL(/\/places\/loughton\/$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/places\/$/);
      await expect(page.locator("[data-forest-town='loughton']").first()).toBeVisible();
    });
    await test.step("Escape leaves the towns map for Nearby", async () => {
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/nearby/);
    });
  });

  test("the town page's Explore the forest button, at the foot of the About tab, opens the towns map", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/places/loughton/");
    await page.waitForFunction(() => loadedTowns());
    await page.getByRole("link", { name: "Explore the forest" }).click();
    // The places page has no Cancel bar (the region is hidden): the places list beside the map is what opens.
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(page.locator("[data-forest-town]").first()).toBeVisible();
  });

  test("Explore the forest leaves the address at /places/, Back returns to the town, and a hard load of /places/ shows the places list", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/places/loughton/");
    await page.waitForFunction(() => loadedTowns());
    await page.getByRole("link", { name: "Explore the forest" }).click();
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(page.locator("[data-forest-town]").first()).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await expect(page.locator("body"), "the choosing map is closed").not.toHaveClass(/town-choosing/);
    await page.goForward();
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(page.locator("[data-forest-town]").first()).toBeVisible();
    await page.reload();
    await page.waitForFunction(() => loadedTowns());
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(page.locator("[data-forest-town]").first()).toBeVisible();
  });

  for (const [label, goBack] of [["header Back button", (page) => page.locator("#inspectorBack").click()], ["browser Back", (page) => page.goBack()]]) {
    test(`Back from a town reached from Nearby through the Places tab returns to Places (${label})`, async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, "/nearby");
      await page.waitForFunction(() => loadedTowns());
      await waitForUiToSettle(page);
      await page.locator("#inspector .town-tabs").getByRole("link", { name: "Places" }).click();
      await expect(page).toHaveURL(/\/places\/$/);
      await page.locator("[data-forest-town='leytonstone']").first().click();
      await expect(page).toHaveURL(/\/places\/leytonstone\/$/);
      await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
      await waitForUiToSettle(page);
      await goBack(page);
      await expect(page).toHaveURL(/\/places\/$/);
      await expect(page.locator("[data-forest-town='leytonstone']").first()).toBeVisible();
      await expect(page.locator("body")).toHaveClass(/town-choosing/);
      // And Back again is the Nearby the reader started on.
      await waitForUiToSettle(page);
      await page.goBack();
      await expect(page).toHaveURL(/\/nearby$/);
      await expect(page.locator("body")).not.toHaveClass(/town-choosing/);
    });
  }

  test("Back from a town opened by a deep link falls back to /places/", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/places/loughton/");
    await page.waitForFunction(() => loadedTowns());
    await page.locator("#inspectorBack").click();
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(page.locator("[data-forest-town='loughton']").first()).toBeVisible();
  });

  test("a walk page's coins badge is a stat chip with the coin image beside its figure", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    // The badge's figure is the walk's veteran-tree checkpoint coins, the same count its tile shows (Golden Hill pays 3).
    const walk = page.locator('#inspectorBody .walk-card[data-walk-id="golden-hill-trail"]');
    await expect(walk.locator(".walk-card-coin-total")).toHaveText("+3");
    await walk.click();
    const badge = page.locator(".walk-coins-badge");
    await expect(badge).toContainText("+3");
    const pending = badge.getByRole("img", { name: "Coin pending" });
    await expect(pending).toBeVisible();
    await expect(pending.locator("img, svg").first()).toBeVisible();
    const chip = await badge.boundingBox();
    const coinBox = await pending.boundingBox();
    // The chip reads "coin +N": the coin image, then the figure, together in the chip.
    const figureLeft = (await badge.getByText("+3", { exact: true }).boundingBox()).x;
    expect(coinBox.x, "the coin is inside the chip").toBeGreaterThanOrEqual(chip.x);
    expect(coinBox.x + coinBox.width, "the coin sits before its figure, not past it").toBeLessThanOrEqual(figureLeft + 1);
    expect(figureLeft, "the figure is inside the chip").toBeLessThan(chip.x + chip.width);
    const figures = await page.locator(".walk-detail .walk-stats .walk-chip").first().boundingBox();
    // Every chip has the shared minimum height and a chip with a 28px icon grows to it; the coin earn display ("coin +N") is sized to its text, so the coins chip may sit up to 2px under the figure chips.
    expect(chip.height, "the coins chip is no taller than the walk's figure chips").toBeLessThanOrEqual(figures.height + 1);
    expect(figures.height - chip.height, "the coins chip is within two pixels of the figure chips").toBeLessThanOrEqual(2.5);
  });

  test("in dark mode the walk's Start the walk button text is readable on the button", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await open(page, "/places/loughton/walks/");
    await page.locator('#inspectorBody .walk-card[data-walk-id="save-the-forest"]').click();
    const cta = page.getByRole("button", { name: "Start the walk" });
    await expect(cta).toBeVisible();
    const colours = await cta.evaluate((el) => { const s = getComputedStyle(el); return { color: s.color, backgroundColor: s.backgroundColor }; });
    expect(contrastOver(colours.color, colours.backgroundColor), `${colours.color} on ${colours.backgroundColor}`).toBeGreaterThanOrEqual(4.5);
  });

  test("snapshot: towns page, server list", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await skipOnboarding(page);
    await mockCowApi(page);
    // /places/ is the in-app towns map (the choosing view) with the Places list beside it.
    await gotoAndWaitForMap(page, "/places/");
    await page.waitForFunction(() => loadedTowns());
    await expect(page.locator("body")).toHaveClass(/town-choosing/);
    await expect(page.locator("#inspectorBody .town-tab[data-town-tab='places']")).toHaveAttribute("aria-current", "page");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("towns-page.png");
  });
});
