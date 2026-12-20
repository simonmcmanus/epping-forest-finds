// @ts-check
// Nearby's category strip: seven round group icons whose groups open a peek card of subcategories, each with
// its icon. Tapping an icon only opens the card; the card's chips save the filter set.
// See spec-data-rendering.md "Nearby filter rail".
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, waitForFrames, waitForStableBoundingBox, waitForNearbyListStable } = require("./helpers");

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
/** Opens a group's card and waits for the app to settle. A card that is not open afterwards fails here, by name, not as a stray number later. */
async function openCardSettled(page, key) {
  await icon(page, key).click();
  await waitForUiToSettle(page);
  await expectCardOpen(page, key);
}
/** The card is open for this group right now (a card that closed on its own reads as such, not as a width or a gap). */
const expectCardOpen = async (page, key) => {
  await expect(card(page), "card closed unexpectedly").toHaveCount(1);
  await expect(icon(page, key), "card closed unexpectedly").toHaveAttribute("aria-expanded", "true");
};
const peekCount = (page) => page.locator("#inspectorBody .rail-peek-count");
/** Everything has no control: it is the state where no icon is on and the card's count says so. */
const isEverything = async (page) => expect(page.locator("#inspectorBody .rail-ico.is-on")).toHaveCount(0);
const cardCount = (page) => page.locator("#inspectorBody .rail-peek-count");
const savedFilters = (page) => page.evaluate(() => loadStoredOverviewFilters().slice().sort());

/** The sheet has stopped changing size and place: its scroller's box is the same for 20 frames running. A bare /nearby first shows its built list and the live one replaces it, which moves the sheet's top edge after the animations have already ended. */
async function waitForSheetGeometry(page) {
  await waitForUiToSettle(page);
  await page.waitForFunction(() => {
    const box = document.querySelector(".inspector-scroll").getBoundingClientRect();
    const key = [box.top, box.height, document.querySelector(".inspector-scroll").scrollHeight].join("|");
    if (window.__sheetKey === key) window.__sheetCalm = (window.__sheetCalm || 0) + 1;
    else { window.__sheetKey = key; window.__sheetCalm = 0; }
    return window.__sheetCalm >= 20;
  }, null, { polling: "raf" });
}

/** Puts the list at its top and lets it settle, so a test that measures "at rest" starts from the same place on every machine (on CI the list was found already scrolled some 400px, which these tests read as the rail having moved). */
async function listAtTop(page) {
  await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 0; });
  await waitForUiToSettle(page);
}

async function seedFilters(page, filters) {
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("seeded-filters")) return;
    sessionStorage.setItem("seeded-filters", "1");
    localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters: value }));
  }, filters);
}

/** Starts from the show-everything view, so the first chip press is the first narrowing. */
async function showAll(page) {
  await setup(page, "/nearby?filters=false");
  await expect(rail(page)).toBeVisible();
}

// A walker's GPS keeps sending fixes. The first one only starts the glide of the You marker (the list is drawn for
// where the marker still is, so its distances are unchanged and it is left alone), so each poll sends the next fix
// a metre or so further on and reads the list: it changes once the marker has moved. (Main's own list behaves the same
// way with a lone fix, checked on the commit before the merge, so this is the smoothing, not the rail.)
let walkStep = 0;
async function walkOn(page, context) {
  walkStep += 1;
  await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0003 + walkStep * 0.00001 });
  return page.locator("#inspectorBody .nearest-list").innerHTML();
}

