// A raised town counts places with custom buildings in its clusters too. Their pointers
// must survive a cluster tap, rather than vanishing once the camera parts the group.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle } = require("./helpers");

test.use({
  viewport: { width: 390, height: 700 },
  colorScheme: "dark",
  permissions: ["geolocation"],
  geolocation: { latitude: 51.65594, longitude: 0.0635 },
  reducedMotion: "no-preference",
});

async function layout(page) {
  return page.evaluate(() => {
    const dpr = pixelRatio();
    const stage = placesMapStage().getBoundingClientRect();
    const scene = placesMap3d;
    return {
      distance: scene.map.state.dist,
      revealed: [...scene.revealed],
      pins: scene.painted.map((marker) => {
        const x = stage.left + marker.screenPt.x / dpr;
        const y = stage.top + marker.screenPt.y / dpr - 25;
        return {
          x, y,
          items: marker.items.map((item) => ({
            name: item.name,
            key: placeHashKey(item),
            path: placePagePath(item),
            building: placesMapLinks(item).some((link) => scene.marks?.has(link)),
          })),
          visible: document.elementFromPoint(x, y)?.classList.contains("places-map-3d-scene") ?? false,
        };
      }),
    };
  });
}

async function settle(page) {
  await page.waitForFunction(() => placesMap3d.map && !placesMap3d.map.state.moving);
  await waitForUiToSettle(page);
}

async function openPubs(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("**/api/features*", (route) => route.fulfill({ json: { community: false } }));
  await page.addInitScript(() => {
    localStorage.setItem("ff-theme", "dark");
    window.__placesMap3dForce = true;
    // Exercise the real camera, projection, overlay and touch handling without requiring
    // an accelerated WebGL rasterizer on CI. No pin or clustering logic is stubbed.
    for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) {
      WebGL2RenderingContext.prototype[name] = () => {};
    }
  });
  await page.goto("/places/loughton/");
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && !routerBooting
    && placesMap3d.mode === "town:loughton" && placesMap3d.map && !placesMap3d.map.state.moving);
  await page.addStyleTag({ content: "#consentBanner,#locationInviteBanner,#compassCalibrationBanner {display:none!important}" });
  await waitForUiToSettle(page);
  await page.locator('#inspectorBody a[href="/places/loughton/pubs/"]').first().click();
  await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
  await page.waitForFunction(() => !placesMap3d.map.state.moving && placesMap3d.painted.length > 0);
  await settle(page);
}

for (const area of ["north", "south"]) {
  test(`3D pub cluster in ${area} Loughton keeps its custom-building pointers`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "phone viewport and real touch gesture");
    test.setTimeout(100_000);
    await openPubs(page);
    const before = await layout(page);
    expect(before.revealed).toEqual([]);
    const groups = before.pins.filter((pin) => pin.items.length > 1 && pin.visible).sort((a, b) => a.y - b.y);
    expect(groups.length).toBeGreaterThanOrEqual(2);
    const group = area === "north" ? groups[0] : groups.at(-1);
    const buildings = group.items.filter((item) => item.building);
    expect(buildings.length).toBeGreaterThanOrEqual(2);

    await page.touchscreen.tap(group.x, group.y);
    await expect.poll(async () => (await layout(page)).distance).toBeLessThan(before.distance);
    await settle(page);
    // Every counted venue remains discoverable, either as its own pin or a subgroup.
    // The all-painted northern cluster used to result in zero visible markers.
    await expect.poll(async () => {
      const { pins } = await layout(page);
      const represented = new Set(pins.flatMap((pin) => pin.items.map((item) => item.key)));
      return group.items.filter((item) => !represented.has(item.key)).map((item) => item.name);
    }).toEqual([]);
    const after = await layout(page);
    const pick = after.pins.find((pin) => pin.visible && pin.items.length === 1
      && buildings.some((item) => item.key === pin.items[0].key));
    expect(pick, "a previously suppressed painted pub has a visible pointer").toBeTruthy();

    if (area === "north") {
      await page.touchscreen.tap(pick.x, pick.y);
      await expect(page.locator("#inspectorTitle")).toHaveText(pick.items[0].name);
      await expect.poll(async () => (await layout(page)).revealed).toEqual([]);
    } else {
      await expect(page.locator("#walkBackButton")).toHaveText("Back to Loughton");
      await page.locator("#walkBackButton").click();
      await settle(page);
      await expect.poll(async () => (await layout(page)).revealed).toEqual([]);
      // Selecting a different category also resets the disclosure state.
      // A return to the pubs is an ordinary overview, never an accumulation of old pins.
      await page.evaluate(() => navigateInApp("/places/loughton/"));
      await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
      await page.locator('#inspectorBody a[href="/places/loughton/pubs/"]').first().click();
      await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
      await settle(page);
      expect((await layout(page)).revealed).toEqual([]);
    }
  });
}
