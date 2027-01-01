// @ts-check
// Re-tapping the Nearby nav button while already on Nearby: the sheet shakes in place rather than
// sliding out and back in, the list is refreshed and the camera refits to the Nearby ring fit. A
// browse anchor set from the list is kept across the tap, and the panel shows the Nearby list on
// the first tap.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, waitForCameraStill, FIXTURE_TREE, openMapSetup } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };

// Motion stays on: a re-tap shakes the sheet and a screen change slides it, and neither happens under the suite's
// reduced-motion default (the shake is `animation: none` and the slide is skipped), so the shake checks would never see it
// and the "no slide" checks would pass whatever the app did.
test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"], contextOptions: { reducedMotion: "no-preference" } });

const nearbyButton = (page) => page.locator("#nearbyToggle");
const listed = (page) => page.locator("#inspectorBody .nearest-item");

const isPhone = (page) => (page.viewportSize()?.width ?? 0) <= 760;

/** Counts the sheet's own shake from now on. The shake lasts well under half a second, so polling for it while it runs can
 * miss it on a slow machine; the count is recorded as it starts instead. Call before the tap. */
async function watchForSheetShake(page) {
  await page.evaluate(() => {
    window.__shakes = 0;
    const inspector = document.getElementById("inspector");
    inspector.addEventListener("animationstart", (event) => {
      if (event.target === inspector && event.animationName === "sheet-shake") window.__shakes += 1;
    });
  });
}

/** Records a compact trail from now on, for the failure message of a shake that never started (CI-only flake, #963): nav
 * button and sheet class changes, the sheet title, toggle clicks with the screen state at that moment, animation events
 * reaching the sheet, and history writes. Call before the first tap. */
async function startSheetTrail(page) {
  await page.evaluate(() => {
    const trail = (window.__trail = []);
    const t0 = performance.now();
    const note = (text) => trail.push(`${Math.round(performance.now() - t0)}ms ${text}`);
    const inspector = document.getElementById("inspector");
    const toggle = document.getElementById("searchToggle");
    const title = document.getElementById("inspectorTitle");
    const watchAttr = (node, label) => new MutationObserver(() => note(`${label} class="${node.className}"`))
      .observe(node, { attributes: true, attributeFilter: ["class"] });
    watchAttr(toggle, "searchToggle");
    watchAttr(inspector, "#inspector");
    new MutationObserver(() => note(`title "${title.textContent}"`)).observe(title, { childList: true, characterData: true, subtree: true });
    document.addEventListener("click", (event) => {
      const button = event.target.closest && event.target.closest("#searchToggle, #nearbyToggle");
      if (button) {
        note(`click ${button.id} screen-active=${button.classList.contains("screen-active")} minimized=${inspector.classList.contains("minimized")}`);
      }
    }, true);
    for (const type of ["animationstart", "animationend", "animationcancel"]) {
      inspector.addEventListener(type, (event) => {
        note(`${type} ${event.animationName} target=${event.target.id || event.target.className || event.target.tagName}`);
      }, true);
    }
    for (const method of ["pushState", "replaceState"]) {
      const original = history[method];
      history[method] = function (state, unused, url) {
        note(`history.${method} ${url}`);
        return original.apply(this, arguments);
      };
    }
  });
}

/** Waits for the sheet's one shake, and on failure says what the page did instead (see startSheetTrail). */
async function expectSheetShook(page) {
  try {
    await expect.poll(() => page.evaluate(() => window.__shakes)).toBe(1);
  } catch (error) {
    const trail = await page.evaluate(() => (window.__trail || []).join("\n"));
    error.message += `\n\nPage trail:\n${trail || "(no trail recorded)"}`;
    throw error;
  }
}

/** Counts every screen-entry ghost the panel slide would add from now on. */
async function watchForPanelSlide(page) {
  await page.evaluate(() => {
    window.__slides = 0;
    new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement && node.classList.contains("inspector-screen-ghost")) window.__slides += 1;
        });
      }
    }).observe(document.querySelector(".inspector-scroll"), { childList: true, subtree: true });
  });
}

