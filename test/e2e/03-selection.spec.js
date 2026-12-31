// @ts-check
const { test, expect } = require("@playwright/test");
const { openNearbyTab, setup, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle, tapCanvasPoint, waitForFrames, openMapSetup, waitForNearbyListStable } = require("./helpers");
const fs = require("fs");
const path = require("path");

// The fixture tree's real position, read from the shipped dataset rather than copied here.
const FIXTURE_TREE_LOCATION = (() => {
  const dir = path.join(__dirname, "..", "..", "data", "trees");
  for (const file of fs.readdirSync(dir).filter((f) => f.startsWith("chunk-"))) {
    const tree = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).trees
      .find((t) => String(t.recordNumber) === FIXTURE_TREE.recordNumber);
    if (tree) return { latitude: tree.location.wgs84.latitude, longitude: tree.location.wgs84.longitude };
  }
  throw new Error(`fixture tree ${FIXTURE_TREE.recordNumber} is not in data/trees`);
})();

test.describe("Selection and Inspector", () => {
  test.describe("tree selected via URL hash", () => {
    test.beforeEach(async ({ page }) => {
      await page.route("**/api/community/overlay", (route) => route.abort("failed")); // pre-feature pixels: the overlay never lands, so no tree carries the cue
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    });

    test("a linked tree opens expanded and on show, with its register facts above the community check", async ({ page }) => {
      await test.step("inspector title changes to the selected tree name", async () => {
        await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
      });
      await test.step("inspector type line shows veteran tree label", async () => {
        await expect(page.locator("#inspectorType")).toContainText("Veteran tree");
      });
      await test.step("inspector body shows tree register details", async () => {
        // Tag number should appear somewhere in the detail panel
        await expect(page.locator("#inspectorBody")).toContainText(FIXTURE_TREE.tagNumber);
      });
      await test.step("URL hash reflects the selected tree", async () => {
        await expect(page).toHaveURL(new RegExp(`tree=${FIXTURE_TREE.hashKey}`));
      });
      // Regression: loading a tree/place link used to leave the inspector minimized on
      // narrow (mobile) viewports -- a hidden `if (window.innerWidth <= 760)` branch in
      // applySelectionFromHash() that contradicted the spec's "always expanded after a
      // selection" rule and wasn't exercised by this describe block before. This spec file
      // runs on both the "desktop" and "mobile" (Pixel 5, 393px) Playwright projects, so this
      // one assertion covers both widths.
      await test.step("inspector opens expanded, not minimized, when a location is loaded via a link", async () => {
        await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
        await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
      });
      await test.step("a tree opened from a link without a location is shown on the map above the panel", async () => {
        await waitForUiToSettle(page);
        const framing = await page.evaluate(() => {
          const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
          const tree = worldToScreen(selectedCompassTarget().point);
          return {
            inside: tree.x >= rect.x && tree.x <= rect.x + rect.width && tree.y >= rect.y && tree.y <= rect.y + rect.height,
            zoomedIn: state.viewport.scale > state.fitScale * 2,
          };
        });
        expect(framing.zoomedIn, "the camera opens close in on the tree, not on the whole forest").toBe(true);
        expect(framing.inside, "the tree is in the visible map, not hidden under the inspector panel").toBe(true);
      });
      await test.step("tree identity and facts come before the community check", async () => {
        const facts = page.locator("#inspectorBody .tree-facts");
        const check = page.locator("#inspectorBody .community-check");
        await expect(facts).toBeVisible();
        await expect(check).toHaveCount(1);
        const order = await page.evaluate(() => {
          const facts = document.querySelector("#inspectorBody .tree-facts");
          const check = document.querySelector("#inspectorBody .community-check");
          return Boolean(facts.compareDocumentPosition(check) & Node.DOCUMENT_POSITION_FOLLOWING);
        });
        expect(order).toBe(true);
        await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
      });
      await test.step("tree facts stay readable while taxonomy and technical data sit at the bottom", async () => {
        const technical = page.locator("#inspectorBody details.technical-details");
        await expect(technical.locator("dt", { hasText: "Latin name" })).toHaveCount(1);
        await expect(technical).not.toHaveAttribute("open", "");
        await expect(page.locator("#inspectorBody .tree-detail > :last-child")).toHaveClass("technical-details");
        await expect(page.locator(".tree-facts")).toContainText("Tag number");
        await technical.locator("summary").click();
        await expect(technical.locator("dt", { hasText: "Latin name" })).toBeVisible();
      });
    });

    test("tree details read well for each recorded form, status, tag and girth, down to a narrow screen", async ({ page }) => {
      await test.step("tree details read the recorded form without underscores or a doubled Veteran", async () => {
        const cases = [["Veteran_Pollard", "Pollard"], ["Veteran pollard", "Pollard"], ["Veteran_ Multistem_pollard", "Multistem pollard"], ["V_ Multistem_pollard", "Multistem pollard"]];
        for (const [treeForm, shown] of cases) {
          await page.evaluate((treeForm) => showTreeDetails({ ...state.selected.item, treeForm }, 420, "Tree record"), treeForm);
          await expect(page.locator("#inspectorType")).toHaveText(`Veteran tree · ${shown} form`);
        }
      });
      await test.step("tree details show species artwork, a status icon and form beneath the title", async () => {
        for (const status of ["Alive", "Dead"]) {
          await page.evaluate((status) => showTreeDetails({ ...state.selected.item, status, treeForm: "Veteran Pollard", girthMetres: 4, comments: "Recorded as a veteran tree." }, 420, "Tree record"), status);
          await waitForUiToSettle(page);
          await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
          await expect(page.locator("#inspectorTitleEmoji img:visible, #inspectorTitleEmoji canvas:visible")).toHaveCount(1);
          await expect(page.locator("#inspectorTitleEmoji img")).toHaveAttribute("src", /trees\/oak\.png$/);
          await expect(page.locator("#inspectorBody .tree-status dd")).toHaveText(status);
          await expect(page.locator("#inspectorType")).toHaveText("Veteran tree · Pollard form");
          const icon = page.locator("#inspectorBody .tree-status img");
          await expect(icon).toBeVisible();
          await expect(icon).toHaveAttribute("src", status === "Alive" ? /icons\/tree\.png$/ : /icons\/tree-dead\.png$/);
          const textBox = await page.locator("#inspectorBody .tree-status dd span").boundingBox();
          const iconBox = await icon.boundingBox();
          expect(iconBox.x).toBeGreaterThanOrEqual(textBox.x + textBox.width);
          expect(await icon.evaluate(el => getComputedStyle(el).opacity)).toBe("1");
        }
      });
      await test.step("walking, map and share controls stay aligned", async () => {
        await page.evaluate(() => showTreeDetails({ ...state.selected.item, girthMetres: 4, comments: "A veteran tree with a broad crown and a hollowing trunk." }, 420, "Tree record"));
        await waitForUiToSettle(page);
        const controls = page.locator("#inspectorBody .walk-chip, #inspectorBody .detail-map-link--icon");
        await expect(controls).toHaveCount(3);
        const heights = await controls.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
        heights.slice(1).forEach((height) => expect(height).toBeCloseTo(heights[0], 0));
      });
      await test.step("missing tree tags have a clear fallback, a zero girth is not shown and the measurements stay compact", async () => {
        // Each record slides in over the previous one: let that land before reading the panel.
        const show = async (tagNumber, girthMetres = 0) => {
          await page.evaluate(([tagNumber, girthMetres]) => showTreeDetails({ ...state.selected.item, tagNumber, nationalDatabaseTagNumber: null, girthMetres }, 420, "Tree record"), [tagNumber, girthMetres]);
          await waitForUiToSettle(page);
        };
        for (const tag of [null, "0", ""]) {
          await show(tag);
          await expect(page.locator("#inspectorBody .tree-tag dd")).toHaveText("No tag recorded");
        }
        await show("11383");
        await expect(page.locator("#inspectorBody .tree-tag dd")).toHaveText("11383");
        // A girth of 0 means none was recorded: no "0m", no age guessed from it and no empty card.
        await expect(page.locator("#inspectorBody .tree-measurements")).toHaveCount(0);
        await show("11383", 4);
        const rows = page.locator("#inspectorBody .tree-measurements .row");
        await expect(rows).toHaveCount(2);
        const measurement = rows.filter({ has: page.locator("dt", { hasText: /^Girth/ }) });
        const card = await measurement.boundingBox();
        const label = await measurement.locator("dt").boundingBox();
        const value = await measurement.locator("dd").boundingBox();
        // The value sits inside its card and clear of its label. The card may be taller than one line when the age row wraps, so its bottom inset is not checked.
        expect(value.y).toBeGreaterThanOrEqual(card.y);
        expect(value.y + value.height).toBeLessThanOrEqual(card.y + card.height + 1);
        expect(value.y).toBeGreaterThanOrEqual(label.y + label.height - 1);
        const pill = page.locator("#inspectorBody .walk-chip");
        expect((await pill.boundingBox()).height).toBeCloseTo((await page.locator("#inspectorBody .detail-map-link--icon").first().boundingBox()).height, 0);
        const tagFont = await page.locator("#inspectorBody .tree-tag dd").evaluate(item => parseFloat(getComputedStyle(item).fontSize));
        const labelFont = await measurement.locator("dt").evaluate(item => parseFloat(getComputedStyle(item).fontSize));
        expect(tagFont).toBeGreaterThan(labelFont);
      });
      await test.step("estimated start year stays inline when it fits and never overflows its column on a narrow screen", async () => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.evaluate(() => showTreeDetails({ ...state.selected.item, girthMetres: 4 }, null, "Tree record"));
        // The inspector slides the new record in over ~310 ms; measure only once that has landed.
        await waitForUiToSettle(page);
        const age = page.locator("#inspectorBody .tree-age-value");
        // Does the year's box overlap any line of the age (its number and unit, wrapped or not)?
        const overlapsAge = () => page.evaluate(() => {
          const year = document.querySelector("#inspectorBody .tree-measurements small").getBoundingClientRect();
          return [...document.querySelectorAll("#inspectorBody .tree-age-value, #inspectorBody .tree-age-value *")]
            .flatMap((el) => [...el.getClientRects()])
            .some((r) => r.left < year.right && r.right > year.left && r.top < year.bottom && r.bottom > year.top);
        });
        const year = page.locator("#inspectorBody .tree-measurements small");
        await expect(age).toBeVisible();
        const wideAge = await age.boundingBox();
        const wideYear = await year.boundingBox();
        // The age can now read "at today’s girth", so the year sits beside it when the line has room and under it when it does not.
        expect(wideYear).not.toBeNull();
        expect(await overlapsAge()).toBe(false);
        // At 320px the age column is half of the one measurements card: the year may sit beside or below the age, but stays inside its column.
        await page.setViewportSize({ width: 320, height: 720 });
        await waitForUiToSettle(page);
        const narrowYear = await year.boundingBox();
        const column = await page.locator("#inspectorBody .tree-measurements .row").first().boundingBox();
        expect(narrowYear.x + narrowYear.width).toBeLessThanOrEqual(column.x + column.width + 1);
        expect(await overlapsAge()).toBe(false);
      });
    });

    test("a linked location's first fit stays above the open mobile panel", async ({ page }) => {
      const mobileSheet = await page.evaluate(() => window.innerWidth <= 760
        || window.matchMedia("(orientation: landscape) and (pointer: coarse) and (max-height: 500px)").matches);
      test.skip(!mobileSheet, "the side-panel first fit is not covered by this mobile regression");

      await page.evaluate((key) => {
        state.userLocation = null;
        applyRoute(`tree=${key}`);
      }, FIXTURE_TREE.hashKey);
      await waitForUiToSettle(page);

      const geometry = await page.evaluate(() => {
        const stage = (els.mapStage || els.canvas).getBoundingClientRect();
        const point = worldToScreen(state.selected.item.point);
        const dpr = pixelRatio();
        const pointClientY = stage.top + (point.y - state.canvasInsetY) / dpr;
        const panel = els.inspector.getBoundingClientRect();
        return { pointClientY, panelTop: panel.top };
      });
      expect(geometry.pointClientY).toBeLessThan(geometry.panelTop - 4);

      const handle = await page.locator("#inspectorDragHandle").boundingBox();
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(handle.x + handle.width / 2, handle.y - 120, { steps: 5 });
      await page.mouse.up();
      await expect.poll(async () => page.evaluate(() => {
        const stage = (els.mapStage || els.canvas).getBoundingClientRect();
        const point = worldToScreen(state.selected.item.point);
        const dpr = pixelRatio();
        const pointClientY = stage.top + (point.y - state.canvasInsetY) / dpr;
        return pointClientY < els.inspector.getBoundingClientRect().top - 4;
      })).toBe(true);
    });

    test("snapshot: tree detail view", async ({ page }) => {
      await waitForUiToSettle(page);
      // Stop all canvas animations so Playwright's stability check can pass.
      // toHaveScreenshot() requires pixel-identical consecutive RAW screenshots.
      // Two sources of ongoing redraws after boot: (1) viewport animation (triggerMapRevealZoom
      // runs 700ms, overlay hides at 420ms, so 280ms spill into the test), (2) emoji-scale
      // exponential smoother (calls requestDraw until settled, ~28 more frames).
      // No mask: #mapCanvas fills the viewport, and a mask paints over its whole box, inspector
      // included, which left this baseline a solid magenta frame that could never show a change.
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("tree-detail.png", { fullPage: false });
    });
  });

  // Standing at the selected tree, delivered as a real GPS fix. Writing state.userLocation by
  // hand skipped the camera re-fit a fix triggers, leaving the whole dataset framed: every road
  // and path stroked on each of the many draws this journey makes, a second or more apiece on
  // a phone-sized canvas, which ran the test into its timeout on a 2-core CI runner.
  test.describe("standing at a tree selected via URL hash", () => {
    test.use({ geolocation: { ...FIXTURE_TREE_LOCATION, accuracy: 5 }, permissions: ["geolocation"] });

    test.beforeEach(async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await page.waitForFunction(() => state.selected && state.selected.type === "tree" && Boolean(state.userLocation) && !state.userLocation.isDefault);
    });

    test("expanded inspector keeps the same height across navigation and screen changes", async ({ page }) => {
      const panelHeight = () => page.evaluate(() => document.getElementById("inspector").getBoundingClientRect().height);
      // setup() closes the first-visit card, which leaves the sheet at half the screen:
      // measure the footprint once things have settled.
      await waitForUiToSettle(page);
      const expectedHeight = await panelHeight();
      const panelGeometry = await page.evaluate(() => {
        const panel = document.getElementById("inspector").getBoundingClientRect();
        return { width: innerWidth, viewportHeight: innerHeight, top: panel.top, bottom: panel.bottom };
      });
      if (panelGeometry.width <= 760) {
        expect(panelGeometry.bottom - panelGeometry.top).toBeCloseTo(panelGeometry.viewportHeight * 0.5, 0);
      } else {
        expect(panelGeometry.bottom).toBeCloseTo(panelGeometry.viewportHeight - 14, 0);
      }
      const expectFixedHeight = async () => {
        const height = await panelHeight();
        expect(Math.abs(height - expectedHeight)).toBeLessThan(1);
      };

      await waitForUiToSettle(page);
      await expectFixedHeight();

      await page.click("#settingsToggle");
      await expect(page.locator("#settingsWalkMins")).toBeVisible();
      await expectFixedHeight();

      await page.click("#reportToggle");
      await expect(page.locator(".community-intro")).toBeVisible();
      await expectFixedHeight();

      await page.click("#searchToggle");
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      await expectFixedHeight();

      await page.click("#nearbyToggle");
      await openNearbyTab(page);
      await expect(page.locator("#inspectorBody .rail-strip")).toBeVisible();
      await openMapSetup(page);
      await expect(page.getByRole("dialog", { name: "Map setup" })).toBeVisible();
      const setupCard = page.locator(".onboarding-card");
      // The dialog is its own card: it fits the screen whatever height the panel underneath holds.
      await expect(setupCard).toBeInViewport({ ratio: 1 });
    });
  });

  test.describe("returning to overview", () => {
    test.beforeEach(async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    });

    test("back button returns inspector to overview mode", async ({ page }) => {
      await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
      await page.click("#nearbyToggle");
      // transitionInspectorBody() briefly creates two #inspectorTitle elements during the slide animation;
      // use waitForFunction with getElementById (returns first match) to avoid strict-mode violations
      await page.waitForFunction(
        () => document.getElementById("inspectorTitle")?.textContent?.includes("Epping Forest")
      );
    });

    test("URL hash is cleared when returning to overview", async ({ page }) => {
      await page.click("#nearbyToggle");
      // Hash should no longer contain a tree key
      await expect(page).not.toHaveURL(/tree=/);
    });
  });

  test.describe("taps beside the panel", () => {
    // A position in the forest, so the Nearby list has something to show around the user.
    test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

    // What a press changed: the Nearby browse spot, the selection, or the URL. A long press on open ground moves the
    // first; a tap on a pin or street sets the second; both rewrite the third.
    const mapPressOutcome = (page) => page.evaluate(() => JSON.stringify({
      anchor: state.nearbyAnchor,
      selected: state.selected?.type ?? null,
      url: location.pathname + location.search + location.hash,
    }));

    // The first of the candidate points (client px) where the map itself is under the finger and a long press would
    // browse: no pin, group, label, walk or position puck there.
    const openGroundAmong = (page, candidates) => page.evaluate((points) => {
      const rect = (els.mapStage || els.canvas).getBoundingClientRect();
      const dpr = pixelRatio();
      return points.find(({ clientX, clientY }) => {
        if (document.elementFromPoint(clientX, clientY) !== els.canvas) return false;
        const screen = {
          x: (clientX - rect.left) * dpr + state.canvasInsetX,
          y: (clientY - rect.top) * dpr + state.canvasInsetY,
        };
        return !findClusterHit(screen) && !userLocationHit(screen) && !findMapLabelHit(screen)
          && !walkStartAtScreenPoint(screen) && findHit(screen, screenToWorld(screen.x, screen.y)).type === "none";
      }) ?? null;
    }, candidates);

    test("a finger landing on the strip of map just beside the panel does nothing", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await waitForUiToSettle(page);
      const box = await page.locator("#inspector").boundingBox();
      expect(box, "the inspector panel is on screen").not.toBeNull();
      // The phone's bottom sheet has the map above it; the desktop side panel has it to the left.
      const sheet = box.y > 200;
      const steps = Array.from({ length: 15 }, (_, i) => (i + 1) / 16);
      const offPanel = (gap) => steps.map((t) => (sheet
        ? { clientX: box.x + box.width * t, clientY: box.y - gap }
        : { clientX: box.x - gap, clientY: box.y + box.height * t }));
      const before = await mapPressOutcome(page);

      // 6 px off the panel's edge: map shows there, but the finger was aiming for the panel.
      const beside = await openGroundAmong(page, offPanel(6));
      expect(beside, "there is open ground just beside the panel").not.toBeNull();
      await tapCanvasPoint(page, beside, { alreadyClient: true, holdMs: 600 });
      await waitForFrames(page, 3);
      expect(await mapPressOutcome(page), "a long press just beside the panel leaves the map as it was").toBe(before);

      // Let any double-tap window close, so the next tap cannot be read as the second of a pair.
      await page.waitForFunction(() => !state.lastGroundTap || performance.now() - state.lastGroundTap.at > DOUBLE_TAP_MS);

      // A tap on a place in that strip opens nothing either. Open ground ignores a tap wherever it is, so the map is slid to
      // put a lone pin under the finger, where the app's own hit test says a tap would open it.
      const pinned = await page.evaluate((points) => {
        stopViewportAnimation();
        const rect = (els.mapStage || els.canvas).getBoundingClientRect();
        const dpr = pixelRatio();
        const lone = buildActiveMapMarkers(worldToScreen, false)
          .filter((marker) => marker.items.length === 1)
          .map((marker) => screenToWorld(marker.screenPt.x, marker.screenPt.y));
        const home = { tx: state.viewport.tx, ty: state.viewport.ty };
        for (const world of lone) {
          for (const { clientX, clientY } of points) {
            if (document.elementFromPoint(clientX, clientY) !== els.canvas) continue;
            const screen = {
              x: (clientX - rect.left) * dpr + state.canvasInsetX,
              y: (clientY - rect.top) * dpr + state.canvasInsetY,
            };
            const at = worldToScreen(world);
            state.viewport.tx += screen.x - at.x;
            state.viewport.ty += screen.y - at.y;
            draw();
            const type = findHit(screen, screenToWorld(screen.x, screen.y)).type;
            if (!findClusterHit(screen) && ["tree", "cow", "landmark"].includes(type)) return { clientX, clientY };
            Object.assign(state.viewport, home);
          }
        }
        return null;
      }, offPanel(6));
      expect(pinned, "a pin can be put just beside the panel").not.toBeNull();
      await tapCanvasPoint(page, pinned, { alreadyClient: true });
      await waitForFrames(page, 3);
      expect(await mapPressOutcome(page), "a tap on a pin just beside the panel opens nothing").toBe(before);

      // The same held finger well clear of the panel still reaches the map.
      const clear = await openGroundAmong(page, [80, 100, 120, 140].flatMap(offPanel));
      expect(clear, "there is open ground well clear of the panel").not.toBeNull();
      await tapCanvasPoint(page, clear, { alreadyClient: true, holdMs: 600 });
      await expect.poll(() => mapPressOutcome(page), "a long press clear of the panel still acts on the map").not.toBe(before);
    });
  });

  test.describe("tree search", () => {
    // The search screen itself is covered by 19-search.spec.js; this is the selection it
    // produces, alongside the other ways a tree gets selected.
    test.beforeEach(async ({ page }) => {
      await setup(page);
    });

    test("searching by tree number selects the correct tree", async ({ page }) => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", FIXTURE_TREE.tagNumber);
      await page.locator("#mapSearchResults .nearest-item").first().click();
      // transitionInspectorBody() briefly creates two #inspectorTitle elements; use waitForFunction
      await page.waitForFunction(
        (name) => document.getElementById("inspectorTitle")?.textContent?.includes(name),
        FIXTURE_TREE.commonName
      );
    });
  });

  test.describe("inspector state when location is selected", () => {
    test.beforeEach(async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    });

    test("a selected tree hides the Nearby tools and offers a Back button with a wide tap area", async ({ page }) => {
      await test.step("inspector tools section is hidden in selected-detail mode", async () => {
        // .inspector-tools (count selector, locate button) are hidden when a detail view is shown;
        // the nav row (#searchToggle etc) remains accessible in .inspector-actions, while
        // the Nearby rail is not part of a selected place at all.
        await expect(page.locator(".inspector-tools")).toBeHidden();
        await expect(page.locator("#inspectorBody .filter-rail")).toHaveCount(0);
      });
      await test.step("inspector back button is visible in selected-detail mode", async () => {
        await expect(page.locator("#inspectorBack")).toBeVisible();
      });
      await test.step("on a 320px phone Back can be tapped anywhere in its widened tap area, without taking taps from the first tab", async () => {
        await page.setViewportSize({ width: 320, height: 720 });
        await waitForUiToSettle(page);
        await expect(page.locator("#inspectorBack")).toBeEnabled();
        const box = await page.locator("#inspectorBack").boundingBox();
        const tab = await page.locator(".inspector-actions > #nearbyToggle").boundingBox();
        const y = box.y + box.height / 2;
        const hits = await page.evaluate(({ from, y }) => {
          const out = [];
          for (let x = from; x < from + 43; x += 2) {
            const el = document.elementFromPoint(x, y);
            out.push(!!el && !!el.closest("#inspectorBack") ? true : `x=${x} hit ${el ? el.id || el.className || el.tagName : "nothing"}`);
          }
          return out;
        }, { from: tab.x - 44 + 0.5, y });
        expect(hits.filter((h) => h !== true), "every point in the Back tap area, from the screen edge to where the first tab begins, lands on Back").toEqual([]);
        const onTab = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest("#nearbyToggle"), { x: tab.x + 1, y });
        expect(onTab, "the first tab's left edge still lands on the tab").toBe(true);
        await page.mouse.click(box.x + box.width - 40, y);
        await expect(page.locator("#inspectorBody .tree-tag dd")).toHaveCount(0);
      });
    });

  });
});