test.describe("Nearby category strip", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed")); // pre-feature pixels: no tree carries the cue
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
  });

  for (const [label, size, bigText] of [["the narrowest supported phone", { width: 320, height: 640 }, false], ["a phone with text at double size", { width: 390, height: 700 }, true]]) {
    test(`on ${label} the unfolded rail with a card open keeps the chevron reachable and the list scrollable`, async ({ page }) => {
      await page.setViewportSize(size);
      if (bigText) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await waitForUiToSettle(page);
      await icon(page, "food").click();
      await expect(card(page)).toBeVisible();
      await waitForUiToSettle(page);
      const reach = await page.evaluate(() => {
        const scroller = document.querySelector(".inspector-scroll");
        const sheet = scroller.getBoundingClientRect();
        const foldBox = document.querySelector("#inspectorBody .rail-fold").getBoundingClientRect();
        const at = document.elementFromPoint(foldBox.left + foldBox.width / 2, foldBox.top + foldBox.height / 2);
        const icons = Array.from(document.querySelectorAll("#inspectorBody .rail-ico"), (el) => el.getBoundingClientRect());
        scroller.scrollTop = 200;
        return {
          foldHit: Boolean(at && at.closest(".rail-fold")),
          foldInside: foldBox.left >= 0 && foldBox.right <= innerWidth + 0.5 && foldBox.top >= sheet.top - 0.5 && foldBox.bottom <= sheet.bottom + 0.5,
          iconsInside: icons.every((r) => r.left >= -0.5 && r.right <= innerWidth + 0.5),
          scrollable: scroller.scrollHeight > scroller.clientHeight,
          scrolled: scroller.scrollTop > 0,
          sideways: scroller.scrollWidth > scroller.clientWidth + 1,
        };
      });
      expect(reach).toEqual({ foldHit: true, foldInside: true, iconsInside: true, scrollable: true, scrolled: true, sideways: false });
      // The chevron still works from here.
      await fold(page).click();
      await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    });
  }

  test("the focus ring of the first icon and the fold button is not clipped when the list is scrolled", async ({ page }) => {
    await openCardSettled(page, "food");
    // Scroll the list well down (the focus moves the rail back into view).
    await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 400; });
    await waitForUiToSettle(page);
    for (const target of [icon(page, "nature"), fold(page)]) {
      await target.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(target).toBeFocused();
      const room = await target.evaluate((el) => {
        const style = getComputedStyle(el);
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        const own = el.getBoundingClientRect();
        const scroller = document.querySelector(".inspector-scroll").getBoundingClientRect();
        const railEdge = el.closest(".filter-rail").getBoundingClientRect();
        // Whichever clips first: the scroller's top edge or the rail band's own top.
        return { outlineStyle: style.outlineStyle, above: own.top - Math.max(scroller.top, railEdge.top), ring };
      });
      expect(room.outlineStyle).not.toBe("none");
      expect(room.above, "room above the control for its focus ring").toBeGreaterThanOrEqual(room.ring - 0.5);
    }
  });

  test("with the list scrolled the rail is not pinned: it has moved up with the content", async ({ page }) => {
    await waitForSheetGeometry(page);
    await listAtTop(page);
    // The rail's place in the scrolling list: its top from the scroller's own top, so the sheet's own position never counts.
    const inList = () => page.evaluate(() => {
      const scroller = document.querySelector(".inspector-scroll");
      return { offset: document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect().top - scroller.getBoundingClientRect().top, scrolled: scroller.scrollTop };
    });
    const rest = await inList();
    expect(await rail(page).evaluate((el) => getComputedStyle(el).position)).not.toBe("sticky");
    await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 400; });
    await waitForUiToSettle(page);
    const after = await inList();
    expect(after.scrolled, "the list scrolled").toBeGreaterThan(rest.scrolled + 40);
    expect(after.offset, "the rail scrolled up with the list, by exactly as far as the list moved").toBeCloseTo(rest.offset - (after.scrolled - rest.scrolled), 0);
  });

  test("the count's live region is in the accessibility tree before any card opens and announces the first card's count", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    const liveRegion = async () => {
      const { result } = await cdp.send("Runtime.evaluate", { expression: 'document.querySelector("#inspectorBody .rail-peek-count")' });
      const { nodes } = await cdp.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
      const node = nodes[0];
      return { ignored: node.ignored, live: (node.properties || []).find((prop) => prop.name === "live")?.value.value };
    };
    // Closed: the card is hidden, but the region that will carry its count is already exposed (so the first text is a change it announces).
    await expect(page.locator("#inspectorBody .rail-peek[hidden]")).toHaveCount(1);
    expect(await liveRegion()).toEqual({ ignored: false, live: "polite" });
    const node = await page.evaluate(() => { window.__liveNode = document.querySelector("#inspectorBody .rail-peek-count"); return true; });
    expect(node).toBe(true);
    await icon(page, "food").click();
    await expect(card(page)).toBeVisible();
    await expect(peekCount(page)).toHaveText(/ of 4 shown$|^Everything shown/);
    expect(await liveRegion()).toEqual({ ignored: false, live: "polite" });
    expect(await page.evaluate(() => window.__liveNode === document.querySelector("#inspectorBody .rail-peek-count")), "the same node, updated in place").toBe(true);
    expect(await page.evaluate(() => Boolean(window.__liveNode.closest("[hidden]"))), "never inside a hidden subtree").toBe(false);
  });

  test("a group icon's accessible description does not carry a press-and-hold hint a keyboard user cannot act on", async ({ page }) => {
    await expect(icon(page, "food")).toHaveAccessibleDescription("");
  });

  test("seven group icons and the fold chevron fit a 340px-wide sheet in one row without sideways scroll", async ({ page }) => {
    // The sheet sits 10px in from each edge of the phone.
    await page.setViewportSize({ width: 360, height: 800 });
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => Math.round(document.getElementById("inspector").getBoundingClientRect().width))).toBeLessThanOrEqual(340);
    const layout = await page.evaluate(() => {
      const strip = document.querySelector("#inspectorBody .rail-strip");
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      return {
        scrolls: strip.scrollWidth > strip.clientWidth + 1, // sub-pixel flex widths round scrollWidth up by one
        icons: Array.from(strip.querySelectorAll(".rail-ico"), box),
        fold: box(strip.querySelector(".rail-fold")),
        stripBox: box(strip),
        railBox: box(strip.closest(".filter-rail")),
      };
    });
    expect(layout.icons).toHaveLength(7);
    expect(layout.scrolls, "the strip does not scroll sideways").toBe(false);
    const all = [...layout.icons, layout.fold];
    for (const target of all) {
      expect(target.height, "every target meets the touch-target height").toBeGreaterThanOrEqual(44);
      expect(target.left).toBeGreaterThanOrEqual(layout.stripBox.left - 0.5);
      expect(target.right).toBeLessThanOrEqual(layout.stripBox.right + 0.5);
      expect(target.top, "icons and chevron share one row").toBeCloseTo(all[0].top, 0);
    }
    // The documented deviation from the 44px-wide target (spec-data-rendering.md): icons at least 40px wide
    // (about 41px at this width), the fold a fixed 36px, evenly shrunk, no overlap.
    for (const icon of layout.icons) expect(icon.width).toBeGreaterThanOrEqual(38);
    expect(layout.fold.width).toBeCloseTo(36, 0);
    expect(Math.max(...layout.icons.map((i) => i.width)) - Math.min(...layout.icons.map((i) => i.width)), "icons share the width evenly").toBeLessThan(1);
    for (let i = 1; i < all.length; i += 1) expect(all[i].left).toBeGreaterThanOrEqual(all[i - 1].right - 0.5);
    expect(layout.fold.left, "the chevron is last").toBeGreaterThanOrEqual(layout.icons[6].right - 0.5);
    expect(layout.railBox.height, "the rail at rest is just the strip row").toBeLessThan(layout.stripBox.height + 6);
    const discs = await page.evaluate(() => Array.from(document.querySelectorAll("#inspectorBody .rail-strip .rail-ico-disc"), (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; }));
    expect(discs[0].width, "the discs stay full size").toBeGreaterThanOrEqual(36);
    for (let i = 1; i < discs.length; i += 1) expect(discs[i].left, `disc ${i} clear of disc ${i - 1}`).toBeGreaterThanOrEqual(discs[i - 1].right + 2 - 0.5);
  });

  test("a group's disc and glyph are larger than a sub-category chip's icon, and the chips are 36px tall", async ({ page }) => {
    await icon(page, "food").click();
    await expect(card(page)).toBeVisible();
    const sizes = await page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; };
      return {
        disc: box(document.querySelector("#inspectorBody .rail-ico .rail-ico-disc")),
        groupGlyph: box(document.querySelector("#inspectorBody .rail-ico .app-icon")),
        chipGlyph: box(document.querySelector("#inspectorBody .rail-chip .app-icon")),
        chip: box(document.querySelector("#inspectorBody .rail-chip")),
      };
    });
    expect(sizes.disc.w, "the group disc is wider than a chip icon").toBeGreaterThan(sizes.chipGlyph.w * 1.5);
    expect(sizes.groupGlyph.w, "the group glyph is bigger than the chip glyph").toBeGreaterThan(sizes.chipGlyph.w * 1.15);
    expect(sizes.groupGlyph.h).toBeGreaterThan(sizes.chipGlyph.h * 1.15);
    expect(sizes.chip.h).toBeGreaterThanOrEqual(32);
  });

  test("the seven group icons and the fold share one row on 340px and 370px sheets (360px and 390px phones), each at least 48px tall", async ({ page }) => {
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await waitForUiToSettle(page);
      const boxes = await page.evaluate(() => Array.from(document.querySelectorAll("#inspectorBody .rail-strip .rail-ico, #inspectorBody .rail-strip .rail-fold"), (el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, top: r.top, left: r.left }; }));
      expect(boxes).toHaveLength(8);
      for (const b of boxes) {
        expect(b.h).toBeGreaterThanOrEqual(48);
        expect(b.w).toBeGreaterThanOrEqual(36);
        expect(b.top, `one row at ${width}px`).toBeCloseTo(boxes[0].top, 0);
      }
    }
  });

  test("at 390px the group discs have a visible gap between them and the row is inset from the sheet edge", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await waitForUiToSettle(page);
    const m = await page.evaluate(() => {
      const discs = Array.from(document.querySelectorAll("#inspectorBody .rail-strip .rail-ico-disc"), (el) => el.getBoundingClientRect());
      const sheet = document.getElementById("inspector").getBoundingClientRect();
      return { gaps: discs.slice(1).map((r, i) => r.left - discs[i].right), inset: discs[0].left - sheet.left };
    });
    for (const gap of m.gaps) expect(gap, "adjacent selected rings never touch").toBeGreaterThanOrEqual(8 - 0.5);
    expect(m.inset, "the first disc clears the sheet edge").toBeGreaterThanOrEqual(8);
  });

  for (const [width, group] of [[390, "nature"], [390, "food"], [320, "food"], [320, "nature"]]) {
    test(`at ${width}px ${group}'s chips are one row, and the row scrolls sideways when they do not fit, never the page`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await icon(page, group).click();
      await expect(card(page)).toBeVisible();
      await waitForUiToSettle(page);
      const m = await page.evaluate(() => {
        const row = document.querySelector("#inspectorBody .rail-peek-chips");
        const chips = Array.from(row.querySelectorAll(".rail-chip"), (el) => el.getBoundingClientRect());
        const style = getComputedStyle(row);
        return {
          row: { left: row.getBoundingClientRect().left, scrollWidth: row.scrollWidth, clientWidth: row.clientWidth, overflowX: style.overflowX },
          tops: chips.map((c) => Math.round(c.top)), heights: chips.map((c) => c.height), first: chips[0].left,
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      expect(new Set(m.tops).size, "every chip shares one top: a single row").toBe(1);
      expect(m.pageOverflow, "the page never scrolls sideways").toBeLessThanOrEqual(0);
      expect(["auto", "scroll"]).toContain(m.row.overflowX);
      expect(m.first, "the first chip starts inside the row").toBeGreaterThanOrEqual(m.row.left);
      for (const h of m.heights) expect(h, "a chip stays tap-sized").toBeGreaterThanOrEqual(36);
      if (m.row.scrollWidth > m.row.clientWidth) {
        // Overflowing: the row really scrolls, and the last chip can be brought fully into view, clear of the fade.
        await page.evaluate(() => { const row = document.querySelector("#inspectorBody .rail-peek-chips"); row.scrollLeft = row.scrollWidth; });
        const end = await page.evaluate(() => { const row = document.querySelector("#inspectorBody .rail-peek-chips"); const last = Array.from(row.querySelectorAll(".rail-chip")).pop().getBoundingClientRect(); return { scrolled: row.scrollLeft, lastRight: last.right, rowRight: row.getBoundingClientRect().right }; });
        expect(end.scrolled).toBeGreaterThan(0);
        expect(end.lastRight, "scrolled to the end, the last chip is whole and clear of the fade").toBeLessThanOrEqual(end.rowRight - 20);
      }
    });
  }

  test("at 320px Food's four chips overflow the row, so the row scrolls, with no scrollbar drawn", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await icon(page, "food").click();
    await waitForUiToSettle(page);
    const { scrollWidth, clientWidth, scrollbar } = await page.evaluate(() => { const row = document.querySelector("#inspectorBody .rail-peek-chips"); return { scrollWidth: row.scrollWidth, clientWidth: row.clientWidth, scrollbar: row.offsetHeight - row.clientHeight }; });
    expect(scrollWidth, "the chips are wider than the row").toBeGreaterThan(clientWidth);
    expect(scrollbar, "no scrollbar is drawn").toBe(0);
  });

  test("the open chip row is much shorter than the old card: no header, no close button, one row", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await icon(page, "food").click();
    await waitForUiToSettle(page);
    const h = await page.evaluate(() => document.querySelector("#inspectorBody .rail-peek-wrap").getBoundingClientRect().height);
    expect(h, "the open rail adds about one chip row (the old card was far taller)").toBeLessThanOrEqual(64);
    await expect(page.locator("#inspectorBody .rail-peek-head, #inspectorBody .rail-peek-x")).toHaveCount(0);
    await expect(card(page), "the open group still names its row").toHaveAccessibleName("Food");
  });

  test("a focused chip scrolls into view clear of the fade, and each group's row starts from its first chip", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await icon(page, "food").focus();
    await page.keyboard.press("Enter");
    await expect(chip(page, "pubs")).toBeFocused();
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("Tab");
    await expect(chip(page, "shops")).toBeFocused();
    const viewOf = () => page.evaluate(() => {
      const row = document.querySelector("#inspectorBody .rail-peek-chips").getBoundingClientRect();
      const r = document.querySelector('#inspectorBody .rail-chip[data-rail-sub="shops"]').getBoundingClientRect();
      return { left: r.left - row.left, right: row.right - r.right };
    });
    await expect.poll(async () => (await viewOf()).right, "the focused chip scrolls clear of the fade").toBeGreaterThanOrEqual(20);
    const view = await viewOf();
    expect(view.left, "the focused chip is inside the row").toBeGreaterThanOrEqual(0);
        await icon(page, "nature").click();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => document.querySelector("#inspectorBody .rail-peek-chips").scrollLeft), "another group's row starts at its first chip").toBe(0);
  });


  test("a group's glyph is the same size on and off, and the discs are at least 36px wide at 390px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await waitForUiToSettle(page);
    const sizes = await page.evaluate(() => Array.from(document.querySelectorAll("#inspectorBody .rail-ico"), (el) => {
      const g = el.querySelector(".app-icon").getBoundingClientRect();
      return { on: el.classList.contains("is-on"), glyph: g.width, disc: el.querySelector(".rail-ico-disc").getBoundingClientRect().width };
    }));
    expect(sizes.some((x) => x.on) && sizes.some((x) => !x.on), "both on and off groups exist").toBe(true);
    for (const x of sizes) { expect(x.glyph).toBeCloseTo(sizes[0].glyph, 0); expect(x.disc).toBeGreaterThanOrEqual(36); }
  });

  test("every group cell, the fold and the chips have a hit area at least 44px tall", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await icon(page, "food").click();
    await expect(card(page)).toBeVisible();
    await waitForSheetGeometry(page);
    // CI finds the list already scrolled, which puts the rail off the screen and elementFromPoint answers null there.
    await listAtTop(page);
    await waitForStableBoundingBox(page.locator("#inspectorBody .rail-ico").first());
    /** Clicks 20px above and below the visual centre: both must land on the control (a 44px hit area). */
    const hitsAbove = async (selector) => page.evaluate((sel) => Array.from(document.querySelectorAll(sel), (el) => {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const visual = el.querySelector(".rail-ico-disc") || el;
      const v = visual.getBoundingClientRect();
      const mid = v.top + v.height / 2;
      if (x > window.innerWidth - 30) return true; // a chip scrolled off the edge is not under a finger
      return [mid - 20, mid + 20].every((y) => { const hit = document.elementFromPoint(x, y); return hit && (el === hit || el.contains(hit)); });
    }), selector);
    for (const selector of ["#inspectorBody .rail-ico", "#inspectorBody .rail-fold", "#inspectorBody .rail-chip"]) {
      const results = await hitsAbove(selector);
      expect(results.length, selector).toBeGreaterThan(0);
      expect(results.every(Boolean), `${selector} is hit above and below its visual centre`).toBe(true);
    }
  });

  test("with the card open the chip row's hit areas stay clear of the strip: the fold and every icon cell win their own taps, at a 360px viewport (a 340px sheet) and at 200% text", async ({ page }) => {
    for (const bigText of [false, true]) {
      await page.setViewportSize({ width: 360, height: 800 });
      if (bigText) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      // The bigger text reflows the sheet; let that and any scroll it causes finish before reading or toggling the card.
      await waitForUiToSettle(page);
      await waitForFrames(page, 3);
      if (!(await card(page).count())) await icon(page, "food").click();
      await expect(card(page)).toBeVisible();
      await waitForUiToSettle(page);
      const misses = await page.evaluate(() => {
        const cardTop = document.querySelector("#inspectorBody .rail-peek:not([hidden])").getBoundingClientRect().top;
        const cells = Array.from(document.querySelectorAll("#inspectorBody .rail-strip .rail-ico, #inspectorBody .rail-strip .rail-fold"));
        const bad = [];
        for (const cell of cells) {
          const r = cell.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const bottom = Math.min(r.bottom, cardTop) - 1; // the last pixel row above the card
          const points = [[x, r.top + r.height / 2], [x, bottom], [r.left + 1, bottom], [r.right - 1, bottom]];
          for (const [px, py] of points) {
            const hit = document.elementFromPoint(px, py);
            if (!hit || hit.closest(".rail-ico, .rail-fold") !== cell) bad.push(`${cell.className} at ${Math.round(px)},${Math.round(py)} hit ${hit && hit.className}`);
          }
        }
        return { count: cells.length, bad };
      });
      expect(misses.count).toBe(8);
      expect(misses.bad, bigText ? "200% text" : "default text").toEqual([]);
    }
  });


  test("a tap just outside a disc, a chip or the fold's edge lands on the intended neighbour, never the wrong control", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await icon(page, "food").click();
    await expect(card(page)).toBeVisible();
    await waitForUiToSettle(page);
    const hit = await page.evaluate(() => {
      const at = (x, y) => { const e = document.elementFromPoint(x, y); const c = e && e.closest(".rail-ico, .rail-chip, .rail-fold"); return c; };
      const icons = Array.from(document.querySelectorAll("#inspectorBody .rail-ico"));
      const fold = document.querySelector("#inspectorBody .rail-fold");
      const out = { discs: [], chipRows: [], lastIconRight: null, foldLeft: null };
      icons.forEach((ico, i) => {
        const d = ico.querySelector(".rail-ico-disc").getBoundingClientRect();
        const cy = d.top + d.height / 2;
        // 1px outside the disc's own edge, on each side: the cell's own control.
        out.discs.push({ i, left: at(d.left - 1, cy) === ico, right: at(d.right + 1, cy) === ico });
      });
      const last = icons[6].getBoundingClientRect();
      out.lastIconRight = at(last.right - 2, last.top + last.height / 2) === icons[6];
      const f = fold.getBoundingClientRect();
      out.foldLeft = at(f.left + 2, f.top + f.height / 2) === fold;
      // Chips scrolled off the right edge are not under any finger: only the visible ones are probed.
      const chips = Array.from(document.querySelectorAll("#inspectorBody .rail-chip")).filter((chip) => chip.getBoundingClientRect().right < window.innerWidth - 30);
      chips.forEach((chip, i) => {
        const r = chip.getBoundingClientRect();
        const cy = r.top + r.height / 2;
        out.chipRows.push({ i, inside: at(r.left + 2, cy) === chip, outsideLeft: at(r.left - 1, cy) === chip || at(r.left - 1, cy) === null });
      });
      // Wrapped chip rows: the point midway between two rows is a chip, not the card's blank.
      const rows = [];
      chips.forEach((chip) => { const r = chip.getBoundingClientRect(); const row = rows.find((q) => Math.abs(q.top - r.top) < 2); if (row) row.items.push(chip); else rows.push({ top: r.top, bottom: r.bottom, items: [chip] }); });
      out.rows = rows.length;
      out.gaps = rows.slice(1).map((row, i) => {
        const prev = rows[i];
        const y = (prev.bottom + row.top) / 2;
        const cs = [...prev.items, ...row.items];
        return cs.some((chip) => { const r = chip.getBoundingClientRect(); return at(r.left + r.width / 2, y) === chip; });
      });
      return out;
    });
    for (const d of hit.discs) {
      expect(d.right || d.i === 6, `disc ${d.i}: a point just right of its edge is its own cell`).toBe(true);
      expect(d.left || d.i === 0, `disc ${d.i}: a point just left of its edge is its own cell`).toBe(true);
    }
    expect(hit.lastIconRight, "the last group icon's right edge is still that icon, not the fold").toBe(true);
    expect(hit.foldLeft, "the fold's own left edge is the fold").toBe(true);
    for (const c of hit.chipRows) expect(c.inside, `chip ${c.i} inside its left edge`).toBe(true);
    for (const c of hit.chipRows) expect(c.outsideLeft, `chip ${c.i}: just outside its left edge is itself or the card's blank, never another control`).toBe(true);
    expect(hit.rows, "the chips are one row").toBe(1);
  });

  test("the chevron sits at the same x folded and unfolded, and the open row's first chip lines up with the list cards", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await waitForUiToSettle(page);
    const chevronX = () => page.evaluate(() => { const r = document.querySelector("#inspectorBody .rail-chevron").getBoundingClientRect(); return r.left + r.width / 2; });
    const open = await chevronX();
    await page.locator("#inspectorBody .rail-fold").click();
    await expect(page.locator("#inspectorBody .rail-fold")).toHaveAttribute("aria-expanded", "false");
    await waitForUiToSettle(page);
    expect(await chevronX(), "the chevron does not jump sideways on fold").toBeCloseTo(open, 1);
    await page.locator("#inspectorBody .rail-fold").click();
    await expect(page.locator("#inspectorBody .rail-fold")).toHaveAttribute("aria-expanded", "true");
    await icon(page, "food").click();
    await expect(card(page)).toBeVisible();
    await waitForUiToSettle(page);
    const edges = await page.evaluate(() => {
      const left = (sel) => document.querySelector(sel).getBoundingClientRect().left;
      return { item: left("#inspectorBody .nearest-list .nearest-item"), chip: left("#inspectorBody .rail-chip") };
    });
    expect(edges.chip, "the first chip starts where the list cards do").toBeCloseTo(edges.item, 0);
  });


  test("the count badge grows with the text instead of clipping", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await openCardSettled(page, "food");
    await page.locator("#inspectorBody .rail-chip").first().click();
    await waitForUiToSettle(page);
    await expectCardOpen(page, "food");
    const measure = async () => { await expectCardOpen(page, "food"); return measureNow(); };
    const measureNow = () => page.evaluate(() => {
      const n = document.querySelector("#inspectorBody .rail-ico-n");
      const nb = n.getBoundingClientRect();
      const digit = n.querySelector(".rail-n-val").getBoundingClientRect();
      return { nW: nb.width, nH: nb.height, clipped: n.scrollHeight > n.clientHeight + 0.5 || n.scrollWidth > n.clientWidth + 0.5 || digit.height > nb.height + 0.5 };
    });
    const normal = await measure();
    expect(normal.clipped).toBe(false);
    expect(Math.abs(normal.nW - normal.nH), "a pill or circle at default size").toBeLessThan(8);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await waitForUiToSettle(page);
    await waitForFrames(page, 3);
    const big = await measure();
    expect(big.clipped, "the digit is not cut off at 200% text").toBe(false);
    expect(big.nH, "the badge grows with the text").toBeGreaterThan(normal.nH * 1.5);
    // A font with tall metrics (a phone or runner fallback) must not make the badge read as cut off either.
    await page.addStyleTag({ content: "#inspectorBody .rail-ico-n { font-family: 'JetBrains Mono', 'Loma', 'WenQuanYi Zen Hei', monospace !important; }" });
    await waitForUiToSettle(page);
    expect((await measure()).clipped, "the digit is not cut off in a font with tall metrics").toBe(false);
  });

  test("the strip wraps instead of clipping when the sheet is too narrow for seven targets, the chevron staying last", async ({ page }) => {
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
      const fold = strip.querySelector(".rail-fold").getBoundingClientRect();
      if (fold.left < stripBox.left - 0.5 || fold.right > stripBox.right + 0.5) clipped = true;
      const last = Array.from(strip.querySelectorAll(".rail-ico")).pop().getBoundingClientRect();
      return { rows: tops.size, clipped, scrolls: strip.scrollWidth > strip.clientWidth + 4, foldLast: fold.top > last.top + 1 || fold.left >= last.right - 0.5 };
    });
    expect(layout.foldLast).toBe(true);
    expect(layout.rows).toBeGreaterThan(1);
    expect(layout.clipped).toBe(false);
    // The count badge pokes out of the last icon in a row by a few pixels, into the rail's own padding; nothing scrolls.
    expect(layout.scrolls, "no sideways overflow beyond a badge's overhang").toBe(false);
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

  for (const reducedMotion of ["reduce", "no-preference"]) {
    test(`toggling a chip leaves the heading icon and the icons of rows that stay in the list as the same nodes, on and off (${reducedMotion})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await showAll(page);
      await icon(page, "nature").click();
      await chip(page, "trees").click();
      await expect(cardCount(page)).toHaveText("1 of 3 shown");
      await waitForUiToSettle(page);
      const tag = () => page.evaluate(() => {
        const imgs = [document.querySelector("#inspectorTitleEmoji img"), ...document.querySelectorAll("#inspectorBody .nearest-list img")];
        imgs.forEach((img) => { img.keptNode = true; });
        window.taggedIcons = imgs;
        return imgs.length;
      });
      const untouched = () => page.evaluate(() => ({
        heading: document.querySelector("#inspectorTitleEmoji img")?.keptNode === true,
        listIcons: Array.from(document.querySelectorAll("#inspectorBody .nearest-list img")).filter((img) => img.keptNode === true).length,
      }));
      const before = await tag();
      expect(before).toBeGreaterThan(2);
      // On: ponds join the trees, so the tree rows stay and only pond rows arrive.
      await chip(page, "ponds_streams").click();
      await expect(cardCount(page)).toHaveText("2 of 3 shown");
      await waitForUiToSettle(page);
      let after = await untouched();
      expect(after.heading, "the heading icon is not rebuilt").toBe(true);
      expect(after.listIcons, "every row that stays keeps its icon node").toBe(before - 1);
      // Off: ponds leave again, the tree rows still stay.
      await page.evaluate(() => window.taggedIcons.forEach((n) => { delete n.keptNode; }));
      const mid = await tag();
      await chip(page, "ponds_streams").click();
      await expect(cardCount(page)).toHaveText("1 of 3 shown");
      await waitForUiToSettle(page);
      after = await untouched();
      expect(after.heading, "the heading icon is not rebuilt").toBe(true);
      expect(after.listIcons, "the surviving rows keep their icon nodes").toBeGreaterThan(0);
      expect(mid).toBeGreaterThan(after.listIcons);

    });
  }

  test("the card has no whole-group switch, only chips", async ({ page }) => {
    await icon(page, "nature").click();
    await expect(card(page).locator("[role=switch], .rail-switch")).toHaveCount(0);
    await expect(card(page).getByRole("button")).toHaveCount(3);
  });

  test("switching the last shown category off selects Everything and keeps the list populated", async ({ page }) => {
    await seedFilters(page, ["cafes"]);
    await setup(page, "/nearby");
    await icon(page, "food").click();
    await expect(chip(page, "cafes")).toHaveAttribute("aria-pressed", "true");
    await chip(page, "cafes").click();
    await isEverything(page);
    await expect(peekCount(page)).toHaveText("Everything shown · tap one to narrow");
    expect((await savedFilters(page)).length).toBe(await page.evaluate(() => Array.from(ALL_OVERVIEW_FILTER_KEYS).filter((key) => !WALK_FILTER_KEYS.has(key)).length));
    await expect(card(page), "the card stays open under Everything").toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  });

  test("from Everything, icons and chips read as not chosen, and a chip then narrows to just that subcategory", async ({ page }) => {
    await showAll(page);
    await isEverything(page);
    await expect(icon(page, "nature")).toHaveAttribute("aria-label", "Nature: showing everything");
    await expect(page.locator("#inspectorBody .rail-ico-n")).toHaveCount(0);
    await icon(page, "nature").click();
    await expect(cardCount(page)).toHaveText("Everything shown · tap one to narrow");
    await expect(card(page).locator('.rail-chip[aria-pressed="true"]')).toHaveCount(0);
    await chip(page, "cows").click();
    await expect(chip(page, "cows")).toHaveAttribute("aria-pressed", "true");
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "false");
    await expect(cardCount(page)).toHaveText("1 of 3 shown");
    await expect(icon(page, "nature")).toHaveClass(/is-on/);
    expect(await savedFilters(page)).toEqual(["cows"]);
  });

  test("switching every chip of a narrowed set back on reads as Everything", async ({ page }) => {
    await seedFilters(page, ["trees", "cows"]);
    await setup(page, "/nearby");
    await icon(page, "nature").click();
    await chip(page, "ponds_streams").click();
    // Nature is all on but nothing else is, so this is still a narrowed set; every group's chips on is Everything.
    expect((await savedFilters(page)).length).toBe(3);
    await page.evaluate(() => saveFilterSet(Array.from(ALL_OVERVIEW_FILTER_KEYS)));
    await isEverything(page);
    await expect(cardCount(page)).toHaveText("Everything shown · tap one to narrow");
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

  test("tapping the open group's icon again closes its chips and keeps focus on that icon", async ({ page }) => {
    await icon(page, "food").click();
    await expectCardOpen(page, "food");
    await icon(page, "food").click();
    await expect(card(page)).toHaveCount(0);
    await expect(icon(page, "food")).toHaveAttribute("aria-expanded", "false");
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

  test("closing a place opened from a /nearby/food/ landing brings the landing's card back", async ({ page }) => {
    await setup(page, "/nearby/food/");
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
    await page.locator("#inspectorBody .nearest-item").first().evaluate((el) => el.click());
    await expect(page.locator("#inspectorBody .filter-rail")).toHaveCount(0);
    await page.locator("#inspectorBack").click();
    await expect(page).toHaveURL(/\/nearby\/food\/?$/);
    await expect(rail(page)).toBeVisible();
    await expect(card(page), "closing the place re-derives the landing's card, as Back does").toHaveAttribute("data-rail-peek", "food");
    await expect(icon(page, "food")).toHaveAttribute("aria-expanded", "true");
  });

  test("a return to the landing that is not the Nearby tab (the report form's Cancel, a finished community check) re-derives its card instead of closing it", async ({ page }) => {
    await setup(page, "/nearby/food/");
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
    // Those returns come after boot: a return while boot still waits on data ends the launch landing for good (the
    // reader leaving it), which is a different behaviour from the one under test.
    await page.waitForFunction(() => !routerBooting);
    // The same call those returns make; the address still names the landing, so its card is what Nearby shows.
    await page.evaluate(() => goToInitialView());
    await expect(rail(page)).toBeVisible();
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
    // The address now reads plain /nearby; a later redraw of the list (a data refresh arriving late) must keep the card.
    await waitForNearbyListStable(page);
    await page.evaluate(() => selectOverview(false));
    await expect(card(page), "a later redraw keeps the landing's card").toHaveAttribute("data-rail-peek", "food");
    await page.locator("#nearbyToggle").click();
    await expect(card(page), "only the Nearby tab closes a landing's card outright").toHaveCount(0);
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
    await expect(page.locator("#inspectorTitle")).toHaveText("Cafés");
    // Using a chip is a save, and the address names the set it now shows; the card stays.
    await chip(page, "pubs").click();
    await expect(page).toHaveURL(/\/nearby\?(?:radius=30&)?show=cafes,pubs$/);
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
  });

  const watchPress = (page) => page.evaluate(() => document.addEventListener("pointerdown", () => { window.__pressAt = performance.now(); }, { capture: true, once: true }));

  /** Waits until the page's own clock says the press has lasted `ms`, judged from the mousedown it saw, not a fixed sleep. */
  async function holdFor(page, ms) {
    await page.waitForFunction((span) => performance.now() - window.__pressAt >= span, ms);
  }

  test("pressing a group icon for a long time does not open Map setup; letting go is an ordinary tap that opens its card", async ({ page }) => {
    const before = await savedFilters(page);
    const target = icon(page, "transport");
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await watchPress(page);
    await page.mouse.down();
    // A real elapsed press is the behaviour under test: far longer than the press that used to open Map setup.
    await holdFor(page, 1500);
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await page.mouse.up();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(card(page)).toHaveAttribute("data-rail-peek", "transport");
    expect(await savedFilters(page)).toEqual(before);
  });

  test("a long press on an icon selects no text", async ({ page }) => {
    const box = await icon(page, "food").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await watchPress(page);
    await page.mouse.down();
    await holdFor(page, 600);
    expect(await page.evaluate(() => window.getSelection().toString())).toBe("");
    await page.mouse.up();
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
      await expect.poll(() => walkOn(page, context)).not.toBe(previous);
      await waitForUiToSettle(page);
      await expect(card(page)).toBeVisible();
      await expect(chip(page, "trees")).toBeFocused();
      expect(await page.evaluate(() => window.__focusedChip === document.activeElement && window.__focusedChip.isConnected)).toBe(true);
    });
  }

  /** Gives the list room to scroll, whatever the data returns. */
  const addScrollRoom = (page) => page.evaluate(() => {
    const spacer = document.createElement("div");
    spacer.id = "scrollSpacer";
    spacer.style.height = "2000px";
    document.getElementById("inspectorBody").appendChild(spacer);
  });
  /** Scrolls the list the way a reader does: the wheel over the sheet. */
  async function readerScrollsDown(page, amount) {
    const box = await page.locator(".inspector-scroll").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, amount);
  }

  /** Parks a chip below the sheet's fold, focuses it so the browser scrolls it into view, and returns how far the list moved. */
  async function focusChipBelowTheFold(page) {
    await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 0; });
    return page.evaluate(async () => {
      const scroller = document.querySelector(".inspector-scroll");
      scroller.style.scrollBehavior = "auto";
      const chips = document.querySelectorAll("#inspectorBody .rail-chip");
      const last = chips[chips.length - 1];
      const filler = document.createElement("div");
      filler.style.height = scroller.clientHeight + "px";
      last.before(filler);
      const before = scroller.scrollTop;
      last.focus();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return scroller.scrollTop - before;
    });
  }

  test("moving keyboard focus to a chip below the sheet's fold scrolls it into view and leaves the card open", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await waitForUiToSettle(page);
    await openCardSettled(page, "nature");
    await addScrollRoom(page);
    expect(await focusChipBelowTheFold(page), "focus moved the list, as the browser does").toBeGreaterThan(0);
    await waitForUiToSettle(page);
    await expectCardOpen(page, "nature");
  });

  test("a touch whose end never reaches the list does not leave later focus scrolls closing the card", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await waitForUiToSettle(page);
    await openCardSettled(page, "nature");
    await addScrollRoom(page);
    // A finger goes down on a row, the row is replaced by a redraw, and its touchend goes to the detached node.
    await page.evaluate(() => {
      const row = document.getElementById("scrollSpacer");
      const point = (target) => new Touch({ identifier: 7, target, clientX: 20, clientY: 300 });
      row.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [point(row)], targetTouches: [point(row)], changedTouches: [point(row)] }));
      row.remove();
      row.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [point(row)] }));
      document.getElementById("inspectorBody").appendChild(Object.assign(document.createElement("div"), { id: "scrollSpacer", style: "height:2000px" }));
    });
    expect(await focusChipBelowTheFold(page), "focus moved the list, as the browser does").toBeGreaterThan(0);
    await waitForUiToSettle(page);
    await expectCardOpen(page, "nature");
    // Later scrolls the reader did not make (a layout shift, a row scrolled into view) still leave it open.
    await page.evaluate(async () => {
      const spacer = document.getElementById("scrollSpacer");
      for (let frame = 0; frame < 90; frame += 1) {
        if (frame % 6 === 0) spacer.scrollIntoView({ block: frame % 12 === 0 ? "start" : "end", behavior: "instant" });
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    });
    await waitForUiToSettle(page);
    await expectCardOpen(page, "nature");
  });

  test("a touch whose end never reaches the list stops counting as the reader after its 3 second cap, without any focus move", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openCardSettled(page, "nature");
    await addScrollRoom(page);
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      const row = document.getElementById("scrollSpacer");
      const point = (target) => new Touch({ identifier: 7, target, clientX: 20, clientY: 300 });
      row.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [point(row)], targetTouches: [point(row)], changedTouches: [point(row)] }));
      row.remove();
      row.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [point(row)] }));
      document.getElementById("inspectorBody").appendChild(Object.assign(document.createElement("div"), { id: "scrollSpacer", style: "height:2000px" }));
    });
    // Frames, not a sleep: run until the page's own clock is well past the cap, then scroll as the page would.
    await page.evaluate(async () => {
      const startedAt = performance.now();
      while (performance.now() - startedAt < 3500) await new Promise((resolve) => requestAnimationFrame(resolve));
      const spacer = document.getElementById("scrollSpacer");
      for (let frame = 0; frame < 30; frame += 1) {
        if (frame % 6 === 0) spacer.scrollIntoView({ block: frame % 12 === 0 ? "start" : "end", behavior: "instant" });
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    });
    await waitForUiToSettle(page);
    await expectCardOpen(page, "nature");
  });

  test("a map pan after a lost touchend does not bring back a reader's hold on the list", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openCardSettled(page, "nature");
    await addScrollRoom(page);
    await waitForUiToSettle(page);
    await page.evaluate(async () => {
      const row = document.getElementById("scrollSpacer");
      const point = (target) => new Touch({ identifier: 7, target, clientX: 20, clientY: 300 });
      row.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [point(row)], targetTouches: [point(row)], changedTouches: [point(row)] }));
      row.remove();
      row.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [point(row)] }));
      document.getElementById("inspectorBody").appendChild(Object.assign(document.createElement("div"), { id: "scrollSpacer", style: "height:2000px" }));
      const startedAt = performance.now();
      while (performance.now() - startedAt < 3500) await new Promise((resolve) => requestAnimationFrame(resolve));
      // A finger now pans the map (a touchmove elsewhere on the page), and then the page scrolls the list on its own.
      const canvas = document.getElementById("mapCanvas");
      const touch = new Touch({ identifier: 9, target: canvas, clientX: 20, clientY: 20 });
      canvas.dispatchEvent(new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches: [touch], targetTouches: [touch], changedTouches: [touch] }));
      const spacer = document.getElementById("scrollSpacer");
      for (let frame = 0; frame < 30; frame += 1) {
        if (frame % 6 === 0) spacer.scrollIntoView({ block: frame % 12 === 0 ? "start" : "end", behavior: "instant" });
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    });
    await waitForUiToSettle(page);
    await expectCardOpen(page, "nature");
  });

  test("a reader's touch drag down the list closes the card", async ({ page, isMobile }) => {
    // Documented desktop-only exception: CDP Input.dispatchTouchEvent only drives a touch scroll in the mobile project's touch context.
    test.skip(!isMobile, "a touch drag is the phone's way of scrolling");
    await page.setViewportSize({ width: 390, height: 600 });
    await openCardSettled(page, "nature");
    await addScrollRoom(page);
    await waitForUiToSettle(page);
    const box = await page.locator(".inspector-scroll").boundingBox();
    const x = box.x + box.width / 2;
    const startY = box.y + box.height - 20;
    const cdp = await page.context().newCDPSession(page);
    const send = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await send("touchStart", startY);
    for (let step = 1; step <= 12; step += 1) await send("touchMove", startY - step * 20);
    await send("touchEnd", 0);
    await expect(card(page)).toHaveCount(0);
  });

  test("PageDown with focus on a list row, outside the rail, closes the card", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 600 });
    await openCardSettled(page, "nature");
    await addScrollRoom(page);
    await waitForUiToSettle(page);
    await page.locator("#inspectorBody .nearest-item").first().focus();
    await waitForUiToSettle(page);
    await expect(card(page)).toHaveCount(1);
    await expect.poll(async () => {
      await page.keyboard.press("PageDown");
      return card(page).count();
    }).toBe(0);
  });

  test("a scroll the reader did not make (a row scrolled into view by the page) leaves the card open", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 600 });
    await openCardSettled(page, "nature");
    await addScrollRoom(page);
    await waitForUiToSettle(page);
    await page.evaluate(async () => {
      const scroller = document.querySelector(".inspector-scroll");
      document.getElementById("scrollSpacer").scrollIntoView({ block: "end", behavior: "instant" });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (scroller.scrollTop <= 0) throw new Error("the list did not scroll");
    });
    await waitForUiToSettle(page);
    await expectCardOpen(page, "nature");
  });

  test("scrolling the list down folds the whole rail, chips and icons, and a focused chip hands focus to the fold button", async ({ page }) => {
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
    // Scrolls made while the sheet is still settling are ignored on purpose, so keep scrolling down, as a reader
    // does with the wheel, until the deliberate scroll is the one that counts.
    await expect.poll(async () => {
      await readerScrollsDown(page, 150);
      return card(page).count();
    }).toBe(0);
    await expect(card(page)).toHaveCount(0);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(icon(page, "nature")).toBeHidden();
    await expect(fold(page)).toBeFocused();
  });


  test("after a scroll fold, pulling down at the top unfolds the rail with a chip row, but a rail folded with its button stays folded", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 600 });
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      const spacer = document.createElement("div");
      spacer.id = "scrollSpacer";
      spacer.style.height = "2000px";
      document.getElementById("inspectorBody").appendChild(spacer);
    });
    await expect.poll(async () => {
      await readerScrollsDown(page, 150);
      return fold(page).getAttribute("aria-expanded");
    }).toBe("false");
    await waitForUiToSettle(page);
    const box = await page.locator(".inspector-scroll").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // Scrolling back up is not enough while the list is not at the top.
    await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 300; });
    await page.mouse.wheel(0, -60);
    await waitForUiToSettle(page);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 0; });
    await waitForUiToSettle(page);
    await page.mouse.wheel(0, -60);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await expect(card(page)).toBeVisible();
    await waitForUiToSettle(page);
    // A fold made with the button is the reader's choice: a pull does not undo it.
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await waitForUiToSettle(page);
    await page.mouse.wheel(0, -60);
    await waitForUiToSettle(page);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
  });

  for (const width of [360, 320]) {
    test(`at ${width}px toggling any chip leaves the row height and every chip's box unchanged`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await waitForUiToSettle(page);
      const groups = await page.locator("#inspectorBody .rail-ico").evaluateAll((els) => els.map((el) => el.dataset.railKey));
      const measure = () => page.evaluate(() => {
        const peek = document.querySelector("#inspectorBody .rail-peek:not([hidden])");
        // Measured from the card's own corner: a tap on a chip that is near the sheet's bottom edge scrolls the sheet to bring it into view, which moves the card and every chip together.
        const origin = peek.getBoundingClientRect();
        // A tap on a chip partly off the edge scrolls the row to it (that is the row doing its job), so each box is measured from the row's own scrolled origin.
        const scrolled = peek.querySelector(".rail-peek-chips").scrollLeft;
        const box = (el) => { const r = el.getBoundingClientRect(); return [r.x - origin.x + scrolled, r.y - origin.y, r.width, r.height]; };
        return { card: peek.getBoundingClientRect().height, chips: Array.from(peek.querySelectorAll(".rail-chip")).map((el) => [el.dataset.railSub, ...box(el)]) };
      });
      const same = (a, b, what) => {
        expect(Math.abs(a.card - b.card), `${what}: card height ${a.card} vs ${b.card}`).toBeLessThanOrEqual(0.5);
        expect(b.chips.length).toBe(a.chips.length);
        a.chips.forEach((c, i) => c.slice(1).forEach((v, j) => expect(Math.abs(v - b.chips[i][j + 1]), `${what}: chip ${c[0]} box ${c.slice(1)} vs ${b.chips[i].slice(1)}`).toBeLessThanOrEqual(0.5)));
      };
      for (const key of groups) {
        await icon(page, key).click();
        await expect(card(page)).toBeVisible();
        await waitForUiToSettle(page);
        const subs = await card(page).locator(".rail-chip").evaluateAll((els) => els.map((el) => el.dataset.railSub));
        const start = await measure();
        const startPressed = {};
        for (const sub of subs) startPressed[sub] = await chip(page, sub).getAttribute("aria-pressed");
        for (const pass of ["on", "off", "restore"]) {
          for (const sub of subs) {
            const wanted = pass === "on" ? "true" : pass === "off" ? "false" : startPressed[sub];
            const now = await chip(page, sub).getAttribute("aria-pressed");
            if (now !== wanted) {
              await chip(page, sub).click();
              await waitForUiToSettle(page);
            }
            same(start, await measure(), `${key} after ${pass} ${sub}`);
          }
        }
        for (const sub of subs) expect(await chip(page, sub).getAttribute("aria-pressed"), `${key} ${sub} is back at its start state`).toBe(startPressed[sub]);
        await icon(page, key).click();
        await expect(card(page)).toHaveCount(0);
      }
    });
  }

  test("a chosen chip shows its tick drawn in and an unchosen chip shows none", async ({ page }) => {
    await icon(page, "nature").click();
    await expect(card(page)).toBeVisible();
    await waitForUiToSettle(page);
    const tickOf = (key) => page.evaluate((k) => {
      const tick = document.querySelector(`#inspectorBody .rail-chip[data-rail-sub="${k}"] .rail-chip-tick`);
      const style = getComputedStyle(tick);
      return { offset: parseFloat(style.strokeDashoffset), hidden: style.visibility === "hidden" };
    }, key);
    // Nothing is narrowed yet, so every chip reads as off: the tick is fully undrawn (and never merely hidden).
    await expect(chip(page, "ponds_streams")).toHaveAttribute("aria-pressed", "false");
    const off = await tickOf("ponds_streams");
    expect(off.offset, "an off chip's tick is undrawn").toBe(1);
    expect(off.hidden, "the tick is drawn in, not toggled by visibility").toBe(false);
    await chip(page, "ponds_streams").click();
    await expect(chip(page, "ponds_streams")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await tickOf("ponds_streams")).offset, "an on chip's tick is fully drawn").toBe(0);
    await chip(page, "ponds_streams").click();
    await expect(chip(page, "ponds_streams")).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => (await tickOf("ponds_streams")).offset, "switching it off undraws the tick").toBe(1);
  });

  test("a chip's selected tint is visibly greener and darker than the band it sits on, and a chosen group's disc shares it", async ({ page }) => {
    await icon(page, "nature").click();
    await chip(page, "ponds_streams").click();
    await waitForUiToSettle(page);
    const tints = await page.evaluate(() => ({
      on: getComputedStyle(document.querySelector('#inspectorBody .rail-chip[aria-pressed="true"]')).backgroundColor,
      disc: getComputedStyle(document.querySelector("#inspectorBody .rail-ico.is-on .rail-ico-disc")).backgroundColor,
      band: getComputedStyle(document.querySelector("#inspectorBody .rail-peek")).backgroundColor,
    }));
    expect(tints.disc, "disc and chip share one selected tint").toBe(tints.on);
    const rgb = (c) => c.match(/\d+/g).slice(0, 3).map(Number);
    const [or, og, ob] = rgb(tints.on);
    const [br, bg, bb] = rgb(tints.band);
    expect(og - or, "greener than the band").toBeGreaterThan(bg - br + 10);
    expect(or + og + ob, "and darker than the band").toBeLessThan(br + bg + bb - 20);
  });

  test("a chip is as wide switched on as switched off", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await icon(page, "nature").click();
    await expect(card(page)).toBeVisible();
    await waitForUiToSettle(page);
    const widths = await page.evaluate(() => Array.from(document.querySelectorAll("#inspectorBody .rail-chip")).map((el) => {
      const was = el.classList.contains("is-on");
      el.classList.remove("is-on");
      const off = el.getBoundingClientRect().width;
      el.classList.add("is-on");
      const on = el.getBoundingClientRect().width;
      el.classList.toggle("is-on", was);
      return [off, on];
    }));
    for (const [off, on] of widths) expect(Math.abs(off - on)).toBeLessThanOrEqual(0.5);
  });

  test("the card shows no count text, but its live region still announces each change", async ({ page }) => {
    await icon(page, "nature").click();
    await expect(card(page)).toBeVisible();
    const drawn = () => page.evaluate(() => {
      const el = document.querySelector("#inspectorBody .rail-peek-count");
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, clip: getComputedStyle(el).clipPath, live: el.getAttribute("aria-live") };
    });
    expect(await drawn()).toEqual({ w: 1, h: 1, clip: "inset(50%)", live: "polite" });
    await expect(cardCount(page)).toHaveText("2 of 3 shown");
    await chip(page, "ponds_streams").click();
    await expect(cardCount(page), "the persistent live node is updated in place").toHaveText("3 of 3 shown");
    // The icon badge and its name still carry the count.
    await expect(icon(page, "nature")).toHaveAttribute("aria-label", "Nature: 3 of 3 categories shown");
    await expect(icon(page, "nature").locator(".rail-ico-n")).toHaveText("3");
  });

  test("group icons carry no pressed state: tapping opens the card, and the name keeps the count", async ({ page }) => {
    await expect(page.locator("#inspectorBody .rail-ico[aria-pressed]")).toHaveCount(0);
    await expect(icon(page, "nature")).toHaveAccessibleName(/\d of \d categories shown|showing everything/);
  });

  test("only the card's count is a live region, a persistent node updated in place", async ({ page }) => {
    await icon(page, "nature").click();
    await page.evaluate(() => {
      window.__liveCount = document.querySelector("#inspectorBody .rail-peek-count");
    });
    await expect(cardCount(page)).toHaveAttribute("aria-live", "polite");
    await expect(page.locator("#inspectorBody [aria-live]")).toHaveCount(1);
    await chip(page, "ponds_streams").click();
    await expect(cardCount(page)).toHaveText("3 of 3 shown");
    await icon(page, "food").click();
    await expect(cardCount(page)).toHaveText("1 of 4 shown");
    await icon(page, "food").click();
    await expect(card(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.__liveCount === document.querySelector("#inspectorBody .rail-peek-count"))).toBe(true);
  });

  // The default for this suite is reduced motion: the card then appears at once, without a slide.
  test("with reduced motion the card opens and closes without moving the list", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await icon(page, "food").click();
    await expect(card(page)).toBeVisible();
    const moving = await page.evaluate(() => {
      const list = document.querySelector("#inspectorBody .nearest-list");
      return getComputedStyle(list).transform;
    });
    expect(moving).toBe("none");
    expect(await page.evaluate(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true })
      .some((anim) => (anim.effect && anim.effect.getKeyframes().some((frame) => frame.transform || frame.clipPath))))).toBe(false);
    await icon(page, "food").click();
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
    await expect(cardCount(page)).toHaveText("3 of 3 shown");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-card-group-on.png");
  });

  test("snapshot: Nearby category strip, card open with the group off", async ({ page }) => {
    await icon(page, "transport").click();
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

  test("snapshot: Nearby category strip, chips open, dark", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await seedFilters(page, ["cafes"]);
    await setup(page, "/nearby");
    await icon(page, "food").click();
    await expect(cardCount(page)).toHaveText("1 of 4 shown");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-chips-dark.png");
  });
});

