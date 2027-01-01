/**
 * The town page's tabs (About | Nearby | Walks), leaving a town, and the towns page.
 * spec/spec-data-rendering.md "Place page tabs".
 */

const { test, expect } = require("@playwright/test");
const { useSourcePlaces, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, settleCamera, transparent, openPlacesList, dragMapFrom } = require("./helpers");

// These specs serve their own fixtures for the place source files, so the loader reads those, not the boot file.
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

/** Resolves once the sheet's height has held still for 20 frames (it eases over 420 ms after a resize or a tab change). Frames, not a timer, like waitForCameraStill. */
async function waitForSheetStill(page) {
  await page.waitForFunction(() => {
    const height = document.getElementById("inspector").getBoundingClientRect().height;
    if (window.__sheetStillHeight !== undefined && Math.abs(window.__sheetStillHeight - height) < 0.5) window.__sheetStillRuns += 1;
    else { window.__sheetStillHeight = height; window.__sheetStillRuns = 0; }
    return window.__sheetStillRuns >= 20;
  }, null, { polling: "raf", timeout: 15000 });
  await page.evaluate(() => { delete window.__sheetStillHeight; delete window.__sheetStillRuns; });
}

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const TITLE = "#inspectorTitle";
const TOUCH_TARGET = 44;
const HEADER_AND_TABS_MAX = 200; // spec: the strip's bottom edge is under 200px from the sheet top
const HEADER_MAX = 101; // the 84px sign plus 8px above and below plus the 1px bottom border (unchanged by the tagline, which sits beside the sign)
const TAB_VISUAL_MIN = 36; // the strip is slim: a tab's drawn box is at least this, and its tap area reaches the touch target (hit slop)

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

// The town sheet header: the sign, the name and the tab strip are real boxes, each whole inside the panel and the header, with the strip flush under it.
async function expectHeaderUnclipped(page, label) {
  const result = await page.evaluate(() => {
    const rect = (el) => el.getBoundingClientRect();
    const frame = rect(document.querySelector("#inspector"));
    const header = rect(document.querySelector(".inspector-title-section"));
    const sign = rect(document.querySelector(".inspector-title-section .inspector-title-emoji"));
    const nameEl = document.querySelector("#inspectorTitle .town-sheet-name");
    const name = rect(nameEl);
    const ink = document.createRange(); ink.selectNodeContents(nameEl);
    const text = ink.getBoundingClientRect();
    const strip = rect(document.querySelector(".town-tabs"));
    const tabEl = document.querySelector(".town-tab");
    const tab = rect(tabEl);
    const mid = tab.left + tab.width / 2;
    let slop = 0;
    while (slop < 8) { const hit = document.elementFromPoint(mid, tab.bottom + slop + 0.5); if (!hit || hit.closest(".town-tab") !== tabEl) break; slop += 1; }
    const within = (box, bound) => box.width > 2 && box.height > 2 && box.left >= bound.left - 0.5 && box.right <= bound.right + 0.5 && box.top >= bound.top - 0.5 && box.bottom <= bound.bottom + 0.5;
    const hitAt = (box) => { const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2); return hit; };
    const typeLine = document.querySelector("#inspectorType");
    return {
      slop, tabHeight: tab.height,
      signInHeader: within(sign, header), signInSheet: within(sign, frame),
      nameInHeader: within(text, header), nameInSheet: within(text, frame),
      signUncovered: Boolean(hitAt(sign) && document.querySelector(".inspector-title-emoji").contains(hitAt(sign))),
      nameUncovered: Boolean(hitAt(text) && nameEl.contains(hitAt(text))),
      tabInStrip: within(tab, strip),
      tabsBottomFromSheet: strip.bottom - frame.top, headerHeight: header.height,
      headerToStrip: strip.top - header.bottom,
      stripLeft: strip.left - frame.left, stripRight: frame.right - strip.right,
      hasExplore: Boolean(document.querySelector("#inspectorType .list-cta-link[data-explore-forest]")),
      typeShown: getComputedStyle(typeLine).display !== "none" && typeLine.getBoundingClientRect().height > 0,
      taglineInHeader: (() => { const t = document.querySelector("#inspectorType .town-sheet-tagline"); return Boolean(t) && within(rect(t), header); })(),
    };
  });
  expect(result, `${label}: sign, name and tabs are whole and uncovered`).toMatchObject({ signInHeader: true, signInSheet: true, nameInHeader: true, nameInSheet: true, signUncovered: true, nameUncovered: true, tabInStrip: true, typeShown: true, taglineInHeader: true, hasExplore: false });
  expect(result.tabHeight, `${label}: tabs are slim but whole`).toBeGreaterThanOrEqual(TAB_VISUAL_MIN);
  expect(result.tabHeight + result.slop, `${label}: tabs meet the touch target through their hit slop`).toBeGreaterThanOrEqual(TOUCH_TARGET);
  expect(result.tabsBottomFromSheet, `${label}: header and tabs stay compact`).toBeLessThan(HEADER_AND_TABS_MAX);
  expect(result.headerHeight, `${label}: the header is the sign, the name, its one-line tagline and padding`).toBeLessThanOrEqual(HEADER_MAX);
  expect(Math.abs(result.headerToStrip), `${label}: no gap between the header and the tabs`).toBeLessThanOrEqual(1);
  expect(result.stripLeft, `${label}: the tabs run to the panel's left edge`).toBeLessThanOrEqual(2);
  expect(result.stripRight, `${label}: the tabs run to the panel's right edge`).toBeLessThanOrEqual(2);
}

// The sheet's height eases after a change. It has settled once it reads the same on 12 animation frames in a row
// (frame counted, not timed, so a slow machine gets the same number of rendered frames). Resolves to the height.
const SETTLED_FRAMES = 12;
const sheetHeight = async (page) => {
  const handle = await page.waitForFunction((frames) => {
    const h = document.getElementById("inspector").getBoundingClientRect().height;
    if (Math.abs(h - (window.__sheetLastHeight ?? -1)) < 0.5) window.__sheetStableFrames = (window.__sheetStableFrames || 0) + 1;
    else window.__sheetStableFrames = 0;
    window.__sheetLastHeight = h;
    return window.__sheetStableFrames >= frames ? Math.round(h) : false;
  }, SETTLED_FRAMES, { polling: "raf" });
  const height = await handle.jsonValue();
  await page.evaluate(() => { window.__sheetStableFrames = 0; window.__sheetLastHeight = undefined; });
  return height;
};

test.describe("town sheet header", () => {
  test("the header is the sign, the town name and its one-line tagline, with the sign at the shared header inset", async ({ page }) => {
    await open(page, "/places/buckhurst-hill/");
    await page.locator("#consentBanner").evaluate((card) => { card.hidden = true; }).catch(() => {});
    await expect(page.locator(".town-tab.is-on")).toHaveText("About");
    const result = await page.evaluate(() => {
      const box = (selector) => { const el = document.querySelector(selector); return el ? el.getBoundingClientRect() : null; };
      const type = document.querySelector("#inspectorType");
      const header = document.querySelector(".inspector-title-section");
      const sign = box(".town-sheet-icon");
      const name = box("#inspectorTitle .town-sheet-name");
      const body = box(".town-about p");
      return {
        typeText: type ? type.textContent.trim() : "",
        typeShown: !!type && getComputedStyle(type).display !== "none" && type.getBoundingClientRect().height > 0,
        headerText: header.innerText.replace(/\s+/g, " ").trim(),
        signInset: sign.left - header.getBoundingClientRect().left - parseFloat(getComputedStyle(header).paddingLeft),
        signLeft: sign.left,
        bodyLeft: body.left,
        centreGap: (() => { const copy = box(".inspector-title-copy"); return Math.abs((sign.top + sign.height / 2) - (copy.top + copy.height / 2)); })(),
        signSize: sign.width,
        crumb: header.dataset.crumb,
        crumbBottom: box(".town-crumb").bottom,
        copyTop: box(".inspector-title-copy").top,
      };
    });
    const tagline = require("../../data/towns.json").towns.find((town) => town.slug === "buckhurst-hill").tagline;
    expect(tagline, "the town has a tagline in the data").toBeTruthy();
    expect(result.headerText, "the header says the town's name then its tagline, after the back chip to the forest").toBe(`\u2039 Epping Forest Buckhurst Hill ${tagline}`);
    expect(result.typeText, "the line under the name is the tagline").toBe(tagline);
    expect(result.typeShown, "the tagline is shown under the name").toBe(true);
    expect(Math.abs(result.signInset), "the sign sits at the shared panel header's own left padding").toBeLessThanOrEqual(1);
    expect(result.signLeft, "the sign does not start inside the text below it").toBeLessThanOrEqual(result.bodyLeft);
    if (result.crumb === "inline") expect(result.centreGap, "the name and tagline block is centred on the sign").toBeLessThanOrEqual(2);
    else expect(result.copyTop, "a title that runs under the back chip sits in the row below it").toBeGreaterThanOrEqual(result.crumbBottom - 1);
    expect(result.signSize, "the sign keeps its size").toBe(84);
  });

  for (const tabPath of ["/places/buckhurst-hill/", "/places/buckhurst-hill/nearby/"]) test(`the tagline and the name hold their place while the nearby list is held, with no flash of an empty line: ${tabPath}`, async ({ page }) => {
    await open(page, tabPath);
    const tagline = require("../../data/towns.json").towns.find((town) => town.slug === "buckhurst-hill").tagline;
    await expect(page.locator("#inspectorType .town-sheet-tagline")).toHaveText(tagline);
    // Sampled in the page on every mutation and frame (a poll would miss a write that is undone within the same frame).
    await page.evaluate(() => {
      const name = () => document.querySelector("#inspectorTitle .town-sheet-name");
      const state = window.__holdWatch = { missing: 0, tops: new Set(), samples: 0 };
      const sample = () => {
        const type = document.querySelector("#inspectorType");
        state.samples += 1;
        if (!type.querySelector(".town-sheet-tagline")) state.missing += 1;
        state.tops.add(Math.round(name().getBoundingClientRect().top));
      };
      new MutationObserver(sample).observe(document.querySelector("#inspectorType"), { subtree: true, childList: true, characterData: true });
      const loop = () => { sample(); state.raf = requestAnimationFrame(loop); };
      loop();
      // The reader's own launch hold arriving on a town sheet (a stalled location answer re-paints it).
      beginNearbySkeleton("skeleton");
    });
    await waitForUiToSettle(page);
    // Let the sampling loop see at least two frames of the held header, even when the settle returns at once.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const watched = await page.evaluate(() => { cancelAnimationFrame(window.__holdWatch.raf); return { missing: window.__holdWatch.missing, tops: [...window.__holdWatch.tops], samples: window.__holdWatch.samples }; });
    expect(watched.samples, "the header was sampled during the hold").toBeGreaterThan(1);
    expect(watched.missing, "the tagline is never missing during the hold").toBe(0);
    expect(watched.tops.length, "the name never jumps during the hold").toBe(1);
    await expect(page.locator("#inspectorType .town-sheet-tagline")).toHaveText(tagline);
  });

  // The forest-wide header says what people can do here under the product name on Places and Nearby alike.
  for (const [label, path] of [["Places", "/places/"], ["Nearby", "/nearby"]]) for (const size of [{ width: 360, height: 640 }, { width: 1280, height: 800 }]) {
    test(`the forest ${label} header has a one-line tagline under Epping Forest Finds, unclipped, at ${size.width}px`, { tag: size.width === 1280 ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, path);
      await waitForSheetStill(page);
      const measured = await page.evaluate(() => {
        const rect = (el) => el.getBoundingClientRect();
        const line = document.querySelector("#inspectorType .town-sheet-tagline");
        if (!line) return null;
        const type = document.querySelector("#inspectorType");
        const header = rect(document.querySelector(".inspector-title-section"));
        const sign = rect(document.querySelector("#inspectorTitleEmoji"));
        const box = rect(line);
        const lineHeight = parseFloat(getComputedStyle(line).lineHeight);
        return {
          text: line.textContent, title: document.querySelector("#inspectorTitle").textContent,
          clippedX: line.scrollWidth > line.clientWidth, oneLine: box.height <= lineHeight * 1.5,
          insideHeader: box.bottom <= header.bottom && box.left >= header.left && box.right <= header.right,
          beside: box.left >= sign.right - 1, headerHeight: header.height, typeClass: type.className,
        };
      });
      expect(measured, "the header has the tagline line").not.toBeNull();
      expect(measured.title).toBe("Epping Forest Finds");
      expect(measured.text).toBe("Explore the forest and its history");
      expect(measured.clippedX, "no ellipsis: the whole line fits").toBe(false);
      expect(measured.oneLine, "one line").toBe(true);
      expect(measured.insideHeader, "inside the header").toBe(true);
      expect(measured.beside, "beside the sign").toBe(true);
      expect(measured.headerHeight, "the header stays the sign's height, not taller for the line").toBeLessThanOrEqual(HEADER_MAX);
    });
  }

  for (const [tab, path] of [["About", "/places/epping/"], ["Nearby", "/places/epping/nearby/"]]) {
    test(`snapshot: the header on the ${tab} tab shows no distance from the reader, even when they are elsewhere`, async ({ page, context }) => {
      await context.grantPermissions(["geolocation"]);
      await context.setGeolocation({ latitude: 51.5683, longitude: 0.0095, accuracy: 10 });
      await open(page, path);
      await expect(page.locator(".town-tab.is-on")).toHaveText(tab);
      // The Nearby tab's heading says "Places in" to a screen reader alone, and shows the town's name.
      await expect(page.locator("#inspectorTitle")).toHaveText(tab === "Nearby" ? "Places in Epping" : "Epping");
      await expect(page.locator(".inspector-title-section")).not.toContainText(/\bof you\b/);
    });
  }

  for (const located of [true, false]) {
    test(`the header and the tab labels are fully visible and flush at 320, 390 and desktop widths, light and dark, ${located ? "with" : "without"} the distance chip`, { tag: "@desktop" }, async ({ page, context }) => {
      if (located) {
        await context.grantPermissions(["geolocation"]);
        await context.setGeolocation({ latitude: 51.6415, longitude: 0.0780, accuracy: 10 });
      }
      await open(page, "/places/epping/nearby/");
      for (const scheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme: scheme });
        for (const size of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
          await page.setViewportSize(size);
          await waitForUiToSettle(page);
          // The sheet's own height eases (420ms) after a resize: measure it once it has stopped.
          await waitForSheetStill(page);
          await expectHeaderUnclipped(page, `${scheme} ${size.width}`);
          await expect(page.locator(".town-tab.is-on")).toHaveCount(1);
        }
      }
    });
  }

  test("snapshot: town sheet header, light, located reader, no distance", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.6415, longitude: 0.0780, accuracy: 10 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/epping/nearby/");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-sheet-header-light.png");
  });

  test("snapshot: town sheet Nearby tab, Loughton", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/nearby/");
    await expect(page.locator(".town-tab.is-on")).toHaveText("Nearby");
    await expect(page.locator("#inspectorBody .nearest-list:not(.nearby-skel-list) li").first()).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-sheet-nearby-loughton.png");
  });

  test("snapshot: town sheet header, dark, located reader, no distance", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.6415, longitude: 0.0780, accuracy: 10 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/epping/nearby/");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-sheet-header-dark.png");
  });
});