test.describe("Nearby re-tap", () => {
  test("re-tapping open Nearby on a phone shakes the sheet in place with no slide", async ({ page }) => {
    test.skip(!isPhone(page), "phone-specific sheet check");
    await setup(page, "/nearby");
    await expect(listed(page).first()).toBeVisible();
    await watchForPanelSlide(page);
    await watchForSheetShake(page);

    await nearbyButton(page).click();

    await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
    await expectSheetShook(page);
    expect(await page.evaluate(() => window.__slides)).toBe(0);
    await expect(listed(page).first()).toBeVisible();
  });

  test("re-tapping Nearby beside the map shakes the panel in place without a slide @desktop", async ({ page }) => {
    test.skip(isPhone(page), "desktop-specific panel check");
    await setup(page, "/nearby");
    await expect(listed(page).first()).toBeVisible();
    await watchForPanelSlide(page);
    await watchForSheetShake(page);
    await startSheetTrail(page);

    await nearbyButton(page).click();

    // The sheet's own shake animation runs, and no outgoing-screen ghost is created.
    await expectSheetShook(page);
    expect(await page.evaluate(() => window.__slides)).toBe(0);
    await expect(listed(page).first()).toBeVisible();
  });

  test("tapping Nearby after picking a place from the list returns to the list on the first tap", async ({ page }) => {
    await setup(page, "/nearby");
    await expect(listed(page).first()).toBeVisible();
    const title = page.locator("#inspectorTitle");

    // Opening a place from the list moves the panel off the Nearby list.
    await listed(page).first().click();
    await expect(title).not.toHaveText("Epping Forest");

    await nearbyButton(page).click();

    // One tap is enough: the panel is back on the Nearby list without a second press.
    await expect(title).toHaveText("Epping Forest Finds");
    await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
    await expect(listed(page).first()).toBeVisible();
  });
  test("tapping Nearby after moving the browse origin updates the panel on the first tap", async ({ page }) => {
    await setup(page, "/nearby");
    await expect(listed(page).first()).toBeVisible();
    // A tap on open ground moves the browse origin away from the real fix.
    await page.evaluate(() => {
      const latitude = state.userLocation.latitude + 0.02;
      const longitude = state.userLocation.longitude;
      setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
    });
    await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();

    await nearbyButton(page).click();

    // One tap is enough: the panel shows the Nearby list for the moved origin.
    await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    await expect(listed(page).first()).toBeVisible();
    await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
  });
  test("re-tapping Search while on Search shakes the sheet in place without a slide", async ({ page }) => {
    await setup(page, "/nearby");
    await expect(nearbyButton(page)).toBeVisible();
    await page.locator("#searchToggle").click();
    await expect(page.locator("#searchToggle")).toHaveClass(/screen-active/);
    await watchForPanelSlide(page);
    await watchForSheetShake(page);
    await startSheetTrail(page);

    await page.locator("#searchToggle").click();

    await expectSheetShook(page);
    expect(await page.evaluate(() => window.__slides)).toBe(0);
    await expect(page.locator("#searchToggle")).toHaveClass(/screen-active/);
  });

  test("a child animation ending right after a Search re-tap does not cut the sheet's shake short", async ({ page }) => {
    await setup(page, "/nearby");
    await expect(nearbyButton(page)).toBeVisible();
    await page.locator("#searchToggle").click();
    await expect(page.locator("#searchToggle")).toHaveClass(/screen-active/);
    await watchForSheetShake(page);
    await startSheetTrail(page);

    // In the tap's own task, an animation inside the sheet ends (animationend bubbles up to the sheet).
    const stillShaking = await page.evaluate(() => {
      document.getElementById("searchToggle").click();
      const inspector = document.getElementById("inspector");
      inspector.querySelector("#inspectorTitle").dispatchEvent(
        new AnimationEvent("animationend", { bubbles: true, animationName: "some-child-anim" }));
      return getComputedStyle(inspector).animationName.split(",").includes("sheet-shake");
    });

    expect(stillShaking, "the sheet is still set to shake right after the child animation ended").toBe(true);
    await expectSheetShook(page);
  });
});

// The camera, read the same way the other camera specs read it.
async function readCamera(page) {
  await waitForUiToSettle(page);
  // A camera still easing to its framing (slower on a loaded runner) has not landed: read it once it has.
  // A refit queued behind a camera move (deferAnimatedNearbyRefit) runs a frame after that move lands, so it is not landed yet either.
  await page.waitForFunction(() => state.viewportAnimationTo == null && state.viewportAnimationFrame == null
    && pendingNearbyRefitOptions == null && pendingNearbyRefitFrame == null && !markerGroupingPaused());
  return page.evaluate(() => ({
    scale: state.viewport.scale,
    tx: state.viewport.tx,
    ty: state.viewport.ty,
  }));
}