// Read inside the page on every sampled frame: is the rail mid-move (its clip animation is running) and, if so, is
// every node after the rail riding the same translation at the same point of the run? A follower with no translation, or
// one whose animation is at a different time from the rail's, sits somewhere other than where the rail's move puts it.
// This holds however long a frame took, so it needs no per-frame threshold on a slow runner.
const CARRIED_IN_PAGE = `(() => {
  const nav = document.querySelector("#inspectorBody .filter-rail");
  const keyframesOf = (anim) => (anim.effect ? anim.effect.getKeyframes() : []);
  const railAnim = nav.getAnimations().find((anim) => keyframesOf(anim).some((frame) => frame.clipPath));
  const followers = [];
  for (let node = nav.nextElementSibling; node; node = node.nextElementSibling) followers.push(node);
  const riding = Boolean(railAnim) && followers.length > 0 && followers.every((el) => {
    const anim = el.getAnimations().find((a) => keyframesOf(a).some((frame) => frame.transform && /translate/.test(frame.transform)));
    return Boolean(anim) && Math.abs(anim.currentTime - railAnim.currentTime) < 25;
  });
  const detail = followers.map((el) => {
    const anim = el.getAnimations().find((a) => keyframesOf(a).some((frame) => frame.transform && /translate/.test(frame.transform)));
    return el.tagName + "." + el.className + ": " + (anim && railAnim ? Math.round(anim.currentTime - railAnim.currentTime) : "no animation");
  }).join("; ");
  return { moving: Boolean(railAnim), riding, detail };
})()`;

// Motion enabled: the card grows out of its icon and the list below moves with it as one piece.
// The rail's move is every animation in the rail except the decorative per-item entrances (chip and group-icon pops).
// Those finish on their own, later schedule and are not part of the move, so a sampler must not wait for them.
const MOVE_ANIMATIONS_IN_PAGE = `(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true })
  .filter((anim) => { const target = anim.effect && anim.effect.target; return !(target && target.closest && target.closest(".rail-chip, .rail-ico-disc")); }))()`;
const waitForRailMoveEnd = (page) => page.waitForFunction(`${MOVE_ANIMATIONS_IN_PAGE}.length === 0`);

