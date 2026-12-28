// @ts-check
// Touch targets and clipping on the place top row, the Nearby browse notice and the panel header's title link
// (issue #1265, spec/spec-data-rendering.md "Place Details"). Every control reaches a 44px hit area without
// growing visibly, a two-digit community count and 200% text never clip, and the walking icon sits inside its chip.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, FIXTURE_TREE, skipOnboarding, mockCowApi, gotoAndWaitForMap, openPlacesList } = require("./helpers");
const { contrastOver } = require("./contrast-audit");

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
const TAP = 44;
test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

// The control is tapped at the corners and edge midpoints of a 44x44 square centred on it: each must land on the control.
// `below` is for a control that sits right under the sheet's drag handle: the handle's 44px grab area (the existing
// "grab area reaches 44px" contract) wins over the control's top edge, so the 44x44 square starts where that grab area
// ends and the control's extra reach runs downward.
async function expectHitArea(page, selector, { below = false } = {}) {
  await page.locator(selector).first().scrollIntoViewIfNeeded();
  const box = await page.locator(selector).first().boundingBox();
  expect(box, `${selector} is rendered`).not.toBeNull();
  const reach = TAP / 2 - 0.5;
  const cx = box.x + box.width / 2;
  const grabEnd = await page.evaluate(() => document.getElementById("inspectorDragHandle").getBoundingClientRect().top);
  const cy = below ? Math.max(box.y, grabEnd + TAP) + 0.5 + reach : box.y + box.height / 2;
  const misses = await page.evaluate(({ selector, cx, cy, reach }) => {
    const control = document.querySelector(selector);
    const missed = [];
    for (const dx of [-reach, 0, reach]) for (const dy of [-reach, 0, reach]) {
      const hit = document.elementFromPoint(cx + dx, cy + dy);
      if (!hit || !control.contains(hit)) missed.push([dx, dy, hit ? hit.className || hit.tagName : null]);
    }
    return missed;
  }, { selector, cx, cy, reach });
  expect(misses, `${selector} takes a tap anywhere in a 44x44 square around it`).toEqual([]);
}

async function enlargeText(page) {
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await waitForUiToSettle(page);
}