// Ink below the label's middle: a tab whose lower half is painted over by the block below it has none.
async function labelHasInkBelowMiddle(page, tab) {
  const { PNG } = require("playwright-core/lib/utilsBundle");
  // The strip can be redrawn as the list settles, so take the box once the tab is laid out again.
  let box = null;
  await expect.poll(async () => { box = await tab.boundingBox(); return box; }, "the tab is laid out to measure its label").not.toBeNull();
  const png = PNG.sync.read(await page.screenshot({ clip: { x: box.x + 4, y: box.y + box.height / 2, width: box.width - 8, height: box.height / 2 - 4 } }));
  const first = [png.data[0], png.data[1], png.data[2]];
  let different = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    if (Math.abs(png.data[i] - first[0]) + Math.abs(png.data[i + 1] - first[1]) + Math.abs(png.data[i + 2] - first[2]) > 90) different += 1;
  }
  return different;
}

test.describe("town tabs on a phone, with the category rail open", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });

  for (const size of [{ width: 390, height: 844 }, { width: 360, height: 640 }]) {
    for (const scheme of ["light", "dark"]) {
      test(`About, Nearby and Walks are whole, un-overlapped and tappable at ${size.width}x${size.height}, ${scheme}, Nearby with a category chip row open, and scroll away with the list (not pinned)`, async ({ page }) => {
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, "/places/loughton/nearby/");
        // The first-run location card floats over the map's top; this is the sheet once it is out of the way.
        await page.addStyleTag({ content: "#consentBanner { display: none !important; }" });
        await page.locator("#inspectorBody .rail-ico").nth(1).click();
        await expect(page.locator("#inspectorBody .rail-peek-chips .rail-chip").first()).toBeVisible();
        await waitForUiToSettle(page);
        await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 0; });
        const links = tabs(page).getByRole("link");
        await expect(links).toHaveText(["About", "Nearby", "Walks"]);
        const check = async (label) => {
          const report = await page.evaluate(() => {
            const sheet = document.getElementById("inspector").getBoundingClientRect();
            const rail = document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect();
            return [...document.querySelectorAll("#inspectorBody .town-tab")].map((el) => {
              const box = el.getBoundingClientRect();
              const range = document.createRange(); range.selectNodeContents(el);
              const text = range.getBoundingClientRect();
              const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
              return { hitDesc: hit ? hit.className + "/" + hit.tagName + "<" + (hit.parentElement ? hit.parentElement.className : "") + ">" + hit.textContent.slice(0, 30) : null, name: el.textContent, height: box.height, insideSheet: box.top >= sheet.top - 0.5 && box.bottom <= sheet.bottom + 0.5 && box.left >= sheet.left && box.right <= sheet.right, labelInside: text.top >= box.top - 0.5 && text.bottom <= box.bottom + 0.5 && text.left >= box.left - 0.5 && text.right <= box.right + 0.5, aboveRail: box.bottom <= rail.top + 1, hit: Boolean(hit && hit.closest(".town-tab") === el) };
            });
          });
          for (const tab of report) {
            expect(tab, `${label}: ${tab.name} ${tab.hitDesc}`).toMatchObject({ insideSheet: true, labelInside: true, aboveRail: true, hit: true });
            expect(tab.height, `${label}: ${tab.name} is slim but whole`).toBeGreaterThanOrEqual(TAB_VISUAL_MIN);
          }
          for (let i = 0; i < 3; i += 1) expect(await labelHasInkBelowMiddle(page, links.nth(i)), `${label}: the lower half of the tab's label is not painted over`).toBeGreaterThan(3);
        };
        await check("at rest");
        const restTop = await page.evaluate(() => document.querySelector("#inspectorBody .town-tab").getBoundingClientRect().top);
        await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 160; });
        await expect.poll(() => page.evaluate(() => document.querySelector("#inspectorBody .town-tab").getBoundingClientRect().top), "the tab strip scrolls away with the content").toBeLessThan(restTop - 20);
        await links.nth(2).click();
        await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
        await expect(tabs(page).locator("[aria-current='page']")).toHaveText("Walks");
      });
    }
  }

  test("snapshot: town sheet Nearby tab with the category rail open, location on", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/nearby/");
    await page.locator("#inspectorBody .rail-ico").nth(1).click();
    await expect(page.locator("#inspectorBody .rail-peek-chips .rail-chip").first()).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-sheet-tabs-rail-open-dark.png");
  });
});

test.describe("town sheet header with the category filter rail on the panel", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });

  for (const [label, size] of [["desktop", { width: 1280, height: 800 }], ["mobile", { width: 390, height: 844 }], ["narrow mobile", { width: 320, height: 640 }]]) {
    for (const scheme of ["light", "dark"]) {
      test(`the town name and sign are fully visible above the filter rail on Loughton's Nearby tab, ${label}, ${scheme}`, { tag: label === "desktop" ? "@desktop" : [] }, async ({ page }) => {
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, "/places/loughton/nearby/");
        await page.addStyleTag({ content: "#consentBanner { display: none !important; }" });
        await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
        await expect(page.locator("#inspectorBody .nearest-list:not(.nearby-skel-list) li").first()).toBeVisible();
        await waitForUiToSettle(page);
        const report = await page.evaluate(() => {
          const sheet = document.getElementById("inspector").getBoundingClientRect();
          const rail = document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect();
          const title = document.getElementById("inspectorTitle");
          const sign = document.querySelector(".inspector-title-section .inspector-title-emoji");
          const parts = { name: title, sign };
          const out = {};
          for (const [key, el] of Object.entries(parts)) {
            const box = el.getBoundingClientRect();
            const range = document.createRange(); range.selectNodeContents(el);
            const ink = key === "name" ? range.getBoundingClientRect() : box;
            const hit = document.elementFromPoint(ink.left + ink.width / 2, ink.top + ink.height / 2);
            out[key] = { insideSheet: ink.top >= sheet.top - 0.5 && ink.bottom <= sheet.bottom + 0.5 && ink.left >= sheet.left - 0.5 && ink.right <= sheet.right + 0.5, aboveRail: ink.bottom <= rail.top + 0.5, notCovered: Boolean(hit && el.contains(hit)), height: ink.height };
          }
          const header = document.querySelector(".inspector-title-section");
          out.headerClipsContent = [...header.querySelectorAll("#inspectorTitle, #inspectorType, .inspector-title-emoji")].some((el) => el.getBoundingClientRect().bottom > header.getBoundingClientRect().bottom + 0.5);
          return out;
        });
        expect(report.name, "the town name is whole, inside the panel and clear of the rail").toMatchObject({ insideSheet: true, aboveRail: true, notCovered: true });
        expect(report.sign, "the town sign is whole, inside the panel and clear of the rail").toMatchObject({ insideSheet: true, aboveRail: true, notCovered: true });
        expect(report.headerClipsContent, "nothing in the header hangs below the header").toBe(false);
      });
    }
  }
});

// A category page's header (breadcrumb, sign, name and the count line) is whole and clear of the filter rail.
async function expectCategoryHeaderClear(page, label) {
  await page.addStyleTag({ content: "#consentBanner { display: none !important; }" });
  await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
  await expect(page.locator("#inspectorType")).toHaveText(/\S/);
  await waitForUiToSettle(page);
  const report = await page.evaluate(() => {
    const sheet = document.getElementById("inspector").getBoundingClientRect();
    const rail = document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect();
    const header = document.querySelector(".inspector-title-section").getBoundingClientRect();
    const parts = { name: document.getElementById("inspectorTitle"), count: document.getElementById("inspectorType"), sign: document.querySelector(".inspector-title-section .inspector-title-emoji"), crumb: document.querySelector(".inspector-title-section .town-crumb") };
    const out = {};
    for (const [key, el] of Object.entries(parts)) {
      if (!el) continue;
      const range = document.createRange(); range.selectNodeContents(el);
      const ink = key === "name" || key === "count" ? range.getBoundingClientRect() : el.getBoundingClientRect();
      const hit = document.elementFromPoint(ink.left + ink.width / 2, ink.top + ink.height / 2);
      out[key] = { shown: ink.width > 2 && ink.height > 2, insideSheet: ink.top >= sheet.top - 0.5 && ink.bottom <= sheet.bottom + 0.5 && ink.left >= sheet.left - 0.5 && ink.right <= sheet.right + 0.5, insideHeader: ink.bottom <= header.bottom + 0.5 && ink.top >= header.top - 0.5, aboveRail: ink.bottom <= rail.top + 0.5, notCovered: Boolean(hit && (el.contains(hit) || hit.id === "inspectorDragHandle")) }; // the transparent drag-handle grab area overlays the top of every sheet header by design
    }
    return out;
  });
  for (const [key, one] of Object.entries(report)) expect(one, `${label}: ${key} is whole, inside the header and clear of the rail`).toMatchObject({ shown: true, insideSheet: true, insideHeader: true, aboveRail: true, notCovered: true });
}

test.describe("category page headers with the filter rail on the panel", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  for (const [label, size] of [["mobile", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    test(`the town category page's breadcrumb, sign, name and count are whole above the rail, ${label}`, { tag: label === "desktop" ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, "/places/loughton/pubs/");
      await expect(page.locator(".inspector-title-section .town-crumb")).toBeVisible();
      await expectCategoryHeaderClear(page, `loughton pubs ${label}`);
    });
    test(`the forest category landing's sign, name and count are whole above the rail, ${label}`, { tag: label === "desktop" ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, "/nearby/plaques/");
      await expectCategoryHeaderClear(page, `forest plaques ${label}`);
    });
  }

  test("returning to a town's pubs page inside the app keeps the 'N pubs in the parish' line", async ({ page }) => {
    await open(page, "/places/loughton/pubs/");
    await page.addStyleTag({ content: "#consentBanner { display: none !important; }" });
    await expect(page.locator("#inspectorType")).toHaveText(/^\d+ pubs in the parish$/);
    await page.getByRole("link", { name: "Back to Loughton" }).click();
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await expect(page.locator(".town-tab.is-on")).toHaveText("About");
    await page.goBack();
    await expect(page).toHaveURL(/\/places\/loughton\/pubs\/$/);
    await expect(page.locator("#inspectorType")).toHaveText(/^\d+ pubs in the parish$/);
    await expect(page.locator("#inspectorType")).toBeVisible();
  });
});

test.describe("town sheet header while Nearby is still finding places", () => {
  // page.route() does not see requests made by the service worker, so keep it out of the way: once it controls the
  // page the held places file is fetched around the route, the list fills in and the loading placeholder is gone.
  test.use({ serviceWorkers: "block" });
  // The app's own shell at the town's address (the iPhone app, or a phone with no signal) puts a placeholder list up; the page as the web
  // serves it has its list already, and that stays.
  const WAYS = [["on the placeholder list", true, ".nearby-skel-list"], ["on the list that was served", false, ".nearest-list:not(.nearby-skel-list) > li"]];
  for (const [label, size] of [["desktop", { width: 1280, height: 800 }], ["mobile", { width: 390, height: 844 }]]) for (const [way, shell, list] of WAYS) {
    test(`only the town's tagline sits under the name, wholly above the loading filter rail, ${way}, ${label}`, { tag: label === "desktop" ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize(size);
      // The places file is held back, so Nearby keeps the list it has (and the placeholder's rail) up.
      await skipOnboarding(page);
      await mockCowApi(page);
      if (shell) await page.route("**/places/loughton/nearby/", async (route) => route.fulfill({ response: await route.fetch({ url: new URL("/app.html", route.request().url()).href }) }));
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await page.route("**/data/local-landmarks-food.geojson", async (route) => { await held; await route.continue().catch(() => {}); });
      await page.goto("/places/loughton/nearby/");
      await page.addStyleTag({ content: "#consentBanner { display: none !important; }" });
      await expect(page.locator(`#inspectorBody ${list}`).first()).toBeVisible({ timeout: 15000 });
      await page.waitForFunction(() => typeof state === "object" && Boolean(loadedTowns()));
      await expect(page.locator(".nearby-skel-list")).toHaveCount(shell ? 1 : 0);
      // Whatever the list is doing, the one line under the name is the tagline, and it ends inside the header, clear of the rail's top edge.
      const report = await page.evaluate(() => {
        const title = document.getElementById("inspectorTitle").getBoundingClientRect();
        const type = document.getElementById("inspectorType");
        const box = type.getBoundingClientRect();
        const visible = getComputedStyle(type).display !== "none" && box.height > 0 && type.textContent.trim() !== "";
        return { visible, text: type.textContent.trim(), titleBottom: title.bottom, typeBottom: box.bottom, headerBottom: document.querySelector(".inspector-title-section").getBoundingClientRect().bottom };
      });
      release();
      const tagline = require("../../data/towns.json").towns.find((town) => town.slug === "loughton").tagline;
      expect(report.visible, "the tagline is shown under the name").toBe(true);
      expect(report.text, "the only line under the name is the town's tagline").toBe(tagline);
      expect(report.typeBottom, "the tagline ends inside the header, above the rail").toBeLessThanOrEqual(report.headerBottom + 0.5);
      expect(report.typeBottom, "the tagline sits under the name").toBeGreaterThanOrEqual(report.titleBottom);
    });
  }
});

