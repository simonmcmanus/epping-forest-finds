const { test, expect } = require("@playwright/test");
const { useSourcePlaces, setup, FIXTURE_TREE, waitForFrames, waitForUiToSettle } = require("./helpers");

// These specs serve their own fixtures for the place source files, so the loader reads those, not the boot file.
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });
// Own the destination data so weekly place updates cannot change motion coverage.
const DESTINATION = { route: "/nearby#place=id:motion-fixture-pub", name: "Motion test pub" };
const placeFixture = {
  type: "FeatureCollection",
  features: [{
    type: "Feature",
    geometry: { type: "Point", coordinates: [0.04, 51.66] },
    properties: { id: "motion-fixture-pub", name: DESTINATION.name, category: "pub", categoryLabel: "Pub" },
  }],
};

test.describe("Selected destination icon motion", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/data/local-landmarks-food.geojson", route => route.fulfill({ json: placeFixture }));
  });
  test("the location details title animates and restores its original image for reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page, DESTINATION.route);
    await waitForUiToSettle(page);
    const artwork = page.locator("#inspectorTitleEmoji canvas");
    const original = page.locator("#inspectorTitleEmoji img");
    await expect(artwork).toBeVisible();
    await expect(original).toBeHidden();
    const frame = await artwork.evaluate(canvas => canvas.toDataURL());
    await expect.poll(() => artwork.evaluate(canvas => canvas.toDataURL())).not.toBe(frame);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(artwork).toBeHidden();
    await expect(original).toBeVisible();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(artwork).toBeVisible();
    await page.click("#nearbyToggle");
    await expect(artwork).toHaveCount(0);
  });

  test("reduced motion keeps the selected destination still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setup(page, DESTINATION.route);
    await expect(page.locator("#inspectorTitle")).toContainText(DESTINATION.name);
    await expect(page.locator("#inspectorTitleEmoji img")).toBeVisible();
    await expect(page.locator("#inspectorTitleEmoji canvas")).toBeHidden();
  });

  test("only selecting a navigation destination starts motion and returning to Nearby stops it", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page);
    await expect(page.locator("#inspectorTitleEmoji canvas")).toHaveCount(0);
    await setup(page, DESTINATION.route);
    await expect(page.locator("#inspectorTitle")).toContainText(DESTINATION.name);
    const artwork = page.locator("#inspectorTitleEmoji canvas");
    const first = await artwork.evaluate((canvas) => canvas.toDataURL());
    await expect.poll(() => artwork.evaluate((canvas) => canvas.toDataURL())).not.toBe(first);
    await page.click("#nearbyToggle");
    await expect(artwork).toHaveCount(0);
  });

  test("turning on reduced motion stops an active animation immediately", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page, DESTINATION.route);
    const artwork = page.locator("#inspectorTitleEmoji canvas");
    await expect(artwork).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(artwork).toBeHidden();
    await expect(page.locator("#inspectorTitleEmoji img")).toBeVisible();
  });

  test("hiding the app stops motion and showing it resumes the selected destination", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page, DESTINATION.route);
    const artwork = page.locator("#inspectorTitleEmoji canvas");
    const frame = () => artwork.evaluate((canvas) => canvas.toDataURL());
    await expect(artwork).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitForFrames(page, 3);
    const paused = await frame();
    await waitForFrames(page, 60);
    expect(await frame(), "no new frames while the app is hidden").toBe(paused);
    await page.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(frame).not.toBe(paused);
  });

  test("tree details animate the species artwork with motion enabled", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await expect(page.locator("#inspectorTitleEmoji canvas")).toBeVisible();
    await expect(page.locator("#inspectorTitleEmoji img")).toHaveAttribute("src", /trees\/oak\.png$/);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page.locator("#inspectorTitleEmoji img")).toBeVisible();
  });

  test("the field-guide review page plays the actual icons and preserves the small walker", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/design-system/field-guide-icons.html");
    await expect(page.locator(".icon")).toHaveCount(41);
    const walker = page.getByRole("button", { name: "Walking 28 px" });
    await expect(walker.locator("img.art")).toHaveAttribute("src", /walking-detail\.png$/);
    await expect(walker.locator("img.small")).toHaveAttribute("src", /walking-large\.png$/);
    await walker.click();
    await expect(walker.locator("canvas.art")).toBeVisible();
    const frame = await walker.locator("canvas.art").evaluate(c => c.toDataURL());
    await expect.poll(() => walker.locator("canvas.art").evaluate(c => c.toDataURL())).not.toBe(frame);
    await expect(page.locator(".icon[aria-pressed=true]")).toHaveCount(1);
    await page.getByRole("button", { name: "Stop motion" }).click();
    await expect(walker.locator("img.art")).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page.getByRole("button", { name: "Play through all icons" })).toBeDisabled();
    await walker.click();
    await expect(walker.locator("canvas.art")).toBeHidden();
  });

  test("the Everything walker loops through the eight approved whole-body poses at both icon sizes", async ({ page }) => {
    await page.goto("/design-system/field-guide-icons.html");
    const result = await page.evaluate(async () => {
      const image = new Image(); image.src = "../" + iconPath("walking-detail"); await image.decode();
      const loaded = await IconMotion.prepare(image, "walking-detail");
      const atlas = new Image(); atlas.src = "../data/icons/motion/walking-detail-sprite-v1.webp"; await atlas.decode();
      const failures = [];
      for (const size of [28, 84, 256]) {
        const actual = document.createElement("canvas"); actual.width = actual.height = size;
        const expected = document.createElement("canvas"); expected.width = expected.height = size;
        const a = actual.getContext("2d"), e = expected.getContext("2d");
        const poses = [];
        for (let i = 0; i < 8; i++) {
          a.clearRect(0, 0, size, size); e.clearRect(0, 0, size, size);
          const elapsed = (i + .5) * .14;
          IconMotion.draw(a, image, "walking-detail", 0, 0, size, elapsed);
          e.drawImage(atlas, i % 4 * 192, Math.floor(i / 4) * 192, 192, 192, 0, 0, size, size);
          const frame = actual.toDataURL(); poses.push(frame);
          if (frame !== expected.toDataURL()) failures.push(`${size}px pose ${i + 1}: wrong approved artwork`);
        }
        if (new Set(poses).size !== 8) failures.push(`${size}px: not eight distinct poses`);
        a.clearRect(0, 0, size, size);
        IconMotion.draw(a, image, "walking-detail", 0, 0, size, (8 + .5) * .14);
        if (actual.toDataURL() !== poses[0]) failures.push(`${size}px: cycle does not loop`);
      }
      return { loaded, failures };
    });
    expect(result.loaded).toBe(true);
    expect(result.failures).toEqual([]);
  });

  test("the natural walk atlas is lazy, and a missing atlas keeps the original still", async ({ page }) => {
    let requests = 0;
    await page.route("**/data/icons/motion/walking-detail-sprite-v1.webp", route => {
      requests++;
      return route.abort();
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/design-system/field-guide-icons.html");
    const walker = page.getByRole("button", { name: "Walking 28 px" });
    await walker.locator("img.art").evaluate(img => img.decode());
    await walker.click();
    await expect(walker.locator("canvas.art")).toBeHidden();
    expect(requests).toBe(0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await walker.click();
    await expect.poll(() => requests).toBe(1);
    await expect(walker.locator("canvas.art")).toBeVisible();
    const still = await walker.evaluate(card => {
      const canvas = document.createElement("canvas"); canvas.width = canvas.height = 256;
      canvas.getContext("2d").drawImage(card.querySelector("img.art"), 0, 0, 256, 256);
      return canvas.toDataURL();
    });
    await expect.poll(() => walker.locator("canvas.art").evaluate(c => c.toDataURL())).toBe(still);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(walker.locator("canvas.art")).toBeHidden();
    await expect(walker.locator("img.art")).toBeVisible();
    expect(requests).toBe(1);
  });

  test("all 41 field-guide icons animate at 28px and keep within their artwork bounds", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const slugs = [
        "stories", "ghost", "historic", "blue-plaques", "landmark-parking", "walking-detail",
        "event", "landmark-museum", "gate", "landmark-drinking-water", "nearby", "tick", "pin",
        "wwII", "tree-common-beech", "tree-hornbeam", "landmark-bicycle-parking", "waymarked",
        "medicine", "art", "science", "landmark-archaeological", "literature", "history",
        "social-history", "theatre", "landmark-bench", "landmark-picnic", "landmark-toilets",
        "landmark-viewpoint", "shop", "crown", "education", "beer", "loading",
        "ponds", "church", "cafe", "landmark-monument", "landmark-memorial", "restaurant",
      ];
      const failures = [];
      for (const slug of slugs) {
        const image = new Image(); image.src = ICON_PATHS[slug]; await image.decode();
        if (!(await IconMotion.prepare(image, slug))) failures.push(`${slug}: motion artwork did not load`);
        const canvas = document.createElement("canvas"); canvas.width = canvas.height = 256;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const small = document.createElement("canvas"); small.width = small.height = 28;
        const smallCtx = small.getContext("2d");
        const frames = new Set();
        for (const elapsed of [0, .35, .7, 1.1, 1.6, 2.1, 2.6]) {
          ctx.clearRect(0, 0, 256, 256);
          if (!IconMotion.draw(ctx, image, slug, 0, 0, 256, elapsed)) failures.push(`${slug}: missing motion`);
          smallCtx.clearRect(0, 0, 28, 28); smallCtx.drawImage(canvas, 0, 0, 28, 28);
          frames.add(small.toDataURL());
          const pixels = ctx.getImageData(0, 0, 256, 256).data;
          let radius = 0;
          for (let i = 3; i < pixels.length; i += 4) {
            if (pixels[i] >= 32) {
              const index = (i - 3) / 4;
              radius = Math.max(radius, Math.hypot(index % 256 - 127.5, Math.floor(index / 256) - 127.5) / 256);
            }
          }
          if (radius > 1 / 1.85) failures.push(`${slug}: frame overflows pin at ${elapsed}s (${radius.toFixed(3)})`);
        }
        if (frames.size < 2) failures.push(`${slug}: stationary at small size`);
        if (image.getAttribute("src") !== ICON_PATHS[slug]) failures.push(`${slug}: source changed`);
      }
      return { count: slugs.length, failures };
    });
    expect(result.count).toBe(41);
    expect(result.failures).toEqual([]);
  });

  test("the mallard visibly quacks twice before returning to its closed bill", async ({ page }) => {
    await setup(page);
    const alpha = await page.evaluate(async () => {
      const image = new Image(); image.src = ICON_PATHS.ponds; await image.decode();
      const c = document.createElement("canvas"); c.width = c.height = 256;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      // Measure below the lower bill after compensating for its normal glide.
      // The original closed bill has no pixels here. An open lower bill does.
      return [0, 11 / 15, 14 / 15, 18 / 15, 23 / 15].map(elapsed => {
        ctx.clearRect(0, 0, 256, 256);
        IconMotion.draw(ctx, image, "ponds", 0, 0, 256, elapsed);
        const p = elapsed / 3, dx = 5.5 * Math.sin(2 * Math.PI * p),
          dy = -3 * (1 - Math.cos(2 * Math.PI * p)) / 2;
        return ctx.getImageData(Math.round(220 + dx), Math.round(97 + dy), 1, 1).data[3];
      });
    });
    expect(alpha[0]).toBeLessThan(32);
    expect(alpha[1]).toBeGreaterThan(120);
    expect(alpha[2]).toBeLessThan(32);
    expect(alpha[3]).toBeGreaterThan(120);
    expect(alpha[4]).toBeLessThan(32);
  });

  test("every supported PNG artwork renders changing frames", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const failures = [];
      const entries = Object.entries(ICON_PATHS).filter(([slug]) => IconMotion.has(slug));
      for (const [slug, src] of entries) {
        const image = new Image(); image.src = src; await image.decode();
        if (!(await IconMotion.prepare(image, slug))) failures.push(`${slug}: motion artwork did not load`);
        const canvas = document.createElement("canvas"); canvas.width = canvas.height = 256;
        const ctx = canvas.getContext("2d");
        const frames = [];
        for (const elapsed of [0, 0.7, 1.9, 3.2]) {
          ctx.clearRect(0, 0, 256, 256);
          if (!IconMotion.draw(ctx, image, slug, 0, 0, 256, elapsed)) failures.push(`${slug}: not rendered`);
          frames.push(canvas.toDataURL());
        }
        if (new Set(frames).size === 1) failures.push(`${slug}: stationary`);
        if (image.getAttribute("src") !== src) failures.push(`${slug}: source changed`);
      }
      return { count: entries.length, failures };
    });
    expect(result.count).toBeGreaterThan(45);
    expect(result.failures).toEqual([]);
  });
});