function expectSameCamera(actual, expected, label) {
  const tolerance = 0.5;
  for (const key of ["scale", "tx", "ty"]) {
    expect(Math.abs(actual[key] - expected[key]), `${label}: ${key}`).toBeLessThan(tolerance);
  }
}

// The compass loop makes its last fit once the sensor has been quiet for a moment, so a camera move
// caused by a turn can land after the turn itself. Wait for that last fit.
async function waitForCompassToSettle(page) {
  await expect.poll(() => page.evaluate(() => state.compassAnimationFrame == null)).toBe(true);
}

// One orientation event per frame, the way a phone's compass streams them while it turns, then wait
// until the heading the map shows has caught up with the turn.
async function turnCompass(page, fromDeg, toDeg, frames = 60) {
  await page.evaluate(async ({ fromDeg, toDeg, frames }) => {
    for (let i = 0; i <= frames; i += 1) {
      const deg = fromDeg + ((toDeg - fromDeg) * i) / frames;
      window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
        alpha: (360 - deg) % 360, beta: 0, gamma: 0, absolute: true,
      }));
      await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    }
  }, { fromDeg, toDeg, frames });
  await expect.poll(() => page.evaluate(() =>
    Number.isFinite(state.compassHeading) && Math.abs(state.compassHeading - state.compassHeadingTarget) < 0.5
  )).toBe(true);
  await waitForCompassToSettle(page);
}

// While a card holds the floating slot (the location and cookies ask or the 3D offer, depending on what this visitor has
// answered) the Nearby sheet keeps its height (css/map-ui.css). Answer whichever
// card is up, as a reader does (a second may follow the first), until the slot has been empty for 1.5 s of steady reads. (Fixed 100 ms reads: the default intervals back off to 1 s, so a slow
// decline click used up the 5 s poll budget before enough quiet reads could be taken.)
async function answerCardsInTheSlot(page) {
  const card = page.locator("#consentBanner");
  let quietReads = 0;
  await expect.poll(async () => {
    if (await card.isVisible()) {
      quietReads = 0;
      await page.locator("#consentBannerDecline").click({ timeout: 2000 }).catch(() => {});
      return false;
    }
    quietReads += 1;
    return quietReads >= 15;
  }, { message: "every card in the slot is answered", intervals: [100] }).toBe(true);
}

// The Nearby ring fit for the layout the reader has now. setup() hides the first-run card after boot,
// so the sheet height does not change, but the card's closing can still move the camera. A Nearby tap
// refits for the current sheet; that is the reference to return to.
async function readNearbyRingFit(page) {
  // The reference is the fit with no card up, so it is the settled layout.
  await answerCardsInTheSlot(page);
  await nearbyButton(page).click();
  // The location watch's first fix follows the camera once, a moment after boot: take the reference after it has landed.
  await page.waitForFunction(() => state.lastLocationUpdateAt != null);
  // A late card (or its leaving) changes the sheet's height, and the rings are refitted to it as one eased move that can
  // start after the camera first looked still. Take the reference only once the sheet has settled and two reads agree.
  let previous = null;
  await expect.poll(async () => {
    // A folded phone sheet has come to rest once its height has stopped easing.
    const settled = await page.evaluate(() => els.inspector.classList.contains("minimized")
      ? els.inspector.getAnimations().length === 0
      : settledExpandedInspectorRect().height === els.inspector.getBoundingClientRect().height);
    const camera = await readCamera(page);
    const same = previous !== null && ["scale", "tx", "ty"].every((key) => Math.abs(camera[key] - previous[key]) < 0.5);
    previous = camera;
    return settled && same;
  }).toBe(true);
  return previous;
}