test.describe("town Nearby filters from the rail", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  for (const scheme of ["light", "dark"]) {
    test(`the Trees chip on Loughton's Nearby tab lists trees inside the town, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, "/places/loughton/nearby/");
      await page.evaluate(() => { const card = document.getElementById("consentBanner"); if (card) card.hidden = true; });
      await page.locator('#inspectorBody .rail-ico[data-rail-key="nature"]').click();
      await page.locator('#inspectorBody .rail-chip[data-rail-sub="trees"]').click();
      await waitForUiToSettle(page);
      const rows = page.locator("#inspectorBody .nearest-item[data-overview-type='tree']");
      await expect(rows.first()).toBeVisible();
      await expect(page.locator("#inspectorBody")).not.toContainText(/No .* found/);
      // Every listed tree lies inside the town's border.
      const keys = await rows.evaluateAll((nodes) => nodes.map((node) => node.dataset.overviewKey));
      const bad = await page.evaluate((listed) => {
        const town = loadedTownBySlug("loughton");
        return listed.filter((key) => { const tree = state.trees.find((t) => treeHashKey(t) === key); return !tree || !pointInTown(town, tree.longitude, tree.latitude); }).length;
      }, keys);
      expect(bad, "every listed tree is inside Loughton").toBe(0);
    });
  }
});

test.describe("town Nearby with no trees", () => {
  test.use({ geolocation: { latitude: 51.5755, longitude: 0.0245, accuracy: 10 }, permissions: ["geolocation"] });
  for (const scheme of ["light", "dark"]) {
    test(`snapshot: Wanstead's Nearby tab with the Trees chip on says there are no trees there, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.clock.setFixedTime(FIXED_NOW);
      // The shipped data has public trees here, so the empty state is reached with an index holding no town trees.
      await page.route(/\/data\/town-trees\//, (route) => route.fulfill({ json: { version: 1, sources: [], towns: {}, chunks: [] } }));
      await open(page, "/places/wanstead/nearby/");
      await page.evaluate(() => { const card = document.getElementById("consentBanner"); if (card) card.hidden = true; });
      await page.locator('#inspectorBody .rail-ico[data-rail-key="nature"]').click();
      await page.locator('#inspectorBody .rail-chip[data-rail-sub="trees"]').click();
      await waitForUiToSettle(page);
      await expect(page.locator("#inspectorBody .empty")).toHaveText("No trees found in Wanstead.");
      await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(0);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`town-nearby-trees-none-${scheme}.png`);
    });
  }
});

test.describe("town Nearby list", () => {
  test("the list has no 'Places, nearest...' heading but keeps its accessible name, live", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    await expect(page.locator("#inspectorBody .nearest-list .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody")).not.toContainText(/nearest (the centre|you) first/i);
    await expect(page.locator("#inspectorBody .nearby-category-results")).toHaveAttribute("aria-label", /nearest (the centre|you) first/);
  });
});

test.describe("a town's camera frame", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  for (const urlPath of ["/places/loughton/", "/places/loughton/walks/"]) {
    test(`${urlPath}: later location fixes leave the camera on the town until the reader changes it`, async ({ page, context }) => {
      await open(page, urlPath);
      await settleCamera(page);
      const frame = () => page.evaluate(() => {
        const town = loadedTownBySlug("loughton");
        const at = worldToScreen(projectLonLat(town.centre.lon, town.centre.lat));
        return { scale: Math.round(state.viewport.scale), x: Math.round(at.x), y: Math.round(at.y) };
      });
      const before = await frame();
      // The reader keeps walking: each new fix arrives, as the watch delivers them for as long as the page is open.
      for (const step of [1, 2, 3]) {
        await context.setGeolocation({ latitude: 51.6415 + 0.0007 * step, longitude: 0.0780 + 0.0007 * step, accuracy: 10 });
        // The fix has really arrived (the watch delivered it) before the camera is judged.
        await page.waitForFunction((latitude) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - latitude) < 1e-5, 51.6415 + 0.0007 * step);
        await settleCamera(page);
      }
      await waitForUiToSettle(page);
      expect(await frame(), "the town stays framed; the fixes do not pull the camera to the reader").toEqual(before);
    });

    test(`${urlPath}: the map stays on the town while the reader travels past on a train`, async ({ page, context }) => {
      await open(page, urlPath);
      await settleCamera(page);
      const frame = () => page.evaluate(() => {
        const town = loadedTownBySlug("loughton");
        const at = worldToScreen(projectLonLat(town.centre.lon, town.centre.lat));
        return { scale: Math.round(state.viewport.scale), x: Math.round(at.x), y: Math.round(at.y) };
      });
      const before = await frame();
      // The page's clock is handed over and stepped a frame at a time, so the fixes are about a second apart however slow the machine is.
      await page.clock.install();
      await page.clock.pauseAt(new Date(Date.now() + 1000));
      let carried = 0;
      for (let fix = 1; fix <= 14; fix += 1) {
        const latitude = 51.6415 + 0.00015 * fix;
        await context.setGeolocation({ latitude, longitude: 0.0780 + 0.00015 * fix, accuracy: 10 });
        await expect.poll(() => page.evaluate((lat) => Math.abs(state.rawUserLocation.latitude - lat) < 1e-6, latitude), { message: "the fix arrived" }).toBe(true);
        for (let tick = 0; tick < 60; tick += 1) await page.clock.runFor(16);
        if (await page.evaluate(() => Boolean(state.locationGlide && state.locationGlide.track))) carried += 1;
      }
      expect(carried, "the reader was being carried along between fixes, as on a train").toBeGreaterThan(3);
      expect(await frame(), "the town stays framed; the map does not slide along with the reader").toEqual(before);
    });
  }
});

test.describe("a town's frame with the reader elsewhere", () => {
  const frameReport = (page) => page.evaluate(() => {
    const town = loadedTownBySlug("loughton");
    const [west, south, east, north] = town.bounds;
    const rect = bestVisibleCanvasRect();
    const corners = [[west, south], [east, south], [east, north], [west, north]].map(([lon, lat]) => worldToScreen(projectLonLat(lon, lat)));
    const inside = corners.every((p) => p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height);
    const xs = corners.map((p) => p.x); const ys = corners.map((p) => p.y);
    const fill = Math.max((Math.max(...xs) - Math.min(...xs)) / rect.width, (Math.max(...ys) - Math.min(...ys)) / rect.height);
    const arrow = document.querySelector("#townUserArrow");
    const box = arrow && !arrow.hidden ? arrow.getBoundingClientRect() : null;
    const stage = document.querySelector(".map-stage").getBoundingClientRect();
    return { inside, fill, arrowShown: Boolean(box), bearing: arrow ? Number(arrow.dataset.bearing) : null, arrowOnStage: box ? box.left >= stage.left - 1 && box.right <= stage.right + 1 && box.top >= stage.top - 1 && box.bottom <= stage.bottom + 1 : null };
  });
  test.describe("far to the north-east", () => {
    test.use({ geolocation: { latitude: 51.70, longitude: 0.11, accuracy: 10 }, permissions: ["geolocation"] });
    test("the town fills the free map area, and an arrow on the edge points towards the reader", async ({ page }) => {
      await open(page, "/places/loughton/");
      await page.waitForFunction(() => state.userLocation);
      await settleCamera(page);
      await waitForUiToSettle(page);
      const report = await frameReport(page);
      expect(report.inside, "the whole town is in the free map area").toBe(true);
      expect(report.fill, "the town, not the reader, sets the zoom").toBeGreaterThan(0.45);
      expect(report.arrowShown, "an arrow points to the reader").toBe(true);
      expect(report.arrowOnStage).toBe(true);
      expect(report.bearing, "north-easterly").toBeGreaterThan(10);
      expect(report.bearing).toBeLessThan(80);
    });
  });
  test.describe("inside the town", () => {
    test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
    test("no arrow shows", async ({ page }) => {
      await open(page, "/places/loughton/");
      await page.waitForFunction(() => state.userLocation);
      await settleCamera(page);
      expect((await frameReport(page)).arrowShown).toBe(false);
    });
  });
});

test.describe("a town's map the reader moves", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  const ready = async (page) => {
    await open(page, "/places/loughton/");
    await page.waitForFunction(() => state.userLocation);
    await settleCamera(page);
    await waitForUiToSettle(page);
    await page.evaluate(() => { for (const id of ["consentBanner", "locationInviteBanner"]) { const card = document.getElementById(id); if (card) card.hidden = true; } });
  };
  // A spot on the bare map (not under the sheet or the controls), where a reader would put a finger or the cursor.
  const mapSpot = (page) => page.evaluate(() => {
    for (let y = 120; y < innerHeight - 40; y += 30) for (let x = 40; x < innerWidth - 40; x += 30) {
      const el = document.elementFromPoint(x, y);
      if (el && el.id === "mapCanvas") return { x, y };
    }
    return null;
  });
  const townOnScreen = (page) => page.evaluate(() => {
    const town = loadedTownBySlug("loughton");
    const at = worldToScreen(projectLonLat(town.centre.lon, town.centre.lat));
    return { x: Math.round(at.x), y: Math.round(at.y), scale: state.viewport.scale };
  });
  const dragAway = async (page) => {
    const spot = await mapSpot(page);
    expect(spot, "a bare spot on the map").toBeTruthy();
    await dragMapFrom(page, { x: spot.x, y: spot.y }, { x: spot.x + 120, y: spot.y + 40 }, { steps: 10 });
    await page.mouse.move(spot.x + 120, spot.y + 40);
  };

  test("the wheel zooms the town map in and back out, though the reader's location is known", { tag: "@desktop" }, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "a wheel is a desktop input; the phone's pinch is the next test");
    await ready(page);
    const spot = await mapSpot(page);
    expect(spot, "a bare spot on the map").toBeTruthy();
    const start = (await townOnScreen(page)).scale;
    await page.mouse.move(spot.x, spot.y);
    for (let i = 0; i < 3; i += 1) await page.mouse.wheel(0, -120);
    await page.waitForFunction((was) => state.viewport.scale > was * 1.3 && !state.zoomChase, start);
    const zoomedIn = (await townOnScreen(page)).scale;
    for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, 120);
    await page.waitForFunction((was) => state.viewport.scale < was * 0.8 && !state.zoomChase, zoomedIn);
  });

  test("two fingers pinch the town map in and back out, though the reader's location is known", async ({ page }) => {
    await ready(page);
    const spot = await mapSpot(page);
    expect(spot, "a bare spot on the map").toBeTruthy();
    const start = (await townOnScreen(page)).scale;
    // Two touches on the map, their gap set to `gap` CSS px (the first touch holds still).
    const fingers = (type, gap) => page.evaluate(({ type, gap, spot }) => {
      els.canvas.setPointerCapture = () => {};
      els.canvas.releasePointerCapture = () => {};
      const fire = (name, id, x) => els.canvas.dispatchEvent(new PointerEvent(name, { pointerId: id, clientX: x, clientY: spot.y, bubbles: true, cancelable: true, pointerType: "touch", isPrimary: id === 3001 }));
      if (type === "down") { fire("pointerdown", 3001, spot.x); fire("pointerdown", 3002, spot.x + gap); }
      else if (type === "move") fire("pointermove", 3002, spot.x + gap);
      else { fire("pointerup", 3002, spot.x + gap); fire("pointerup", 3001, spot.x); }
    }, { type, gap, spot });
    await fingers("down", 40);
    for (const gap of [60, 90, 130]) await fingers("move", gap);
    await page.waitForFunction((was) => state.viewport.scale > was * 1.5, start);
    const zoomedIn = (await townOnScreen(page)).scale;
    for (const gap of [100, 60, 30, 20]) await fingers("move", gap);
    await page.waitForFunction((was) => state.viewport.scale < was * 0.6, zoomedIn);
    await fingers("up", 20);
  });

  test("a map moved away from the town offers Back to Loughton, and it puts the town back", async ({ page }) => {
    await ready(page);
    const back = page.getByRole("button", { name: "Back to Loughton" });
    await expect(back, "nothing to go back to while the town is framed").toBeHidden();
    const framed = await townOnScreen(page);
    await dragAway(page);
    await expect(back).toBeVisible();
    await page.evaluate(() => { const card = document.getElementById("locationInviteBanner"); if (card) card.hidden = true; });
    const moved = await townOnScreen(page);
    expect(Math.hypot(moved.x - framed.x, moved.y - framed.y), "the map has moved").toBeGreaterThan(30);
    await back.click();
    await expect(back).toBeHidden();
    await settleCamera(page);
    const home = await townOnScreen(page);
    expect(Math.abs(home.x - framed.x)).toBeLessThan(3);
    expect(Math.abs(home.y - framed.y)).toBeLessThan(3);
    expect(Math.abs(home.scale / framed.scale - 1)).toBeLessThan(0.01);
  });

  test("snapshot: town map panned away with Back to Loughton", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await ready(page);
    await dragAway(page);
    await expect(page.getByRole("button", { name: "Back to Loughton" })).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-map-back-to-town.png");
  });

  test("snapshot: town map with the reader's radar cone", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await ready(page);
    await page.evaluate(() => { state.compassHeading = 60; state.compassHeadingTarget = 60; startCompassSmoothing(); requestDraw(); });
    await page.waitForFunction(() => state.compassAnimationFrame == null);
    await waitForUiToSettle(page);
    const cone = await page.evaluate(() => {
      const radii = [];
      const ctx = els.overlayCanvas.getContext("2d");
      const arc = ctx.arc;
      ctx.arc = function (x, y, radius, ...rest) { radii.push(radius / pixelRatio()); return arc.call(this, x, y, radius, ...rest); };
      drawUserRadarOverlay(ctx);
      ctx.arc = arc;
      return Math.max(0, ...radii);
    });
    expect(cone, "the cone is long enough to see at the town's zoom (CSS px)").toBeGreaterThan(48);
    await settleMapIconsAndDraw(page);
    await expect(page.getByRole("button", { name: "Show my location" })).toBeVisible();
    await expect(page).toHaveScreenshot("town-map-radar-cone.png");
  });
});