test.describe("Nearby category strip motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
    await waitForUiToSettle(page);
  });

  /** Samples, inside the page, where the first thing below the rail (the list) sits on every frame until the rail has stopped moving, and whether it is riding the rail's move. */
  async function sampleListTop(page, trigger) {
    await page.evaluate((source) => {
      const carried = () => (0, eval)(source);
      const sample = () => ({ top: document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top, ...carried() });
      window.__tops = [sample()];
      window.__sampling = true;
      const tick = () => {
        window.__tops.push(sample());
        if (window.__sampling) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, CARRIED_IN_PAGE);
    await trigger();
    await waitForRailMoveEnd(page);
    await waitForFrames(page, 3);
    return page.evaluate(() => { window.__sampling = false; return window.__tops; });
  }

  /** A glide is continuous when the list rides the rail's move in every frame the rail is moving, and never goes against it. */
  function expectGlide(samples, direction) {
    const start = samples[0].top;
    const end = samples[samples.length - 1].top;
    expect(direction * (end - start), "the move made or took room").toBeGreaterThan(30);
    expect(samples.some((sample) => sample.moving), "the rail's move was seen running").toBe(true);
    samples.forEach((sample, i) => {
      if (sample.moving) expect(sample.riding, `frame ${i}: every node after the rail is carried by the rail's move, not parked at its end (${sample.detail})`).toBe(true);
      if (i > 0) expect(direction * (sample.top - samples[i - 1].top), `frame ${i} never moves against the move`).toBeGreaterThanOrEqual(-0.5);
      expect(direction * (sample.top - end), `frame ${i} does not overshoot the end`).toBeLessThanOrEqual(0.5);
    });
  }

  test("opening a card moves the list down in one continuous glide, never in a step", async ({ page }) => {
    const tops = await sampleListTop(page, () => icon(page, "food").click());
    expect(tops[tops.length - 1].top - tops[0].top, "the card made room").toBeGreaterThan(30);
    expectGlide(tops, 1);
  });

  test("closing a card moves everything back up in one continuous glide", async ({ page }) => {
    await openCardSettled(page, "food");
    const tops = await sampleListTop(page, () => icon(page, "food").click());
    expect(tops[0].top - tops[tops.length - 1].top).toBeGreaterThan(30);
    expectGlide(tops, -1);
    await expect(card(page)).toHaveCount(0);
  });

  test("closing a card eases out smoothly: it is not front-loaded into a snap and its last frame lands without a jump", async ({ page }) => {
    await openCardSettled(page, "food");
    // Each frame: how far through the move the rail's own clock is, and how far through the distance the list is.
    await page.evaluate(() => {
      const list = () => document.querySelector("#inspectorBody .nearest-list");
      const nav = document.querySelector("#inspectorBody .filter-rail");
      window.__run = { top: [list().getBoundingClientRect().top], clock: [0], on: true };
      const tick = () => {
        const anim = nav.getAnimations().find((a) => a.effect && a.effect.getKeyframes().some((f) => f.clipPath));
        window.__run.top.push(list().getBoundingClientRect().top);
        window.__run.clock.push(anim ? anim.currentTime / anim.effect.getTiming().duration : 1);
        if (window.__run.on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await icon(page, "food").click();
    await waitForRailMoveEnd(page);
    await waitForFrames(page, 3);
    const { top, clock } = await page.evaluate(() => { window.__run.on = false; return window.__run; });
    const start = top[0];
    const end = top[top.length - 1];
    const distance = start - end;
    expect(distance, "the card gave its room back").toBeGreaterThan(0);
    const done = top.map((t) => (start - t) / distance);
    // The share at exactly half time, read between the two frames either side of it: a loaded runner drops frames, so the
    // first frame past half time can already be near the end.
    const after = clock.findIndex((c) => c >= 0.5);
    const before = after - 1;
    const halfway = clock[after] > clock[before] ? done[before] + (done[after] - done[before]) * ((0.5 - clock[before]) / (clock[after] - clock[before])) : done[after];
    // A hard ease-out has already covered nearly all of the way by half time and then creeps, which reads as a snap and a stall.
    expect(halfway, "share of the distance covered at half time").toBeLessThanOrEqual(0.9);
    const steps = top.slice(1).map((t, i) => Math.abs(t - top[i]));
    expect(steps[steps.length - 1], "the final frame arrives, it does not jump").toBeLessThanOrEqual(distance / 50);
    await expect(card(page)).toHaveCount(0);
  });

  /**
   * Samples one move frame by frame, inside the page: the clip edge of the rail (what the reader still sees of the
   * card), the list top, the card's opacity and scale, a chip's opacity, the bottom rule (hairline) lift, and the
   * share of the move's own clock that has run.
   */
  async function sampleMove(page, trigger) {
    await page.evaluate(() => {
      // Looked up per frame: a redraw can replace the rail or the list node, and a held node would read as detached (top 0).
      const rail = () => document.querySelector("#inspectorBody .filter-rail");
      const list = () => document.querySelector("#inspectorBody .nearest-list");
      const lift = (el, pseudo) => { const t = getComputedStyle(el, pseudo).transform; return t === "none" ? 0 : new DOMMatrixReadOnly(t).m42; };
      const sample = (now) => {
        const nav = rail();
        const peek = nav.querySelector(".rail-peek");
        const chip = nav.querySelector(".rail-peek .rail-chip");
        const clip = getComputedStyle(nav).clipPath;
        const inset = clip === "none" ? 0 : Number((clip.match(/-?[\d.]+(?=px)/g) || [])[2] || 0);
        const anim = nav.getAnimations().find((a) => a.effect && a.effect.getKeyframes().some((f) => f.clipPath));
        const transform = peek ? getComputedStyle(peek).transform : "none";
        const edge = nav.getBoundingClientRect().bottom - inset;
        const top = list().getBoundingClientRect().top;
        return {
          at: now,
          progress: anim ? anim.currentTime / anim.effect.getTiming().duration : 1,
          edge,
          top,
          gap: top - edge,
          opacity: peek ? Number(getComputedStyle(peek).opacity) : 0,
          scale: transform === "none" ? 1 : new DOMMatrixReadOnly(transform).a,
          chip: chip ? Number(getComputedStyle(chip).opacity) : 0,
          rule: lift(nav, "::after"),
        };
      };
      window.__move = [sample(performance.now())];
      window.__moveOn = true;
      const tick = (now) => { window.__move.push(sample(now)); if (window.__moveOn) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    await trigger();
    await waitForRailMoveEnd(page);
    await waitForFrames(page, 3);
    return page.evaluate(() => { window.__moveOn = false; return window.__move; });
  }

  test("opening a card slides its text in without scaling it, and the edge and list move as one", async ({ page }) => {
    const all = await sampleMove(page, () => icon(page, "food").click());
    if (process.env.MOVE_LOG) console.log("OPEN " + JSON.stringify(all.map((s) => ({ ...s, at: Math.round(s.at - all[0].at) }))));
    const frames = all.filter((sample) => sample.progress < 1);
    const distance = all[all.length - 1].top - all[0].top;
    // More than two: a loaded runner drops frames, and a 350ms move can be seen on as few as four. A snap (the regression) is
    // seen on one or none, and the smoothness checks below need three frames to compare.
    expect(frames.length, "the open was seen running over several frames").toBeGreaterThan(2);
    frames.forEach((sample, i) => expect(Math.abs(sample.scale - 1), `frame ${i}: the card is not scaled`).toBeLessThanOrEqual(0.005));
    const gap0 = all[0].gap;
    frames.forEach((sample, i) => expect(Math.abs(sample.gap - gap0), `frame ${i}: no gap opens between the visible edge and the list`).toBeLessThanOrEqual(distance / 200));
  });

  test("closing a card is smooth frame by frame: no squash, a gentle fade, edge and list as one, no acceleration spike", async ({ page }) => {
    await openCardSettled(page, "food");
    const all = await sampleMove(page, () => icon(page, "food").click());
    if (process.env.MOVE_LOG) console.log("MOVE " + JSON.stringify(all.map((s) => ({ ...s, at: Math.round(s.at - all[0].at) }))));
    const frames = all.filter((sample) => sample.progress < 1);
    const distance = all[0].top - all[all.length - 1].top;
    // More than two: a loaded runner drops frames, and a 350ms move can be seen on as few as four. A snap (the regression) is
    // seen on one or none, and the smoothness checks below need three frames to compare.
    expect(frames.length, "the close was seen running over several frames").toBeGreaterThan(2);
    expect(distance, "the card gave its room back").toBeGreaterThan(30);
    // Text never squashes: the card slides and is cut away, it is not scaled.
    frames.forEach((sample, i) => expect(Math.abs(sample.scale - 1), `frame ${i}: the card is not scaled`).toBeLessThanOrEqual(0.005));
    // The contents fade gently: never up, and not gone before the clip has finished a good part of its way.
    frames.forEach((sample, i) => {
      if (i > 0) expect(sample.opacity, `frame ${i}: the card only fades out`).toBeLessThanOrEqual(frames[i - 1].opacity + 0.001);
      if (sample.progress < 0.4) expect(sample.opacity, `frame ${i}: still visible at ${Math.round(sample.progress * 100)}% of the move`).toBeGreaterThan(0.02);
    });
    // The clip edge and the list top are one piece: the gap between them is the same in every frame.
    const gap0 = all[0].gap;
    frames.forEach((sample, i) => expect(Math.abs(sample.gap - gap0), `frame ${i}: no gap opens between the visible edge and the list`).toBeLessThanOrEqual(distance / 200));
    // The hairline rides the same move as the list.
    const startTop = all[0].top;
    frames.forEach((sample, i) => expect(Math.abs(sample.rule - (sample.top - startTop)), `frame ${i}: the rule is on the list`).toBeLessThanOrEqual(distance / 200));
    // No acceleration spike. Time is the move's own clock (not the frame clock, so a dropped frame is not read as a jump):
    // the list's second difference stays within a small multiple of the distance per (share of the move)^2. The soft
    // deceleration peaks near 10; a front-loaded snap such as cubic-bezier(0.32, 0.72, 0, 1) reaches about 37.
    const clocked = frames.filter((sample) => sample.progress > 0);
    const speeds = [];
    for (let i = 1; i < clocked.length; i++) speeds.push({ at: (clocked[i].progress + clocked[i - 1].progress) / 2, v: (clocked[i - 1].top - clocked[i].top) / (clocked[i].progress - clocked[i - 1].progress) });
    for (let i = 1; i < speeds.length; i++) {
      const accel = Math.abs(speeds[i].v - speeds[i - 1].v) / (speeds[i].at - speeds[i - 1].at);
      expect(accel, `frame ${i + 1}: the list's speed does not spike`).toBeLessThanOrEqual(16 * distance);
    }
  });

  /**
   * Samples every frame, inside the page, while the food icon is clicked and then clicked again once the first move has
   * run `interruptAt` of its way. Per frame: the card's opacity and translateY, the list top, the frame clock and the
   * duration of the move that is running, which is what lets the checks size a step by the time it covered.
   */
  async function sampleInterrupted(page, interruptAt) {
    await page.evaluate((at) => {
      const nav = document.querySelector("#inspectorBody .filter-rail");
      const list = () => document.querySelector("#inspectorBody .nearest-list");
      const ico = () => document.querySelector('#inspectorBody .rail-ico[data-rail-key="food"]');
      const clipMove = () => nav.getAnimations().find((a) => a.effect && a.effect.getKeyframes().some((f) => f.clipPath));
      const sample = (now) => {
        const peek = nav.querySelector(".rail-peek");
        const anim = clipMove();
        const transform = peek ? getComputedStyle(peek).transform : "none";
        return {
          at: now,
          duration: anim ? anim.effect.getTiming().duration : 0,
          moving: nav.getAnimations({ subtree: true }).filter((a) => !(a.effect && a.effect.target && a.effect.target.closest(".rail-chip, .rail-ico-disc"))).length > 0, // the move's own, as MOVE_ANIMATIONS_IN_PAGE
          opacity: peek ? Number(getComputedStyle(peek).opacity) : null,
          lift: peek ? (transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42) : null,
          top: list().getBoundingClientRect().top,
        };
      };
      window.__cont = { frames: [sample(performance.now())], on: true, interrupted: false };
      ico().click();
      const tick = (now) => {
        const run = window.__cont;
        run.frames.push(sample(now));
        const anim = clipMove();
        if (!run.interrupted && anim && anim.currentTime / anim.effect.getTiming().duration >= at) {
          run.interrupted = true;
          run.frames[run.frames.length - 1].interruptedHere = true;
          ico().click();
        }
        if (run.on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, interruptAt);
    await page.waitForFunction(() => window.__cont.interrupted);
    await waitForRailMoveEnd(page);
    await waitForFrames(page, 3);
    return page.evaluate(() => { window.__cont.on = false; return window.__cont.frames; });
  }

  /** No frame jumps further than the move's own speed over the time that frame covered (an ease-out moves at up to about 4 times its average speed). */
  function expectNoFrameStep(frames, key, range, label) {
    const PEAK_SPEED = 4;
    const SLACK = 0.03;
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1][key];
      const b = frames[i][key];
      // The card appearing from, or leaving to, nothing is not a step in a move that is running.
      if (a === null || b === null || !frames[i - 1].moving || !frames[i].moving) continue;
      const duration = Math.max(frames[i].duration, frames[i - 1].duration) || 300;
      const share = (frames[i].at - frames[i - 1].at) / duration;
      expect(Math.abs(b - a), `frame ${i}: ${label} does not step (moved ${Math.abs(b - a).toFixed(2)} of a ${range.toFixed(2)} range over ${(share * 100).toFixed(0)}% of the move)`)
        .toBeLessThanOrEqual(range * (share * PEAK_SPEED + SLACK));
    }
  }

  /** The room a card claims: how far the list sits lower with it open. Leaves the card closed and settled. */
  async function cardRoom(page) {
    const top = () => page.evaluate(() => document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top);
    // A move smaller than this (about half a chip row) would not be seen.
    cardRoom.floor = 20;
    await openCardSettled(page, "food");
    const open = await top();
    await icon(page, "food").click(); // closes it again
    await waitForUiToSettle(page);
    return open - await top();
  }

  function expectInterruptionContinuous(frames, room) {
    const span = (key) => { const v = frames.map((f) => f[key]).filter((x) => x !== null); return Math.max(...v) - Math.min(...v); };
    expect(frames.some((f) => f.interruptedHere), "the move was interrupted while it ran").toBe(true);
    expect(room, "the card claims room").toBeGreaterThan(cardRoom.floor);
    expect(span("top"), "the list moved").toBeGreaterThan(cardRoom.floor);
    expectNoFrameStep(frames, "top", room, "the list");
    expectNoFrameStep(frames, "opacity", Math.max(span("opacity"), 1), "the card's opacity");
    expectNoFrameStep(frames, "lift", Math.max(span("lift"), 0.001), "the card's slide");
  }

  test("closing a card part way through its opening carries on from where it is, with no step in the card or the list", async ({ page }) => {
    const room = await cardRoom(page);
    expectInterruptionContinuous(await sampleInterrupted(page, 0.2), room);
    await expect(card(page)).toHaveCount(0);
  });

  test("reopening a card part way through its closing carries on from where it is, with no step in the card or the list", async ({ page }) => {
    const room = await cardRoom(page);
    await openCardSettled(page, "food");
    expectInterruptionContinuous(await sampleInterrupted(page, 0.3), room);
    await expect(card(page)).toBeVisible();
  });

  /**
   * The rail's bottom rule rides the list through a move: in every step its painted position is the same distance
   * above the list as at rest, and the rail's clip never hides it. The rule is the rail's border or its ::after translated
   * with the followers, so the probe reads both. It also records the indicator and the strip's bottom in the last step
   * the rail still animates against the first step at rest, which must not differ (nothing pops when the move ends).
   *
   * The document timeline is frozen (DevTools playback rate 0) before the trigger, so the app runs its real path: the
   * rail gets its real start time and a follower that arrives while that is pending takes the real handoff. Once the
   * handoff has settled every animation must be running on the rail's own start time; then the test advances the
   * timeline itself in fixed steps and samples at each, instead of at whatever frames the browser happens to paint.
   */
  // Known limitation: followRailMove's pending-start branch only differs by a one-frame quantisation offset, which a controlled clock cannot show.
  async function sampleRule(page, trigger) {
    const STEP_MS = 10;
    const client = await page.context().newCDPSession(page);
    await client.send("Animation.enable");
    await page.evaluate(() => {
      // Looked up per step: a redraw can replace the rail or the list node, and a held node would read as detached (top 0).
      const rail = () => document.querySelector("#inspectorBody .filter-rail");
      const list = () => document.querySelector("#inspectorBody .nearest-list");
      const lift = (el, pseudo) => { const t = getComputedStyle(el, pseudo).transform; return t === "none" ? 0 : new DOMMatrixReadOnly(t).m42; };
      window.__ruleSample = () => {
        const nav = rail();
        const ind = nav.querySelector(".rail-ind");
        const strip = nav.querySelector(".rail-strip");
        const box = nav.getBoundingClientRect();
        const clip = getComputedStyle(nav).clipPath;
        const inset = clip === "none" ? 0 : Number((clip.match(/-?[\d.]+(?=px)/g) || [])[2] || 0);
        const pseudo = getComputedStyle(nav, "::after");
        const hasPseudoRule = pseudo.content !== "none" && pseudo.content !== "normal";
        const rule = hasPseudoRule ? box.bottom + lift(nav, "::after") : box.bottom;
        return {
          moving: nav.getAnimations({ subtree: true }).filter((a) => !(a.effect && a.effect.target && a.effect.target.closest(".rail-chip, .rail-ico-disc"))).length > 0, // the move's own, as MOVE_ANIMATIONS_IN_PAGE
          gap: list().getBoundingClientRect().top - rule,
          hiddenBy: rule - (box.bottom - inset),
          indicator: ind ? ind.getBoundingClientRect().top : 0,
          strip: strip.getBoundingClientRect().bottom,
        };
      };
      window.__rule = [window.__ruleSample()];
    });
    try {
      await client.send("Animation.setPlaybackRate", { playbackRate: 0 });
      await trigger();
      // The rail's own animation has its real start time, then a few frames let any follower that joined it settle.
      await page.waitForFunction(() => {
        const move = document.querySelector("#inspectorBody .filter-rail").getAnimations().find((a) => a.effect && a.effect.getKeyframes().some((f) => f.clipPath));
        return move && move.startTime != null;
      });
      await waitForFrames(page, 3);
      const stuck = await page.evaluate(() => document.querySelector("#inspectorBody").getAnimations({ subtree: true })
        .filter((anim) => anim.playState !== "running" || anim.startTime == null).length);
      expect(stuck, "every animation of the move is running on a start time once the redraw has settled").toBe(0);
      await page.evaluate((step) => {
        const anims = document.querySelector("#inspectorBody").getAnimations({ subtree: true });
        if (anims.length === 0) throw new Error("no animation was running to sample");
        const base = anims.map((anim) => anim.currentTime);
        const end = Math.max(...anims.map((anim) => anim.effect.getComputedTiming().endTime));
        for (let t = 0; t < end; t += step) {
          anims.forEach((anim, i) => { anim.currentTime = base[i] + t; });
          window.__rule.push(window.__ruleSample());
        }
      }, STEP_MS);
    } finally {
      try {
        await client.send("Animation.setPlaybackRate", { playbackRate: 1 });
      } finally {
        await client.detach().catch(() => {});
      }
    }
    // The timeline's clock jumps when the playback rate is restored, so the animations are finished rather than left to run out.
    await page.evaluate(() => document.querySelector("#inspectorBody").getAnimations({ subtree: true }).forEach((anim) => anim.finish()));
    await waitForRailMoveEnd(page);
    await waitForFrames(page, 3);
    return page.evaluate(() => [...window.__rule, window.__ruleSample()]);
  }

  function expectRuleRides(samples) {
    const rest = samples[samples.length - 1];
    expect(samples.some((sample) => sample.moving), "the move was seen running").toBe(true);
    samples.forEach((sample, i) => {
      expect(Math.abs(sample.gap - rest.gap), `frame ${i}: the rule keeps its place above the list`).toBeLessThanOrEqual(0.5);
      expect(sample.hiddenBy, `frame ${i}: the rail's clip does not hide the rule`).toBeLessThanOrEqual(0.5);
    });
    const lastMoving = samples.map((sample) => sample.moving).lastIndexOf(true);
    const after = samples[lastMoving + 1];
    expect(Math.abs(after.indicator - samples[lastMoving].indicator), "the indicator does not pop when the move ends").toBeLessThanOrEqual(1);
    expect(Math.abs(after.strip - samples[lastMoving].strip), "the strip does not pop when the move ends").toBeLessThanOrEqual(1);
  }

  test("closing a card keeps the rail's bottom rule visible and moving with the list to the last frame", async ({ page }) => {
    await openCardSettled(page, "food");
    // Dispatched without scroll-into-view (see the frame-by-frame close test above).
    expectRuleRides(await sampleRule(page, () => icon(page, "food").evaluate((el) => el.click())));
  });

  test("a list refresh landing while a card closes leaves the rule on the list and the list gliding on", async ({ page }) => {
    await openCardSettled(page, "food");
    // The app redraws the list whenever late data or a fix arrives, and replaces its node. Here a new radius redraws it in the
    // first frame after the close, before the rail's own animation has a start time, so the new list joins a pending move.
    const samples = await sampleRule(page, () => page.evaluate(() => new Promise((resolve) => {
      document.querySelector('#inspectorBody .rail-ico[data-rail-key="food"]').click();
      const rail = document.querySelector("#inspectorBody .filter-rail");
      const move = () => rail.getAnimations().find((a) => a.effect && a.effect.getKeyframes().some((f) => f.clipPath));
      const tick = () => {
        if (!move()) return requestAnimationFrame(tick);
        // Redrawn in the frame that created the move, before the rail has a start time.
        window.__railWasPending = move().startTime == null;
        state.walkingDistanceMinutes += 5;
        selectOverview();
        resolve();
      };
      requestAnimationFrame(tick);
    })));
    expect(await page.evaluate(() => window.__railWasPending), "the redraw landed before the rail's move had a start time").toBe(true);
    expectRuleRides(samples);
  });

  test("a list refresh landing part way through a card's close puts the new list at the same point of the glide as the rail", async ({ page }) => {
    await openCardSettled(page, "food");
    // The clock is frozen by sampleRule, so the move can be taken to its middle before the redraw lands: the new list's
    // glide has to join at the rail's point in the run, not start again from the top.
    const samples = await sampleRule(page, () => page.evaluate(() => new Promise((resolve) => {
      document.querySelector('#inspectorBody .rail-ico[data-rail-key="food"]').click();
      const rail = document.querySelector("#inspectorBody .filter-rail");
      const move = () => rail.getAnimations().find((a) => a.effect && a.effect.getKeyframes().some((f) => f.clipPath));
      const tick = () => {
        if (!move() || move().startTime == null) return requestAnimationFrame(tick);
        document.querySelector("#inspectorBody").getAnimations({ subtree: true }).forEach((anim) => { anim.currentTime = 150; });
        state.walkingDistanceMinutes += 5;
        selectOverview();
        resolve();
      };
      requestAnimationFrame(tick);
    })));
    expectRuleRides(samples);
  });

  test("opening a card keeps the rail's bottom rule visible and moving with the list", async ({ page }) => {
    expectRuleRides(await sampleRule(page, () => icon(page, "food").click()));
  });

  test("opening a card decelerates onto its rest without overshooting it, never leaving a gap or overlapping the list at rest", async ({ page }) => {
    const tops = await sampleListTop(page, () => icon(page, "food").click());
    const rest = tops[tops.length - 1].top;
    const peak = Math.max(...tops.map((sample) => sample.top));
    expect(peak - rest, "it never passes the rest").toBeLessThanOrEqual(0.5);
    await expect(card(page)).toBeVisible();
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#inspectorBody .nearest-list")).transform), "at rest nothing is translated").toBe("none");
  });

  test("switching groups slides the chips and leaves the list where it is: every group's row is the same height", async ({ page }) => {
    await openCardSettled(page, "food");
    const rowHeight = () => page.evaluate(() => document.querySelector("#inspectorBody .rail-peek-wrap").getBoundingClientRect().height);
    const before = await rowHeight();
    // The list's place in the scrolled content, not on the screen: a tap may scroll the sheet to bring an icon into view, which
    // moves the list on screen without any layout change. Content above the list changing height is what this checks.
    const listTop = () => page.evaluate(() => {
      const scroller = document.querySelector("#inspectorBody .inspector-scroll") || document.querySelector(".inspector-scroll");
      return document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top + scroller.scrollTop - scroller.getBoundingClientRect().top;
    });
    const top = await listTop();
    for (const key of ["events", "nature", "food"]) {
      await icon(page, key).click();
      await waitForUiToSettle(page);
      await expect(card(page)).toHaveAttribute("data-rail-peek", key);
      expect(await rowHeight(), `${key}'s row is as tall as Food's`).toBeCloseTo(before, 0);
      expect(await listTop(), "the list does not move when the group changes").toBeCloseTo(top, 0);
    }
  });

  test("rapid taps settle on the last state with nothing left animating or held", async ({ page }) => {
    await icon(page, "nature").click();
    await icon(page, "food").click();
    await icon(page, "food").click();
    await icon(page, "transport").click();
    await icon(page, "transport").click();
    await icon(page, "stories").click();
    await expect(card(page)).toHaveAttribute("data-rail-peek", "stories");
    await waitForRailMoveEnd(page);
    const held = await page.evaluate(() => ({
      minHeight: document.querySelector("#inspectorBody .rail-peek-wrap").style.minHeight,
      leaving: document.querySelectorAll("#inspectorBody .rail-peek-chips.is-leaving").length,
      chipRows: document.querySelectorAll("#inspectorBody .rail-peek-chips").length,
    }));
    expect(held).toEqual({ minHeight: "", leaving: 0, chipRows: 1 });
    await icon(page, "stories").click();
    await expect(card(page)).toHaveCount(0);
    await waitForRailMoveEnd(page);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#inspectorBody .nearest-list")).transform)).toBe("none");
  });

  test("a chip tap during the card's own animation still saves and settles open", async ({ page }) => {
    await icon(page, "nature").click();
    await chip(page, "ponds_streams").click();
    await expect(chip(page, "ponds_streams")).toHaveAttribute("aria-pressed", "true");
    await waitForRailMoveEnd(page);
    await expect(card(page)).toBeVisible();
    await expect(cardCount(page)).toHaveText("3 of 3 shown");
  });

  /**
   * Opens a card (or folds the rail) in one in-page frame loop, taps a chip a few frames in and refreshes the position a
   * few frames later, sampling the list's top with each frame's own timestamp.
   */
  async function sampleDisturbedMove(page, start) {
    return page.evaluate(([kind, source]) => new Promise((resolve) => {
      const carried = () => (0, eval)(source);
      const topOfList = () => document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top;
      const samples = [{ top: topOfList(), ...carried(), at: performance.now() }];
      let frame = 0;
      const tick = (now) => {
        samples.push({ top: topOfList(), ...carried(), at: now });
        frame += 1;
        if (frame === 1) document.querySelector(kind === "card" ? '#inspectorBody .rail-ico[data-rail-key="food"]' : "#inspectorBody .rail-fold").click();
        if (frame === 4) {
          const chip = document.querySelector('#inspectorBody .rail-chip[data-rail-sub="cafes"]');
          if (chip) chip.click(); else { state.overviewFilters = ["cafes", "pubs"]; selectOverview(false); }
        }
        if (frame === 7) {
          state.userLocation = { ...state.userLocation, latitude: state.userLocation.latitude + 0.0004 };
          selectOverview(false);
        }
        if (frame < 60) requestAnimationFrame(tick); else resolve(samples);
      };
      requestAnimationFrame(tick);
    }), [start, CARRIED_IN_PAGE]);
  }

  /**
   * A list that steps sits at its final place while the rail is still moving, because the nodes a save or a refresh put
   * after the rail are not carried by the rail's move. That does not depend on how long any frame took, so the check
   * is not a timing threshold: in every frame in which the rail's clip is still running, the list must be riding the
   * same translation, and it never moves against the direction of the move.
   */
  function expectNoStep(samples, { direction }) {
    const total = samples[samples.length - 1].top - samples[0].top;
    expect(Math.abs(total), "the move made or took room").toBeGreaterThan(25);
    expect(direction * total).toBeGreaterThan(0);
    expect(samples.some((sample) => sample.moving), "the rail's move was seen running").toBe(true);
    for (let i = 1; i < samples.length; i += 1) {
      if (samples[i].moving) expect(samples[i].riding, `frame ${i}: the list is carried by the rail's move, not parked at its end (${samples[i].detail})`).toBe(true);
      expect((samples[i].top - samples[i - 1].top) * Math.sign(total), `frame ${i} never moves against the direction of the move`).toBeGreaterThanOrEqual(-0.5);
    }
  }

  test("a chip tap and a GPS refresh while a card is opening never make the list step", async ({ page }) => {
    const samples = await sampleDisturbedMove(page, "card");
    expectNoStep(samples, { direction: 1 });
    await waitForRailMoveEnd(page);
    await expect(card(page)).toHaveAttribute("data-rail-peek", "food");
  });

  test("a save and a GPS refresh while the rail is folding never make the list step", async ({ page }) => {
    await openCardSettled(page, "food");
    const samples = await sampleDisturbedMove(page, "fold");
    expectNoStep(samples, { direction: -1 });
    await waitForRailMoveEnd(page);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
  });

  const noRailAnimation = (page) => waitForRailMoveEnd(page);
  const anchoring = (page) => page.evaluate(() => getComputedStyle(document.querySelector(".inspector-scroll")).overflowAnchor);

  test("scroll anchoring is switched off only while the rail is moving, and normal at rest and after an interrupted move", async ({ page }) => {
    expect(await anchoring(page), "at rest").toBe("auto");
    await icon(page, "food").click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".inspector-scroll")).overflowAnchor === "none");
    await noRailAnimation(page);
    expect(await anchoring(page), "after a card move").toBe("auto");
    // A fold started over a card still closing, then a second fold tap replacing it: every path releases.
    await fold(page).click();
    await page.evaluate(() => document.querySelector("#inspectorBody .rail-fold").click());
    await noRailAnimation(page);
    expect(await anchoring(page), "after a replaced move").toBe("auto");
  });

  // The rail is not pinned. It scrolls away with the list, and nothing it paints (a shadow, a band) reaches up over the tab strip:
  // iOS Safari painted a sticky rail's upward shadow over the tab labels' lower part.
  test("scrolled, the rail moves up with the list and nothing covers the tab strip's full height while a card opens and closes", async ({ page }) => {
    const probe = () => page.evaluate(() => {
      const strip = document.querySelector("#inspectorBody .town-tabs");
      if (!strip) return { missing: true };
      const scroller = document.querySelector(".inspector-scroll").getBoundingClientRect();
      const box = strip.getBoundingClientRect();
      const hits = [];
      for (const tab of strip.querySelectorAll(".town-tab")) {
        const t = tab.getBoundingClientRect();
        for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
          const y = t.top + t.height * f;
          if (y < scroller.top + 2 || y > scroller.bottom - 2) continue;
          const hit = document.elementFromPoint(t.left + t.width / 2, y);
          hits.push({ f, ok: Boolean(hit && hit.closest(".town-tab") === tab), hit: hit ? hit.className : null });
        }
      }
      return { height: box.height, hits, railTop: document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect().top - scroller.top };
    });
    await waitForSheetGeometry(page);
    await listAtTop(page);
    const rest = await probe();
    expect(rest.missing, "the tab strip exists on this screen").toBeUndefined();
    // WebKit coverage rests on the computed box-shadow check below: its hit test cannot see a painted shadow.
    expect(rest.height, "the tab strip is whole").toBe(44);
    // WebKit paints a box-shadow reaching up from the rail over the strip's lower part (Chromium stacks the strip above it, so the
    // hit test alone cannot see it): the rail casts nothing and covers nothing outside its own box.
    expect(await rail(page).evaluate((el) => getComputedStyle(el).boxShadow), "the rail casts no shadow over the tab strip").toBe("none");
    for (const scrolled of [0, 10, 24, 40]) {
      await page.evaluate((y) => { document.querySelector(".inspector-scroll").scrollTop = y; }, scrolled);
      await waitForUiToSettle(page);
      const now = await probe();
      expect(now.height).toBe(44);
      expect(now.hits.length, "part of the strip is in view").toBeGreaterThan(0);
      expect(now.hits.filter((h) => !h.ok), `scrolled ${scrolled}px: only the tab is on top across the strip's height`).toEqual([]);
      expect(now.railTop, `scrolled ${scrolled}px: the rail has moved up with the content`).toBeCloseTo(rest.railTop - scrolled, 0);
    }
    await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 10; });
    await waitForUiToSettle(page);
    await icon(page, "food").click();
    await waitForUiToSettle(page);
    expect((await probe()).hits.filter((h) => !h.ok), "with a card open").toEqual([]);
  });

  test("a group tapped while the rail is folding settles on one coherent state with nothing left animating", async ({ page }) => {
    await openCardSettled(page, "food");
    await fold(page).click();
    // The folding strip's icons are inert copies; a tap that still reaches the real icon mid-fold must not strand the rail.
    await page.evaluate(() => document.querySelector('#inspectorBody .rail-ico[data-rail-key="nature"]').click());
    await noRailAnimation(page);
    await waitForUiToSettle(page);
    const state = await page.evaluate(() => {
      const nav = document.querySelector("#inspectorBody .filter-rail");
      const peek = nav.querySelector(".rail-peek");
      const foldBtn = nav.querySelector(".rail-fold");
      return {
        collapsed: nav.classList.contains("is-collapsed"),
        cardOpen: !peek.hidden && Boolean(peek.dataset.railPeek),
        expanded: foldBtn.getAttribute("aria-expanded"),
        label: foldBtn.getAttribute("aria-label"),
        anchoring: getComputedStyle(document.querySelector(".inspector-scroll")).overflowAnchor,
      };
    });
    expect(state.expanded).toBe(state.collapsed ? "false" : "true");
    expect(state.label).toMatch(state.collapsed ? /unfold|show|expand/i : /fold|hide|collapse/i);
    if (state.collapsed) expect(state.cardOpen, "a folded rail has no card").toBe(false);
    expect(state.anchoring).toBe("auto");
    await expect(fold(page)).toHaveAttribute("aria-expanded", state.expanded);
  });

  test("tapping an icon while a wrapped strip is still unfolding carries the unfold on: the list does not snap", async ({ page }) => {
    // 300px is narrower than one row of icons, so unfolding adds a row below the bar: an unfold with extent to carry.
    await page.setViewportSize({ width: 300, height: 700 });
    await waitForUiToSettle(page); // the resize's own redraw must land before the tap, or it can swallow it
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await waitForUiToSettle(page);
    await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 0; });
    const step = await page.evaluate(() => new Promise((resolve) => {
      const top = () => document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top;
      document.querySelector("#inspectorBody .rail-fold").click();
      let frames = 0;
      const tick = () => {
        frames += 1;
        if (frames < 3) { requestAnimationFrame(tick); return; }
        // Same task, no frame in between: where the list is just before the tap and just after it.
        const before = top();
        const unfolding = document.querySelector("#inspectorBody .filter-rail").getAnimations().length > 0;
        document.querySelector('#inspectorBody .rail-ico[data-rail-key="food"]').click();
        resolve({ delta: top() - before, unfolding });
      };
      requestAnimationFrame(tick);
    }));
    expect(step.unfolding, "the unfold was still running at the tap").toBe(true);
    expect(Math.abs(step.delta), "the list stays where the reader saw it at the moment of the tap").toBeLessThan(4);
  });

  /** Where the list is at the instant of an action, before and after it in one task (no frame between): a move starts from where the reader sees it. */
  async function listJumpAtTap(page, act) {
    return page.evaluate((source) => {
      const scroller = document.querySelector(".inspector-scroll");
      const top = () => document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top;
      const before = top();
      const scrolled = scroller.scrollTop;
      (0, eval)(source)();
      return { delta: top() - before, scrolled, scrolledAfter: scroller.scrollTop };
    }, `(() => () => { ${act} })()`);
  }

  // A card open keeps the list's scroll under the close threshold (scrolling on purpose past it closes the card), so
  // closing and folding are judged from a small scroll; opening from a well-scrolled sheet is the large one.
  for (const [label, prepare, act, direction, scrollBy] of [
    ["opening a card", async () => {}, 'document.querySelector(\'#inspectorBody .rail-ico[data-rail-key="food"]\').click();', 1, 150],
    ["closing a card", async (page) => { await icon(page, "food").click(); await waitForUiToSettle(page); }, 'document.querySelector(\'#inspectorBody .rail-ico[data-rail-key="food"]\').click();', -1, 30],
    ["folding the rail with a card open", async (page) => { await icon(page, "food").click(); await waitForUiToSettle(page); }, 'document.querySelector("#inspectorBody .rail-fold").click();', -1, 30],
  ]) {
    test(`${label} from a scrolled sheet starts the list where it was: scroll anchoring does not double the offset`, async ({ page }) => {
      await prepare(page);
      await page.evaluate((by) => { document.querySelector(".inspector-scroll").scrollTop = by; }, scrollBy);
      await waitForUiToSettle(page);
      const scrolled = await page.evaluate(() => document.querySelector(".inspector-scroll").scrollTop);
      expect(scrolled, "the sheet really is scrolled").toBeGreaterThan(scrollBy - 5);
      if (direction < 0) await expect(card(page)).toBeVisible();
      const jump = await listJumpAtTap(page, act);
      expect(Math.abs(jump.delta), `the list does not jump at the tap (scrollTop ${jump.scrolled} -> ${jump.scrolledAfter})`).toBeLessThan(4);
      await waitForRailMoveEnd(page);
    });
  }

  /**
   * A real click (not an in-page click()) from a sheet scrolled by `scrollBy`, sampled every frame until every animation
   * under the rail, the decorative chip and disc entrances included, has ended and the list has held still for eight
   * frames. The browser keeps the scroll anchor it picked before the move through the opt-out, and scrolls the list back
   * by the card's height a frame after the opt-out lifts, so the list must end where the move left it.
   */
  async function realClickFromScrolledSheet(page, { prepare = async () => {}, scrollBy, act }) {
    await prepare(page);
    await page.evaluate((by) => { document.querySelector(".inspector-scroll").scrollTop = by; }, scrollBy);
    await waitForUiToSettle(page);
    const scrolled = await page.evaluate(() => document.querySelector(".inspector-scroll").scrollTop);
    expect(scrolled, "the sheet really is scrolled").toBeGreaterThan(scrollBy - 5);
    await page.evaluate(() => {
      const scroller = document.querySelector(".inspector-scroll");
      const rail = () => document.querySelector("#inspectorBody .filter-rail");
      const top = () => document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top;
      const out = [{ top: top(), scrollTop: scroller.scrollTop, running: 0 }];
      let seen = false;
      let quiet = 0;
      window.__frames = out;
      window.__framesDone = false;
      const tick = () => {
        // Every animation counts here, the decorative entrances included: the list must hold until they are over too.
        const running = rail().getAnimations({ subtree: true }).length;
        const last = out[out.length - 1];
        out.push({ top: top(), scrollTop: scroller.scrollTop, running });
        seen = seen || running > 0;
        quiet = seen && running === 0 && Math.abs(out[out.length - 1].top - last.top) < 0.01 ? quiet + 1 : 0;
        if (quiet >= 8 || out.length > 400) window.__framesDone = true;
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const foldedBefore = await page.evaluate(() => state.railFoldedByScroll);
    const railHeight = () => page.evaluate(() => document.querySelector("#inspectorBody .filter-rail").offsetHeight);
    const railBefore = await railHeight();
    await act(page);
    await page.waitForFunction(() => window.__framesDone);
    const frames = await page.evaluate(() => window.__frames);
    const foldedAfter = await page.evaluate(() => state.railFoldedByScroll);
    // The layout's own answer to which way the list had to go: the rail's height before and after, whatever the frames did.
    const layoutDelta = (await railHeight()) - railBefore;
    return { frames, scrolled, foldedBefore, foldedAfter, layoutDelta };
  }

  /** No frame moves the list against the direction the move went (`direction` 1 down, -1 up), and the sheet's scroll offset is untouched. */
  function expectNoJumpBack({ frames, scrolled }, direction) {
    let against = 0;
    for (let i = 1; i < frames.length; i++) against = Math.max(against, direction * (frames[i - 1].top - frames[i].top));
    expect(against, "no frame moves the list back against the move").toBeLessThan(1);
    expect(frames[frames.length - 1].scrollTop, "the sheet's scroll offset is not nudged by the move").toBe(scrolled);
  }

  test("opening a card from a scrolled sheet leaves the list where the card made room for it, with no jump back once every animation has ended", async ({ page }) => {
    const run = await realClickFromScrolledSheet(page, { scrollBy: 90, act: (p) => icon(p, "food").click() });
    const cardHeight = await card(page).evaluate((el) => el.getBoundingClientRect().height);
    const { frames } = run;
    expect(frames.some((frame) => frame.running > 0), "the open ran").toBe(true);
    expect(frames[frames.length - 1].top - frames[0].top, "the card made room: the list rests its height lower").toBeCloseTo(cardHeight, 1);
    expectNoJumpBack(run, 1);
    expect(run.foldedAfter, "an open does not change whether the rail was folded by scrolling").toBe(run.foldedBefore);
  });

  test("closing a card by a real click from a scrolled sheet leaves the list where the close put it", async ({ page }) => {
    const run = await realClickFromScrolledSheet(page, {
      prepare: async (p) => { await icon(p, "food").click(); await waitForUiToSettle(p); },
      scrollBy: 30,
      act: (p) => icon(p, "food").click(),
    });
    expect(run.frames[run.frames.length - 1].top - run.frames[0].top, "the list moved up by the card").toBeLessThan(-20);
    expectNoJumpBack(run, -1);
  });

  test("switching group by a real click from a scrolled sheet leaves the list where the switch put it", async ({ page }) => {
    const run = await realClickFromScrolledSheet(page, {
      prepare: async (p) => { await icon(p, "food").click(); await waitForUiToSettle(p); },
      scrollBy: 30,
      act: (p) => icon(p, "nature").click(),
    });
    await expect(card(page)).toHaveAttribute("data-rail-peek", "nature");
    // Both groups' cards are the same height, so the layout says the list does not move at all: no frame goes either way.
    expect(run.layoutDelta, "the two cards are the same height").toBe(0);
    expect(run.frames[run.frames.length - 1].top - run.frames[0].top, "the list rests where it was").toBeCloseTo(0, 0);
    expectNoJumpBack(run, 1);
    expectNoJumpBack(run, -1);
  });

  test("folding the rail with a card open by a real click from a scrolled sheet leaves the list where the fold put it", async ({ page }) => {
    const run = await realClickFromScrolledSheet(page, {
      prepare: async (p) => { await icon(p, "food").click(); await waitForUiToSettle(p); },
      scrollBy: 30,
      act: (p) => fold(p).click(),
    });
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    expect(run.frames[run.frames.length - 1].top - run.frames[0].top, "the list moved up").toBeLessThan(-20);
    expectNoJumpBack(run, -1);
  });

  test("unfolding the rail by a real click from a scrolled sheet leaves the list where the unfold put it", async ({ page }) => {
    const run = await realClickFromScrolledSheet(page, {
      prepare: async (p) => { await fold(p).click(); await expect(fold(p)).toHaveAttribute("aria-expanded", "false"); await waitForUiToSettle(p); },
      scrollBy: 30,
      act: (p) => fold(p).click(),
    });
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    expect(Math.abs(run.layoutDelta), "the layout changed height, so the direction is known").toBeGreaterThan(3);
    expect(run.frames[run.frames.length - 1].top - run.frames[0].top, "the list rests where the layout put it").toBeCloseTo(run.layoutDelta, 0);
    expectNoJumpBack(run, run.layoutDelta > 0 ? 1 : -1);
  });

  test("an open interrupted by a second real tap from a scrolled sheet ends where it started, with no jump", async ({ page }) => {
    const run = await realClickFromScrolledSheet(page, {
      scrollBy: 90,
      act: async (p) => { await icon(p, "food").click(); await icon(p, "food").click(); },
    });
    await expect(card(page)).toHaveCount(0);
    const { frames } = run;
    expect(Math.abs(frames[frames.length - 1].top - frames[0].top), "the list is back where it started").toBeLessThan(1.5);
    expect(frames[frames.length - 1].scrollTop, "the sheet's scroll offset is not nudged").toBe(run.scrolled);
  });

  // The move's last frame hands the layout back (the translate is cancelled and anchoring is re-enabled): in a
  // scrolled sheet that must not nudge the list or the scroll offset by a step.
  for (const [label, prepare, act, scrollBy] of [
    ["closing the card", async (page) => { await icon(page, "food").click(); await waitForUiToSettle(page); }, 'document.querySelector(\'#inspectorBody .rail-ico[data-rail-key="food"]\').click();', 30],
    ["folding the rail with a card open", async (page) => { await icon(page, "food").click(); await waitForUiToSettle(page); }, 'document.querySelector("#inspectorBody .rail-fold").click();', 30],
  ]) {
    test(`${label} from a scrolled sheet ends without a last-frame step in the list or the scroll offset`, async ({ page }) => {
      await prepare(page);
      await page.evaluate((by) => { document.querySelector(".inspector-scroll").scrollTop = by; }, scrollBy);
      await waitForUiToSettle(page);
      const samples = await page.evaluate((source) => new Promise((resolve) => {
        const scroller = document.querySelector(".inspector-scroll");
        const rail = () => document.querySelector("#inspectorBody .filter-rail");
        const out = [];
        let after = 0;
        const tick = () => {
          const running = rail().getAnimations({ subtree: true }).filter((a) => !(a.effect && a.effect.target && a.effect.target.closest(".rail-chip, .rail-ico-disc"))).length; // the move's own, as MOVE_ANIMATIONS_IN_PAGE
          out.push({ top: document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top, scrollTop: scroller.scrollTop, running });
          if (out.length > 1 && running === 0) after += 1;
          if (after >= 3 || out.length > 200) resolve(out);
          else requestAnimationFrame(tick);
        };
        (0, eval)(source)();
        requestAnimationFrame(tick);
      }), `(() => () => { ${act} })()`);
      const end = samples.findIndex((sample, i) => i > 0 && sample.running === 0);
      expect(end, "the move ran and ended").toBeGreaterThan(2);
      for (const key of ["top", "scrollTop"]) {
        const steps = samples.slice(1).map((sample, i) => Math.abs(sample[key] - samples[i][key]));
        const final = steps.slice(end - 1);
        expect(Math.max(...final), `${key} does not step at the end (${JSON.stringify(samples.slice(end - 3, end + 2).map((q) => [q.top, q.scrollTop, q.running]))})`).toBeLessThan(1.5);
      }
    });
  }

  test("a resize during the card's move leaves the open-icon indicator centred on its icon after it settles", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await waitForUiToSettle(page);
    await icon(page, "transport").click();
    await page.setViewportSize({ width: 340, height: 800 });
    await waitForRailMoveEnd(page);
    await waitForUiToSettle(page);
    const gap = await page.evaluate(() => {
      const open = document.querySelector("#inspectorBody .rail-ico.is-open").getBoundingClientRect();
      const ind = document.querySelector("#inspectorBody .rail-ind").getBoundingClientRect();
      return Math.abs(open.left + open.width / 2 - (ind.left + ind.width / 2));
    });
    expect(gap, "the indicator follows the icon the resize moved").toBeLessThan(1);
  });

  /**
   * Taps `first`'s icon in one in-page frame loop, then `second`'s `gap` frames later (the first card is still opening),
   * sampling the indicator's centre and whether it is running a slide on every frame.
   */
  async function sampleIndicator(page, first, second, gap) {
    return page.evaluate(([a, b, frames]) => new Promise((resolve) => {
      const ind = () => document.querySelector("#inspectorBody .rail-ind");
      const sample = () => {
        const r = ind().getBoundingClientRect();
        return { x: r.left + r.width / 2, sliding: ind().getAnimations().some((anim) => anim.playState === "running") };
      };
      const centre = (key) => { const r = document.querySelector(`#inspectorBody .rail-ico[data-rail-key="${key}"]`).getBoundingClientRect(); return r.left + r.width / 2; };
      const samples = [];
      let frame = 0;
      let tappedAt = -1;
      const tick = () => {
        samples.push(sample());
        frame += 1;
        if (frame === 1) document.querySelector(`#inspectorBody .rail-ico[data-rail-key="${a}"]`).click();
        if (frame === 1 + frames) { tappedAt = samples.length; document.querySelector(`#inspectorBody .rail-ico[data-rail-key="${b}"]`).click(); }
        if (frame < 70) requestAnimationFrame(tick);
        else resolve({ samples, tappedAt, from: centre(a), to: centre(b) });
      };
      requestAnimationFrame(tick);
    }), [first, second, gap]);
  }

  test("the open-icon indicator slides to the newly opened icon", async ({ page }) => {
    // Nature opens and settles (40 frames), then Transport is tapped: judge the slide to Transport only.
    const seen = await sampleIndicator(page, "nature", "transport", 40);
    const after = seen.samples.slice(seen.tappedAt);
    expect(after.some((sample) => sample.sliding), "the indicator was seen sliding").toBe(true);
    expect(after[after.length - 1].x).toBeCloseTo(seen.to, 0);
  });

  test("an icon tapped a few frames after another, mid-move, makes the indicator glide on from where it was seen, never step", async ({ page }) => {
    const seen = await sampleIndicator(page, "nature", "transport", 3);
    const after = seen.samples.slice(seen.tappedAt);
    // The frame after the second tap already shows the slide running, and the indicator is not yet at its end.
    expect(after[0].sliding, "the slide is running in the first frame after the tap").toBe(true);
    expect(after[0].x, "the indicator has not jumped to the new icon").toBeLessThan(seen.to - 4);
    expect(after[0].x).toBeGreaterThanOrEqual(seen.from - 1);
    // It only ever moves towards the new icon and ends centred on it.
    after.forEach((sample, i) => {
      if (i > 0) expect(sample.x - after[i - 1].x, `frame ${i} never moves back ${JSON.stringify(after.slice(0, 8).map((q) => Math.round(q.x * 10) / 10))}`).toBeGreaterThanOrEqual(-0.5);
      expect(sample.x - seen.to, `frame ${i} does not overshoot`).toBeLessThanOrEqual(0.5);
    });
    expect(after[after.length - 1].x).toBeCloseTo(seen.to, 0);
  });
});

// The whole strip folds to a slim bar and unfolds again; the choice is remembered on the device. The chevron that
// does it ends the strip row, and the folded bar is that same single row. Map setup is in Settings.
const FOLD_KEY = "forest-finds-rail-collapsed-v2";
const fold = (page) => page.locator("#inspectorBody .rail-fold");
const summary = (page) => page.locator("#inspectorBody .rail-summary");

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

  test("changing panel folds the rail and closes its card, so Nearby comes back with the most room", async ({ page }) => {
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await openCardSettled(page, "food");
    // A place panel, then Back.
    await page.locator("#inspectorBody .nearest-item").first().evaluate((el) => el.click());
    await expect(page.locator("#inspectorBack")).toBeEnabled();
    await page.locator("#inspectorBack").click();
    await expect(page.locator("#inspectorBody .nearest-list")).toBeVisible();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(card(page)).toHaveCount(0);
    // Unfold again, then Settings and back through the Nearby tab.
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText(/Settings/);
    await page.locator("#nearbyToggle").click();
    await expect(page.locator("#inspectorBody .nearest-list")).toBeVisible();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    // The device's remembered choice is untouched: the next launch opens the rail as the reader last left it.
    expect(await page.evaluate((key) => localStorage.getItem(key), FOLD_KEY)).toBe("0");
  });

  test("the folded summary shows group names only (no digits, no slash) with one hidden icon per chosen group", async ({ page }) => {
    await seedFilters(page, ["trees", "cafes", "bus", "events"]);
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(summary(page)).toHaveText("Nature, Food +2");
    await expect(summary(page).locator("img.app-icon"), "one icon per chosen group, before the names").toHaveCount(4);
    await expect(summary(page).locator(".rail-summary-icons")).toHaveAttribute("aria-hidden", "true");
    await expect(summary(page).locator("img.app-icon").first()).toHaveAttribute("alt", "");
    const names = (await fold(page).locator(".rail-summary").innerText()).replace(/ \+\d+$/, "");
    expect(names, "names only: no counts or fractions").not.toMatch(/[0-9/]/);
  });

  test("folding the rail leaves a summary bar in the same single row, and a tap anywhere on the bar unfolds it", async ({ page }) => {
    await seedFilters(page, ["trees", "cafes", "bus", "events"]);
    await setup(page, "/nearby");
    await expect(fold(page)).toHaveAccessibleName("Hide categories");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    // setup() closes the first-visit card, which leaves the sheet height alone:
    // measure where the strip's row is once things have settled.
    await waitForSheetGeometry(page);
    await listAtTop(page);
    const open = await railHeight(page);
    // Measured from the scroller's top, so a sheet that resizes round its content does not count as the bar moving.
    const rowInList = () => fold(page).evaluate((el) => el.getBoundingClientRect().top - document.querySelector(".inspector-scroll").getBoundingClientRect().top);
    const openRow = await rowInList();
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(icon(page, "nature")).toBeHidden();
    await expect(summary(page)).toHaveText("Nature, Food +2");
    // The name starts with a verb, contains the visible text (WCAG 2.5.3) and its description spells out the fractions.
    await expect(fold(page)).toHaveAccessibleName("Show categories: Nature, Food +2");
    await expect(fold(page)).toHaveAccessibleDescription("Nature: 1 of 3 categories shown, Food: 1 of 4 categories shown, 2 more groups");
    await waitForUiToSettle(page);
    expect(await railHeight(page), "the folded bar is clearly slimmer than the expanded strip").toBeLessThanOrEqual(open - 12);
    const box = await fold(page).boundingBox();
    expect(await rowInList(), "the bar sits where the strip's row began").toBeCloseTo(openRow, 0);
    expect(box.height).toBeGreaterThanOrEqual(32);
    expect(box.width, "the whole bar is the target").toBeGreaterThan(250);
    // Far from the chevron, on the summary's left edge.
    await page.mouse.click(box.x + 14, box.y + box.height / 2);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await expect(icon(page, "nature")).toBeVisible();
    await expect(fold(page)).toHaveAccessibleName("Hide categories");
    // Unfolding opens the first group with something chosen (Nature here), so its chip row is part of the rail now.
    await expect(icon(page, "nature")).toHaveAttribute("aria-expanded", "true");
    await expect(card(page)).toBeVisible();
    await waitForUiToSettle(page);
    expect(await railHeight(page), "the strip's row plus the open group's chip row").toBeGreaterThan(open);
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
    await expect(page.locator("#railFold")).toHaveCount(1);
    await expect(icon(page, "nature")).toBeVisible();
  });

  test("the folded bar says what is selected: groups, a count of the rest, or Everything", async ({ page }) => {
    await seedFilters(page, ["cafes"]);
    await seedFolded(page);
    await setup(page, "/nearby");
    await expect(summary(page)).toHaveText("Food");
    await fold(page).click();
    await icon(page, "nature").click();
    await chip(page, "trees").click();
    await fold(page).click();
    await expect(summary(page)).toHaveText("Nature, Food");
    await expect(fold(page)).toHaveAccessibleName("Show categories: Nature, Food");
    await expect(fold(page)).toHaveAccessibleDescription("Nature: 1 of 3 categories shown, Food: 1 of 4 categories shown");
    await fold(page).click();
    await page.evaluate(() => saveFilterSet(Array.from(ALL_OVERVIEW_FILTER_KEYS), { railTap: true }));
    await fold(page).click();
    await expect(summary(page)).toHaveText("Everything");
    await expect(summary(page).locator(".app-icon"), "Everything shows no icons").toHaveCount(0);
    await expect(fold(page)).toHaveAccessibleName("Show categories: Everything");
  });

  test("a long folded summary stays on one line at a 340px sheet so the skeleton's bar is the same height, and wraps rather than clips at 200% text", async ({ page }) => {
    await seedFilters(page, ["bus", "plaques", "churches", "legends", "events"]);
    await seedFolded(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await setup(page, "/nearby");
    await expect(summary(page)).toHaveText("Transport, History +3");
    await waitForUiToSettle(page);
    const lines = () => page.evaluate(() => {
      const text = document.querySelector("#inspectorBody .rail-summary-text");
      const line = parseFloat(getComputedStyle(text).lineHeight);
      return { lines: Math.round(text.getBoundingClientRect().height / line), clipped: text.scrollWidth > text.clientWidth + 0.5, sheet: Math.round(document.getElementById("inspector").getBoundingClientRect().width) };
    });
    const normal = await lines();
    expect(normal.sheet).toBeLessThanOrEqual(340);
    expect(normal.lines, "one line at the default text size").toBe(1);
    expect(normal.clipped, "this summary fits the sheet whole").toBe(false);
    const skeleton = await page.evaluate(() => {
      const body = document.getElementById("inspectorBody");
      const real = body.innerHTML;
      const realRail = document.querySelector(".filter-rail").getBoundingClientRect().height;
      body.innerHTML = nearbySkeletonHtml();
      const skel = document.querySelector(".nearby-skel-rail").getBoundingClientRect().height;
      body.innerHTML = real;
      return { realRail, skel };
    });
    expect(skeleton.skel, "the swap from skeleton to rail does not move the list").toBeCloseTo(skeleton.realRail, 0);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await waitForUiToSettle(page);
    const big = await lines();
    expect(big.lines, "wraps at 200% text").toBeGreaterThan(1);
    expect(big.clipped, "nothing is cut off at 200% text").toBe(false);
  });

  test("the folded chevron sits at the same x as the skeleton's", async ({ page }) => {
    await seedFolded(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    const xs = await page.evaluate(() => {
      const mid = (el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };
      const real = mid(document.querySelector("#inspectorBody .rail-chevron"));
      const body = document.getElementById("inspectorBody");
      const html = body.innerHTML;
      body.innerHTML = nearbySkeletonHtml();
      const skel = mid(document.querySelector(".nearby-skel-chevron"));
      body.innerHTML = html;
      return { real, skel };
    });
    expect(xs.skel).toBeCloseTo(xs.real, 0);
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
    await firstVisit(page);
    await setup(page, "/nearby");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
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
    // Unfolding opens a group's chip row; the skeleton is the strip's one row, so close the row to compare.
    await icon(page, "nature").click();
    await expect(card(page)).toHaveCount(0);
    await waitForUiToSettle(page);
    expect(await skeletonHeight()).toBe(await railHeight(page));
  });

  /** The first-visit default: the specs' helper otherwise starts every device with the rail unfolded. */
  async function firstVisit(page) {
    await page.addInitScript(() => { window.__ffFirstVisitRail = true; });
  }

  test("a first visit shows the folded bar, not the icon row", async ({ page }) => {
    await firstVisit(page);
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(summary(page)).toBeVisible();
    await expect(icon(page, "nature")).toBeHidden();
  });

  test("a device that stored the old unfolded default still starts folded", async ({ page }) => {
    await firstVisit(page);
    await page.addInitScript(() => localStorage.setItem("forest-finds-rail-collapsed-v1", "0"));
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(icon(page, "nature")).toBeHidden();
  });

  test("unfolding the rail is remembered across a reload", async ({ page }) => {
    await firstVisit(page);
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await expect(icon(page, "nature")).toBeVisible();
    await page.reload();
    await waitForUiToSettle(page);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await expect(icon(page, "nature")).toBeVisible();
  });

  test("the History group is drawn with the blue plaque icon, in the rail and in its card", async ({ page }) => {
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    const plaque = await page.evaluate(() => appIconHtml("blue-plaques").match(/src="([^"]+)"/)[1]);
    await expect(icon(page, "history").locator("img.app-icon")).toHaveAttribute("src", plaque);
    await openCardSettled(page, "history");
    await expect(page.locator("#inspectorBody .rail-peek-title img.app-icon")).toHaveAttribute("src", plaque);
  });

  test("group icons fill about 70% of their disc and a card's chip icons are 22px", async ({ page }) => {
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    const glyph = await page.evaluate(() => {
      const disc = document.querySelector('#inspectorBody .rail-ico[data-rail-key="nature"] .rail-ico-disc');
      const img = disc.querySelector("img.app-icon");
      return img.getBoundingClientRect().width / disc.getBoundingClientRect().width;
    });
    expect(glyph).toBeGreaterThan(0.68);
    expect(glyph).toBeLessThan(0.72);
    await openCardSettled(page, "history");
    const chipIcon = await page.evaluate(() => Math.round(document.querySelector("#inspectorBody .rail-chip img.app-icon").getBoundingClientRect().width));
    expect(chipIcon).toBe(22);
    const first = await page.locator("#inspectorBody .rail-chip").first().boundingBox();
    expect(first.height, "the chip keeps its tap height").toBeGreaterThanOrEqual(36);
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
    await icon(page, "food").click();
    await expect(card(page)).toHaveCount(0);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await page.locator("#nearbyToggle").click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(icon(page, "nature")).toBeHidden();
  });

  test("folding while a card is open closes the card with it, and unfolding brings the strip back with a group's chip row open", async ({ page }) => {
    await setup(page, "/nearby");
    await icon(page, "food").click();
    await expect(card(page)).toBeVisible();
    await fold(page).click();
    await expect(card(page)).toHaveCount(0);
    await expect(fold(page)).toBeFocused();
    await fold(page).click();
    await expect(icon(page, "food")).toHaveAttribute("aria-expanded", "false");
    // Unfolding opens a group's chip row with the strip: the first group when nothing is chosen.
    await expect(icon(page, "nature")).toHaveAttribute("aria-expanded", "true");
    await expect(card(page)).toBeVisible();
  });

  test("a filter save from Map setup and a GPS refresh keep the rail folded and the fold button focused", async ({ page, context }) => {
    await seedFolded(page);
    await setup(page, "/nearby");
    await fold(page).focus();
    await page.evaluate(() => { window.__fold = document.querySelector("#inspectorBody .rail-fold"); });
    const previous = await page.locator("#inspectorBody .nearest-list").innerHTML();
    await expect.poll(() => walkOn(page, context)).not.toBe(previous);
    await waitForUiToSettle(page);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(fold(page)).toBeFocused();
    expect(await page.evaluate(() => window.__fold === document.querySelector("#inspectorBody .rail-fold"))).toBe(true);
    // A save while folded updates the bar's summary without unfolding it.
    await page.evaluate(() => { saveFilterSet(["pubs"], { railTap: true }); });
    await expect(summary(page)).toHaveText("Food");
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
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#inspectorBody .nearest-list")).transform)).toBe("none");
  });
});

test.describe("Map setup from the Nearby rail", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
  });

  test("the rail offers no Map setup link, Everything link or caption, and the Settings row is the way to the whole setup", async ({ page }) => {
    await expect(rail(page).getByRole("button", { name: /Map setup/ })).toHaveCount(0);
    await expect(rail(page).getByText("Everything", { exact: true })).toHaveCount(0);
    await expect(rail(page).getByText("Tap a group")).toHaveCount(0);
    await page.locator("#settingsToggle").click();
    await page.getByRole("button", { name: "Map setup" }).click();
    await expect(page.getByRole("dialog", { name: "Set up Epping Forest Finds" })).toBeVisible();
  });

  test("at a 320px viewport with 200% text the strip wraps without clipping or overlap, the chevron stays last and the list stays reachable", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await waitForUiToSettle(page);
    const layout = await page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      const items = Array.from(document.querySelectorAll("#inspectorBody .rail-strip .rail-ico, #inspectorBody .rail-strip .rail-fold"), box);
      return { width: window.innerWidth, items, list: document.querySelector("#inspectorBody .nearest-list") !== null };
    });
    const overlaps = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
    expect(layout.items).toHaveLength(8);
    layout.items.forEach((item, index) => {
      expect(item.left, `item ${index} inside the viewport`).toBeGreaterThanOrEqual(0);
      expect(item.right, `item ${index} inside the viewport`).toBeLessThanOrEqual(layout.width + 0.5);
      for (let other = index + 1; other < layout.items.length; other += 1) expect(overlaps(item, layout.items[other]), `${index} and ${other}`).toBe(false);
    });
    const fold = layout.items[7];
    for (const item of layout.items.slice(0, 7)) expect(item.top < fold.top - 1 || item.left < fold.left, "the chevron comes after every icon").toBe(true);
    expect(layout.list).toBe(true);
  });

  test("the first-visit invite never unfolds a rail the reader folded", async ({ page }) => {
    await seedFolded(page);
    await setup(page, "/nearby");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await waitForUiToSettle(page);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    expect(await page.evaluate((key) => localStorage.getItem(key), FOLD_KEY)).toBe("1");
  });

  test("snapshot: Nearby category rail, folded", async ({ page }) => {
    await seedFilters(page, ["trees", "cafes", "bus", "events"]);
    await seedFolded(page);
    await setup(page, "/nearby");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await expect(summary(page)).toHaveText("Nature, Food +2");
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

// Motion enabled: folding with a card open glides the list up as one piece.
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

  test("folding with a card open glides the list up in one continuous move, and unfolding gives the strip and a chip row back without the list rising", async ({ page }) => {
    await openCardSettled(page, "food");
    const up = await sampleListTop(page, () => fold(page).click());
    const startUp = up[0];
    const endUp = up[up.length - 1];
    expect(startUp - endUp, "the card's room was given back").toBeGreaterThan(25);
    expect(up.filter((top) => top < startUp - 2 && top > endUp + 2).length, "frames in between").toBeGreaterThanOrEqual(3);
    expect(Math.max(...up.slice(1).map((top, index) => Math.abs(top - up[index]))), "no frame jumps by most of the move").toBeLessThan((startUp - endUp) * 0.6);
    for (const top of up) expect(top).toBeLessThanOrEqual(startUp + 0.5);

    // Unfolding gives back the strip and opens a group's chip row: the list moves down by about that much and never
    // rises above where it started.
    const down = await sampleListTop(page, () => fold(page).click());
    for (const top of down) expect(top).toBeGreaterThanOrEqual(down[0] - 0.5);
    expect(down[down.length - 1] - down[0], "the strip is taller than the folded bar").toBeGreaterThanOrEqual(12);
    await expect(fold(page)).toBeFocused();
  });

  test("folding with a card open is one move that ends folded with nothing left animating or held", async ({ page }) => {
    await openCardSettled(page, "food");
    await fold(page).click();
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    await expect(card(page)).toHaveCount(0);
    expect(await page.evaluate(() => {
      const nav = document.querySelector("#inspectorBody .filter-rail");
      return { display: nav.querySelector(".rail-peek-wrap").style.display, minHeight: nav.style.minHeight, ghosts: nav.querySelectorAll(".rail-ghost").length, list: getComputedStyle(document.querySelector("#inspectorBody .nearest-list")).transform };
    })).toEqual({ display: "", minHeight: "", ghosts: 0, list: "none" });
  });

  test("tapping the fold button twice quickly settles on the last state", async ({ page }) => {
    await fold(page).click();
    await fold(page).click();
    await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await expect(icon(page, "nature")).toBeVisible();
  });
});