test.describe("Nearby camera returns to the Nearby ring fit", () => {
  // The 3D offer answered beforehand, as in 10-secondary-screen-camera: unanswered, it arrives a second or two after
  // boot, part-way through these steps, and answering it took the whole of the wait on a slow runner.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
  });

  test("tapping Nearby on plain Nearby returns a zoomed-out map to the Nearby ring fit", async ({ page }) => {
    await setup(page, "/nearby");
    const ringFit = await readNearbyRingFit(page);

    // The map has been left zoomed out (for example by a pinch that was never undone). Let the camera rest first: a
    // refit still easing in would land on top of the zoom-out and undo it.
    await waitForCameraStill(page);
    await page.evaluate(() => {
      state.viewport.scale *= 0.5;
      requestDraw();
    });
    const zoomedOut = await readCamera(page);
    expect(zoomedOut.scale).toBeLessThan(ringFit.scale * 0.75);

    await nearbyButton(page).click();

    expectSameCamera(await readCamera(page), ringFit, "after tapping Nearby");
  });

  test("tapping Nearby after Map setup closes returns a map zoomed out since then to the Nearby ring fit", async ({ page }) => {
    await setup(page, "/nearby");
    const ringFit = await readNearbyRingFit(page);

    await openMapSetup(page);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    // Closing Map setup ends the first-run flow, and a card takes the floating slot (the location and cookies ask or the 3D
    // offer, depending on what this visitor has already answered): the Nearby sheet keeps its height, but a
    // Nearby tap could still refit the rings while it is up. Answer whichever card comes up, as a reader does (a second card
    // may follow the first), and let the camera settle before reading it.
    await answerCardsInTheSlot(page);
    await expect.poll(() => page.evaluate(() => settledExpandedInspectorRect().height === els.inspector.getBoundingClientRect().height)).toBe(true);
    // The rings are refitted for the grown sheet as one eased move: let it land before zooming out, or it would undo the zoom.
    await expect.poll(async () => Math.abs((await readCamera(page)).scale - ringFit.scale)).toBeLessThan(0.5);

    // The map is zoomed out after the setup dialog has closed, so only the Nearby tap can fix it.
    await waitForCameraStill(page);
    await page.evaluate(() => {
      state.viewport.scale *= 0.5;
      requestDraw();
    });
    expect((await readCamera(page)).scale).toBeLessThan(ringFit.scale * 0.75);

    await nearbyButton(page).click();

    expectSameCamera(await readCamera(page), ringFit, "after Map setup closed and Nearby tapped");
  });

  test("tapping Nearby on plain Nearby keeps a stale compass heading, by design", async ({ page }) => {
    await setup(page, "/nearby");
    await turnCompass(page, 0, 90);
    const headingBefore = await page.evaluate(() => state.compassHeading);

    // Deliberate: the compass has been quiet for longer than goToInitialView()'s stale-sensor limit,
    // and a re-tap still keeps the heading the map is showing rather than clearing it (north-up).
    await page.evaluate(() => {
      state.compassLastEventAt = performance.now() - 10_000;
    });

    await nearbyButton(page).click();
    await waitForUiToSettle(page);

    expect(await page.evaluate(() => state.compassHeading)).toBeCloseTo(headingBefore, 0);
  });
});

// Plain Nearby: the title, the document title and the list heading name no category.
async function expectPlainNearbyLabels(page) {
  await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
  await expect(page).toHaveTitle("Nearby | Epping Forest Finds");
  await expect(page.locator(".nearby-category-results")).toHaveCount(0);
}

const SUBFILTER_KEYS = ["trees", "cows", "ponds_streams", "pubs", "restaurants", "cafes", "shops", "bus", "underground", "national_rail", "parking", "historic", "plaques", "monuments", "ww2", "churches", "education", "medicine", "campsites", "courts", "gyms", "leisure", "legends", "literature", "film_tv", "art", "events"];

/** Opens a group's card (if it is not open) and taps off every chip of it that is on, leaving the other groups alone. */
async function railTurnGroupOff(page, key) {
  const icon = page.locator(`#inspectorBody .rail-ico[data-rail-key="${key}"]`);
  if ((await icon.getAttribute("aria-expanded")) !== "true") await icon.click();
  const on = page.locator('#inspectorBody .rail-peek .rail-chip[aria-pressed="true"]');
  while ((await on.count()) > 0) {
    const chip = on.first();
    const sub = await chip.getAttribute("data-rail-sub");
    await chip.click();
    await expect(page.locator(`#inspectorBody .rail-chip[data-rail-sub="${sub}"]`)).toHaveAttribute("aria-pressed", "false");
  }
}