test.describe("the arrow towards the reader on a town map", () => {
  test.use({ geolocation: { latitude: 51.70, longitude: 0.11, accuracy: 10 }, permissions: ["geolocation"] });
  test("it goes once a place is opened, because the map then shows the reader", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    await page.waitForFunction(() => state.userLocation);
    await settleCamera(page);
    await expect(page.locator("#townUserArrow")).toBeVisible();
    await page.locator("#inspectorBody .nearest-item").first().click();
    await page.waitForFunction(() => Boolean(state.selected));
    await settleCamera(page);
    await expect(page.locator("#townUserArrow")).toBeHidden();
  });

  test("it turns to keep pointing at the reader when the map is panned away", async ({ page }) => {
    await open(page, "/places/loughton/");
    await page.waitForFunction(() => state.userLocation);
    await settleCamera(page);
    await page.evaluate(() => { for (const id of ["consentBanner", "locationInviteBanner"]) { const card = document.getElementById(id); if (card) card.hidden = true; } });
    await expect(page.locator("#townUserArrow")).toBeVisible();
    const bearing = () => page.evaluate(() => Number(document.getElementById("townUserArrow").dataset.bearing));
    const before = await bearing();
    const spot = await page.evaluate(() => {
      for (let y = 120; y < innerHeight - 40; y += 30) for (let x = 80; x < innerWidth - 40; x += 30) {
        const el = document.elementFromPoint(x, y);
        if (el && el.id === "mapCanvas") return { x, y };
      }
      return null;
    });
    expect(spot, "a bare spot on the map").toBeTruthy();
    // Drag the map up and to the left: the town, and the reader beyond it, move that way, so the reader is more nearly north.
    await dragMapFrom(page, { x: spot.x + 60, y: spot.y + 60 }, { x: spot.x - 40, y: spot.y }, { steps: 10 });
    await page.mouse.move(spot.x - 40, spot.y);
    await expect.poll(bearing, "the arrow now points more nearly north").toBeLessThan(before - 3);
    await expect(page.locator("#townUserArrow")).toBeVisible();
  });
});

test.describe("the town About tab's crawl links", () => {
  test("the About tab ends with the neighbouring places, as signpost rows, the same on the generated page and after boot", async ({ page, browser, baseURL }) => {
    const readLinks = (target) => target.evaluate(() => [...document.querySelectorAll("#inspectorBody .town-about .town-neighbours a")].map((a) => `${a.querySelector(".nearest-name").textContent.trim()} -> ${a.getAttribute("href")}`));
    const noJs = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const staticPage = await noJs.newPage();
    await staticPage.goto("/places/loughton/");
    const fromStatic = await readLinks(staticPage.locator("body"));
    await noJs.close();
    expect(fromStatic.length, "the neighbouring places").toBe(3);
    expect(fromStatic, "the curated neighbours, in their listed order").toEqual(["Buckhurst Hill -> /places/buckhurst-hill/", "Theydon Bois -> /places/theydon-bois/", "High Beach -> /places/high-beach/"]);
    expect(fromStatic.some((line) => /Loughton/.test(line)), "never itself").toBe(false);
    await open(page, "/places/loughton/");
    expect(await readLinks(page.locator("body"))).toEqual(fromStatic);
  });

  test("each neighbouring place row shows a snippet line under its name, as in the places list", async ({ page }) => {
    await open(page, "/places/loughton/");
    const rows = page.locator("#inspectorBody .town-about .town-neighbours a");
    await expect(rows).toHaveCount(3);
    for (let i = 0; i < 3; i += 1) {
      const row = rows.nth(i);
      const name = await row.locator(".nearest-name").boundingBox();
      const snippet = row.locator(".nearest-meta");
      await expect(snippet).toBeVisible();
      await expect(snippet).not.toHaveText("");
      expect((await snippet.boundingBox()).y, "the snippet sits under the name").toBeGreaterThan(name.y + name.height - 1);
    }
  });
});

test.describe("the town About tab's foot", () => {
  test("the About tab ends with the same breathing room as every other panel body, and no 'Something missing' footer", async ({ page }) => {
    // Midday: in the last two hours of light the page adds its quiet sunset line below the About blocks, which this test is not about.
    await page.clock.setFixedTime(new Date("2026-06-15T12:00:00Z"));
    await open(page, "/places/loughton/");
    const { gap, pad } = await page.evaluate(() => {
      const scroller = document.querySelector("#inspector .inspector-scroll") || document.querySelector("#inspectorBody");
      scroller.scrollTop = scroller.scrollHeight;
      const body = document.querySelector("#inspectorBody");
      const lastBlock = body.querySelector(".town-about").lastElementChild.getBoundingClientRect();
      return { gap: Math.round(scroller.getBoundingClientRect().bottom - lastBlock.bottom), pad: parseFloat(getComputedStyle(body).paddingBottom) };
    });
    expect(pad, "the panel body keeps a real bottom gap").toBeGreaterThan(0);
    expect(Math.abs(gap - pad), "the last About block ends the panel's bottom gap above the sheet's edge").toBeLessThanOrEqual(2);
    await expect(page.locator("#inspectorBody .nearby-missing-footer"), "the About tab has no 'Something missing' footer").toHaveCount(0);
  });
});

test.describe("the town's landmark picture", () => {
  test("Loughton's About tab shows its landmark picture in the body, the header shows the town badge, on the generated page and after boot", async ({ page, browser, baseURL }) => {
    const check = async (target) => {
      const figure = target.locator("#inspectorBody .town-about [data-town-figure] img");
      await expect(figure).toBeVisible();
      await expect.poll(() => figure.evaluate((img) => img.naturalWidth), "the picture loads").toBeGreaterThan(0);
      expect(await figure.getAttribute("src")).toContain("town-loughton.png");
      expect(await target.locator("#inspectorBody .town-about-figure").evaluate((el) => !el.closest(".inspector-title-section"))).toBe(true);
      expect(await target.locator(".inspector-title-section .town-sheet-icon img").getAttribute("src"), "the header shows the town badge").toMatch(/town-[a-z-]+-badge\.png/);
      expect(await target.locator(".inspector-title-section .town-sheet-icon img").getAttribute("src"), "the header badge is the plain badge, not the old signpost").not.toContain("sign");
    };
    const noJs = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const staticPage = await noJs.newPage();
    await staticPage.goto("/places/loughton/");
    await check(staticPage);
    await noJs.close();
    await open(page, "/places/loughton/");
    await check(page);
  });
});

test.describe("the town About tab's royal box", () => {
  const TOWNS_WITH_ROYAL = require("../../data/towns.json").towns;
  for (const town of TOWNS_WITH_ROYAL) {
    test(`${town.slug}: the royal fact and its monarch show on the generated page and on the booted About tab`, async ({ page, browser, baseURL }) => {
      const noJs = await browser.newContext({ javaScriptEnabled: false, baseURL });
      const staticPage = await noJs.newPage();
      await staticPage.goto(`/places/${town.slug}/`);
      await expect(staticPage.locator("#inspectorBody [data-town-royal]")).toContainText(town.royal.fact);
      await expect(staticPage.locator("#inspectorBody [data-town-royal] .town-royal-year")).toHaveText(town.royal.figure);
      await noJs.close();
      await open(page, `/places/${town.slug}/`);
      await expect(page.locator("#inspectorBody .town-about [data-town-royal]")).toContainText(town.royal.fact);
      const royal = page.locator("#inspectorBody [data-town-royal]");
      await expect(royal.locator(".town-royal-year"), "the year is inline in the sentence").toHaveText(town.royal.figure);
      await expect(royal.locator(".town-royal-fact .town-royal-year")).toHaveCount(1);
      await expect(royal).not.toContainText(/king from|queen from/i);
      await expect(page.locator("#inspectorBody .town-royal-monarch")).toHaveCount(0);
      const sizes = await page.evaluate(() => ({ year: parseFloat(getComputedStyle(document.querySelector("[data-town-royal] .town-royal-year")).fontSize), sentence: parseFloat(getComputedStyle(document.querySelector("[data-town-royal] .town-royal-fact")).fontSize) }));
      expect(sizes.year, "the year is a little bigger than the sentence, not a big figure").toBeGreaterThan(sizes.sentence);
      expect(sizes.year).toBeLessThan(sizes.sentence * 1.4);
      await expect(page.locator("#inspectorBody [data-town-royal] .tree-history-icon").first()).toBeVisible();
    });
  }
  test("snapshot: town About tab, Theydon Bois", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/theydon-bois/");
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-about-theydon-bois.png");
  });
  test("snapshot: town About tab, Loughton story with the picture on the left, dark", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/");
    await expect(page.locator("#inspectorBody [data-town-figure]")).toBeVisible();
    await page.evaluate(() => document.querySelector("[data-town-figure]").scrollIntoView({ block: "start" }));
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-about-story-picture-left-loughton-dark.png");
  });
  test("snapshot: town About tab, picture stacked above the story at 320px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/");
    const figure = page.locator("#inspectorBody [data-town-figure]");
    await expect(figure).toBeVisible();
    const boxes = await page.evaluate(() => {
      const f = document.querySelector("[data-town-figure]").getBoundingClientRect();
      const para = document.querySelector("[data-town-figure]").closest("p.free-text");
      const text = [...para.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      const range = document.createRange();
      range.selectNodeContents(text);
      return { figBottom: f.bottom, textTop: range.getClientRects()[0].top };
    });
    expect(boxes.figBottom, "the picture sits above the first line of text").toBeLessThanOrEqual(boxes.textTop + 1);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-about-picture-stacked-320.png");
  });
  test("snapshot: town About tab scrolled to the neighbouring places, Explore the forest and the sources, Loughton", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/");
    await expect(page.locator("#inspectorBody .town-categories")).toHaveCount(0);
    await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 1e6; });
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-about-neighbours-loughton.png");
  });

  for (const scheme of ["light", "dark"]) {
    test(`snapshot: town About tab bottom with the Explore the forest row, Loughton, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.clock.setFixedTime(FIXED_NOW);
      await open(page, "/places/loughton/");
      const explore = page.locator("#inspectorBody .town-about .list-cta-link[data-explore-forest]");
      // The town sheet may replace the About row on its final data render. Scroll the
      // current container (as a reader does), not a node that can detach mid-action.
      await expect(explore).toBeVisible();
      await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 1e6; });
      await settleMapIconsAndDraw(page);
      await expect(explore).toBeInViewport();
      await expect(page).toHaveScreenshot(`town-about-explore-row-loughton-${scheme}.png`);
    });
  }
  for (const scheme of ["light", "dark"]) {
    test(`snapshot: town About tab with the royal box, Loughton, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.clock.setFixedTime(FIXED_NOW);
      await open(page, "/places/loughton/");
      await expect(page.locator("#inspectorBody [data-town-royal]")).toBeVisible();
      await page.evaluate(() => document.querySelector("[data-town-royal]").scrollIntoView({ block: "center" }));
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`town-about-royal-loughton-${scheme}.png`);
    });
  }
});

test.describe("the forest-wide towns map", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  for (const scheme of ["light", "dark"]) {
    test(`shows only the towns: no place markers, and the map stays flat when the phone is tilted, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, "/places/");
      await expect.poll(() => page.evaluate(() => state.townChoosing)).toBe(true);
      await page.evaluate(() => { state.tiltBetaSensor = state.tiltBetaTarget = state.tiltBetaSmoothed = 60; startCompassSmoothing(); });
      // The pitch eases down to flat (no snap), so allow it its few frames, then it stays flat.
      await expect.poll(() => page.evaluate(() => tiltActive()), { message: "no 3D on the forest-wide map", timeout: 20000 }).toBe(false);
      expect(await page.evaluate(() => mapMarkersToPaint(worldToScreen, false).length), "no place pins, thumbnails or clusters").toBe(0);
    });
  }
  test("the panel is the Epping Forest one, folded until it is opened: the towns with their badges, no walk cards and no places list; a tap on a town goes to it", async ({ page }) => {
    await open(page, "/places/");
    await expect.poll(() => page.evaluate(() => state.townChoosing)).toBe(true);
      await expect(page.locator(TITLE)).toHaveText("Epping Forest Finds");
    const sheet = page.locator("#inspector");
    await expect(sheet).toHaveClass(/minimized/);
    const panel = page.locator("#inspectorBody [data-forest-panel]");
    await expect(panel, "the list is named for the forest, the header carries the forest title").toHaveAttribute("aria-label", "Places in Epping Forest");
    const towns = require("../../data/towns.json").towns;
    await expect(panel.locator(".town-row"), "one row per town").toHaveCount(towns.length);
    for (const town of towns) {
      const row = panel.locator(`[data-forest-town="${town.slug}"]`);
      await expect(row).toContainText(town.name);
      await expect(row.locator("img").first()).toHaveAttribute("src", new RegExp(`${town.signpost.replace(/-sign$/, "-badge")}`));
    }
    await expect.poll(() => page.evaluate(() => {
      const r = els.mapStage.getBoundingClientRect();
      const sheetRect = document.querySelector("#inspector").getBoundingClientRect();
      const sheetTop = sheetRect.width >= r.width * 0.9 ? sheetRect.top : r.height;
      return loadedTowns().every((t) => {
        const [w, so, e, n] = t.bounds;
        const raw = worldToScreen(projectLonLat((w + e) / 2, (so + n) / 2));
        const p = { x: raw.x / pixelRatio(), y: raw.y / pixelRatio() };
        return p && p.x >= 0 && p.x <= r.width - (sheetRect.width < r.width * 0.9 ? sheetRect.width : 0) && p.y >= 0 && p.y <= Math.min(r.height, sheetTop);
      });
    }), "every town is on the visible map").toBe(true);
    await openPlacesList(page);
    await expect.poll(() => sheet.evaluate((el) => el.getBoundingClientRect().height / window.innerHeight), "open at about half the screen").toBeGreaterThan(0.3);
    await expect(page.locator("#inspectorBody .nearest-item:not(.town-row)"), "no places list, only the town rows").toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearby-walks"), "no walk cards: the Walks tab holds the walks").toHaveCount(0);
    await panel.locator('[data-forest-town="epping"]').click();
    await expect(page).toHaveURL(/\/places\/epping\/(\?radius=[\d.]+)?$/);
    await expect(page.locator(TITLE)).toContainText("Epping");
  });

  for (const scheme of ["light", "dark"]) {
    test(`snapshot: the Epping Forest panel on the forest-wide towns view, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.clock.setFixedTime(FIXED_NOW);
      await open(page, "/places/");
      // A phone has Explore folded to its title and tabs until the reader opens it.
      await openPlacesList(page);
      await expect(page.locator("#inspectorBody [data-forest-panel]")).toBeVisible();
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`towns-forest-panel-${scheme}.png`);
    });
  }

  test("snapshot: the forest-wide towns map, dark, towns with their signposts", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("towns-map-forest-wide-dark.png");
  });
});