test.describe("Nearby rail selected and unselected states", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
  });

  test("a chip reads icon, then label, then a tick circle that is hollow off and filled on, at the same width", async ({ page }) => {
    await seedFilters(page, ["trees"]);
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    await icon(page, "nature").click();
    await waitForUiToSettle(page);
    const order = (locator) => locator.evaluate((el) => {
      const ico = el.querySelector(".app-icon").getBoundingClientRect();
      const label = el.querySelector(":scope > span").getBoundingClientRect();
      const sign = getComputedStyle(el).direction === "rtl" ? -1 : 1;
      return { iconBeforeLabel: sign * (label.left - ico.right) >= 0, gap: sign * (label.left - ico.right), svgs: el.querySelectorAll("svg").length, width: el.getBoundingClientRect().width };
    });
    for (const state of [await order(chip(page, "trees")), await order(page.locator("#inspectorBody .rail-chip[aria-pressed=false]").first())]) {
      expect(state.iconBeforeLabel, "the category icon sits before the label").toBe(true);
      expect(state.gap, "a gap separates icon and label").toBeGreaterThan(0);
      expect(state.svgs, "the tick circle is always drawn, so its space is reserved").toBe(1);
    }
    // The same chip toggled keeps its width: the circle's space is reserved when it is off.
    const before = (await order(chip(page, "trees"))).width;
    await chip(page, "trees").click();
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "false");
    await waitForUiToSettle(page);
    expect((await order(chip(page, "trees"))).width, "a chip is as wide off as on").toBeCloseTo(before, 0);
  });

  for (const theme of ["light", "dark"]) {
    test(`${theme}: a selected chip is filled and an unselected one is outlined, both with readable text and full-colour icons`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("ff-theme", value), theme);
      await page.emulateMedia({ colorScheme: theme });
      await seedFilters(page, ["trees"]);
      await setup(page, "/nearby");
      await waitForUiToSettle(page);
      await icon(page, "nature").click();
      await waitForUiToSettle(page);
      const read = (locator) => locator.evaluate((el) => {
        const cs = getComputedStyle(el);
        const img = getComputedStyle(el.querySelector(".app-icon"));
        const behind = getComputedStyle(document.querySelector("#inspectorBody .filter-rail")).backgroundColor;
        return {
          bg: cs.backgroundColor, fg: cs.color, border: cs.borderTopColor, weight: cs.fontWeight, fontSize: cs.fontSize, behind,
          filter: img.filter, opacity: img.opacity,
          width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height, minHeight: parseFloat(cs.minHeight),
        };
      });
      const luminance = (css) => {
        const [r, g, b] = css.match(/[\d.]+/g).slice(0, 3).map((n) => {
          const c = Number(n) / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const contrast = (a, b) => {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };
      const on = await read(chip(page, "trees"));
      const off = await read(page.locator("#inspectorBody .rail-chip[aria-pressed=false]").first());
      expect(on.bg, "a selected chip is filled differently from an unselected one").not.toBe(off.bg);
      expect(on.fontSize, "the same text size on and off").toBe(off.fontSize);
      expect(on.weight, "never bold").toBe(off.weight);
      expect(Math.abs(on.width - off.width) < 200 && on.height === off.height, "same height on and off").toBe(true);
      for (const state of [on, off]) {
        expect(state.height, "a chip is at least its min-height").toBeGreaterThanOrEqual(state.minHeight - 0.5);
        expect(state.height, "and a one-line chip stays close to it").toBeLessThanOrEqual(state.minHeight * 1.1);
        expect(contrast(state.fg, state.bg), "text contrast").toBeGreaterThanOrEqual(4.5);
        expect(state.filter, "icons are never greyed").toBe("none");
        expect(state.opacity).toBe("1");
      }
      expect(contrast(off.border, /, 0\)$/.test(off.bg) ? off.behind : off.bg), "the unselected outline is a 3:1 UI boundary").toBeGreaterThanOrEqual(3);
      expect(contrast(on.border, on.behind), "the selected outline stands out from the rail (3:1)").toBeGreaterThanOrEqual(3);
      await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "true");
    });
  }

  test("an unselected group glyph is full colour, and a selected one has a tint and ring", async ({ page }) => {
    await seedFilters(page, ["trees"]);
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    const glyph = (key) => icon(page, key).evaluate((el) => {
      const img = getComputedStyle(el.querySelector(".app-icon"));
      const disc = getComputedStyle(el.querySelector(".rail-ico-disc"));
      return { filter: img.filter, opacity: img.opacity, bg: disc.backgroundColor, ring: disc.boxShadow };
    });
    const off = await glyph("food");
    const on = await glyph("nature");
    expect(off.filter).toBe("none");
    expect(off.opacity).toBe("1");
    expect(off.ring).toBe("none");
    expect(on.bg).not.toBe(off.bg);
    expect(on.ring).not.toBe("none");
  });
});

