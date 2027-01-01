// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, waitForNearbyListStable } = require("./helpers");

// Every marker on the map is one pin family: the white pointer, with the
// place's artwork inside its head. Memorials and plaques used to miss every
// icon rule and get painted as a bare emoji glyph straight onto the map --
// no pointer, different weight, visibly not the same product.
test.describe("Map pins", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
  });

  test("icons recover on their own after one transient load failure", async ({ page }) => {
    let failures = 0;
    await page.route("**/data/icons/beer.png*", (route) => {
      if (failures < 2) { failures++; return route.abort("failed"); }
      return route.continue();
    });
    await page.evaluate(() => {
      const row = document.createElement("div");
      const src = iconPath("beer") + "?transient=1";
      row.innerHTML = `<img class="app-icon" id="transientIcon" src="${src}" alt="">`;
      document.body.appendChild(row);
      window.__transientIconSrc = src;
      getMapImage(src);
    });
    // The recovery is the app retrying after a failed load: wait on what the images report, not on a clock.
    await expect.poll(() => page.evaluate(() => ({
      list: document.getElementById("transientIcon").naturalWidth > 0,
      map: getMapImage(window.__transientIconSrc).naturalWidth > 0,
    })), { timeout: 15000 }).toEqual({ list: true, map: true });
    // The poll proved both images loaded; the two aborted requests prove they recovered from a real failure.
    expect(failures).toBe(2);
  });

  test("an icon that kept failing past every quick retry is asked for again later, and the map shows it once the network is back", async ({ page }) => {
    let requests = 0;
    let networkBack = false;
    await page.route("**/data/icons/beer.png*", (route) => {
      requests++;
      if (!networkBack) return route.abort("failed");
      return route.continue();
    });
    // The waits between attempts (0.8 s to a minute) pass a hundred times faster, so the test does not sit through them.
    const src = await page.evaluate(() => {
      const realSetTimeout = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms >= 800 ? ms / 100 : ms, ...args);
      const url = iconPath("beer") + "?persistent=1";
      getMapImage(url);
      return url;
    });
    // The quick retries all fail: the first request and four retries.
    await expect.poll(() => requests, { timeout: 15000 }).toBe(5);
    expect(await page.evaluate((url) => getMapImage(url).naturalWidth, src), "still broken while the network is down").toBe(0);
    networkBack = true;
    // A frame later on asks again (the map draws on every move) and the pin appears.
    await expect.poll(() => page.evaluate((url) => { requestDraw(); return getMapImage(url).naturalWidth > 0; }, src), { timeout: 15000 }).toBe(true);
    expect(requests).toBeGreaterThan(5);
  });

  test("roads and railway lines use the same illustrated icons in search and details", async ({ page }) => {
    // The detail is shown by a direct call with nothing selected, so a still-pending data refresh would redraw the overview over it.
    await waitForNearbyListStable(page);
    for (const type of ["road", "railway"]) {
      const searchIcon = await page.evaluate(type => {
        const item = type === "road" ? { name: "Forest Road", roadType: "primary" } : { properties: { name: "Forest railway", railway: "rail" } };
        if (type === "road") showRoadDetails(item, 100);
        else showRailwayDetails(item);
        return searchResultIconHtml(type, item);
      }, type);
      await expect(page.locator('#inspectorTitleEmoji img')).toHaveAttribute('src', `data/icons/${type}.png`);
      expect(searchIcon).toContain(`data/icons/${type}.png`);
    }
  });

  test("home artwork has transparent surroundings rather than a square background", async ({ page }) => {
    const transparentFraction = await page.evaluate(async () => {
      const image = new Image();
      image.src = iconPath("home");
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0, 256, 256);
      const pixels = ctx.getImageData(0, 0, 256, 256).data;
      let transparent = 0;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 16) transparent++;
      return transparent / (256 * 256);
    });
    expect(transparentFraction).toBeGreaterThan(0.2);
  });

  test("transport pins use a red London bus and unbadged parking artwork", async ({ page }) => {
    const artwork = await page.evaluate(async () => {
      const samples = {};
      for (const slug of ["bus", "landmark-parking", "landmark-bicycle-parking"]) {
        const image = new Image();
        image.src = iconPath(slug);
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0, 256, 256);
        const pixels = ctx.getImageData(0, 0, 256, 256).data;
        let red = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] > 140 && pixels[i + 1] < 90 && pixels[i + 2] < 80 && pixels[i + 3] > 200) red++;
        }
        // The side profile exposes several upper windows, distinguishing the
        // two-deck bus silhouette from the previous narrow front view.
        let upperWindows = 0;
        let inWindow = false;
        for (let x = 0; x < 256; x++) {
          const i = (85 * 256 + x) * 4;
          const cream = pixels[i] > 230 && pixels[i + 1] > 220 && pixels[i + 2] > 180 && pixels[i + 3] > 200;
          if (cream && !inWindow) upperWindows++;
          inWindow = cream;
        }
        // Check the visible window band, rather than one exact pixel that can
        // sit on a highlight as the illustration or image resampling changes.
        // A transparent patch is not a dark window: require opaque pixels.
        // Measure all three channels so metallic grey body paint remains
        // distinct from the dark glazing even on this three-quarter view.
        const region = (x, y, width, height) => {
          let opaque = 0;
          const sums = [0, 0, 0];
          const rgba = ctx.getImageData(x, y, width, height).data;
          for (let i = 0; i < rgba.length; i += 4) {
            if (rgba[i + 3] > 200) {
              opaque++;
              for (let channel = 0; channel < 3; channel++) sums[channel] += rgba[i + channel];
            }
          }
          const [red, green, blue] = sums.map(sum => opaque ? sum / opaque : 255);
          return { red, green, blue, brightness: 0.2126 * red + 0.7152 * green + 0.0722 * blue,
            coverage: opaque / (width * height) };
        };
        samples[slug] = {
          red, upperWindows,
          // Central side glazing and grey mid-door paint of the side-profile
          // T-Roc, avoiding the narrow cream belt highlight.
          windows: region(60, 98, 48, 11),
          body: region(88, 125, 35, 13),
          badgeAlpha: ctx.getImageData(195, 65, 1, 1).data[3],
        };
      }
      return samples;
    });

    expect(artwork.bus.red, "the double-decker has a visible heritage-red body").toBeGreaterThan(1000);
    expect(artwork.bus.upperWindows, "the side profile exposes the upper-deck windows").toBeGreaterThanOrEqual(3);
    const car = artwork["landmark-parking"];
    expect(car.windows.coverage, "the window band is visibly painted").toBeGreaterThan(0.9);
    expect(car.body.coverage, "the car body is visibly painted").toBeGreaterThan(0.9);
    expect(Math.max(car.body.red, car.body.green, car.body.blue) - Math.min(car.body.red, car.body.green, car.body.blue),
      "the car has neutral metallic-grey rather than blue paint").toBeLessThan(20);
    expect(car.body.brightness, "the grey body is visibly lighter than graphite trim").toBeGreaterThan(110);
    expect(car.windows.brightness, "the car retains its dark windows").toBeLessThan(100);
    expect(car.body.brightness - car.windows.brightness, "the dark windows contrast with the painted body").toBeGreaterThan(40);
    expect(artwork["landmark-parking"].badgeAlpha, "the car has no separate parking badge").toBe(0);
    expect(artwork["landmark-bicycle-parking"].badgeAlpha, "the bicycle has no separate parking badge").toBe(0);
  });

  test("a memorial draws the memorial artwork rather than a candle glyph", async ({ page }) => {
    const resolved = await page.evaluate(() => {
      const memorial = state.landmarks.find((place) => place.category === "memorial");
      if (!memorial) return null;
      // placeIconSlug, not landmarkIconSlug: the filter buckets get a say
      // first, and the "monuments and memorials" bucket was quietly handing
      // all 50 war memorials the standing-stone monument pin instead.
      const slug = placeIconSlug(memorial);
      return { name: memorial.name, slug, path: iconPath(slug) };
    });

    expect(resolved, "the dataset should carry memorials").not.toBeNull();
    expect(resolved.slug).toBe("landmark-memorial");
    expect(resolved.path).toContain("landmark-memorial.png");
  });

  test("a blue plaque draws a plaque, not whatever topic it is also tagged with", async ({ page }) => {
    const resolved = await page.evaluate(() => {
      // A blue plaque that also carries another topic: not every plaque is blue, and
      // the topic is what the roundel has to win over.
      const plaque = state.landmarks.find((place) => place.folkloreCategory === "plaque"
        && place.folkloreTopics?.includes("blue_plaque") && place.folkloreTopics.length > 1);
      if (!plaque) return null;
      const key = placePrimaryFilterKey(plaque);
      return { name: plaque.name, key, slug: filterKindIconSlug(key) };
    });

    expect(resolved, "the dataset should carry plaques").not.toBeNull();
    expect(resolved.key).toBe("blue_plaques");
    expect(resolved.slug).toBe("blue-plaques");
  });

  test("a dig keeps its own artwork rather than the broad historic bucket's", async ({ page }) => {
    const resolved = await page.evaluate(() => {
      const dig = state.landmarks.find((place) => place.category === "archaeological_site");
      if (!dig) return null;
      return { name: dig.name, slug: placeIconSlug(dig), inHistoric: matchesPlaceFilter(dig, "historic") };
    });

    expect(resolved, "the dataset should carry archaeological sites").not.toBeNull();
    expect(resolved.slug).toBe("landmark-archaeological");
    expect(resolved.inHistoric, "it is still a historic site for the filter chip").toBe(true);
  });

  test("no place the map draws is left without artwork of its own", async ({ page }) => {
    // placeIconSlug() is the same resolver the renderer and
    // `npm run audit:icons` use; this holds the line in the browser.
    const fallbacks = await page.evaluate(() => {
      const counts = {};
      for (const place of state.landmarks) {
        if (isPubCategory(place) || isCafeCategory(place) || isShopCategory(place)) continue;
        if (isTransportCategory(place)) continue;
        if (placeIconSlug(place)) continue;
        const category = place.category || place.folkloreCategory || "(none)";
        counts[category] = (counts[category] || 0) + 1;
      }
      return counts;
    });

    // `building=yes` carries no type at all, so there is nothing to draw for
    // it but the pointer and a plain dot. Everything else must have artwork.
    expect(Object.keys(fallbacks).filter((category) => category !== "yes")).toEqual([]);
  });

  test("a place with no artwork still gets the pointer the rest of the pins have", async ({ page }) => {
    const pixels = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 400;
      const ctx = canvas.getContext("2d");
      drawEmojiMapPin(ctx, "\u{1F6B2}", 200, 200, 35);
      const data = ctx.getImageData(0, 0, 400, 400).data;
      let white = 0, drawn = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 200) drawn += 1;
        if (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245 && data[i + 3] > 200) white += 1;
      }
      return { white, drawn };
    });

    // A white pointer head with the glyph on it: a real filled shape, not just floating text.
    expect(pixels.white, "the white pin head is filled").toBeGreaterThan(100);
    expect(pixels.drawn, "and something is drawn on it").toBeGreaterThan(pixels.white);
  });

  test("every place in the Nearby list shows the pin the map draws for it", async ({ page }) => {
    // The list built its icon from the entry's `kind`, which came from a
    // fourth restatement of the classification order. It answered "landmark"
    // for anything the filter predicates did not claim, and
    // filterKindEmoji("landmark") is a bare pushpin glyph -- so 2,180 gates,
    // every bench, toilet, bicycle stand, viewpoint, information board and
    // picnic site was listed as a plain pin with its own artwork drawn on the
    // map right beside it, and memorials, museums and digs were listed under
    // the generic castle.
    const mismatched = await page.evaluate(() => {
      const out = [];
      for (const place of state.landmarks) {
        const slug = placeIconSlug(place);
        if (!slug) continue;
        const listed = landmarkEmoji(place);
        const src = /src="([^"]+)"/.exec(listed);
        // A landmark of the 3D Places map has its own painting on both (see "Painted places" below).
        if (!src || src[1] !== (placePainting(place)?.src || iconPath(slug))) {
          out.push({ name: place.name || place.category, slug, listed: src ? src[1] : listed });
        }
      }
      return out.slice(0, 10);
    });

    expect(mismatched).toEqual([]);
  });

  test("a place the map has artwork for is never listed as a bare glyph", async ({ page }) => {
    const glyphs = await page.evaluate(() => {
      const counts = {};
      for (const place of state.landmarks) {
        if (!placeIconSlug(place)) continue;
        if (landmarkEmoji(place).includes("<img")) continue;
        const key = place.category || place.folkloreCategory || "(none)";
        counts[key] = (counts[key] || 0) + 1;
      }
      return counts;
    });

    expect(glyphs).toEqual({});
  });

  test("the history and location filter chips all match real places", async ({ page }) => {
    // These four switched on a vocabulary matchesPlaceFilter did not handle,
    // so they matched nothing: the chips hid every place they were meant to
    // show, and the icons behind them could never be reached.
    const matches = await page.evaluate(() => {
      const keys = ["historic", "plaques", "monuments", "churches", "campsites"];
      return Object.fromEntries(keys.map((key) => [
        key,
        state.landmarks.filter((place) => matchesPlaceFilter(place, key)).length,
      ]));
    });

    for (const [key, count] of Object.entries(matches)) {
      expect(count, `the ${key} filter should match something`).toBeGreaterThan(0);
    }
  });
});