const tabs = (page) => page.locator("#inspectorBody .town-tabs");

test.describe("town page tabs", () => {
  test("a town opens on About; the tabs About, Nearby and Walks each change the page and the address", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expect(page.locator(TITLE)).toContainText("Loughton");
    await expect(tabs(page).getByRole("link")).toHaveText(["About", "Nearby", "Walks"]);
    await expect(tabs(page).locator("[aria-current='page']")).toHaveText("About");
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);

    await tabs(page).getByRole("link", { name: "Walks" }).click();
    await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
    await expect(page.locator("#inspectorBody .nearby-walks h3")).toHaveText("Walks in Loughton");
    await expect(page.locator("#inspectorBody .town-about")).toHaveCount(0);
    // The walks tab lists walks, never an empty places list.
    await expect(page.locator("#inspectorBody .nearby-category-results")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toContainText("No places found");
    await expect(tabs(page).locator("[aria-current='page']")).toHaveText("Walks");

    await tabs(page).getByRole("link", { name: "Nearby" }).click();
    await expect(page).toHaveURL(/\/places\/loughton\/nearby\/$/);
    await expect(page.locator("#inspectorBody .nearest-list .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);

    await page.goBack();
    await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
    await expect(page.locator("#inspectorBody .nearby-walks .walk-card").first()).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
  });

  test("the town page animates in once: the crest swing and tab strip when the town is first opened, the walk cards on the first Walks tab, never on a later tab change", async ({ page }) => {
    const animationOf = (selector) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).animationName);
    await page.emulateMedia({ reducedMotion: "no-preference" }); // the suite runs with reduced motion on; this test is about the motion
    await page.addInitScript(() => { window.__played = []; document.addEventListener("animationend", (event) => window.__played.push(event.animationName), true); });
    await open(page, "/places/");
    await openPlacesList(page);
    await page.locator('#inspectorBody [data-forest-town="loughton"]').first().click();
    // The first visit of a session swings the crest, in place of the sign's fade-in.
    const headerEntrances = () => page.evaluate(() => window.__played.filter((name) => /^town-(sign-in|tabs-in|crest-swing)$/.test(name)).sort());
    await expect.poll(headerEntrances).toEqual(["town-crest-swing", "town-tabs-in"]);
    await waitForUiToSettle(page);
    expect(await page.locator(".town-sheet-icon").first().evaluate((el) => el.getAnimations().filter((a) => a.playState !== "finished").length)).toBe(0);
    // The strip is not redrawn until something changes (a tab, a fix), so it keeps its played class until then; the checks after each tab change below are the ones that matter.

    await tabs(page).getByRole("link", { name: "Walks" }).click();
    await expect(page.locator("#inspectorBody .nearby-walks .walk-card").first()).toBeVisible();
    expect(await animationOf(".town-tabs")).toBe("none");
    // The first card's entrance starts once it is seen. Read from what has played, not from the card: a busy machine can
    // take longer between two reads than the entrance lasts.
    const entrance = ["walk-stamp", "walk-text-in", "walk-unfold"];
    const played = () => page.evaluate((names) => names.filter((name) => window.__played.includes(name)), entrance);
    await expect.poll(played).toEqual(entrance);
    await waitForUiToSettle(page);
    expect(await headerEntrances(), "the first tab change replays neither").toEqual(["town-crest-swing", "town-tabs-in"]);
    expect(await animationOf(".town-sheet-icon")).toBe("none");
    await page.evaluate(() => { window.__played = []; });

    await tabs(page).getByRole("link", { name: "Nearby" }).click();
    await expect(page.locator("#inspectorBody .nearest-list .nearest-item").first()).toBeVisible();
    await tabs(page).getByRole("link", { name: "Walks" }).click();
    await expect(page.locator("#inspectorBody .nearby-walks .walk-card").first()).toBeVisible();
    await waitForUiToSettle(page);
    expect(await played(), "a later visit to the tab plays none of it").toEqual([]);
    expect(await headerEntrances(), "nor does the crest swing again").toEqual([]);
    expect(await animationOf(".town-sheet-icon")).toBe("none");
    expect(await animationOf(".walk-card-icon")).toBe("none");
    expect(await animationOf(".town-tabs")).toBe("none");
  });

  test("with reduced motion the town page and walk cards do not animate in", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/places/loughton/walks/");
    await expect(page.locator("#inspectorBody .nearby-walks .walk-card").first()).toBeVisible();
    for (const selector of [".town-sheet-icon", ".town-tabs", ".walk-card-icon", ".walk-card-foot"]) {
      expect(await page.locator(selector).first().evaluate((el) => getComputedStyle(el).animationName), selector).toBe("none");
    }
  });

  test("the Nearby button always goes to /nearby, from every tab of a town", async ({ page }) => {
    for (const path of ["/places/loughton/", "/places/loughton/nearby/", "/places/loughton/walks/", "/places/loughton/pubs/"]) {
      await open(page, path);
      await page.locator("#nearbyToggle").click();
      await expect(page).toHaveURL(/\/nearby(\?.*)?$/);
      await expect(page.locator(TITLE), "the forest-wide screens carry the forest title").toHaveText("Epping Forest Finds");
      // Global Nearby has its own active main navigation item, with no secondary strip.
      await expect(page.locator("#nearbyToggle")).toHaveAttribute("aria-current", "page");
      await expect(page.locator("#inspectorBody .town-tabs")).toHaveCount(0);
      await expect(page.locator("#exploreToggle")).toHaveAttribute("href", "/places/");
    }
  });

  test("a place's town list has no street addresses and no Choose a place button", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-address")).toHaveCount(0);
    await open(page, "/nearby");
    await expect(page.getByRole("button", { name: "Choose a place" })).toHaveCount(0);
  });

  test("the Walks tab clicked on the places page takes over the panel and the map from the towns map", async ({ page }) => {
    await open(page, "/places/");
    await page.locator('[data-all-walks][data-town-tab="walks"]').click();
    await expect(page).toHaveURL(/\/walks\/?$/);
    await expect.poll(() => page.evaluate(() => state.townChoosing), "the places page's choosing ends").toBe(false);
    await expect(page.locator(".town-row-list")).toHaveCount(0);
    await expect(page.locator("#nearbyWalksHeading")).toBeAttached();
    await expect.poll(() => page.evaluate(() => walkMapLines().length), "the walking lines are on the map").toBeGreaterThan(0);
  });

  test("the Walks filter draws each walk's walking line on the map (no start pin), and tapping the line opens that walk", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    // On a phone the first-visit cards (consent, then the notices after it) cover the whole line until they are answered:
    // the reader answers each one, then taps the map.
    await expect.poll(async () => {
      if (!(await page.locator("#consentBanner").isVisible())) return "answered";
      await page.locator("#consentBanner button:visible").last().click({ timeout: 2000 }).catch(() => {});
      return "asking";
    }, "the first-visit cards are answered").toBe("answered");
    await settleMapIconsAndDraw(page);
    // A point on the line that the reader can actually tap: on bare map, not under the sheet or a first-visit card, and clear of
    // every other walk's line (the nearest line wins a tap, so a spot shared with another walk would open that one), the one
    // furthest from the other lines first.
    const visibleLinePoint = () => page.evaluate(() => {
      const walk = loadedWalks().find((candidate) => candidate.id === "loughton-pub-crawl");
      const box = els.canvas.getBoundingClientRect();
      const factor = box.width / state.canvasLogicalWidth;
      const toPage = (lon, lat) => {
        const point = worldToScreen(projectLonLat(lon, lat));
        return { x: box.left + point.x * factor, y: box.top + point.y * factor };
      };
      const others = walkMapLines().filter((line) => line.walk.id !== walk.id).flatMap((line) => line.walk.route.map(([lon, lat]) => toPage(lon, lat)));
      const clearance = (p) => others.reduce((least, o) => Math.min(least, Math.hypot(o.x - p.x, o.y - p.y)), Infinity);
      let best = null;
      for (const [lon, lat] of walk.route) {
        const { x, y } = toPage(lon, lat);
        if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) continue;
        const top = document.elementFromPoint(x, y);
        if (top !== els.canvas && top !== els.overlayCanvas) continue;
        const room = clearance({ x, y });
        if (!best || room > best.room) best = { x, y, room };
      }
      return best;
    });
    // The line is drawn on the map's canvas; no play-icon pin is.
    expect(await page.evaluate(() => typeof walkMapLines === "function" && walkMapLines().length > 0)).toBe(true);
    const at = await visibleLinePoint();
    expect(at, "some part of the walking line is on bare map").not.toBeNull();
    await page.mouse.click(at.x, at.y);
    await expect(page).toHaveURL(/\/walks\/loughton-pub-crawl$/);
  });

  test("a pin that sits under a walk's line opens its place, not the walk", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    // The Walks chip stays on beside one category chip, so that category's pins are drawn where a walking line passes under them.
    // The first category with a lone pin on a line, in a spot the sheet leaves open, is the one tapped.
    const target = await page.evaluate(async () => {
      // The first-visit cards are not what this journey is about, and one sits over the top of a phone's map.
      for (const id of ["consentBanner", "locationInviteBanner", "adventureBanner"]) { const card = document.getElementById(id); if (card) card.hidden = true; }
      const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const box = els.canvas.getBoundingClientRect();
      const factor = box.width / state.canvasLogicalWidth;
      const scale = state.canvasMotion.scale;
      const free = (x, y) => { const el = document.elementFromPoint(x, y); return el === els.canvas || el === els.overlayCanvas; };
      for (const key of everythingFilterKeys()) {
        setOverviewFilters([key, WALKS_FILTER_KEY], { persist: false });
        await frame();
        for (const marker of mapMarkersToPaint(worldToScreen, false)) {
          if (marker.items.length !== 1 || !walkStartAtScreenPoint(marker.screenPt)) continue;
          // The pin's head sits above its tip: the finger lands on the head.
          for (let dy = 0; dy >= -24; dy -= 6) {
            const screen = { x: marker.screenPt.x, y: marker.screenPt.y + dy * scale };
            const hit = findHit(screen, screenToWorld(screen.x, screen.y));
            if (!["landmark", "tree", "addedtree", "cow"].includes(hit.type) || !walkStartAtScreenPoint(screen)) continue;
            const x = box.left + screen.x * factor;
            const y = box.top + screen.y * factor;
            if (free(x, y)) return { x, y, key, type: hit.type };
          }
        }
      }
      return null;
    });
    expect(target, "a category has a lone pin under a walking line in Loughton").not.toBeNull();
    await settleMapIconsAndDraw(page);
    await settleCamera(page);
    await page.mouse.click(target.x, target.y);
    await expect.poll(() => page.evaluate(() => state.selected && state.selected.type)).toBe(target.type);
    await expect(page).not.toHaveURL(/\/walks\//);
    await expect(page.locator(TITLE)).not.toHaveText(/^$/);
    // With the place open the walking lines are off the map.
    expect(await page.evaluate(() => walkMapLines().length)).toBe(0);
  });

});

test.describe("town map badge", () => {
  test("a town page and a place inside it show no large town badge over the map", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    await expect.poll(() => page.evaluate(() => townFrameScope()?.town.slug)).toBe("loughton");
    const bigBadges = () => page.evaluate(() => [...document.querySelectorAll(".map-stage img[src*='-badge']")]
      .map((img) => { const box = img.getBoundingClientRect(); return { src: img.getAttribute("src"), width: box.width, shown: box.width > 0 && getComputedStyle(img).visibility !== "hidden" }; })
      .filter((img) => img.shown && img.width >= 120));
    expect(await bigBadges(), "no large town badge over the map").toEqual([]);
    await page.evaluate(() => {
      const place = state.landmarks.find((candidate) => placeTitle(candidate) === "Carpenters Arms");
      focusOverviewItem("landmark", placeHashKey(place));
    });
    await expect(page.locator(".place-detail")).toBeVisible();
    expect(await bigBadges(), "no large town badge over the map beside an open place").toEqual([]);
  });

  test.describe("with a real location", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  test("a place opened inside a town tilts to 3D when the phone is lifted, and the town's own page stays flat", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    await page.evaluate(() => { state.tiltBetaSensor = state.tiltBetaTarget = 60; startCompassSmoothing(); });
    await expect.poll(() => page.evaluate(() => Math.round(state.tiltBetaSmoothed)), { message: "the town page eases to flat" }).toBe(0);
    await page.evaluate(() => {
      const place = state.landmarks.find((candidate) => placeTitle(candidate) === "Carpenters Arms");
      focusOverviewItem("landmark", placeHashKey(place));
    });
    await expect(page.locator(".place-detail")).toBeVisible();
    await expect.poll(() => page.evaluate(() => tiltActive()), { message: "the place is in 3D", timeout: 20000 }).toBe(true);
  });
  });
});