test.describe("A re-tap keeps the view the reader set up", () => {
  // A subcategory is its chip in the open card; a group is its icon.
  const railPill = (page, key) => page.locator(SUBFILTER_KEYS.includes(key)
    ? `#inspectorBody .rail-chip[data-rail-sub="${key}"]`
    : `#inspectorBody .rail-ico[data-rail-key="${key}"]`);
  const sortedFilters = (page) => page.evaluate(() => [...state.overviewFilters].sort().join(","));
  // The stored string exactly as written, so a test can tell an untouched store from a rewritten one.
  const savedRaw = (page) => page.evaluate(() => localStorage.getItem("forest-finds-filter-state-v1"));
  const savedFilters = (page) => page.evaluate(() => {
    const stored = JSON.parse(localStorage.getItem("forest-finds-filter-state-v1") || "null");
    return stored && Array.isArray(stored.filters) ? stored.filters.slice().sort().join(",") : null;
  });
  // Seeds the saved set once per tab. An init script runs again on every reload, so without the marker a reload
  // would put the seeded set back over whatever the reader saved.
  const seedSavedFilters = (page, filters) => page.addInitScript((list) => {
    if (sessionStorage.getItem("seeded-filters")) return;
    sessionStorage.setItem("seeded-filters", "1");
    localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters: list }));
  }, filters);

  test("a re-tap on Nearby returns the rail to its top level and keeps the subcategory picks", async ({ page }) => {
    // The saved set holds all of Food. Tapping Cafes on the Food landing takes it out of the saved set.
    await seedSavedFilters(page, ["pubs", "restaurants", "cafes", "shops"]);
    await setup(page, "/nearby/food");
    await railPill(page, "cafes").click();
    await expect(railPill(page, "pubs")).toHaveCount(1);

    await nearbyButton(page).click();
    await waitForUiToSettle(page);

    await expect(railPill(page, "pubs")).toHaveCount(0);
    await expect(railPill(page, "food")).toHaveAttribute("aria-label", "Food: 3 of 4 categories shown");
    // The address keeps naming the set the reader picked.
    await expect(page).toHaveURL(/\/nearby\?(?:radius=30&)?show=pubs,restaurants,shops$/);
    expect(await sortedFilters(page)).toBe("pubs,restaurants,shops");
    expect(await savedFilters(page)).toBe("pubs,restaurants,shops");
  });

  test("a rail pick stays on a re-tap", async ({ page }) => {
    await setup(page, "/nearby");
    const before = await sortedFilters(page);
    await railTurnGroupOff(page, "nature");
    const picked = await sortedFilters(page);
    expect(picked, "the rail pick changes the set").not.toBe(before);

    await nearbyButton(page).click();
    await waitForUiToSettle(page);

    expect(await sortedFilters(page)).toBe(picked);
    await expect(railPill(page, "nature")).not.toHaveClass(/is-on/);
  });

  test("a single subcategory pick stays on a re-tap", async ({ page }) => {
    // Three subcategories are turned off on the Food landing, leaving cafes as the one pick.
    await seedSavedFilters(page, ["pubs", "restaurants", "cafes", "shops"]);
    await setup(page, "/nearby/food");
    await railPill(page, "pubs").click();
    await railPill(page, "restaurants").click();
    await railPill(page, "shops").click();
    await expect(page).not.toHaveURL(/[?&]show=/);
    expect(await sortedFilters(page)).toBe("cafes");

    await nearbyButton(page).click();
    await waitForUiToSettle(page);

    expect(await sortedFilters(page)).toBe("cafes");
    expect(await savedFilters(page)).toBe("cafes");
    await expect(railPill(page, "food")).toHaveAttribute("aria-label", "Food: 1 of 4 categories shown");
  });

  test("a re-tap with an expanded cluster leaves the cluster, restores the walking radius and keeps the browse anchor", async ({ page }) => {
    await setup(page, "/nearby");
    const ownRadius = await page.evaluate(() => state.walkingDistanceMinutes);

    // Tapping a cluster on the map expands it: the same call the tap makes.
    await page.evaluate(() => {
      const lookup = activeIconLookup();
      const clusters = buildMapMarkers(lookup, worldToScreen);
      focusNearbyOnClusterGroup(clusters.find((candidate) => candidate.items.length >= 2));
    });
    await expect.poll(() => page.evaluate(() => Boolean(state.clusterExpanded))).toBe(true);
    const clusteredRadius = await page.evaluate(() => state.walkingDistanceMinutes);
    expect(clusteredRadius, "the cluster sets its own radius").not.toBe(ownRadius);
    const anchorBefore = await page.evaluate(() => ({ latitude: state.nearbyAnchor?.latitude, longitude: state.nearbyAnchor?.longitude }));
    expect(Number.isFinite(anchorBefore.latitude), "the cluster leaves a browse anchor").toBe(true);

    await nearbyButton(page).click();
    await waitForUiToSettle(page);

    expect(await page.evaluate(() => Boolean(state.clusterExpanded))).toBe(false);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(ownRadius);
    expect(await page.evaluate(() => ({ latitude: state.nearbyAnchor?.latitude, longitude: state.nearbyAnchor?.longitude }))).toEqual(anchorBefore);
    await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
    await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
  });

  test("a re-tap on a landing page restores the reader's saved filters without sliding the sheet", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters: ["trees", "ponds_streams"] }));
    });
    await setup(page, "/nearby/food");
    // The landing shows its own category lens, not the reader's saved filters.
    expect(await sortedFilters(page)).not.toBe("ponds_streams,trees");
    await watchForPanelSlide(page);

    await nearbyButton(page).click();
    await waitForUiToSettle(page);

    expect(await sortedFilters(page)).toBe("ponds_streams,trees");
    expect(await page.evaluate(() => window.__slides)).toBe(0);
  });

  test("a rail pick on plain Nearby is saved: a reload keeps it", async ({ page }) => {
    await setup(page, "/nearby");
    const before = await sortedFilters(page);
    await railTurnGroupOff(page, "nature");
    const picked = await sortedFilters(page);
    expect(picked, "the rail pick changes the set").not.toBe(before);
    expect(await savedFilters(page)).toBe(picked);

    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await waitForUiToSettle(page);

    expect(await sortedFilters(page)).toBe(picked);
    await expect(railPill(page, "nature")).not.toHaveClass(/is-on/);
  });

  test("visiting a category landing shows that category without changing the saved set", async ({ page }) => {
    await seedSavedFilters(page, ["ponds_streams", "trees"]);
    await setup(page, "/nearby/food");
    // The landing shows its own category: the Food pills are pressed, and the saved set is not.
    await expect(railPill(page, "pubs")).toHaveAttribute("aria-pressed", "true");
    expect(await sortedFilters(page)).not.toBe("ponds_streams,trees");
    expect(await savedFilters(page)).toBe("ponds_streams,trees");
  });

  test("a pill tap on a category landing saves the landing's set, and a reload keeps it", async ({ page }) => {
    // The Food landing shows all four Food categories. Tapping Cafes edits that shown set, saves it and
    // moves the URL to plain Nearby. A reload then shows the saved set, not the earlier picks.
    await seedSavedFilters(page, ["ponds_streams", "trees"]);
    await setup(page, "/nearby/food");
    await expect(railPill(page, "cafes")).toHaveAttribute("aria-pressed", "true");
    await railPill(page, "cafes").click();
    await expect(railPill(page, "cafes")).toHaveAttribute("aria-pressed", "false");
    await expect(page).toHaveURL(/\/nearby\?(?:radius=30&)?show=pubs,restaurants,shops$/);
    // The saved set is the view the reader edited: the Food categories still on, which excludes the earlier picks.
    expect(await savedFilters(page)).toBe("pubs,restaurants,shops");

    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await waitForUiToSettle(page);
    expect(await sortedFilters(page)).toBe("pubs,restaurants,shops");
  });

  test("Everything within a place shows every category and leaves the saved picks as they were after a reload", async ({ page }) => {
    await seedSavedFilters(page, ["ponds_streams", "trees"]);
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("tree");
    const savedBefore = await savedRaw(page);

    await page.locator("#inspectorBody [data-action='walk-radius']").click();

    await expect.poll(() => page.evaluate(() => state.overviewFilters.length)).toBe(await page.evaluate(() => everythingFilterKeys().length));
    expect(await savedRaw(page)).toBe(savedBefore);

    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await waitForUiToSettle(page);
    expect(await savedRaw(page)).toBe(savedBefore);
  });

  test("closing Map setup from a landing without changes keeps the landing and leaves the saved picks in storage", async ({ page }) => {
    await seedSavedFilters(page, ["ponds_streams", "trees"]);
    await setup(page, "/nearby/food");
    const savedBefore = await savedRaw(page);
    const urlBefore = page.url();

    await openMapSetup(page);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.locator("#onboardingOverlay .onboarding-close").click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();

    // Nothing was saved, so the landing still shows its own Food set, at its own URL.
    expect(page.url()).toBe(urlBefore);
    expect(await sortedFilters(page)).toBe("cafes,pubs,restaurants,shops");
    expect(await savedRaw(page)).toBe(savedBefore);
  });

  test("a whole group picked on its landing keeps that group's page and name, before and after a reload", async ({ page }) => {
    await seedSavedFilters(page, ["pubs", "restaurants", "cafes", "shops"]);
    await setup(page, "/nearby/food");
    // Cafes off and back on leaves all four Food subcategories saved, so the whole group is picked.
    await railPill(page, "cafes").click();
    await railPill(page, "cafes").click();
    expect(await sortedFilters(page)).toBe("cafes,pubs,restaurants,shops");
    await expect(page).toHaveURL(/\/nearby\/food\/$/);
    await expect(page.locator("#inspectorTitle")).toHaveText("Food");

    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await waitForUiToSettle(page);
    expect(await sortedFilters(page)).toBe("cafes,pubs,restaurants,shops");
    await expect(page.locator("#inspectorTitle")).toHaveText("Food");
  });

  test("a single subcategory pick names its category in the Nearby title and the document title", async ({ page }) => {
    // Three subcategories are turned off on the Food landing, leaving cafes as the one pick.
    await seedSavedFilters(page, ["pubs", "restaurants", "cafes", "shops"]);
    await setup(page, "/nearby/food");
    await railPill(page, "pubs").click();
    await railPill(page, "restaurants").click();
    await railPill(page, "shops").click();
    await expect(page).not.toHaveURL(/[?&]show=/);

    await expect(page).toHaveTitle("Cafés near Epping Forest | Epping Forest Finds");
    await expect(page.locator("#inspectorTitle")).toHaveText("Cafés");
  });
});