// The walking-radius pill ("5 min" / "All") is the first row of the Nearby body, under the filter rail, never in the header.
test.describe("Nearby radius pill in the panel body", () => {
  const pill = (page) => page.locator("#inspectorBody .nearby-radius-row [data-action='toggle-radius']");
  const tag = (page) => page.evaluate(() => {
    const el = document.querySelector("#inspectorBody .nearby-radius-row [data-action='toggle-radius']");
    const icon = el && el.querySelector("img, svg");
    const pin = document.querySelector("#inspectorTitleEmoji img");
    window.__pill = el; window.__pillIcon = icon; window.__pin = pin;
    return Boolean(el && icon && pin);
  });
  const sameNodes = (page) => page.evaluate(() => ({
    pill: window.__pill === document.querySelector("#inspectorBody .nearby-radius-row [data-action='toggle-radius']") && window.__pill.isConnected,
    icon: window.__pillIcon === window.__pill.querySelector("img, svg") && window.__pillIcon.isConnected,
    pin: window.__pin === document.querySelector("#inspectorTitleEmoji img") && window.__pin.isConnected,
  }));

  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
    await waitForUiToSettle(page);
  });

  test("the pill sits in the Nearby body, not the header, and tapping it still toggles the radius", async ({ page }) => {
    await expect(pill(page)).toBeVisible();
    await expect(page.locator(".panel-header [data-action='toggle-radius']")).toHaveCount(0);
    await expect(page.locator("#inspectorType")).toHaveText("Explore the forest and its history");
    await expect(page.locator("#inspectorBody .nearby-summary")).toHaveCount(0);
    await expect(pill(page)).toHaveAttribute("aria-pressed", "true");
    await expect(pill(page)).toHaveAttribute("title", /tap to show all/);
    const widthOn = (await pill(page).boundingBox()).width;
    await expect(pill(page)).toContainText("min");
    await pill(page).click();
    await expect(pill(page)).toContainText("All");
    await expect(pill(page)).toHaveAttribute("aria-pressed", "false");
    expect(Math.abs((await pill(page).boundingBox()).width - widthOn), "the pill keeps its width between 5 min and All").toBeLessThanOrEqual(1);
    // The pill row sits under the rail and above the list.
    const rows = await page.evaluate(() => ({ rail: document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect().bottom, pill: document.querySelector("#inspectorBody .nearby-radius-row").getBoundingClientRect(), list: document.querySelector("#inspectorBody .nearest-list").getBoundingClientRect().top }));
    expect(rows.pill.top).toBeGreaterThanOrEqual(rows.rail - 1);
    expect(rows.pill.bottom).toBeLessThanOrEqual(rows.list + 1);
  });

  test("other screens' headers carry no pill", async ({ page }) => {
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText(/Settings/);
    await expect(page.locator("[data-action='toggle-radius']")).toHaveCount(0);
  });

  test("the pill is gone on a place screen and back on Nearby after Back", async ({ page }) => {
    await expect(pill(page)).toBeVisible();
    await page.locator("#inspectorBody .nearest-item").first().evaluate((el) => el.click());
    await expect(page.locator("#inspectorBack")).toBeEnabled();
    await expect(page.locator("[data-action='toggle-radius']")).toHaveCount(0);
    await expect(page.locator("#inspectorHeaderAction")).toBeHidden();
    await page.locator("#inspectorBack").click();
    await expect(page.locator("#inspectorBody .nearest-list")).toBeVisible();
    await expect(pill(page)).toBeVisible();
    await expect(pill(page)).toHaveAttribute("aria-pressed", "true");
  });

  test("the pill's tap area is at least 44px tall without making the pill bigger", async ({ page }) => {
    await waitForSheetGeometry(page);
    await listAtTop(page);
    const box = await pill(page).boundingBox();
    expect(box.height, "the pill itself keeps its size").toBeLessThan(44);
    const cx = box.x + box.width / 2;
    const isPill = (x, y) => page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest("[data-action='toggle-radius']"), [x, y]);
    const mid = box.y + box.height / 2;
    expect(await isPill(cx, mid - 21), "a point above the pill's centre is the pill").toBe(true);
    expect(await isPill(cx, mid + 21), "a point below the pill's centre is the pill").toBe(true);
  });

  test("the pill and its walking icon are the same nodes after a sub-category toggle, a radius toggle and a GPS refresh", async ({ page, context }) => {
    expect(await tag(page)).toBe(true);
    await icon(page, "food").click();
    await expect(card(page)).toBeVisible();
    await chip(page, "cafes").click();
    await waitForUiToSettle(page);
    expect(await sameNodes(page), "after a sub-category toggle").toEqual({ pill: true, icon: true, pin: true });
    await chip(page, "pubs").click();
    await waitForUiToSettle(page);
    expect(await sameNodes(page), "after a second toggle").toEqual({ pill: true, icon: true, pin: true });
    await pill(page).click();
    await expect(pill(page)).toContainText("All");
    expect(await sameNodes(page), "after the radius toggle").toEqual({ pill: true, icon: true, pin: true });
    const previous = await page.locator("#inspectorBody .nearest-list").innerHTML();
    await expect.poll(() => walkOn(page, context)).not.toBe(previous);
    await waitForUiToSettle(page);
    expect(await sameNodes(page), "after a GPS refresh").toEqual({ pill: true, icon: true, pin: true });
  });

  for (const [label, size, bigText] of [["narrow phone, 320 wide", { width: 320, height: 640 }, false], ["phone, 390 wide, double text", { width: 390, height: 700 }, true], ["desktop", { width: 1280, height: 800 }, false]]) {
    test(`at ${label} the body pill stays inside the panel`, async ({ page }) => {
      await page.setViewportSize(size);
      if (bigText) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await waitForUiToSettle(page);
      const box = await page.evaluate(() => {
        const r = (sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return { l: b.left, r: b.right }; };
        return { pill: r("#inspectorBody .nearby-radius-row [data-action='toggle-radius']"), body: r("#inspectorBody") };
      });
      expect(box.pill.l).toBeGreaterThanOrEqual(box.body.l - 0.5);
      expect(box.pill.r).toBeLessThanOrEqual(box.body.r + 0.5);
    });
  }

  test("with the radius off (All) the walking-radius circle fades away, and comes back when it is switched on", async ({ page }) => {
    const ring = () => page.evaluate(() => walkingRingRadiusOpacity());
    await expect.poll(ring).toBe(1);
    await pill(page).click();
    await expect(pill(page)).toContainText("All");
    await expect.poll(ring, "the circle and its wash are gone with no radius applied").toBe(0);
    await pill(page).click();
    await expect(pill(page)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(ring, "the circle is back with the radius").toBe(1);
  });

  test("showing all distances highlights at least as many trees on the map as the walking radius did", async ({ page }) => {
    const highlighted = () => page.evaluate(() => buildFullNearbyIconLookup().tree.size);
    const within = await highlighted();
    expect(within, "sanity: the radius highlights trees here").toBeGreaterThan(0);
    await pill(page).click();
    await expect(pill(page)).toContainText("All");
    await waitForUiToSettle(page);
    expect(await highlighted(), "All is never a smaller set than the radius").toBeGreaterThanOrEqual(within);
  });

  test("snapshot: Nearby radius pill row, walking radius on", async ({ page }) => {
    await expect(pill(page)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-header-radius-on.png");
  });

  test("snapshot: Nearby radius pill row, walking radius off (All)", async ({ page }) => {
    await pill(page).click();
    await expect(pill(page)).toContainText("All");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-header-radius-off.png");
  });
});