test.describe("the town About tab's layout and stability", () => {
  const ABOUT_BLOCK_MAX_GAP = 28; // the largest empty band between two neighbouring About blocks (a heading, a paragraph, the royal box, a row)

  test("Loughton's landmark picture sits at the top left of the About story and the text wraps on its right", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/");
    const layout = await page.evaluate(() => {
      const figure = document.querySelector(".town-about [data-town-figure]").getBoundingClientRect();
      const para = document.querySelector(".town-about .free-text");
      const box = para.getBoundingClientRect();
      const pad = { left: parseFloat(getComputedStyle(para).paddingLeft), right: parseFloat(getComputedStyle(para).paddingRight), top: parseFloat(getComputedStyle(para).paddingTop) };
      // Measure only the words: one Range per text node, so the picture's own boxes never count as text.
      const lines = [];
      const walker = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.nodeValue.trim() || node.parentElement.closest("[data-town-figure]")) continue;
        const range = document.createRange(); range.selectNodeContents(node);
        lines.push(...[...range.getClientRects()].filter((r) => r.width > 2 && r.height > 2));
      }
      return {
        figure: { left: figure.left, right: figure.right, top: figure.top, bottom: figure.bottom, width: figure.width }, box: { left: box.left, right: box.right, top: box.top }, pad,
        beside: lines.some((r) => r.right <= figure.left + 1 && r.top < figure.bottom - 4 && r.bottom > figure.top + 4),
        overlap: lines.some((r) => r.left < figure.right - 1 && r.right > figure.left + 1 && r.top < figure.bottom - 4 && r.bottom > figure.top + 4),
        firstLineTop: Math.min(...lines.map((r) => r.top)),
      };
    });
    expect(Math.abs(layout.box.right - layout.pad.right - layout.figure.right), "the picture ends at the text's right edge").toBeLessThanOrEqual(2);
    expect(Math.abs(layout.box.top + layout.pad.top - layout.figure.top), "the picture sits at the top of the story").toBeLessThanOrEqual(2);
    expect(Math.abs(layout.firstLineTop - layout.figure.top), "the first line of words is level with the top of the picture").toBeLessThanOrEqual(8);
    expect(layout.figure.width, "a modest share of the width").toBeLessThanOrEqual(170);
    expect(layout.beside, "text lines sit to the left of the picture").toBe(true);
    expect(layout.overlap, "no words run under the picture").toBe(false);
    expect(await page.evaluate(() => document.querySelector("[data-town-royal]").getBoundingClientRect().top >= document.querySelector(".town-about .free-text").getBoundingClientRect().bottom - 1), "the royal fact sits under the story text").toBe(true);
  });

  for (const size of [{ width: 390, height: 844 }, { width: 360, height: 640 }]) {
    for (const scheme of ["light", "dark"]) {
      test(`no big empty band between About blocks at ${size.width}x${size.height}, ${scheme}`, async ({ page }) => {
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, "/places/loughton/");
        const gaps = await page.evaluate(() => {
          const blocks = [...document.querySelectorAll(".town-about .free-text, .town-about > [data-town-royal], .town-about > .town-stats, .town-about > .town-neighbours")]
            .map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0).sort((a, b) => a.top - b.top);
          return blocks.slice(1).map((r, i) => Math.round(r.top - blocks[i].bottom));
        });
        expect(Math.max(...gaps), `gaps: ${gaps}`).toBeLessThanOrEqual(ABOUT_BLOCK_MAX_GAP);
      });
    }
  }

  test("the About pictures are never re-created while location fixes and the beta answer arrive", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.6415, longitude: 0.0780, accuracy: 10 });
    await open(page, "/places/loughton/");
    await expect(page.locator("#inspectorBody .town-about img").first()).toBeVisible();
    await page.evaluate(() => {
      const imgs = [...document.querySelectorAll("#inspectorBody .town-about img, .inspector-title-section img")];
      window.__aboutImgs = imgs; window.__aboutLoads = 0; window.__aboutReplaced = 0;
      imgs.forEach((img) => img.addEventListener("load", () => { window.__aboutLoads += 1; }));
      new MutationObserver((records) => {
        for (const rec of records) for (const node of rec.removedNodes) if (node.nodeType === 1 && (node.matches("img") || node.querySelector("img"))) window.__aboutReplaced += 1;
      }).observe(document.getElementById("inspector"), { childList: true, subtree: true });
    });
    for (const step of [1, 2, 3]) {
      await context.setGeolocation({ latitude: 51.6415 + 0.0007 * step, longitude: 0.0780, accuracy: 10 });
      await settleCamera(page);
    }
    await page.evaluate(() => { syncTownTabsStrip(); applyFeatureGates(); });
    await waitForUiToSettle(page);
    const result = await page.evaluate(() => ({
      replaced: window.__aboutReplaced,
      loads: window.__aboutLoads,
      same: window.__aboutImgs.every((img) => img.isConnected && document.contains(img)),
    }));
    expect(result.replaced, "no picture was removed from the page").toBe(0);
    expect(result.loads, "no picture reloaded").toBe(0);
    expect(result.same, "the same picture nodes are still in the page").toBe(true);
  });
});

test.describe("the town sheet's height and header picture", () => {

  test("About, Nearby and Walks are the same height, even after a category chip is chosen on Nearby", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/");
    const about = await sheetHeight(page);
    await page.locator(".town-tab", { hasText: "Nearby" }).click();
    await waitForUiToSettle(page);
    await page.locator("#inspectorBody .filter-rail button[data-rail-key]").first().click();
    await waitForUiToSettle(page);
    const nearby = await sheetHeight(page);
    await page.locator(".town-tab", { hasText: "Walks" }).click();
    await waitForUiToSettle(page);
    const walks = await sheetHeight(page);
    await page.locator(".town-tab", { hasText: "About" }).click();
    await waitForUiToSettle(page);
    const aboutAgain = await sheetHeight(page);
    expect([nearby, walks, aboutAgain]).toEqual([about, about, about]);
  });

  for (const size of [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 430, height: 932 }, { width: 1280, height: 800 }]) {
    test(`the tab strip keeps the same height and place on Places, Nearby and Walks at ${size.width}px`, { tag: size.width === 1280 ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, "/places/loughton/");
      const strip = () => page.evaluate(() => {
        const tabs = document.querySelector(".town-tabs").getBoundingClientRect();
        const header = document.querySelector(".inspector-title-section").getBoundingClientRect();
        return { stripHeight: tabs.height, stripTop: Math.round(tabs.top), tabHeights: [...document.querySelectorAll(".town-tab")].map((t) => t.getBoundingClientRect().height), headerHeight: header.height, signSize: document.querySelector(".town-sheet-icon").getBoundingClientRect().width, nameSize: getComputedStyle(document.querySelector("#inspectorTitle .town-sheet-name")).fontSize };
      });
      const seen = [];
      for (const name of ["Nearby", "Walks", "About"]) {
        await page.locator(".town-tab", { hasText: name }).click();
        await waitForUiToSettle(page);
        await page.waitForTimeout(500);
        seen.push(await strip());
      }
      for (const one of seen) expect(one).toEqual(seen[0]);
    });
  }

  for (const size of [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 430, height: 932 }, { width: 1280, height: 800 }]) {
    test(`the header's town picture is centred on the header block at ${size.width}px`, { tag: size.width === 1280 ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, "/places/loughton/");
      const gap = await page.evaluate(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        const icon = rect(".town-sheet-icon .app-icon");
        const title = rect(".inspector-title-copy");
        // A name too wide to sit beside the "back to Epping Forest" chip drops under it (data-crumb="stacked"); the picture then
        // spans the chip row and the name rows, so it is centred on that whole block. Beside the chip it is centred on the name block.
        const stacked = document.querySelector(".inspector-title-section").dataset.crumb === "stacked";
        const top = stacked ? rect(".inspector-title-section > .town-crumb").top : title.top;
        return Math.abs((icon.top + icon.bottom) / 2 - (top + title.bottom) / 2);
      });
      expect(gap, "icon centre vs the chip (when stacked) and the name and tagline block").toBeLessThanOrEqual(2);
    });
  }
});