// A finger (or the mouse button) held on a Nearby row while the list is redrawn under it: late data, a location fix.
test.describe("A Nearby row held while the list refreshes", () => {
  async function openList(page) {
    await setup(page, "/nearby");
    await page.evaluate(({ latitude, longitude }) => {
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false };
      state.overviewFilters = [];
      selectOverview();
      // The walker reaches a tree a few rows down, which becomes the nearest: the first row is due to move down.
      window.__walkOn = () => {
        const key = [...document.querySelectorAll('.nearest-item[data-overview-type="tree"]')][2].dataset.overviewKey;
        const tree = state.trees.find((item) => treeHashKey(item) === key);
        state.userLocation = { ...state.userLocation, latitude: tree.latitude, longitude: tree.longitude };
        selectOverview();
      };
    }, FIXTURE_TREE_LOCATION);
    await waitForNearbyListStable(page);
    return page.locator(`.nearest-item[data-overview-type="tree"][data-overview-key="${FIXTURE_TREE.hashKey}"]`);
  }

  async function pressRow(page) {
    const row = await openList(page);
    await row.hover();
    await page.mouse.down();
    await expect.poll(() => row.evaluate((el) => el.matches(":active"))).toBe(true);
    return row;
  }

  const walkOn = (page) => page.evaluate(() => window.__walkOn());
  const placeInList = (row) => row.evaluate((el) => [...document.querySelectorAll("#inspectorBody .nearest-item")].indexOf(el));
  const opensTheTree = (page) => expect(page).toHaveURL(new RegExp(`#tree=${FIXTURE_TREE.hashKey}$`));

  test("a tap on a Nearby row still opens it when the list refreshes mid-press", { tag: "@desktop" }, async ({ page }) => {
    const row = await pressRow(page);
    const place = await placeInList(row);
    await walkOn(page);
    expect(await placeInList(row), "the row has not moved").toBe(place);
    expect(await row.evaluate((el) => el.matches(":active")), "the row keeps its pressed look").toBe(true);
    await page.mouse.up();
    await opensTheTree(page);
  });

  // A real touch: the browser gives the row no :active for the first moments of a press (and Chromium's emulator never does).
  test("a finger tapping a Nearby row opens it when the list refreshes as the finger lands", async ({ page, isMobile }) => {
    test.skip(!isMobile, "real touches need the phone project's touch context");
    const row = await openList(page);
    const place = await placeInList(row);
    const box = await row.boundingBox();
    // Refreshed from inside the touch itself, so no test round trip stands between the finger landing and the refresh.
    await page.evaluate(() => window.addEventListener("touchstart", () => window.__walkOn(), { once: true }));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
    expect(await placeInList(row), "the row has not moved under the finger").toBe(place);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await opensTheTree(page);
    await page.goBack();
    await expect.poll(() => placeInList(row), { message: "the refresh was not lost" }).toBeGreaterThan(place);
  });

  test("the Nearby list refreshes once a held row is let go without a tap", { tag: "@desktop" }, async ({ page }) => {
    const row = await pressRow(page);
    const place = await placeInList(row);
    await walkOn(page);
    expect(await placeInList(row), "the list holds still under the press").toBe(place);
    // Dragged off the row and released: no tap.
    await page.locator("#inspectorTitle").hover();
    await page.mouse.up();
    await expect.poll(() => placeInList(row)).toBeGreaterThan(place);
    expect(await page.evaluate(() => Boolean(state.selected))).toBe(false);
  });

  test("another finger touching down and lifting elsewhere does not let the list move under a held row", { tag: "@desktop" }, async ({ page }) => {
    const row = await pressRow(page);
    const place = await placeInList(row);
    // A second pointer, on the map: the browser's events for it carry their own pointerId.
    await page.evaluate(() => {
      for (const type of ["pointerdown", "pointerup", "pointercancel"]) els.canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 99 }));
    });
    await walkOn(page);
    expect(await placeInList(row), "the list holds still under the first press").toBe(place);
    await page.mouse.up();
    await opensTheTree(page);
  });

  test("a press whose release never arrives does not keep the Nearby list stale", { tag: "@desktop" }, async ({ page }) => {
    const row = await openList(page);
    const place = await placeInList(row);
    // A press with no pointerup or pointercancel to follow, and nothing left :active.
    await row.evaluate((el) => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 77, isPrimary: true })));
    await walkOn(page);
    await expect.poll(() => placeInList(row)).toBeGreaterThan(place);
  });
});