// A painted place retains its detail painting while its Nearby tile and map pointer share the category icon.
test.describe("Painted places", () => {
  test.use({ geolocation: { latitude: 51.6515, longitude: 0.0625, accuracy: 10 }, permissions: ["geolocation"] });
  const PAINTED = "data/icons/places/church-loughton.webp";
  const GENERAL = "data/icons/church.png";

  // Loughton's St John the Baptist has a painting; the next church in the list, whichever that is, has none.
  async function openChurches(page) {
    // Every picture that is drawn on a map, for telling what a pin had on its face.
    await page.addInitScript(() => {
      window.__drawn = new Set();
      const { drawImage } = CanvasRenderingContext2D.prototype;
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...rest) {
        if (image.currentSrc && /^(mapCanvas|overlayCanvas)$/.test(this.canvas.id)) window.__drawn.add(new URL(image.currentSrc).pathname.slice(1));
        return drawImage.call(this, image, ...rest);
      };
    });
    await setup(page, "/nearby/churches/");
    await waitForNearbyListStable(page);
    const painted = page.locator("#inspectorBody .nearest-item", { hasText: "St John the Baptist" }).first();
    await expect(painted).toBeVisible();
    const plainKey = await page.evaluate(() => {
      const place = [...document.querySelectorAll("#inspectorBody .nearest-item[data-overview-type='landmark']")]
        .map((row) => row.dataset.overviewKey).map((key) => findPlaceByHashKey(key)).find((candidate) => candidate && !placePainting(candidate));
      return placeHashKey(place);
    });
    return { painted, plain: page.locator(`#inspectorBody .nearest-item[data-overview-key="${plainKey}"]`) };
  }

  // The pictures on the pins once the map is close enough to the church for it to have one of its own.
  async function pinsCloseToChurch(page) {
    await page.evaluate(() => {
      const { longitude, latitude } = state.landmarks.find((place) => placePainting(place)?.id === "church-loughton");
      fitToPoints([[-1, -1], [1, 1]].map(([x, y]) => projectLonLat(longitude + x * 0.002, latitude + y * 0.0012)));
      window.__drawn.clear();
      requestDraw();
    });
    return () => page.evaluate(() => { requestDraw(); return [...window.__drawn].filter((src) => /church/.test(src)).sort(); });
  }

  // What stands in an icon's box: the picture it has, and what is behind that.
  const shown = (icon) => icon.evaluate((img) => ({
    src: img.getAttribute("src"),
    there: img.complete && img.naturalWidth > 0,
    behind: getComputedStyle(img).backgroundImage,
    box: [img.getBoundingClientRect().width, img.getBoundingClientRect().height],
  }));

  test("a church with a painting has a category tile and pin, but its own artwork in the detail header", async ({ page }) => {
    const { painted, plain } = await openChurches(page);
    const tile = painted.locator(".nearest-icon img");
    await expect.poll(() => shown(tile), "the Nearby tile uses the category").toMatchObject({ src: GENERAL, there: true, behind: "none" });
    const other = plain.locator(".nearest-icon img");
    await expect.poll(() => shown(other)).toMatchObject({ src: GENERAL, there: true });
    expect((await shown(tile)).box, "in the same box").toEqual((await shown(other)).box);
    // The filter is for all churches.
    await expect(page.locator(".rail-chip", { hasText: "Churches" }).locator("img.app-icon")).toHaveAttribute("src", GENERAL);

    await expect.poll(await pinsCloseToChurch(page), "its own pin has the church category").toEqual([GENERAL]);

    await painted.click();
    await expect(page.locator("#inspectorTitle")).toHaveText("St John the Baptist");
    await expect.poll(() => shown(page.locator("#inspectorTitleEmoji img"))).toMatchObject({ src: PAINTED, there: true, behind: "none" });
    await page.evaluate(() => window.__drawn.clear());
    await expect.poll(() => page.evaluate(() => { requestDraw(); return [...window.__drawn].filter((src) => /church/.test(src)); }), "the pin of the place that is open keeps the category").toEqual([GENERAL]);
  });

  test("the church stands in for a painting that does not come", async ({ page }) => {
    let asked = 0;
    await page.route("**/data/icons/places/church-loughton.webp*", (route) => { asked += 1; return route.abort("failed"); });
    const { painted } = await openChurches(page);
    await expect.poll(() => shown(painted.locator(".nearest-icon img"))).toMatchObject({ src: GENERAL, there: true });
    expect(asked, "Nearby never requests the detail painting").toBe(0);
    await expect.poll(await pinsCloseToChurch(page)).toEqual([GENERAL]);
    await painted.click();
    await expect(page.locator("#inspectorTitle")).toHaveText("St John the Baptist");
    await expect.poll(() => shown(page.locator("#inspectorTitleEmoji img"))).toMatchObject({ src: GENERAL, there: true });
    expect(asked, "the selected detail requested its own painting").toBeGreaterThan(0);
  });

  test("the church is in the box while its painting is on its way", async ({ page }) => {
    let arrive;
    const arrived = new Promise((resolve) => { arrive = resolve; });
    await page.route("**/data/icons/places/church-loughton.webp*", async (route) => { await arrived; await route.continue(); });
    const { painted } = await openChurches(page);
    await expect(painted.locator(".nearest-icon img")).toHaveAttribute("src", GENERAL);
    await painted.click();
    await expect(page.locator("#inspectorTitle")).toHaveText("St John the Baptist");
    const tile = page.locator("#inspectorTitleEmoji img");
    await expect(tile).toHaveAttribute("src", PAINTED);
    const before = await shown(tile);
    expect(before.there).toBe(false);
    expect(before.behind).toContain(GENERAL);
    arrive();
    await expect.poll(() => shown(tile)).toMatchObject({ src: PAINTED, there: true, behind: "none", box: before.box });
  });
});