// Nothing to measure from: the header carries no pill, only the title and subtitle.
test.describe("Nearby header without a location", () => {
  test.use({ permissions: [] });

  test("the header has no radius pill", async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.userLocation)).toBeNull();
    await expect(page.locator("[data-action='toggle-radius']")).toHaveCount(0);
    await expect(page.locator("#inspectorHeaderAction")).toBeHidden();
  });
});

// The entrance of the rail's parts: the group icons pop out as the rail unfolds and a group's chips unroll in from the left.
// Read from the Web Animations on the real elements, a frame after the tap (the page taps in its own task, so no frame is missed).
for (const reducedMotion of ["no-preference", "reduce"]) {
  test.describe(`Nearby rail entrance motion (${reducedMotion})`, () => {
    test.use({ contextOptions: { reducedMotion } });

    test.beforeEach(async ({ page }) => {
      await page.route("**/api/community/overlay", (route) => route.abort("failed"));
      await setup(page, "/nearby");
      await expect(rail(page)).toBeVisible();
      await waitForUiToSettle(page);
    });

    /** Taps `selector` inside the page and describes, a frame later, every running animation on `targets` (its start offset, its transform and opacity at rest and at the start). */
    const tapAndRead = (page, selector, targets) => page.evaluate(async ({ selector, targets }) => {
      document.querySelector(selector).click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Array.from(document.querySelectorAll(targets), (el) => el.getAnimations().filter((anim) => anim.effect.getKeyframes().some((f) => f.transform && f.transform !== "none")).map((anim) => {
        const frames = anim.effect.getKeyframes();
        return { delay: anim.effect.getTiming().delay, peak: Math.max(...frames.map((f) => Number(/scale\(([\d.]+)\)/.exec(f.transform || "")?.[1] || 0))), first: frames[0].transform, last: frames[frames.length - 1].transform, firstOpacity: Number(frames[0].opacity), lastOpacity: Number(frames[frames.length - 1].opacity) };
      }));
    }, { selector, targets });

    test("opening a group's card eases its chips in from the left, one after another", async ({ page }) => {
      const chips = await tapAndRead(page, '#inspectorBody .rail-ico[data-rail-key="food"]', "#inspectorBody .rail-peek-chips:not(.is-leaving) .rail-chip");
      if (reducedMotion === "reduce") {
        expect(chips.flat(), "reduced motion slides no chip").toHaveLength(0);
        return;
      }
      expect(chips.length).toBeGreaterThanOrEqual(2);
      for (const anims of chips) {
        expect(anims).toHaveLength(1);
        expect(Number(/translateX\((-?[\d.]+)px\)/.exec(anims[0].first)?.[1]), "starts to the left").toBeLessThan(0);
        expect(anims[0].last, "ends at rest").toBe("none");
        expect(anims[0].firstOpacity).toBe(0);
        expect(anims[0].lastOpacity).toBe(1);
      }
      expect(chips[0][0].delay, "the first chip starts first").toBeLessThan(chips[chips.length - 1][0].delay);
    });

    test("unfolding the rail pops each group's disc out from a smaller scale, one after another", async ({ page }) => {
      await fold(page).click();
      await page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
      const discs = await tapAndRead(page, "#inspectorBody .rail-fold", "#inspectorBody .rail-icons .rail-ico-disc");
      if (reducedMotion === "reduce") {
        expect(discs.flat(), "reduced motion pops no disc").toHaveLength(0);
        return;
      }
      expect(discs.length).toBeGreaterThanOrEqual(7);
      for (const anims of discs) {
        expect(anims).toHaveLength(1);
        expect(Number(/scale\(([\d.]+)\)/.exec(anims[0].first)?.[1]), "starts smaller").toBeLessThan(1);
        expect(anims[0].last).toBe("scale(1)");
        expect(anims[0].peak, "overshoots to a clear pop").toBeGreaterThanOrEqual(1.08);
        expect(anims[0].firstOpacity).toBe(0);
        expect(anims[0].lastOpacity).toBe(1);
      }
      expect(discs[0][0].delay, "the first disc starts first").toBeLessThan(discs[discs.length - 1][0].delay);
      expect(discs[discs.length - 1][0].delay, "the stagger is capped").toBeLessThan(220);
    });

    const settled = (page) => page.waitForFunction(() => document.querySelector("#inspectorBody .filter-rail").getAnimations({ subtree: true }).length === 0);
    /** What a settled rail leaves: no disc or chip transformed, and the indicator under the open icon. */
    const readSettled = (page) => page.evaluate(() => {
      const nav = document.querySelector("#inspectorBody .filter-rail");
      const transformed = Array.from(nav.querySelectorAll(".rail-ico-disc, .rail-chip"), (el) => getComputedStyle(el).transform).filter((t) => t !== "none").length;
      const open = nav.querySelector('.rail-ico[aria-expanded="true"]');
      const ind = nav.querySelector(".rail-ind");
      const center = (el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };
      return {
        transformed,
        expanded: nav.querySelector(".rail-fold").getAttribute("aria-expanded"),
        openKey: open ? open.dataset.railKey : null,
        indicatorOffset: open && ind ? Math.abs(center(ind) - center(open)) : 0,
        chips: nav.querySelectorAll(".rail-peek-chips:not(.is-leaving) .rail-chip").length,
        leaving: nav.querySelectorAll(".is-leaving, .rail-ghost").length,
        minHeight: nav.style.minHeight,
      };
    });

    // Tests that exercise the rail's fold and unfold run with motion only: reduced motion swaps at once and has no move to interrupt.
    if (reducedMotion === "no-preference") {
      /** The rail's own move animations (the rail, its card wrapper and the list that follows it; not a disc's decorative pop, the indicator's glide or an icon's image) and the pops, read synchronously. */
      const readMoves = () => {
        const all = [document.querySelector("#inspectorBody .filter-rail"), ...document.querySelectorAll("#inspectorBody .nearest-list")]
          .flatMap((el) => el.getAnimations({ subtree: true }));
        const unique = Array.from(new Set(all)).filter((anim) => anim.effect.getComputedTiming().iterations !== Infinity);
        const isPop = (anim) => !!anim.effect.target?.classList?.contains("rail-ico-disc") && anim.effect.getKeyframes().some((f) => f.transform && f.transform !== "none");
        const isMove = (anim) => !isPop(anim) && !!anim.effect.target?.matches?.(".filter-rail, .rail-peek-wrap, .nearest-list");
        return { own: unique.filter(isMove), pops: unique.filter(isPop) };
      };

      /** Taps `selector` in the page and, as soon as the previous tap's move shows up in getAnimations, taps again: reports whether each interruption landed on a move still running. */
      const tapsMidMove = (page, selector, taps) => page.evaluate(async ({ selector, taps, readSrc }) => {
        const read = (0, eval)(`(${readSrc})`);
        const raf = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const interrupted = [];
        for (let i = 0; i < taps; i += 1) {
          if (i > 0) {
            let moves = read().own;
            for (let frames = 0; !moves.length && frames < 120; frames += 1) { await raf(); moves = read().own; }
            interrupted.push(moves.length > 0 && moves.every((anim) => anim.playState === "running"));
          }
          document.querySelector(selector).click();
        }
        return interrupted;
      }, { selector, taps, readSrc: readMoves.toString() });

      test("guard: an unfold followed at once by a fold settles with nothing transformed or left animating", async ({ page }) => {
        await openCardSettled(page, "food");
        await fold(page).click();
        await settled(page);
        await fold(page).click();
        await fold(page).click();
        await settled(page);
        const state = await readSettled(page);
        expect(state.transformed).toBe(0);
        expect(state.expanded).toBe("false");
        expect(state.leaving).toBe(0);
        expect(state.minHeight).toBe("");
      });

      test("unfolding, folding and unfolding again while each move is still running keeps the indicator under the open icon", async ({ page }) => {
        await openCardSettled(page, "food");
        await fold(page).click();
        await settled(page);
        const interrupted = await tapsMidMove(page, "#inspectorBody .rail-fold", 3);
        expect(interrupted, "each later tap landed while the move before it was still running").toEqual([true, true]);
        await settled(page);
        const state = await readSettled(page);
        expect(state.transformed).toBe(0);
        expect(state.expanded).toBe("true");
        expect(state.openKey, "a card is open after the unfold").not.toBeNull();
        expect(state.chips).toBeGreaterThan(0);
        expect(state.indicatorOffset).toBeLessThan(3);
      });

      test("guard: tapping another group while the first group's card is still opening settles with the right chips and no stuck animation", async ({ page }) => {
        const interrupted = await page.evaluate(async ({ readSrc }) => {
          const read = (0, eval)(`(${readSrc})`);
          const raf = () => new Promise((resolve) => requestAnimationFrame(resolve));
          const tap = (key) => document.querySelector(`#inspectorBody .rail-ico[data-rail-key="${key}"]`).click();
          tap("food");
          let moves = read().own;
          for (let frames = 0; !moves.length && frames < 120; frames += 1) { await raf(); moves = read().own; }
          const running = moves.length > 0 && moves.every((anim) => anim.playState === "running");
          tap("nature");
          return running;
        }, { readSrc: readMoves.toString() });
        expect(interrupted, "the second tap landed while the first card's move was still running").toBe(true);
        await settled(page);
        await waitForUiToSettle(page);
        const state = await readSettled(page);
        expect(state.transformed).toBe(0);
        expect(state.openKey).toBe("nature");
        expect(state.leaving).toBe(0);
        expect(state.chips).toBeGreaterThan(0);
        expect(state.indicatorOffset).toBeLessThan(3);
        expect(state.minHeight).toBe("");
      });

      test("an unfold's move ends on its own schedule: when it finishes, the decorative pops are still running, and they then finish by themselves", async ({ page }) => {
        await fold(page).click();
        await settled(page);
        const result = await page.evaluate(async ({ readSrc }) => {
          const read = (0, eval)(`(${readSrc})`);
          document.querySelector("#inspectorBody .rail-fold").click();
          const { own, pops } = read();
          await Promise.all(own.map((anim) => anim.finished));
          // The move's own record releases its animations (cancels them to idle) in the microtasks that follow its last finish.
          for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
          const nav = document.querySelector("#inspectorBody .filter-rail");
          const atMoveEnd = {
            own: own.length,
            pops: pops.length,
            ownStates: own.map((anim) => anim.playState), ownWhat: own.map((anim) => `${anim.effect.target.className}${anim.effect.pseudoElement || ""}:${anim.playState}`),
            popStates: pops.map((anim) => anim.playState),
            minHeight: nav.style.minHeight,
          };
          await Promise.all(pops.map((anim) => anim.finished));
          return { atMoveEnd, left: nav.getAnimations({ subtree: true }).length };
        }, { readSrc: readMoves.toString() });
        expect(result.atMoveEnd.own, "the unfold has a move of its own").toBeGreaterThan(0);
        expect(result.atMoveEnd.pops, "each group icon pops").toBeGreaterThanOrEqual(7);
        expect(result.atMoveEnd.ownStates.every((state) => state === "idle"), `the move is over and its record let go while the pops run (${result.atMoveEnd.ownWhat})`).toBe(true);
        expect(result.atMoveEnd.popStates.every((state) => state === "running"), "the pops are still finishing on their own").toBe(true);
        expect(result.atMoveEnd.minHeight, "nothing is held once the move ends").toBe("");
        expect(result.left, "nothing is left animating once the pops end").toBe(0);
      });
    }
  });
}