test.describe("the town About tab's content", () => {
  test("no 'About <town>' title, no caption under the landmark picture, and the royal box is not next to the neighbouring places", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/");
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody :is(h1, h2, h3, h4):not(.sr-only)", { hasText: /^About Loughton$/ }), "no visible title; the heading is visually hidden").toHaveCount(0);
    await expect(page.locator("#inspectorBody .town-about-figure figcaption")).toHaveCount(0);
    const order = await page.evaluate(() => {
      const top = (selector) => document.querySelector(selector).getBoundingClientRect().top;
      return { royal: top("[data-town-royal]"), facts: top(".town-stats"), neighbours: top(".town-neighbours") };
    });
    expect(order.royal, "the count tiles come first, above the royal box").toBeGreaterThan(order.facts);
    expect(order.neighbours).toBeGreaterThan(order.facts);
  });

  for (const width of [320, 360, 390, 1280]) {
    test(`the royal box shows the monarch's badge at the bottom left with the sentence wrapping beside it and the year as bold inline text inside the sentence, ${width}px wide`, { tag: width === 1280 ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize({ width, height: width > 600 ? 800 : 740 });
      await open(page, "/places/epping/");
      const royal = page.locator("#inspectorBody [data-town-royal]");
      await expect(royal).toContainText("In 1253, Henry III granted Waltham Abbey a market at Epping Heath");
      await expect(royal).not.toContainText(/king from|queen from|Reign\b(?!\s+of)/i);
      await expect(royal.locator("dd, dt"), "no separate big figure").toHaveCount(0);
      const layout = await royal.evaluate((card) => {
        const story = card.querySelector(".tree-measurement-story");
        const box = story.getBoundingClientRect();
        const pad = parseFloat(getComputedStyle(story).paddingLeft);
        const fact = card.querySelector(".town-royal-fact");
        const badge = card.querySelector(".town-royal-aside .tree-history-icon").getBoundingClientRect();
        const chip = card.querySelector(".town-royal-year").getBoundingClientRect();
        const range = document.createRange(); range.selectNodeContents(fact);
        const textRects = [...range.getClientRects()].filter((r) => r.width > 2 && r.height > 2 && r.width < fact.getBoundingClientRect().width);
        return {
          box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom }, pad,
          badge: { left: badge.left, right: badge.right, top: badge.top, bottom: badge.bottom },
          chip: { left: chip.left, right: chip.right, top: chip.top, bottom: chip.bottom }, fact: fact.getBoundingClientRect().toJSON(),
          besideBadge: textRects.some((r) => r.left >= badge.right - 1 && r.top < badge.bottom && r.bottom > badge.top),
          textRight: Math.max(...textRects.map((r) => r.right)),
        };
      });
      expect(Math.abs(layout.badge.left - layout.box.left - layout.pad), "the badge sits at the left, inside the padding").toBeLessThanOrEqual(2);
      expect(Math.abs(layout.box.bottom - layout.badge.bottom - layout.pad), "the badge sits at the bottom, inside the padding").toBeLessThanOrEqual(2);
      const token = await page.evaluate(() => { const probe = document.createElement("div"); probe.style.width = "var(--monarch-pic)"; document.body.appendChild(probe); const w = probe.getBoundingClientRect().width; probe.remove(); return w; });
      expect(Math.round(layout.badge.right - layout.badge.left), "the monarch portrait is the shared monarch size, the same as on a tree's history card").toBe(Math.round(token));
      expect(layout.besideBadge, "the sentence wraps beside the badge").toBe(true);
      expect(layout.chip.left, "the year is inside the card").toBeGreaterThanOrEqual(layout.box.left + layout.pad - 1);
      expect(layout.chip.right).toBeLessThanOrEqual(layout.box.right - layout.pad + 1);
      expect(layout.textRight, "the sentence is contained in the box").toBeLessThanOrEqual(layout.box.right - layout.pad + 1);
    });
  }

  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    test(`the story text and the monarch box text share their left and right edges at ${viewport.width}px`, { tag: viewport.width === 1280 ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize(viewport);
      await open(page, "/places/loughton/");
      const edges = await page.evaluate(() => {
        const inner = (el) => {
          const r = el.getBoundingClientRect(), s = getComputedStyle(el);
          return { left: r.left + parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft), right: r.right - parseFloat(s.borderRightWidth) - parseFloat(s.paddingRight) };
        };
        return { story: inner(document.querySelector(".town-about .free-text")), royal: inner(document.querySelector(".town-royal .tree-measurement-story")) };
      });
      expect(Math.abs(edges.story.left - edges.royal.left), "left text edges match").toBeLessThanOrEqual(0.5);
      expect(Math.abs(edges.story.right - edges.royal.right), "right text edges match").toBeLessThanOrEqual(0.5);
    });
  }

  test("the About tab ends with the neighbouring places, then Explore the forest, then the sources; no Places-in list and no sources under the story", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/");
    await expect(page.getByRole("heading", { name: /Places in Loughton/ })).toHaveCount(0);
    await expect(page.locator("#inspectorBody .town-about :not(.town-stats) > a[href^='/places/loughton/']:not(.town-stat)"), "no category links in the About text (the count tiles link to the categories)").toHaveCount(0);
    const order = await page.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const top = (selector) => box(selector).top;
      const sources = [...document.querySelectorAll(".sources-block")];
      return { story: top(".town-about > p"), neighbours: top(".town-neighbours"), explore: top(".town-about .list-cta-link[data-explore-forest]"), sources: top(".sources-block"), sourcesCount: sources.length, exploreHeight: box(".town-about .list-cta-link[data-explore-forest]").height, exploreGap: top(".town-about .list-cta-link[data-explore-forest]") - box(".town-neighbours").bottom, neighboursBox: parseFloat(getComputedStyle(document.querySelector(".town-neighbours")).borderTopWidth), headingFont: getComputedStyle(document.querySelector(".town-neighbours h2, .town-neighbours h3")).fontWeight, rowIsNearbyTile: document.querySelectorAll(".town-neighbours .nearest-list > li > a.nearest-item").length };
    });
    expect(order.sourcesCount).toBe(1);
    expect(order.explore).toBeGreaterThan(order.neighbours);
    expect(order.exploreGap, "the Explore the forest link is clear of the neighbours box").toBeGreaterThanOrEqual(16);
    expect(order.neighboursBox, "the neighbours are not boxed off").toBe(0);
    expect(Number(order.headingFont), "the heading is the section-title weight used by Places close by").toBeGreaterThanOrEqual(700);
    expect(order.rowIsNearbyTile, "each neighbour is the standard Nearby tile").toBe(3);
    expect(order.sources).toBeGreaterThan(order.explore);
    expect(order.exploreHeight, "a touch-sized control").toBeGreaterThanOrEqual(44);
  });

  test("the town header is compact: the tabs sit close under the name with no empty band, and the About content starts right under the tabs", async ({ page }) => {
    for (const [width, height] of [[390, 844], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      await open(page, "/places/loughton/");
      const m = await page.evaluate(() => {
        const box = (selector) => document.querySelector(selector).getBoundingClientRect();
        const header = box(".inspector-title-section"), icon = box(".town-sheet-icon"), name = box("#inspectorTitle .town-sheet-name"), tabs = box(".town-tabs"), story = box(".town-about > :first-child");
        return { above: icon.top - header.top, below: header.bottom - Math.max(icon.bottom, name.bottom), headerHeight: header.height, tabsGap: tabs.top - header.bottom, storyGap: story.top - tabs.bottom, nameClip: name.bottom - header.bottom };
      });
      expect(m.headerHeight, `${width}: header is no taller than the signpost plus slim padding`).toBeLessThanOrEqual(HEADER_MAX);
      expect(m.above, `${width}: only the drag handle's clearance above the signpost`).toBeLessThanOrEqual(21);
      expect(m.below, `${width}: only the header's own bottom padding and border under the signpost and name`).toBeLessThanOrEqual(9);
      expect(m.below, `${width}: the name and signpost are not cut off at the bottom`).toBeGreaterThanOrEqual(0);
      expect(m.nameClip, `${width}: the name does not hang below the header`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(m.tabsGap), `${width}: tabs touch the header`).toBeLessThanOrEqual(1);
      expect(m.storyGap, `${width}: the About content (the count tiles) starts close under the tabs, one panel gap and no empty band`).toBeLessThanOrEqual(20);
    }
  });

  // One test per town: each boots the app, and nine boots in one test ran past its time on a busy machine.
  for (const slug of ["loughton", "epping", "buckhurst-hill", "theydon-bois", "chingford", "woodford", "wanstead", "leytonstone", "walthamstow", "leyton", "waltham-abbey", "high-beach"]) {
    test(`a town's tagline sits on one line under its name, whole and unclipped, on a 360px phone: ${slug}`, async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 740 });
      await open(page, `/places/${slug}/`);
      const m = await page.evaluate(() => {
        const tag = document.querySelector("#inspectorType .town-sheet-tagline"), name = document.querySelector("#inspectorTitle .town-sheet-name"), header = document.querySelector(".inspector-title-section");
        const cs = getComputedStyle(tag), line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4, r = tag.getBoundingClientRect();
        return { text: tag.textContent.trim(), lines: Math.round(r.height / line), clipped: tag.scrollWidth > tag.clientWidth, belowName: r.top >= name.getBoundingClientRect().bottom - 1, inHeader: r.bottom <= header.getBoundingClientRect().bottom + 0.5 };
      });
      expect(m.text, `${slug}: has a tagline`).not.toBe("");
      expect(m, `${slug}: one whole line under the name`).toMatchObject({ lines: 1, clipped: false, belowName: true, inHeader: true });
    });
  }

  test("a town row's tagline is one line, in the Places list and Neighbouring places", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page, "/places/loughton/");
    const lines = await page.evaluate(() => [...document.querySelectorAll(".town-neighbours .town-row .nearest-meta")].map((meta) => ({ lines: Math.round(meta.getBoundingClientRect().height / parseFloat(getComputedStyle(meta).lineHeight)), clipped: meta.scrollWidth > meta.clientWidth, text: meta.textContent.trim() })));
    expect(lines.length, "Loughton lists its neighbours").toBeGreaterThan(0);
    for (const row of lines) expect(row, "the tagline is one whole line").toMatchObject({ lines: 1, clipped: false });
  });

  test("the About tab ends with a quiet, centred Explore the forest text link with no image", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/");
    const link = page.locator("#inspectorBody .town-about .list-cta-link[data-explore-forest]");
    await link.scrollIntoViewIfNeeded();
    const m = await link.evaluate((el) => {
      const b = el.getBoundingClientRect(), parent = el.parentElement.getBoundingClientRect(), icon = el.querySelector(".list-cta-icon, img");
      return { width: b.width, parentWidth: parent.width, height: b.height, hasIcon: !!icon, centreOffset: Math.abs((b.left + b.width / 2) - (parent.left + parent.width / 2)) };
    });
    expect(m.width, "a link, not a full-width button").toBeLessThan(m.parentWidth - 40);
    expect(m.height).toBeGreaterThanOrEqual(44);
    expect(m.centreOffset, "centred in its container").toBeLessThanOrEqual(2);
    expect(m.hasIcon, "no image on Explore the forest").toBe(false);
    await expect(link).toHaveAccessibleName("Explore the forest");
  });

  for (const scheme of ["light", "dark"]) {
    test(`Explore the forest label reads clearly as a boxless link in ${scheme} mode and is not a tile`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, "/places/loughton/");
      const link = page.locator("#inspectorBody .town-about .list-cta-link[data-explore-forest]");
      await link.scrollIntoViewIfNeeded();
      const m = await page.evaluate(() => {
        // Resolve any CSS colour to sRGB through a canvas pixel, so lab()/color-mix() values are measured as drawn.
        const rgb = (css) => { const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); c.fillStyle = "#000"; c.fillStyle = css; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const el = document.querySelector("#inspectorBody .town-about .list-cta-link[data-explore-forest]");
        const cs = getComputedStyle(el), tile = getComputedStyle(document.querySelector(".town-neighbours .nearest-item"));
        let bgEl = el, bg = getComputedStyle(el).backgroundColor;
        while (bgEl.parentElement && /rgba\(.*, 0\)|transparent/.test(bg)) { bgEl = bgEl.parentElement; bg = getComputedStyle(bgEl).backgroundColor; }
        const a = lum(rgb(cs.color)), b = lum(rgb(bg));
        return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), radius: cs.borderTopLeftRadius, bgAlpha: cs.backgroundColor, border: cs.borderTopWidth, height: el.getBoundingClientRect().height };
      });
      expect(m.ratio, `label contrast in ${scheme}`).toBeGreaterThanOrEqual(4.5);
      expect(parseFloat(m.radius), "not drawn like a tile").toBe(0);
      expect(m.bgAlpha, "no fill").toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
      expect(parseFloat(m.border), "no border").toBe(0);
      expect(m.height).toBeGreaterThanOrEqual(44);
    });
  }

  test("the sources are one shared block: a Sources heading over roomy tappable rows with the host and an arrow out", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/");
    const block = page.locator("#inspectorBody .sources-block");
    await block.scrollIntoViewIfNeeded();
    await expect(block.locator(".sources-heading")).toHaveText("Sources");
    await expect(block.locator(".sources-heading .sources-icon")).toHaveCount(0);
    const m = await block.evaluate((el) => {
      const rows = [...el.querySelectorAll("a.sources-row")];
      return { count: rows.length, minHeight: Math.min(...rows.map((r) => r.getBoundingClientRect().height)), external: rows.every((r) => r.target === "_blank" && r.querySelector(".sources-row-arrow")), titles: rows.every((r) => r.querySelector(".sources-row-title").textContent.trim()) };
    });
    expect(m.count).toBeGreaterThan(0);
    expect(m.minHeight, "a comfortable tap height").toBeGreaterThanOrEqual(44);
    expect(m.external).toBe(true);
    expect(m.titles).toBe(true);
  });

  test("the landmark picture is an unframed illustration set into the story at the left, with a small gap and text wrapping beside it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/");
    const m = await page.evaluate(() => {
      const fig = document.querySelector("[data-town-figure]"), style = getComputedStyle(fig);
      const f = fig.getBoundingClientRect(), p = document.querySelector(".town-about .free-text").getBoundingClientRect();
      return { gap: parseFloat(style.marginLeft), border: parseFloat(style.borderTopWidth), padding: parseFloat(style.paddingTop), background: style.backgroundColor, transparent: (() => { const probe = document.createElement("span"); document.body.appendChild(probe); const colour = getComputedStyle(probe).backgroundColor; probe.remove(); return colour; })(), shadow: style.boxShadow, float: style.cssFloat, width: f.width, figureRight: f.right, bodyRight: document.querySelector(".town-about").getBoundingClientRect().right, textOverlap: f.left < p.right && f.right > p.left && f.top < p.bottom && f.bottom > p.top && p.width < 120 };
    });
    expect(m.border, "no frame").toBe(0);
    expect(m.padding, "no padding").toBe(0);
    expect(m.background, "no card background").toBe(m.transparent);
    expect(m.shadow, "no card shadow").toBe("none");
    expect(m.float, "set into the text on the right").toBe("right");
    expect(m.width, "a third of the screen at most").toBeLessThanOrEqual(page.viewportSize().width / 3);
    expect(m.gap, "a small gap (--space-3) between the picture and the text").toBeGreaterThanOrEqual(8);
    expect(m.textOverlap, "the story is not squeezed to a sliver").toBe(false);
  });

  test("the About blocks share one left edge and the neighbouring places look exactly like Nearby tiles", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/");
    const m = await page.evaluate(() => {
      const left = (el) => Math.round(el.getBoundingClientRect().left);
      const about = document.querySelector(".town-about");
      const tile = document.querySelector(".town-neighbours .nearest-item"), tcs = getComputedStyle(tile);
      const icon = tile.querySelector(".nearest-icon").getBoundingClientRect(), meta = tile.querySelector(".nearest-meta");
      const refTile = document.createElement("a"); refTile.className = "nearest-item"; refTile.innerHTML = "<span class=nearest-icon></span>"; document.querySelector("#inspectorBody").appendChild(refTile);
      const refRadius = getComputedStyle(refTile).borderTopLeftRadius; const refIcon = refTile.querySelector(".nearest-icon").getBoundingClientRect(); refTile.remove();
      const lead = document.querySelector(".town-about .free-text"), body = getComputedStyle(document.querySelectorAll(".town-about > p")[0] || lead);
      return {
        edges: [lead, document.querySelector(".town-royal"), document.querySelector(".town-neighbours .detail-section-heading"), tile, document.querySelector(".town-about .list-cta")].map(left),
        radius: tcs.borderTopLeftRadius, refRadius, iconW: Math.round(icon.width), refIconW: Math.round(refIcon.width),
        metaLines: Math.round(meta.getBoundingClientRect().height / parseFloat(getComputedStyle(meta).lineHeight)),
        leadSize: parseFloat(getComputedStyle(lead).fontSize), bodySize: parseFloat(body.fontSize),
      };
    });
    expect(new Set(m.edges).size, `blocks share a left edge (${m.edges})`).toBe(1);
    expect(m.radius).toBe(m.refRadius);
    expect(m.iconW, "the crest sits in a tile larger than a Nearby tile icon").toBeGreaterThan(m.refIconW);
    expect(m.metaLines, "the tagline is one line").toBe(1);
    expect(m.leadSize, "the first paragraph reads at the body size").toBe(m.bodySize);
  });
});

test.describe("tapping a neighbouring place on the About tab", () => {
  test("opens that town at the top of its panel, with the map on that town", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/");
    await settleCamera(page);
    const before = await page.evaluate(() => ({ ...state.viewport }));
    await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 1e6; });
    expect(await page.evaluate(() => document.querySelector(".inspector-scroll").scrollTop), "scrolled down to the neighbours").toBeGreaterThan(200);
    await page.locator("#inspectorBody .town-neighbours a", { hasText: "High Beach" }).click();
    await expect(page.locator(TITLE)).toContainText("High Beach");
    await expect(page).toHaveURL(/\/places\/high-beach\/$/);
    await expect.poll(() => page.evaluate(() => document.querySelector(".inspector-scroll").scrollTop), "the panel starts at the top").toBe(0);
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    // The map follows: framed on High Beach (as choosing it from the towns map does), the town's own border and places in view.
    await expect.poll(async () => {
      const now = await page.evaluate(() => ({ ...state.viewport }));
      return Math.abs(now.tx - before.tx) + Math.abs(now.ty - before.ty) + Math.abs(now.scale - before.scale);
    }, "the camera moved to the new town").toBeGreaterThan(1);
    await waitForUiToSettle(page);
    await settleCamera(page);
    const framed = await page.evaluate(() => {
      const town = loadedTownBySlug("high-beach");
      const box = els.canvas.getBoundingClientRect();
      const f = box.width / state.canvasLogicalWidth;
      const sheet = els.inspector.getBoundingClientRect();
      const at = worldToScreen(projectLonLat(town.centre.lon, town.centre.lat));
      const x = box.left + at.x * f;
      const y = box.top + at.y * f;
      return { inView: x > 0 && x < window.innerWidth && y > 0 && y < sheet.top, scope: townFrameScope() && townFrameScope().town.slug, filters: state.overviewFilters.length };
    });
    expect(framed.inView, "High Beach's centre is on the visible map").toBe(true);
    expect(framed.scope, "the map is framed on High Beach").toBe("high-beach");
    expect(framed.filters, "its places are the ones highlighted").toBeGreaterThan(1);
  });
});