test.describe("A Nearby tap on the folded sheet", () => {
  test("opens it directly, keeps the picked filters and cluster, then a second tap returns to the walking ring", async ({ page }) => {
    await setup(page, "/nearby");
    // Food is picked off, which leaves the trees on the map, so a group is still there to expand.
    await railTurnGroupOff(page, "food");
    const picked = await page.evaluate(() => [...state.overviewFilters].sort().join(","));
    const radius = await page.evaluate(() => state.walkingDistanceMinutes);
    await page.evaluate(() => {
      const lookup = activeIconLookup();
      const clusters = buildMapMarkers(lookup, worldToScreen);
      focusNearbyOnClusterGroup(clusters.find((candidate) => candidate.items.length >= 2));
    });
    await expect.poll(() => page.evaluate(() => Boolean(state.clusterExpanded))).toBe(true);
    await waitForUiToSettle(page);
    const clusterRadius = await page.evaluate(() => state.walkingDistanceMinutes);
    expect(clusterRadius).not.toBe(radius);
    const anchor = await page.evaluate(() => ({ latitude: state.nearbyAnchor?.latitude, longitude: state.nearbyAnchor?.longitude }));
    expect(Number.isFinite(anchor.latitude)).toBe(true);

    await page.evaluate(() => setInspectorMinimized(true));
    await expect(page.locator("#inspector")).toHaveClass(/minimized/);

    await nearbyButton(page).click();
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
    expect(await page.evaluate(() => [...state.overviewFilters].sort().join(","))).toBe(picked);
    expect(await page.evaluate(() => Boolean(state.clusterExpanded))).toBe(true);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(clusterRadius);
    await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
    const clusterCamera = await readCamera(page);

    // Once open, Nearby re-taps leave the cluster and restore the user's radius, without losing the browse anchor.
    await nearbyButton(page).click();
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
    expect(await page.evaluate(() => [...state.overviewFilters].sort().join(","))).toBe(picked);
    expect(await page.evaluate(() => Boolean(state.clusterExpanded))).toBe(false);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(radius);
    expect(await page.evaluate(() => ({ latitude: state.nearbyAnchor?.latitude, longitude: state.nearbyAnchor?.longitude }))).toEqual(anchor);
    const refitted = await readCamera(page);
    expect(refitted.scale).toBeLessThan(clusterCamera.scale);
    // The open sheet's settled framing is stable when the camera is asked to fit the ring again.
    await page.evaluate(() => refitNearbyRingView());
    expectSameCamera(await readCamera(page), refitted, "the reopened Nearby ring does not shift on refit");
  });
});