test.describe("Nearby rail polish: edge fade, forced colours, badge swap and chip press", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
  });

  /** The row's own overflow and scroll position next to what the reader sees of the fade (its painted opacity). */
  const readFade = (page) => page.evaluate(() => {
    const row = document.querySelector("#inspectorBody .rail-peek-chips:not(.is-leaving)");
    const peek = document.querySelector("#inspectorBody .rail-peek");
    // The same tolerance as the rail: overflowing by more than 1px, and not within 2px of the end.
    return {
      overflows: row.scrollWidth - row.clientWidth > 1,
      atEnd: row.scrollLeft + row.clientWidth >= row.scrollWidth - 2,
      fade: Number(getComputedStyle(peek, "::after").opacity),
    };
  });

  /** Opens every group in turn; each row's fade matches its own overflow and scroll position, and the sheet has rows of both kinds. */
  async function groupsByOverflow(page) {
    const keys = await page.locator("#inspectorBody .rail-ico").evaluateAll((els) => els.map((el) => el.dataset.railKey));
    const overflowing = [];
    const fitting = [];
    for (const key of keys) {
      await openCardSettled(page, key);
      const read = await readFade(page);
      await expect.poll(async () => (await readFade(page)).fade, { message: `${key}: the fade follows the row` }).toBe(read.overflows && !read.atEnd ? 1 : 0);
      (read.overflows ? overflowing : fitting).push(key);
    }
    return { overflowing, fitting };
  }

  for (const scale of [100, 115, 130]) test(`the right-edge fade shows only while the chip row overflows and is not at its end, at ${scale}% text`, async ({ page }) => {
    await setup(page, "/nearby");
    if (scale !== 100) await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
    await waitForUiToSettle(page);
    const { overflowing, fitting } = await groupsByOverflow(page);
    expect(overflowing.length, "some group's chips do not fit this sheet").toBeGreaterThan(0);
    expect(fitting.length, "some group's chips fit this sheet").toBeGreaterThan(0);
    await openCardSettled(page, overflowing[0]);
    expect((await readFade(page)).fade, "more chips lie to the right").toBe(1);
    await page.locator("#inspectorBody .rail-peek-chips").evaluate((row) => { row.scrollLeft = row.scrollWidth; });
    await expect.poll(async () => (await readFade(page)).fade, { message: "the fade goes at the end of the row" }).toBe(0);
    expect((await readFade(page)).atEnd).toBe(true);
    await page.locator("#inspectorBody .rail-peek-chips").evaluate((row) => { row.scrollLeft = 0; });
    await expect.poll(async () => (await readFade(page)).fade, { message: "and returns when scrolled back" }).toBe(1);
    await openCardSettled(page, fitting[0]);
    await expect.poll(async () => (await readFade(page)).fade, { message: "a row that fits has no fade over its last chip" }).toBe(0);
  });

  test("in forced colours a selected group disc has a border and an unselected one has none", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await seedFilters(page, ["cafes"]);
    await setup(page, "/nearby");
    await waitForUiToSettle(page);
    const border = (key) => icon(page, key).locator(".rail-ico-disc").evaluate((el) => {
      const cs = getComputedStyle(el);
      return { width: parseFloat(cs.borderTopWidth), style: cs.borderTopStyle, box: el.getBoundingClientRect().width };
    });
    await expect(icon(page, "food")).toHaveClass(/is-on/);
    const on = await border("food");
    const off = await border("nature");
    expect(on.style).toBe("solid");
    expect(on.width, "the selected disc is ringed by a border").toBeGreaterThanOrEqual(3);
    expect(off.width, "an unselected disc has none").toBe(0);
    expect(on.box, "the border does not change the disc's size").toBeCloseTo(off.box, 0);
    const badge = icon(page, "food").locator(".rail-ico-n");
    await expect(badge).toBeVisible();
    expect(await badge.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth)), "the badge keeps an outline of its own").toBeGreaterThan(0);
    // An open group that is not narrowed has no ring: the bar under its icon is its cue, drawn in a system colour.
    await openCardSettled(page, "transport");
    await expect(icon(page, "transport")).not.toHaveClass(/is-on/);
    const bar = await page.locator("#inspectorBody .rail-ind").evaluate((el) => {
      const cs = getComputedStyle(el);
      return { opacity: cs.opacity, bg: cs.backgroundColor, width: el.getBoundingClientRect().width };
    });
    expect(bar.opacity).toBe("1");
    expect(bar.width).toBeGreaterThan(0);
    expect(bar.bg, "the open icon's bar is painted").not.toMatch(/, 0\)$|transparent/);
  });

  test.describe("with motion", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });

    test("narrowing a group swaps the badge digit with the short 130ms slide", async ({ page }) => {
      await setup(page, "/nearby");
      await waitForUiToSettle(page);
      await openCardSettled(page, "nature");
      await expect(icon(page, "nature").locator(".rail-ico-n")).toHaveText("2");
      const swap = await page.evaluate(async () => {
        document.querySelector('#inspectorBody .rail-chip[data-rail-sub="cows"]').click();
        // The new digit lands a few frames after the tap (the list refresh is held while the list is still settling): read the swap the frame it starts.
        const badge = document.querySelector('#inspectorBody .rail-ico[data-rail-key="nature"] .rail-ico-n');
        for (let frame = 0; frame < 60 && !badge.querySelector(".rail-n-val.is-ghost") && badge.querySelector(".rail-n-val").textContent === "2"; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
        return {
          text: badge.querySelector(".rail-n-val:not(.is-ghost)").textContent,
          durations: badge.getAnimations({ subtree: true }).map((anim) => anim.effect.getTiming().duration),
        };
      });
      expect(swap.text, "the badge shows the new count").toBe("1");
      expect(swap.durations.length, "the old digit leaves as the new one arrives").toBe(2);
      expect(swap.durations.every((ms) => ms === 130)).toBe(true);
    });

    test("a row that overflows by a few pixels keeps its fade while the chips are still sliding in", async ({ page }) => {
      await setup(page, "/nearby");
      await waitForUiToSettle(page);
      await openCardSettled(page, "events");
      // Narrow the sheet so Events' row overflows by 10px, well inside the 28px the chips slide in from.
      await page.addStyleTag({ content: `#inspectorBody .rail-peek-wrap { max-width: ${await page.evaluate(() => {
        const row = document.querySelector("#inspectorBody .rail-peek-chips:not(.is-leaving)");
        const style = getComputedStyle(row);
        const first = row.firstElementChild;
        const last = row.lastElementChild;
        return Math.floor(last.offsetLeft - first.offsetLeft + last.offsetWidth + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)) - 10;
      })}px; }` });
      await waitForUiToSettle(page);
      expect((await readFade(page)).overflows).toBe(true);
      await expect.poll(async () => (await readFade(page)).fade, { message: "settled: more chips lie to the right" }).toBe(1);
      await icon(page, "events").click();
      await expect(card(page)).toHaveCount(0);
      await waitForUiToSettle(page);
      const held = await page.evaluate(async () => {
        document.querySelector('#inspectorBody .rail-ico[data-rail-key="events"]').click();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        // Hold the chips at the start of their slide, so the rail's move ends while they are still displaced.
        const slides = Array.from(document.querySelectorAll("#inspectorBody .rail-peek-chips:not(.is-leaving) .rail-chip"), (el) => el.getAnimations()).flat();
        slides.forEach((anim) => { anim.playbackRate = 0.0001; });
        return slides.length;
      });
      expect(held, "the chips are sliding in").toBeGreaterThan(0);
      await waitForRailMoveEnd(page);
      const read = await readFade(page);
      expect(read.overflows).toBe(true);
      expect(read.fade, "the fade is there at the end of the move, chips still displaced").toBe(1);
    });

    test("pressing a chip shrinks it slightly and releasing it restores its size", async ({ page }) => {
      await setup(page, "/nearby");
      await waitForUiToSettle(page);
      await openCardSettled(page, "food");
      const target = chip(page, "pubs");
      const box = await target.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await expect(target).toHaveCSS("transform", "matrix(0.97, 0, 0, 0.97, 0, 0)");
      await page.mouse.move(box.x + box.width / 2, box.y - 60); // slide off so releasing does not toggle it
      await page.mouse.up();
      await expect(target).toHaveCSS("transform", "none");
    });
  });

  test("snapshot: Nearby category strip, forced colours, one group narrowed", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await seedFilters(page, ["cafes"]);
    await setup(page, "/nearby");
    await icon(page, "food").click();
    await expect(cardCount(page)).toHaveText("1 of 4 shown");
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches), "forced colours are on").toBe(true);
    await expect(icon(page, "food").locator(".rail-ico-disc")).toBeVisible();
    expect(await icon(page, "food").locator(".rail-ico-disc").evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth)), "the selected disc is ringed").toBeGreaterThanOrEqual(3);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-forced-colours.png");
  });

  test("snapshot: Nearby category strip, chips scrolled to the end", async ({ page }) => {
    await setup(page, "/nearby");
    await icon(page, "food").click();
    await waitForUiToSettle(page);
    await expectCardOpen(page, "food");
    expect((await readFade(page)).overflows, "Food's chips overflow this sheet").toBe(true);
    await page.locator("#inspectorBody .rail-peek-chips").evaluate((row) => { row.scrollLeft = row.scrollWidth; });
    await expect.poll(async () => (await readFade(page)).fade, { message: "the fade is gone at the end" }).toBe(0);
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-chips-at-end.png");
  });

  test("snapshot: Nearby category strip, chips fit with no fade", async ({ page }) => {
    await setup(page, "/nearby");
    await icon(page, "events").click();
    await waitForUiToSettle(page);
    await expectCardOpen(page, "events");
    expect((await readFade(page)).overflows, "Events' chips fit this sheet").toBe(false);
    await expect.poll(async () => (await readFade(page)).fade).toBe(0);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-category-strip-chips-fit.png");
  });
});
