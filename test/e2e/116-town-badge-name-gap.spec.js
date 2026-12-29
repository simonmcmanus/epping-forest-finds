/**
 * A town's name starts the same short gap (about --space-2, 8px) after its painted badge, however wide that badge's art is,
 * in the town rows and on the places map labels. spec/spec-data-rendering.md, "Town rows" and the towns map labels paragraph.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, openPlacesList } = require("./helpers");

// The narrowest and the widest badge art.
const EXTREMES = ["theydon-bois", "wanstead"];

async function openPlaces(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/places/");
  await page.waitForFunction(() => loadedTowns());
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

// Where a row's badge art is painted: the pixels that change when the image is hidden, in CSS px, and where its name starts.
async function measureRow(page, slug) {
  const row = page.locator(`[data-forest-town="${slug}"].town-row`);
  await row.scrollIntoViewIfNeeded();
  const img = row.locator(".nearest-icon img");
  await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth > 0)).toBe(true);
  await img.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const box = await row.boundingBox();
  const name = await row.locator(".nearest-name").evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    return { x: r.x, y: r.y, height: r.height };
  });
  const clip = { x: Math.max(0, Math.floor(box.x - 24)), y: Math.floor(box.y - 18), width: Math.ceil(name.x - box.x + 24), height: Math.ceil(box.height + 36) };
  const shot = async () => (await page.screenshot({ clip, scale: "css", animations: "disabled" })).toString("base64");
  const shown = await shot();
  await img.evaluate((el) => { el.style.visibility = "hidden"; });
  const hidden = await shot();
  await img.evaluate((el) => { el.style.visibility = ""; });
  const art = await page.evaluate(async ([a, b]) => {
    const read = async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height);
    };
    const [one, two] = [await read(a), await read(b)];
    let left = Infinity, right = -1;
    for (let i = 0; i < one.data.length; i += 4) {
      if (Math.abs(one.data[i] - two.data[i]) + Math.abs(one.data[i + 1] - two.data[i + 1]) + Math.abs(one.data[i + 2] - two.data[i + 2]) < 30) continue;
      const x = (i / 4) % one.width;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
    }
    return { left, right };
  }, [shown, hidden]);
  // The left edge of whatever clips the row: the nearest ancestor that does not let its content spill out.
  const clipLeft = await row.evaluate((el) => {
    for (let node = el.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).overflowX !== "visible") return node.getBoundingClientRect().left;
    }
    return 0;
  });
  return { gap: name.x - (clip.x + art.right), artLeft: clip.x + art.left, nameX: name.x, rowLeft: box.x, clipLeft };
}

test.describe("town names sit a short, equal gap from their badges", () => {
  test("in the places list, the narrowest and widest badges leave the same gap, with names aligned and no badge clipped", { tag: "@desktop" }, async ({ page }, testInfo) => {
    await openPlaces(page);
    await openPlacesList(page);
    const seen = [];
    for (const slug of EXTREMES) {
      const atRest = await measureRow(page, slug);
      seen.push(atRest);
      expect(atRest.gap, `${slug} gap at rest, tilted`).toBeGreaterThanOrEqual(5.5);
      expect(atRest.gap, `${slug} gap at rest, tilted`).toBeLessThanOrEqual(11);
      expect(atRest.artLeft, `${slug} badge is not clipped on the left`).toBeGreaterThan(atRest.clipLeft);
      // The art still bursts out of, or right up to, the card's left edge.
      expect(atRest.artLeft - atRest.rowLeft, `${slug} art starts at the card's edge`).toBeLessThanOrEqual(5);
      if (testInfo.project.name === "desktop") {
        await page.locator(`[data-forest-town="${slug}"].town-row`).hover();
        const hovered = await measureRow(page, slug);
        expect(Math.abs(hovered.gap - 8), `${slug} gap when hovered, upright: ${hovered.gap}`).toBeLessThanOrEqual(2);
        expect(hovered.artLeft, `${slug} hovered badge is not clipped`).toBeGreaterThan(hovered.clipLeft);
        await page.mouse.move(2, 2);
      }
    }
    expect(Math.abs(seen[0].gap - seen[1].gap), `gaps ${seen.map((m) => m.gap.toFixed(1))}`).toBeLessThanOrEqual(3);
    expect(Math.abs(seen[0].nameX - seen[1].nameX), "town names are aligned").toBeLessThan(1);
  });

  test("on the places map, a name starts the same gap from the narrowest and widest badges, on either side", { tag: "@desktop" }, async ({ page }) => {
    await openPlaces(page);
    await page.waitForFunction((slugs) => {
      const dpr = pixelRatio();
      const tier = TOWN_LABEL_TIERS[townLabelTierFor(visibleCanvasRect().width / dpr)];
      return slugs.every((slug) => townLabelImage(loadedTowns().find((t) => t.slug === slug), tier, dpr));
    }, EXTREMES);
    const labels = await page.evaluate((slugs) => {
      const dpr = pixelRatio();
      const tier = TOWN_LABEL_TIERS[townLabelTierFor(visibleCanvasRect().width / dpr)];
      const proto = CanvasRenderingContext2D.prototype;
      const { drawImage, fillText } = proto;
      const towns = slugs.map((slug) => loadedTowns().find((t) => t.slug === slug));
      const measure = document.createElement("canvas").getContext("2d");
      const boxes = townLabelBoxes(measure, towns.map((town) => ({ town, x: 0, y: 0, size: 0, current: false, hover: false })), tier, dpr);
      return boxes.flatMap((box) => ["right", "left"].map((side) => {
        let art, ink;
        proto.drawImage = function (image, ...args) {
          if (args.length === 4) art = { left: args[0], right: args[0] + args[2] };
          return drawImage.call(this, image, ...args);
        };
        proto.fillText = function (text, x, y) {
          const m = this.measureText(text);
          ink = { left: x - m.actualBoundingBoxLeft, right: x + m.actualBoundingBoxRight };
          return fillText.call(this, text, x, y);
        };
        _townLabelSprites.clear();
        const sprite = townLabelSprite(box, { side, named: true }, tier, dpr);
        Object.assign(proto, { drawImage, fillText });
        const pad = TOWN_LABEL_PAD * dpr;
        return {
          slug: box.slug, side,
          gap: (side === "right" ? ink.left - art.right : art.left - ink.right) / dpr,
          endRoom: (side === "right" ? sprite.width - pad - ink.right : ink.left - pad) / dpr,
        };
      }));
    }, EXTREMES);
    for (const label of labels) {
      expect(Math.abs(label.gap - 8), `${label.slug} (${label.side}) gap ${label.gap.toFixed(1)}px`).toBeLessThanOrEqual(1);
      expect(label.endRoom, `${label.slug} (${label.side}) room at the pill's rounded end`).toBeGreaterThanOrEqual(10);
    }
  });
});