test.describe("the town tab strip", () => {
  test("keeps focus on its tab when the strip is redrawn", async ({ page }) => {
    await open(page, "/places/loughton/");
    await page.locator('#inspectorBody .town-tabs [data-town-tab="nearby"]').focus();
    await page.evaluate(() => syncTownTabsStrip());
    expect(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-town-tab"))).toBe("nearby");
  });

  test("a tab the redraw removes hands focus to the current tab, not the page", async ({ page }) => {
    await open(page, "/places/loughton/");
    await page.locator('#inspectorBody .town-tabs [data-town-tab="walks"]').focus();
    await page.evaluate(() => { walksEnabled = () => false; walksAnswerPending = () => false; syncTownTabsStrip(); });
    await expect(page.locator('#inspectorBody .town-tabs [data-town-tab="walks"]')).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-town-tab"))).toBe("places");
  });

  test("at 320px with text at 200% the category rail sticks below the wrapped tab strip while the list scrolls", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page, "/places/loughton/nearby/");
    await page.addStyleTag({ content: "#consentBanner { display: none !important; }" });
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    await waitForUiToSettle(page);
    await page.locator("#inspectorBody .rail-ico").nth(1).click();
    await waitForUiToSettle(page);
    for (const top of [400]) {
      await page.evaluate((value) => { document.querySelector(".inspector-scroll").scrollTop = value; }, top);
      await expect.poll(() => page.evaluate(() => {
        const frame = document.querySelector(".inspector-scroll").getBoundingClientRect();
        const rail = document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect();
        return rail.top - frame.top;
      }), `scrolled to ${top}: the rail stays on screen at the top of the panel`).toBeLessThan(80);
    }
  });

  test("at 360px with text at 200% every tab is whole inside the strip", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page, "/places/loughton/");
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    await waitForUiToSettle(page);
    const result = await page.evaluate(() => {
      const strip = document.querySelector("#inspectorBody .town-tabs").getBoundingClientRect();
      return [...document.querySelectorAll("#inspectorBody .town-tab")].map((tab) => {
        const box = tab.getBoundingClientRect();
        return { clippedX: tab.scrollWidth > tab.clientWidth + 1, outside: box.top < strip.top - 1 || box.bottom > strip.bottom + 1 || box.right > strip.right + 1, width: box.width };
      });
    });
    for (const tab of result) { expect(tab.clippedX).toBe(false); expect(tab.outside).toBe(false); }
  });
});

test.describe("the places page (/places/)", () => {
  test("the towns are chosen from the places list or the map only: there is no Pick by name control, and a list button chooses its town", async ({ page }) => {
    await open(page, "/places/");
    await openPlacesList(page);
    await expect(page.locator("[data-forest-town]").first()).toBeVisible();
    await expect(page.getByText("Pick by name")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Pick by name" })).toHaveCount(0);
    await expect(page.locator("details, summary")).toHaveCount(0);
    await page.locator('[data-forest-town="epping"]').click();
    await expect(page).toHaveURL(/\/places\/epping\/$/);
    await expect(page.locator(TITLE)).toHaveText("Epping");
  });

  test("Escape leaves the places map for Nearby", async ({ page }) => {
    await open(page, "/places/");
    await openPlacesList(page);
    await expect(page.locator("[data-forest-town]").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/\/places\/$/);
  });

  test("button and list-row towns draw the town badge as their crest", async ({ page }) => {
    await open(page, "/places/");
    await openPlacesList(page);
    const row = page.locator(".town-row .nearest-icon img").first();
    await expect(row).toBeVisible();
    expect(await row.getAttribute("src")).toMatch(/town-[a-z-]+-badge\.png/);
  });

  test("the location page's top-left crest is the town badge", async ({ page }) => {
    await open(page, "/places/loughton/");
    const crest = page.locator(".town-sheet-icon img").first();
    await expect(crest).toBeVisible();
    expect(await crest.getAttribute("src")).toMatch(/town-loughton-badge\.png/);
  });

  test("the places page has only the forest tagline under its heading, no summary sentence", async ({ page }) => {
    await open(page, "/places/");
    await expect(page.locator("#inspectorType")).toHaveText("Explore the forest and its history");
  });

  test("town crests burst out of their compact tile and town names use the panel heading face", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/");
    await openPlacesList(page);
    const icon = page.locator(".town-row .nearest-icon .app-icon").first();
    await expect(icon).toBeVisible();
    const ref = await page.evaluate(() => { const t = document.createElement("a"); t.className = "nearest-item"; t.innerHTML = "<span class=nearest-icon></span>"; document.querySelector("#inspectorBody").appendChild(t); const w = t.querySelector(".nearest-icon").getBoundingClientRect().width; t.remove(); return w; });
    const tileWidth = (await page.locator(".town-row .nearest-icon").first().boundingBox()).width;
    expect(tileWidth, "a crest tile larger than a Nearby tile icon").toBeGreaterThan(ref);
    const tile = await page.locator(".town-row .nearest-icon").first().boundingBox();
    const crest = await icon.boundingBox();
    expect(crest.width, "the crest is nearly twice the tile width").toBeGreaterThan(tile.width * 1.5);
    expect(crest.x, "the crest bursts through the tile's left edge").toBeLessThan(tile.x);
    expect(crest.y, "the crest bursts through the tile's top edge").toBeLessThan(tile.y);
    const name = await page.locator(".town-row .nearest-name").first().boundingBox();
    expect((crest.x + crest.width), "the crest stays left of the name column").toBeLessThan(name.x);
    const nextRow = await page.locator(".town-row").nth(1).boundingBox();
    expect((crest.y + crest.height), "the crest stays clear of the next stacked row").toBeLessThan(nextRow.y);
    const fonts = await page.evaluate(() => ({
      town: getComputedStyle(document.querySelector(".town-row .nearest-name")).fontFamily,
      panel: getComputedStyle(document.querySelector("#inspectorTitle")).fontFamily,
    }));
    expect(fonts.town).toBe(fonts.panel);
    expect(await icon.evaluate((el) => getComputedStyle(el).transform)).not.toBe("none");
    const rotations = await page.locator(".town-row .nearest-icon .app-icon").evaluateAll((els) => els.map((el) => getComputedStyle(el).transform));
    expect(new Set(rotations).size, "stacked crests use varied angles").toBeGreaterThanOrEqual(Math.min(3, rotations.length));
  });

  test("moving Nearby to Places to Walks keeps one Epping Forest Finds heading and never shows a Cancel button", async ({ page }) => {
    await open(page, "/nearby");
    await expect(page.locator(TITLE)).toHaveText("Epping Forest Finds");
    await page.locator("#exploreToggle").click();
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(page.locator("#inspectorBody .town-tab.is-on")).toHaveText("Places");
    await expect(page.locator(TITLE)).toHaveText("Epping Forest Finds");
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    await tabs(page).getByRole("link", { name: "Walks" }).click();
    await expect(page.locator("#inspectorBody .town-tab.is-on")).toHaveText("Walks");
    await expect(page.locator(TITLE)).toHaveText("Epping Forest Finds");
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  });

  test("shows the places list under Places and Walks tabs, with no walking-radius circle, no placeholder text and no Cancel", async ({ page }) => {
    await open(page, "/places/");
    await expect(page.locator(TITLE)).toHaveText("Epping Forest Finds");
    await expect(page.locator("#inspectorType")).toHaveText("Explore the forest and its history");
    await expect(page.locator("#inspectorBody")).not.toContainText("veteran trees");
    await expect(page.locator("#inspectorBody")).not.toContainText("free offline map");
    await expect(page.locator("#inspectorBody .town-tab")).toHaveText(["Places", "Walks"]);
    await expect(page.locator("#inspectorBody .town-tab.is-on")).toHaveText("Places");
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
    expect(await page.locator("[data-forest-town]").count()).toBeGreaterThan(3);
    const widths = await page.evaluate(() => {
      const body = document.querySelector("#inspectorBody").getBoundingClientRect();
      const button = document.querySelector("[data-forest-town]").getBoundingClientRect();
      return { body: body.width, button: button.width };
    });
    expect(widths.button, "place buttons run the full width of the panel").toBeGreaterThan(widths.body * 0.8);
  });

  test("each place button shows a small snippet of its page's opening line under the name", async ({ page }) => {
    await open(page, "/places/");
    const button = page.locator('[data-forest-town="loughton"]');
    await expect(button.locator(".nearest-meta"), "the town's tagline").not.toHaveText("");
    const size = await button.locator(".nearest-meta").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size, "the snippet is small").toBeLessThanOrEqual(13.6);
  });

  test("the Walks tab goes to /walks", async ({ page }) => {
    await open(page, "/places/");
    await page.locator("#inspectorBody .town-tab", { hasText: "Walks" }).click();
    await expect(page).toHaveURL(/\/walks\/?$/);
  });
});

test.describe("Leytonstone's frame in 2D", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  const leytonstoneInFrame = (page) => page.evaluate(() => {
    const town = loadedTownBySlug("leytonstone");
    const rect = bestVisibleCanvasRect();
    const visible = ([lon, lat]) => {
      const p = worldToScreen(projectLonLat(lon, lat));
      return p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height;
    };
    return { flat: Math.round(state.tiltBetaSmoothed) === 0, centre: visible([town.centre.lon, town.centre.lat]), outside: town.border.filter((point) => !visible(point)).length };
  });
  test("the page opened by its address shows the whole of Leytonstone, its centre and its boundary", async ({ page }) => {
    await open(page, "/places/leytonstone/");
    await settleCamera(page);
    await waitForUiToSettle(page);
    const report = await leytonstoneInFrame(page);
    expect(report.flat, "the map is in 2D").toBe(true);
    expect(report.centre, "its centre is on screen").toBe(true);
    expect(report.outside, "no boundary point is off screen").toBe(0);
  });
  for (const slug of ["leytonstone", "leyton"]) {
    test(`snapshot: the ${slug} town page, the whole town and its boundary on the 2D map`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: "light" });
      await page.clock.setFixedTime(FIXED_NOW);
      await open(page, `/places/${slug}/`);
      // The 3D offer would lie over much of a phone's map.
      await page.addStyleTag({ content: "#consentBanner { display: none !important; }" });
      await settleCamera(page);
      await waitForUiToSettle(page);
      await expect(page).toHaveURL(new RegExp(`/places/${slug}/$`));
      expect(await page.evaluate((wanted) => loadedTownBySlug(wanted).border.length, slug)).toBeGreaterThan(3);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`town-page-${slug}.png`);
    });
  }
  test("choosing Leytonstone from the forest page shows the whole of it too", async ({ page }) => {
    await open(page, "/places/");
    await page.evaluate(() => chooseTown("leytonstone"));
    await expect(page).toHaveURL(/\/places\/leytonstone\/?(\?radius=[\d.]+)?$/);
    await settleCamera(page);
    await waitForUiToSettle(page);
    const report = await leytonstoneInFrame(page);
    expect(report.centre, "its centre is on screen").toBe(true);
    expect(report.outside, "no boundary point is off screen").toBe(0);
  });
});

test.describe("Nearby filter taps on a town's long list", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("a subcategory with thousands of places lists a first stretch, then more as the reader asks", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("forest-finds-rail-collapsed-v2", "0"));
    await open(page, "/places/loughton/nearby/");
    const rows = page.locator("#inspectorBody .nearest-list > li:not([aria-hidden]):not(.nearest-more)");
    await page.locator("#inspectorBody .filter-rail:not(.nearby-category-nav) .rail-ico").first().click();
    await page.locator('#inspectorBody .rail-chip[data-rail-sub="trees"]').click();
    const more = page.locator("#inspectorBody [data-nearby-more]");
    await expect(more).toBeVisible();
    await waitForUiToSettle(page);
    const first = await rows.count();
    expect(first, "only a first stretch is painted").toBeLessThan(200);
    expect(first).toBeGreaterThan(10);
    await more.scrollIntoViewIfNeeded();
    await expect.poll(() => rows.count(), "reaching the foot adds the next stretch").toBeGreaterThan(first);
    // Another filter starts again at the first stretch.
    await page.locator('#inspectorBody .rail-chip[data-rail-sub="trees"]').click();
    await page.locator('#inspectorBody .rail-chip[data-rail-sub="cows"]').click();
    await page.locator('#inspectorBody .rail-chip[data-rail-sub="trees"]').click();
    await expect(more).toBeVisible();
    await expect.poll(() => rows.count()).toBe(first);
  });

  test("Show more by keyboard keeps focus in the list, and a row's focus ring is not clipped", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("forest-finds-rail-collapsed-v2", "0"));
    await open(page, "/places/loughton/nearby/");
    await page.locator("#inspectorBody .filter-rail:not(.nearby-category-nav) .rail-ico").first().click();
    await page.locator('#inspectorBody .rail-chip[data-rail-sub="trees"]').click();
    const more = page.locator("#inspectorBody [data-nearby-more]");
    await expect(more).toBeVisible();
    await waitForUiToSettle(page);
    const before = await page.locator("#inspectorBody .nearest-list > li:not(.nearest-more)").count();
    await more.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.locator("#inspectorBody .nearest-list > li:not(.nearest-more)").count()).toBeGreaterThan(before);
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement && document.activeElement.closest(".nearest-list")))).toBe(true);
    // The row's ring can show: its list item leaves room around the card.
    const room = await page.evaluate(() => { const li = document.querySelector("#inspectorBody .nearest-list > li:not(.nearest-more)"); const a = li.getBoundingClientRect(), b = li.querySelector(".nearest-item").getBoundingClientRect(); return b.left - a.left; });
    expect(room).toBeGreaterThanOrEqual(4);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#inspectorBody .nearest-list > li:not(.nearest-more)")).contentVisibility)).toBe("auto");
  });
});