async function openTree(page, count) {
  await page.route("**/api/community/overlay**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "verified", n: count, t: 1 } } }) }));
  await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  await waitForUiToSettle(page);
  await expect(page.locator("#inspectorBody .detail-top-actions .community-verified-chip")).toBeVisible();
  // The chip is first a pending spinner chip, then swapped for the ready one: measure only once it has settled.
  await expect(page.locator("#inspectorBody .walk-chip--ready .walk-icon")).toBeVisible();
}

// The icon lies wholly inside the chip's border box less its 1px border.
async function iconFitsChip(page) {
  return page.evaluate(() => {
    const chip = document.querySelector("#inspectorBody .walk-chip:has(.walk-icon)");
    const icon = chip.querySelector(".walk-icon");
    const c = chip.getBoundingClientRect();
    const i = icon.getBoundingClientRect();
    const border = parseFloat(getComputedStyle(chip).borderTopWidth);
    return { top: i.top - c.top - border, bottom: c.bottom - i.bottom - border, left: i.left - c.left - border, right: c.right - i.right - border };
  });
}

test.describe("Place top row touch targets", () => {
  test("the community chip takes taps across a 44x44 area, 40px tall and wide enough to pad its count", async ({ page }) => {
    await openTree(page, 1);
    await expectHitArea(page, "#inspectorBody .detail-top-actions .community-verified-chip");
    const box = await page.locator("#inspectorBody .detail-top-actions .community-verified-chip").boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(40);
    expect(box.height).toBeCloseTo(40, 0);
    const count = await page.locator("#inspectorBody .detail-top-actions .community-verified-chip strong").boundingBox();
    expect(box.x + box.width - (count.x + count.width), "the count is clear of the chip's edge").toBeGreaterThanOrEqual(8);
  });

  test("a two-digit community count does not clip, at normal and 200% text", async ({ page }) => {
    await openTree(page, 12);
    const chip = page.locator("#inspectorBody .detail-top-actions .community-verified-chip");
    for (const label of ["normal text", "200% text"]) {
      if (label === "200% text") await enlargeText(page);
      const fit = await chip.evaluate((el) => {
        const c = el.getBoundingClientRect();
        const kids = [...el.children].map((k) => k.getBoundingClientRect());
        return {
          spill: Math.max(0, ...kids.flatMap((k) => [c.left - k.left, k.right - c.right, c.top - k.top, k.bottom - c.bottom])),
        };
      });
      expect(fit.spill, `${label}: the icon and count stay inside the chip`).toBeLessThanOrEqual(0.5);
      if (label === "normal text") await expectHitArea(page, "#inspectorBody .detail-top-actions .community-verified-chip");
    }
  });

  test("the walking icon sits inside its chip on a tree and keeps the chip's hit area", async ({ page }) => {
    await openTree(page, 1);
    await expect(page.locator("#inspectorBody .walk-chip--enter")).toHaveCount(0);
    const gap = await iconFitsChip(page);
    for (const side of ["top", "bottom", "left", "right"]) expect(gap[side], `${side} gap between icon and chip border`).toBeGreaterThanOrEqual(0);
    // The inspector can rebuild the walk chip after the ready icon first shows, which detaches the node mid-measure:
    // retry the hit-area check until it runs against the settled chip.
    await expect(async () => expectHitArea(page, "#inspectorBody .walk-chip:has(.walk-icon)")).toPass();
  });

  test("a live refresh that changes nothing leaves the walking chip where the reader has it", async ({ page }) => {
    await openTree(page, 1);
    const kept = await page.evaluate(() => {
      const chip = document.querySelector("#inspectorBody .walk-chip:has(.walk-icon)");
      updateSelectedDetailFields();
      updateSelectedDetailFields();
      return chip.isConnected;
    });
    expect(kept).toBe(true);
  });

  test("the walking icon sits inside its chip on a place and keeps the chip's hit area", async ({ page }) => {
    await setup(page, "/find/railway-bell/");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .place-detail .walk-chip .walk-icon")).toBeVisible();
    // The chip clips while it opens out (.walk-chip--enter); measure the settled chip, once that open-out has finished.
    await expect(page.locator("#inspectorBody .walk-chip--enter")).toHaveCount(0);
    const gap = await iconFitsChip(page);
    for (const side of ["top", "bottom", "left", "right"]) expect(gap[side], `${side} gap between icon and chip border`).toBeGreaterThanOrEqual(0);
    await expectHitArea(page, "#inspectorBody .walk-chip:has(.walk-icon)");
  });
});

test.describe("Other small controls", () => {
  test("the Nearby browse notice's button takes taps across a 44x44 area", async ({ page }) => {
    await setup(page, "/nearby");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await page.evaluate(() => {
      const latitude = state.userLocation.latitude + 0.02;
      const longitude = state.userLocation.longitude;
      setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
    });
    await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
    await page.evaluate(() => Promise.all(document.getElementById("nearbyAnchorBar").getAnimations().map((a) => a.finished)));
    await expectHitArea(page, "[data-action='reset-nearby-anchor']", { below: true });
  });

  for (const path of ["/nearby", "/places/"]) {
    test(`the panel header's title link on ${path} is at least 44x44 and keeps its 84px sign`, async ({ page }) => {
      await setup(page, path);
      await waitForUiToSettle(page);
      if (path === "/places/") await openPlacesList(page);
      const link = page.locator("#inspectorTitleEmoji .inspector-title-link");
      await expect(link).toBeVisible();
      const box = await link.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(TAP);
      expect(box.height).toBeGreaterThanOrEqual(TAP);
      const sign = await link.locator("img").boundingBox();
      expect(Math.round(sign.width)).toBe(84);
      expect(Math.round(sign.height)).toBe(84);
    });
  }
});

test.describe("Places list crests", () => {
  test("no town crest overlaps its town name on /places/", async ({ page }) => {
    await setup(page, "/places/");
    await waitForUiToSettle(page);
    const overlaps = await page.evaluate(() => [...document.querySelectorAll("#inspectorBody .town-row")].map((row) => {
      const crest = row.querySelector("img").getBoundingClientRect();
      const name = row.querySelector(".nearest-name").getBoundingClientRect();
      return crest.right - name.left;
    }));
    expect(overlaps.length).toBeGreaterThan(1);
    for (const overlap of overlaps) expect(overlap).toBeLessThanOrEqual(0);
  });
});

test.describe("Waymark stop numbers", () => {
  for (const theme of ["light", "dark"]) {
    test(`a stop number keeps 3:1 contrast over the waymark art in the ${theme} theme`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, "/places/loughton/walks/");
      await page.waitForFunction(() => loadedTowns() && loadedWalks());
      await waitForUiToSettle(page);
      await page.locator('#inspectorBody .walk-card[data-walk-id="save-the-forest"]').click();
      await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      // The number is HTML laid over the badge picture. Read the picture's own pixels under each number (the median of
      // what is opaque there) and judge the number's computed colour against that.
      const stops = await page.evaluate(async () => {
        const out = [];
        for (const badge of document.querySelectorAll(".walk-stop-num")) {
          const img = badge.querySelector("img");
          const num = badge.querySelector(".walk-stop-number");
          await img.decode();
          const i = img.getBoundingClientRect();
          const n = num.getBoundingClientRect();
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const g = canvas.getContext("2d");
          g.drawImage(img, 0, 0);
          const sx = canvas.width / i.width;
          const sy = canvas.height / i.height;
          const x0 = Math.max(0, Math.floor((n.left - i.left) * sx));
          const y0 = Math.max(0, Math.floor((n.top - i.top) * sy));
          const data = g.getImageData(x0, y0, Math.min(canvas.width - x0, Math.ceil(n.width * sx)), Math.min(canvas.height - y0, Math.ceil(n.height * sy))).data;
          const lum = [];
          for (let k = 0; k < data.length; k += 4) if (data[k + 3] > 200) lum.push({ v: data[k] * 0.2126 + data[k + 1] * 0.7152 + data[k + 2] * 0.0722, rgb: [data[k], data[k + 1], data[k + 2]].join(" ") });
          lum.sort((a, b) => a.v - b.v);
          out.push({ colour: getComputedStyle(num).color, under: lum[Math.floor(lum.length / 2)].rgb, pixels: lum.length });
        }
        return out;
      });
      expect(stops.length).toBeGreaterThan(1);
      for (const stop of stops) {
        expect(stop.pixels, "the number sits over opaque art").toBeGreaterThan(50);
        expect(contrastOver(stop.colour, stop.under), `${stop.colour} over ${stop.under}`).toBeGreaterThanOrEqual(3);
      }
    });
  }
});
