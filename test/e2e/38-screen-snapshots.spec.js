// @ts-check
// Visual snapshots of the app screens whose own journey file runs on desktop only (search, feedback,
// events) or needs a first-visit state no other snapshot has (onboarding). Every app screen has a
// baseline on both projects, so a visible change to any of them shows up as a diff in the PR. The
// functional behaviour of each screen is covered by its journey spec; these only guard what it looks like.
const { test, expect } = require("@playwright/test");
const { useSourcePlaces, expectDimmedPinHeads, setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, mockEventsApi, denyGeolocationUnlessGranted, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle, waitForNearbyListStable, openMapSetup, expandCategoryGroup, dragMapFrom } = require("./helpers");

// These specs serve their own fixtures for the place source files, so the loader reads those, not the boot file.
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

test.describe("Search screen snapshots", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/nearby/search");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
  });

  test("snapshot: search screen before typing", async ({ page }) => {
    await expect(page.locator("#mapSearchResults")).toContainText("Search for a tree tag");
    await settle(page);
    await expect(page).toHaveScreenshot("search-screen.png", { fullPage: false });
  });

  test("snapshot: search screen, field focused", async ({ page }) => {
    await expect(page.locator("#mapSearchResults")).toContainText("Search for a tree tag");
    await page.locator("#mapSearchInput").focus();
    await settle(page);
    await expect(page).toHaveScreenshot("search-screen-focused.png", { fullPage: false });
  });

  // The populated Search capture is in 65-search-missing.spec.js, where the full
  // result and reporting action are both visible.

});

// Its own test rather than inside the describe above: that block's beforeEach loads everything before
// the tree requests could be held.
test("snapshot: search screen while trees are still loading", async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  await page.route(/data\/trees\/|Veteran_Tree_Register/, async (route) => {
    await released;
    await route.continue();
  });
  try {
    await page.goto("/nearby");
    await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/loading/);
    // setup() cannot be used (it waits for every dataset). Minimum of its steps: the router boot wait
    // (helpers.js gotoAndWaitForMap, routerBooting === false) and hiding the location prompts (setup()).
    await page.waitForFunction(() => routerBooting === false);
    await page.evaluate(() => {
      for (const id of ["locationGate", "locationInviteBanner", "consentBanner", "compassCalibrationBanner", "adventureBanner"]) {
        const el = document.getElementById(id);
        if (el && !el.hidden) el.hidden = true;
      }
    });
    await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/loading/);
    await page.click("#searchToggle");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await expect(page.locator("#mapSearchResults")).toContainText("Still loading trees");
    await expect(page.locator(".search-example").first()).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("search-screen-loading.png", { fullPage: false });
  } finally {
    release();
  }
});

test("snapshot: feedback screen", async ({ page }) => {
  await setup(page, "/feedback");
  await expect(page.locator("#reportForm")).toBeVisible();
  await settle(page);
  await expect(page).toHaveScreenshot("feedback-screen.png", { fullPage: false });
});

for (const [kind, name] of [["Tree", "tree"], ["Place", "place"]]) {
  test(`snapshot: add a missing ${name} form, opened from Feedback`, async ({ page }) => {
    await setup(page, "/feedback");
    await page.getByRole("button", { name: "Something missing from the map?" }).click();
    await page.getByRole("radio", { name: kind }).check();
    await expect(page.getByRole("dialog").getByLabel(/Photo \(optional\)/)).toBeAttached();
    await settle(page);
    await expect(page).toHaveScreenshot(`feedback-missing-${name}.png`, { fullPage: false });
  });
}

// The tag message and the Place checkbox on the missing report (the other field messages are in 62-nearby-missing).
test.describe("Missing report snapshots with a location", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await setup(page);
    await page.getByRole("button", { name: "Something missing from here?" }).click();
  });

  test("snapshot: missing report, tag needed", async ({ page }) => {
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator("#nearbyMissingTagError")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("missing-tag-needed.png", { fullPage: false });
  });

  for (const ticked of [true, false]) {
    test(`snapshot: missing place from Nearby, at the place ${ticked ? "ticked" : "unticked"}`, async ({ page }) => {
      await page.getByRole("radio", { name: "Place" }).check();
      await page.getByRole("checkbox", { name: "I'm at this place now" }).setChecked(ticked);
      await settle(page);
      await expect(page).toHaveScreenshot(`missing-place-${ticked ? "here" : "away"}.png`, { fullPage: false });
    });
  }
});

test("snapshot: onboarding on a first visit", async ({ page }) => {
  // No skipOnboarding(): this is the first-visit state. The map remains usable beneath the
  // non-blocking usage data notice.
  await page.addInitScript(() => {
    localStorage.removeItem("ff-track-v1");
    localStorage.removeItem("ff-cookie-consent");
    const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
    if (originalQuery) {
      navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
        ? Promise.resolve({ state: "prompt", onchange: null })
        : originalQuery(descriptor);
    }
  });
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
  await page.goto("/nearby");
  await expect(page.locator("#consentBanner")).toContainText("Usage data is on");
  for (const step of ["trees", "places", "paths", "roads", "environment", "forest"]) {
    await expect(page.locator(`[data-load-step="${step}"]`)).toHaveClass(/\b(done|error)\b/);
  }
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("onboarding.png", { fullPage: false });
});

test("snapshot: location blocked, explained at the Nearby tap", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("ff-track-v1");
    localStorage.removeItem("ff-cookie-consent");
    const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
    if (originalQuery) {
      navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
        ? Promise.resolve({ state: "denied", onchange: null })
        : originalQuery(descriptor);
    }
  });
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
  await page.goto("/nearby");
  await page.locator("#nearbyToggle").click();
  await expect(page.locator("#locationInviteBanner")).toContainText("Allow it in your browser's site settings");
  for (const step of ["trees", "places", "paths", "roads", "environment", "forest"]) {
    await expect(page.locator(`[data-load-step="${step}"]`)).toHaveClass(/\b(done|error)\b/);
  }
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("onboarding-location-blocked.png", { fullPage: false });
});

test("snapshot: location offered at the Nearby tap", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("ff-track-v1");
    localStorage.removeItem("ff-cookie-consent");
    const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
    if (originalQuery) {
      navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
        ? Promise.resolve({ state: "prompt", onchange: null })
        : originalQuery(descriptor);
    }
  });
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
  await page.goto("/nearby");
  await page.locator("#nearbyToggle").click();
  await expect(page.locator("#locationInviteBanner")).toContainText("Share your location");
  for (const step of ["trees", "places", "paths", "roads", "environment", "forest"]) {
    await expect(page.locator(`[data-load-step="${step}"]`)).toHaveClass(/\b(done|error)\b/);
  }
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("location-invite-nearby-tap.png", { fullPage: false });
});

test("snapshot: settings while location is still being found", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("ff-track-v1");
    localStorage.removeItem("ff-cookie-consent");
    const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
    if (originalQuery) {
      navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
        ? Promise.resolve({ state: "prompt", onchange: null })
        : originalQuery(descriptor);
    }
    window.__forestFindsGeolocationStubbed = true;
    // A request that never answers: the state right after allowing, before the first fix.
    navigator.geolocation.getCurrentPosition = () => {};
    navigator.geolocation.watchPosition = () => 1;
    navigator.geolocation.clearWatch = () => {};
  });
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.locator("#nearbyToggle").click();
  await page.locator("#locationInviteButton").click();
  await page.locator("#settingsToggle").click();
  await expect(page.locator("#locationStatus")).toHaveText("finding you…");
  for (const step of ["trees", "places", "paths", "roads", "environment", "forest"]) {
    await expect(page.locator(`[data-load-step="${step}"]`)).toHaveClass(/\b(done|error)\b/);
  }
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("settings-location-pending.png", { fullPage: false });
});

test("snapshot: guided onboarding after non-blocking consent", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("ff-track-v1");
    localStorage.removeItem("ff-cookie-consent");
    const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
    if (originalQuery) {
      navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
        ? Promise.resolve({ state: "prompt", onchange: null })
        : originalQuery(descriptor);
    }
  });
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
  await page.goto("/nearby");
  await page.locator("#consentBannerDecline").click();
  await openMapSetup(page);
  await expect(page.getByRole("dialog", { name: "Map setup" })).toBeVisible();
  for (const step of ["trees", "places", "paths", "roads", "environment", "forest"]) {
    await expect(page.locator(`[data-load-step="${step}"]`)).toHaveClass(/\b(done|error)\b/);
  }
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("onboarding-analytics.png", { fullPage: false });
});

test("snapshot: map setup category list over Nearby", async ({ page }) => {
  await setup(page);
  await openMapSetup(page);
  await expect(page.getByRole("dialog", { name: "Map setup" })).toBeVisible();
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("map-setup.png", { fullPage: false });
});

test("snapshot: map setup category list over Nearby after Not now", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("ff-track-v1");
    localStorage.removeItem("ff-cookie-consent");
    localStorage.removeItem("ff-location-v1");
    const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
    if (originalQuery) {
      navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
        ? Promise.resolve({ state: "prompt", onchange: null })
        : originalQuery(descriptor);
    }
  });
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
  await page.goto("/nearby");
  await page.locator("#nearbyToggle").click();
  await page.locator("#locationInviteDismiss").click();
  await expect(page.locator("#consentBanner")).toContainText("Location is off");
  await openMapSetup(page);
  await expect(page.getByRole("dialog", { name: "Map setup" })).toBeVisible();
  await expect(page.locator("#consentBanner")).toBeHidden();
  for (const step of ["trees", "places", "paths", "roads", "environment", "forest"]) {
    await expect(page.locator(`[data-load-step="${step}"]`)).toHaveClass(/\b(done|error)\b/);
  }
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("map-setup-after-not-now.png", { fullPage: false });
});

test("snapshot: map setup category list scrolled to the end", async ({ page }) => {
  await setup(page);
  await openMapSetup(page);
  await expandCategoryGroup(page, "Locations");
  await expandCategoryGroup(page, "Stories");
  const last = page.getByRole("checkbox", { name: "Show Events" });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("map-setup-list-end.png", { fullPage: false });
});

test("snapshot: map setup category list with a group open", async ({ page }) => {
  await setup(page);
  await openMapSetup(page);
  await expandCategoryGroup(page, "Food");
  const cafes = page.locator('#onboardingOverlay .rail-chip[data-key="cafes"]');
  await cafes.click();
  await expect(cafes).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => document.activeElement.blur());
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("map-setup-list-chips.png", { fullPage: false });
});

test("snapshot: map setup category list with a group switched off", async ({ page }) => {
  await setup(page);
  await openMapSetup(page);
  const nature = page.getByRole("checkbox", { name: "Show Nature" });
  await nature.click();
  await expect(nature).not.toBeChecked();
  await page.evaluate(() => document.activeElement.blur());
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("map-setup-group-off.png", { fullPage: false });
});

test("snapshot: map setup category list with everything switched off", async ({ page }) => {
  await setup(page);
  await openMapSetup(page);
  const on = page.locator("#onboardingOverlay .category-list input:checked");
  while (await on.count()) await on.first().click();
  await expect(page.getByRole("button", { name: "Done" })).toBeDisabled();
  await expect(page.getByText("Pick at least one")).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => document.activeElement.blur());
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("map-setup-all-off.png", { fullPage: false });
});

test("snapshot: map setup category list on a short screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 460 });
  await setup(page);
  await openMapSetup(page);
  await expect(page.getByRole("dialog", { name: "Map setup" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("map-setup-short-screen.png", { fullPage: false });
});

test("snapshot: map setup category list opened from Settings", async ({ page }) => {
  await setup(page, "/settings");
  await page.getByRole("button", { name: "Map setup" }).click();
  await expect(page.getByRole("dialog", { name: "Map setup" })).toBeVisible();
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("map-setup-from-settings.png", { fullPage: false });
});

test("snapshot: usage analytics card on the map", async ({ page }) => {
  // A returning visitor who has never answered: asked once the map is up, in the inspector chrome.
  await page.addInitScript(() => {
    localStorage.removeItem("ff-track-v1");
    localStorage.setItem("ff-location-v1", "declined");
  });
  // setup() deliberately hides all permission cards for ordinary map tests. This
  // capture is of the card itself: allow the normal boot to show it.
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby/search");
  const card = page.locator("#consentBanner");
  await expect(card).toContainText("Help improve the map?");
  await settle(page);
  await expect(card).toBeVisible();
  await expect(card).toBeInViewport({ ratio: 1 });
  await expect(card.getByRole("button", { name: "Share usage data" })).toBeInViewport({ ratio: 1 });
  await expect(card.getByRole("button", { name: "No thanks" })).toBeInViewport({ ratio: 1 });
  await expect(page).toHaveScreenshot("analytics-card.png", { fullPage: false });
});

test("snapshot: location invite card on the map", async ({ page }) => {
  // The dismissible location invite, shown over the map once location has been declined.
  await page.addInitScript(() => {
    localStorage.setItem("ff-location-v1", "declined");
    window.__forestFindsGeolocationStubbed = true;
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (descriptor) => (descriptor && descriptor.name === "geolocation"
      ? Promise.resolve({ state: "prompt", onchange: null })
      : query(descriptor));
  });
  await setup(page, "/nearby/search");
  await page.evaluate(() => {
    els.consentBanner.hidden = true;
    showLocationInviteBanner("Share your location", { canRequest: true });
  });
  await expect(page.locator("#locationInviteBanner")).toBeVisible();
  await settle(page);
  await expect(page).toHaveScreenshot("location-invite-card.png", { fullPage: false });
});

test("snapshot: location invite card, location blocked", async ({ page }) => {
  // Location blocked in the browser: the card can only explain, so it has no request button.
  await page.addInitScript(() => {
    localStorage.setItem("ff-location-v1", "declined");
    window.__forestFindsGeolocationStubbed = true;
  });
  await setup(page, "/nearby/search");
  await page.evaluate(() => {
    els.consentBanner.hidden = true;
    offerLocationInvite({ blocked: true });
  });
  await expect(page.locator("#locationInviteBanner")).toBeVisible();
  await expect(page.locator("#locationInviteTitle")).toHaveText("Location is off");
  await settle(page);
  await expect(page).toHaveScreenshot("location-invite-card-blocked.png", { fullPage: false });
});

test("snapshot: location invite card, browser without location", async ({ page }) => {
  // A browser with no geolocation at all: the card says so and offers no request button.
  await page.addInitScript(() => {
    localStorage.setItem("ff-location-v1", "declined");
    window.__forestFindsGeolocationStubbed = true;
    Object.defineProperty(navigator, "geolocation", { value: undefined, configurable: true });
  });
  await setup(page, "/nearby/search");
  await page.evaluate(() => {
    els.consentBanner.hidden = true;
    offerLocationInvite();
  });
  await expect(page.locator("#locationInviteBanner")).toBeVisible();
  await expect(page.locator("#locationInviteTitle")).toHaveText("Location isn't available");
  await settle(page);
  await expect(page).toHaveScreenshot("location-invite-card-unsupported.png", { fullPage: false });
});

test.describe("Event snapshots", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  // A fixed clock and fixed event dates, so the "Happening now" label and the date range are the
  // same on every run rather than following the day CI happens to run on.
  const NOW = new Date("2026-06-13T11:00:00Z");
  const EVENT = {
    id: "live-fair",
    name: "Autumn Forest Fair",
    description: "Stalls and a guided walk.",
    lat: FOREST_LOCATION.latitude,
    lon: FOREST_LOCATION.longitude,
    startsAt: "2026-06-13T10:00:00Z",
    endsAt: "2026-06-13T16:00:00Z",
    sourceUrl: "https://example.com/autumn-fair",
  };

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await mockEventsApi(page, [EVENT]);
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item.is-cue")).toBeVisible();
  });

  test("snapshot: live event cue on its Nearby row", async ({ page }) => {
    await settle(page);
    await expect(page).toHaveScreenshot("event-nearby-cue.png", { fullPage: false });
  });

  test("snapshot: event detail view", async ({ page }) => {
    await page.locator("#inspectorBody .nearest-item.is-cue").click();
    await expect(page.locator("#inspectorTitle")).toHaveText(EVENT.name);
    await settle(page);
    await expect(page).toHaveScreenshot("event-detail.png", { fullPage: false });
  });
});

test.describe("Tree nudge snapshot", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  // The tree you are standing next to is the Nearby list's top row, with `neighbours` further trees below it.
  async function standNextToTheTopTree(page, neighbours, { highValue = false } = {}) {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    // By default the overlay never lands, so no tree carries the high-value cue and the row's only accent is the
    // nudge's own. With highValue the overlay lands once the test has said which tree one person has already
    // verified (the top tree), so that tree needs a second check and is high value as well.
    let giveEntries;
    const entries = new Promise((resolve) => { giveEntries = resolve; });
    await page.route("**/api/community/overlay", async (route) => {
      if (!highValue) return route.abort("failed");
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1750000000000, entries: await entries }) });
    });
    await setup(page, "/nearby");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.trees.length > 0);
    if (highValue) giveEntries(await page.evaluate(() => ({ [communityTreeTarget(state.trees[0])]: { s: "verified", n: 1, t: 1 } })));
    if (highValue) await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    // Asked once, and only with the list at rest: while it scrolls (the first-location adventure's cue scrolls its row
    // into view at boot) the cue is not drawn, and the app asks again only on a later GPS fix, which never comes here.
    await page.waitForFunction((count) => {
      if (overviewListIsScrolling()) return false;
      // This snapshot covers the proximity nudge on its own, not the first-location adventure.
      localStorage.setItem("ff-tree-adventure-seen-v1", "1");
      const adventure = document.getElementById("adventureBanner");
      if (adventure) adventure.hidden = true;
      localStorage.removeItem("ff-community-nudge-seen-v1");
      localStorage.removeItem("ff-community-nudges-off-v1");
      localStorage.removeItem("ff-community-local-v1");
      const tree = state.trees[0];
      state.userLocation = { ...state.userLocation, accuracy: 8, isDefault: false };
      state.nearestTree = { tree, metres: 6 };
      window.nearestTreesTo = () => [{ tree, metres: 6 }];
      // Pin the list's rows and distances so the snapshot is the same on every run.
      const rows = [{ tree, metres: 6 }, ...state.trees.slice(1, 1 + count).map((other, i) => ({ tree: other, metres: 40 + i * 25 }))];
      window.nearbyTreesWithinDistance = () => rows;
      window.nearbyCowsWithinDistance = () => [];
      _overviewItemsCache = null;
      state.overviewFilters = [];
      communityNudgeCheck();
      return true;
    }, neighbours);
    await expect(page.locator("#inspectorBody .nearest-item.is-cue .nearest-cue")).toContainText("You're really close");
    if (highValue) {
      await page.waitForFunction(() => communityOverlay.generatedAt > 0);
      await expect(page.locator("#inspectorBody .nearest-item.is-cue.is-high-value")).toHaveCount(1);
    }
    // The cue's own 15 s timer must not run out under the screenshot: hold it for the snapshot.
    await page.evaluate(() => clearTimeout(nearbyCueTimer));
    await settle(page);
    await expect(page.locator("#inspectorBody .nearest-item.is-cue")).toHaveCount(1);
  }

  test("snapshot: nearby top row cue for a tree you are really close to", async ({ page }) => {
    await standNextToTheTopTree(page, 0);
    await expect(page.locator("#communityNudge")).toHaveCount(0);
    await expect(page).toHaveScreenshot("tree-nearby-cue.png", { fullPage: false });
  });

  test("snapshot: nearby list with the cued really-close tree row among other rows", async ({ page }) => {
    await standNextToTheTopTree(page, 3);
    // The cued row is one of several ordinary rows, and the first of them.
    await expect(page.locator("#inspectorBody .nearest-list > li").nth(1).locator(".nearest-item")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-list > li:first-child .nearest-item")).toHaveClass(/is-cue/);
    await expect(page).toHaveScreenshot("tree-nearby-cue-in-list.png", { fullPage: false });
  });

  test("snapshot: nearby cue on a really-close tree row that is also a high-value tree", async ({ page }) => {
    await standNextToTheTopTree(page, 2, { highValue: true });
    const row = page.locator("#inspectorBody .nearest-list > li:first-child .nearest-item");
    await expect(row).toHaveClass(/is-high-value/);
    await expect(row).toHaveClass(/is-cue/);
    await expect(page).toHaveScreenshot("tree-nearby-cue-high-value.png", { fullPage: false });
  });
});

test.describe("Free-panned map snapshot", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("snapshot: nearby map panned away with the recentre button", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await setup(page, "/nearby");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.trees.length > 0);
    await waitForUiToSettle(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    await dragMapFrom(page, { x: box.x + box.width * 0.5, y: box.y + box.height * 0.25 }, { x: box.x + box.width * 0.2, y: box.y + box.height * 0.3 }, { steps: 6 });
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
    // Pins are drawn for the area the map settled on, past the walking radius.
    await page.waitForFunction(() => state.freePan && !markerGroupingPaused() && mapPinFadeOpacity() === 1 && state.panReach != null);
    await settle(page);
    await expect(page).toHaveScreenshot("map-free-pan.png", { fullPage: false });
  });

  // The same pan behind each panel that keeps the Nearby map underneath: ring faded, recentre shown, panel in place.
  const panels = [
    { name: "search", toggle: "#searchToggle", ready: () => state.searchScreenOpen },
    { name: "settings", toggle: "#settingsToggle", ready: () => state.selected?.type === "settings" },
    { name: "community", toggle: "#reportToggle", ready: () => state.selected?.type === "community" },
  ];
  for (const panel of panels) {
    test(`snapshot: nearby map panned away behind ${panel.name} with the recentre button`, async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
      await setup(page, "/nearby");
      await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.trees.length > 0);
      await waitForUiToSettle(page);
      await page.locator(panel.toggle).click();
      await page.waitForFunction(`(${panel.ready})()`);
      await waitForUiToSettle(page);
      const box = await page.locator("#mapCanvas").boundingBox();
      await dragMapFrom(page, { x: box.x + box.width * 0.5, y: box.y + box.height * 0.2 }, { x: box.x + box.width * 0.2, y: box.y + box.height * 0.25 }, { steps: 6 });
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.25);
      await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
      await page.waitForFunction(() => state.freePan && !markerGroupingPaused() && mapPinFadeOpacity() === 1 && state.panReach != null);
      await settle(page);
      await expect(page).toHaveScreenshot(`map-free-pan-${panel.name}.png`, { fullPage: false });
    });
  }

  test("snapshot: selected place with no walking route", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    // Only road in the data is ~1.5km from both the walker and the tree, so neither end can join a
    // walkable path: there is no route to draw.
    await page.route("**/data/local-roads.geojson*", (route) => route.fulfill({
      json: { type: "FeatureCollection", features: [{
        type: "Feature", properties: { highway: "residential", name: "Distant fixture road" },
        geometry: { type: "LineString", coordinates: [[0.0450, 51.6800], [0.0460, 51.6800]] },
      }] },
    }));
    await page.route("**/data/local-paths.geojson*", (route) => route.fulfill({
      json: { type: "FeatureCollection", features: [] },
    }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.trees.length > 0 && selectedCompassTarget());
    await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });
    await expect(page.locator('[data-live-field="distance"]').first()).toContainText("No walking route");
    await waitForUiToSettle(page);
    await settle(page);
    await expect(page).toHaveScreenshot("selected-place-no-walking-route.png", { fullPage: false });
  });

  test("snapshot: selected place panned away with Back to route", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.trees.length > 0 && selectedCompassTarget());
    await page.evaluate(() => {
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      // No event time: one arms the stalled-compass watchdog, which clears this driven heading 15s later, at a
      // moment that depends on how slow the run is.
      alignHeadingUpNavigationViewport({ force: true });
      requestDraw();
      // How a calibrated heading reaches the app (completeCompassCalibration), and what turns the list's arrows.
      startCompassSmoothing();
    });
    await page.waitForFunction(() => state.compassAnimationFrame == null);
    await waitForUiToSettle(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    await dragMapFrom(page, { x: box.x + box.width * 0.5, y: box.y + box.height * 0.25 }, { x: box.x + box.width * 0.25, y: box.y + box.height * 0.3 }, { steps: 6 });
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.3);
    await expect(page.getByRole("button", { name: "Back to route" })).toBeVisible();
    await page.waitForFunction(() => state.freePan && !markerGroupingPaused() && mapPinFadeOpacity() === 1);
    await expect(page.locator("#inspector")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    // Still drawn heading-up at the driven heading, so the view is the one this test means.
    expect(await page.evaluate(() => navigationMapRotationDegrees())).toBe(-90);
    await settle(page);
    await expect(page).toHaveScreenshot("map-free-pan-selected-place.png", { fullPage: false });
  });

  test("snapshot: nearby map panned away in 3D with the horizon held", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await setup(page, "/nearby");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.trees.length > 0);
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      // No event time: one arms the stalled-compass watchdog, which clears this driven heading 15s later, at a
      // moment that depends on how slow the run is.
      state.map3dEnabled = true;
      state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
      alignHeadingUpNavigationViewport({ force: true });
      requestDraw();
      // How a calibrated heading reaches the app (completeCompassCalibration), and what turns the list's arrows.
      startCompassSmoothing();
    });
    await page.waitForFunction(() => tiltActive() && state.compassAnimationFrame == null);
    await waitForUiToSettle(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    await dragMapFrom(page, { x: box.x + box.width * 0.5, y: box.y + box.height * 0.25 }, { x: box.x + box.width * 0.4, y: box.y + box.height * 0.4 }, { steps: 6 });
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
    // Zoomed out, so the receding ground the pan holds in perspective is in the frame.
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3);
    for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => state.freePan && tiltActive() && !state.zoomChase && state.viewportAnimationTo == null);
    await page.waitForFunction(() => state.freePan && tiltActive() && !markerGroupingPaused() && mapPinFadeOpacity() === 1 && state.panReach != null);
    // Still drawn heading-up at the driven heading, so the view is the one this test means.
    expect(await page.evaluate(() => navigationMapRotationDegrees())).toBe(-90);
    // The list's arrows were turned for the tilted heading-up view (updateOverviewDirectionArrows), not left north-up.
    await expect(page.locator("#inspectorBody .nearest-item .nearest-arrow").first()).toHaveClass(/nearest-arrow--tilted/);
    await settle(page);
    await expect(page).toHaveScreenshot("map-free-pan-3d.png", { fullPage: false });
  });
});

// Feedback screen after a submit: what the reader is told for each way a report can end. The tone and copy
// come from js/report.js; the routes stand in for the report function at the network edge.
const REPORT_ROUTE = "**/.netlify/functions/report-missing-data";

test.describe("Feedback screen submit states", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/feedback");
    await expect(page.locator("#reportForm")).toBeVisible();
    await page.fill("#reportDetails", "The bench by the pond is missing");
  });

  test("snapshot: feedback screen, report sent", async ({ page }) => {
    await page.route(REPORT_ROUTE, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toContainText("submitted successfully");
    await settle(page);
    await expect(page).toHaveScreenshot("feedback-report-sent.png", { fullPage: false });
  });

  test("snapshot: feedback screen, server refused the report", async ({ page }) => {
    await page.route(REPORT_ROUTE, (route) => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "That report is too short to send." }) }));
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toHaveText("That report is too short to send.");
    await settle(page);
    await expect(page).toHaveScreenshot("feedback-report-refused.png", { fullPage: false });
  });

  test("snapshot: feedback screen, report saved to send later after a server failure", async ({ page }) => {
    await page.route(REPORT_ROUTE, (route) => route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "Failed to reach GitHub API" }) }));
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toContainText("sent automatically");
    await expect(page.locator("#reportOutboxNote")).toContainText("1 report waiting to send");
    await settle(page);
    await expect(page).toHaveScreenshot("feedback-report-queued.png", { fullPage: false });
  });

  test("snapshot: feedback screen, offline note and report saved offline", async ({ page, context }) => {
    await context.setOffline(true);
    await expect(page.locator("#reportOfflineNote")).toBeVisible();
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toContainText("sent automatically");
    await expect(page.locator("#reportOutboxNote")).toContainText("1 report waiting to send");
    await settle(page);
    await expect(page).toHaveScreenshot("feedback-report-offline.png", { fullPage: false });
  });
});

// The inline "Noticed a problem with this location?" form on a tree's detail screen.
test.describe("Tree report-a-problem form states", () => {
  const issueForm = (page) => page.locator(".report-issue");
  const status = (page) => page.locator(".report-issue .report-status");

  // Outside the beta: there is no check card, so the problem link is the way in.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
    await page.route("**/api/features**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: false }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.click("[data-action='report-issue']");
    await expect(page.locator(".report-issue textarea")).toBeVisible();
  });

  async function shoot(page, name) {
    await issueForm(page).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot(name, { fullPage: false });
  }

  test("snapshot: tree report a problem, form open", async ({ page }) => {
    await shoot(page, "tree-report-problem-open.png");
  });

  test("snapshot: tree report a problem, nothing described", async ({ page }) => {
    await page.click("[data-action='submit-location-issue']");
    await expect(status(page)).toContainText("describe the problem");
    await shoot(page, "tree-report-problem-empty.png");
  });

  test("snapshot: tree report a problem, report sent", async ({ page }) => {
    await page.route(REPORT_ROUTE, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await page.fill(".report-issue textarea", "The tag has fallen off");
    await page.click("[data-action='submit-location-issue']");
    await expect(status(page)).toContainText("submitted successfully");
    await shoot(page, "tree-report-problem-sent.png");
  });

  test("snapshot: tree report a problem, server refused the report", async ({ page }) => {
    await page.route(REPORT_ROUTE, (route) => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "That report is too short to send." }) }));
    await page.fill(".report-issue textarea", "The tag has fallen off");
    await page.click("[data-action='submit-location-issue']");
    await expect(status(page)).toHaveText("That report is too short to send.");
    await shoot(page, "tree-report-problem-refused.png");
  });

  test("snapshot: tree report a problem, saved to send later after a server failure", async ({ page }) => {
    await page.route(REPORT_ROUTE, (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "GitHub is unavailable, try again later" }) }));
    await page.fill(".report-issue textarea", "The tag has fallen off");
    await page.click("[data-action='submit-location-issue']");
    await expect(status(page)).toContainText("sent automatically");
    await shoot(page, "tree-report-problem-queued.png");
  });

  test("snapshot: tree report a problem, offline note", async ({ page, context }) => {
    // The note is decided when the form opens, so reopen it once the connection is gone.
    await context.setOffline(true);
    await page.click("[data-action='cancel-location-issue']");
    await page.click("[data-action='report-issue']");
    await expect(page.locator(".report-issue .report-offline-note")).toBeVisible();
    await page.fill(".report-issue textarea", "The tag has fallen off");
    await page.click("[data-action='submit-location-issue']");
    await expect(status(page)).toContainText("sent automatically");
    await shoot(page, "tree-report-problem-offline.png");
  });
});

test.describe("Compass calibration banner", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("snapshot: map with the compass calibration banner asking for a figure-8", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("forest-finds-compass-permission-v1", "granted"));
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby");
    // A magnetometer that cannot settle: readings that disagree with each other for longer than the prompt delay.
    await page.evaluate(() => {
      let turn = 0;
      const tick = () => {
        window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", { alpha: turn++ % 2 ? 10 : 170, beta: 10, gamma: 0, absolute: true }));
        if (document.getElementById("compassCalibrationBanner").hidden) setTimeout(tick, 60);
      };
      tick();
    });
    const banner = page.locator("#compassCalibrationBanner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Move your phone in a figure-8");
    await page.evaluate(() => { for (const id of ["locationGate", "locationInviteBanner", "consentBanner", "adventureBanner"]) { const el = document.getElementById(id); if (el && !el.hidden) el.hidden = true; } });
    await settle(page);
    await expect(page).toHaveScreenshot("compass-calibration-banner.png", { fullPage: false });
  });
});

test("snapshot: settings with refresh buttons disabled while offline", async ({ page, context }) => {
  await setup(page, "/settings");
  await page.locator("#settingsTroubleshooting summary").click();
  await context.setOffline(true);
  await expect(page.locator("#refreshOfflineNote")).toBeVisible();
  for (const id of ["#refreshDataButton", "#refreshAppButton", "#refreshAllButton"]) await expect(page.locator(id)).toBeDisabled();
  await page.locator("#refreshOfflineNote").scrollIntoViewIfNeeded();
  await settle(page);
  await expect(page).toHaveScreenshot("settings-refresh-offline.png", { fullPage: false });
});

// A legend/folklore place carries the ghost artwork (data/icons/ghost.png) in its Nearby row, on
// its map pin and in the inspector title. The fixture is the only landmark in the dataset, placed
// a few metres from the frozen GPS fix, so the Nearby list and map hold no live place data.
test.describe("Legend place snapshots", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  const LEGEND_FIXTURE = {
    id: "folklore-legend-snapshot",
    name: "The Snapshot Legend Oak",
    type: "Legend",
    category: ["legend", "folklore"],
    coordinates: { latitude: 51.6652, longitude: 0.0452 },
    story: "A fixture legend used to cover the ghost artwork.",
    confidence: "high",
  };

  async function openLegendFixture(page) {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await page.route("**/data/local-landmarks-*.geojson", (route) => route.fulfill({ json: { type: "FeatureCollection", features: [] } }));
    await page.route("**/data/epping_forest_folklore_locations.json", (route) => route.fulfill({ json: { locations: [LEGEND_FIXTURE] } }));
    await setup(page, "/nearby?filters=false");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.landmarks.some((p) => p.id === "folklore-legend-snapshot"));
    // The pin resolves to the ghost artwork, not the retired trophy.
    const pin = await page.evaluate(() => {
      const place = state.landmarks.find((p) => p.id === "folklore-legend-snapshot");
      return { slug: placeIconSlug(place), path: iconPath(placeIconSlug(place)) };
    });
    expect(pin.slug).toBe("ghost");
    expect(pin.path).toMatch(/ghost\.png$/);
  }

  test("snapshot: nearby row and map pin for a legend place", async ({ page }) => {
    await openLegendFixture(page);
    const row = page.locator("#inspectorBody .nearest-item", { hasText: "The Snapshot Legend Oak" });
    await expect(row).toBeVisible();
    await expect(row.locator(".nearest-icon img")).toHaveAttribute("src", /ghost\.png/);
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-legend-place.png", { fullPage: false });
  });

  test("snapshot: inspector title icon and map pin for a selected legend place", async ({ page }) => {
    await openLegendFixture(page);
    await page.locator("#inspectorBody .nearest-item", { hasText: "The Snapshot Legend Oak" }).click();
    await expect(page.locator("#inspectorTitle")).toContainText("The Snapshot Legend Oak");
    await expect(page.locator("#inspectorTitleEmoji img")).toHaveAttribute("src", /ghost\.png$/);
    await settle(page);
    await expect(page).toHaveScreenshot("place-legend-selected.png", { fullPage: false });
  });
});

// A painted place uses its category on Nearby rows and pointers, and its own artwork beside the title (spec/spec-icons.md).
test.describe("Painted place snapshots", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
  const PAINTING = "data/icons/places/churchill.webp";

  async function openStatueNearby(page) {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    const feature = {
      type: "Feature",
      id: "node/3590858249",
      geometry: { type: "Point", coordinates: [0.0452, 51.6652] },
      properties: {
        id: "node/3590858249", osmType: "node", osmId: 3590858249, name: "Sir Winston Churchill", category: "memorial", categoryLabel: "Memorial",
        historic: "memorial", website: null, phone: null, address: null, distanceToForestBoundaryMetres: 10, distanceLimitFromForestBoundaryMetres: 466.7,
      },
    };
    await page.route("**/data/local-landmarks-*.geojson", (route) => route.fulfill({ json: { type: "FeatureCollection", features: [] } }));
    await page.route("**/data/local-landmarks-historic.geojson", (route) => route.fulfill({ json: { type: "FeatureCollection", features: [feature] } }));
    await page.route("**/data/epping_forest_folklore_locations.json", (route) => route.fulfill({ json: { locations: [] } }));
    // The category's page: nothing but the statue on the map and in the list, so its pin stands alone and its row is on the screen.
    await setup(page, "/nearby/monuments/");
    // The trees too: the list says how many results the category leaves out.
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.trees.length > 0 && state.landmarks.some((p) => p.id === "node/3590858249"));
    const row = page.locator("#inspectorBody .nearest-item", { hasText: "Sir Winston Churchill" });
    await expect(row).toBeVisible();
    await expect(row.locator(".nearest-icon img")).toHaveAttribute("src", "data/icons/landmark-memorial.png");
    await expect.poll(() => row.locator(".nearest-icon img").evaluate((img) => img.naturalWidth > 0)).toBe(true);
    return row;
  }

  async function paintingIsThere(page, icon) {
    await expect(icon).toHaveAttribute("src", PAINTING);
    await expect.poll(() => icon.evaluate((img) => img.naturalWidth > 0)).toBe(true);

  }

  test("snapshot: nearby row and map pin for a painted place", async ({ page }) => {
    await (await openStatueNearby(page)).evaluate((row) => row.scrollIntoView({ block: "center" }));
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-painted-place.png", { fullPage: false });
  });

  test("snapshot: inspector title icon and map pin for a selected painted place", async ({ page }) => {
    await (await openStatueNearby(page)).click();
    await expect(page.locator("#inspectorTitle")).toContainText("Sir Winston Churchill");
    await paintingIsThere(page, page.locator("#inspectorTitleEmoji img"));
    await settle(page);
    await expect(page).toHaveScreenshot("place-painted-selected.png", { fullPage: false });
  });
});

// External links ("ext-link": label plus the open-in-a-new-tab arrow icon, js/shared.js externalLinkHtml) appear in
// five places. Each state below really reaches one and asserts the link is on screen before the shot, so a change
// to how the link looks shows up as a diff in the PR.
const EMPTY_LANDMARKS = { type: "FeatureCollection", features: [] };

test.describe("External link snapshots", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("snapshot: place detail with its website row as an external link", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    const feature = {
      type: "Feature",
      id: "node/9000000001",
      geometry: { type: "Point", coordinates: [0.0452, 51.6652] },
      properties: {
        id: "node/9000000001", osmType: "node", osmId: 9000000001, name: "The Snapshot Sundial", category: "memorial", categoryLabel: "Memorial",
        historic: "memorial", website: "https://www.example.org/snapshot-sundial", phone: null, address: null,
        distanceToForestBoundaryMetres: 10, distanceLimitFromForestBoundaryMetres: 466.7,
      },
    };
    await page.route("**/data/local-landmarks-*.geojson", (route) => route.fulfill({ json: EMPTY_LANDMARKS }));
    await page.route("**/data/local-landmarks-historic.geojson", (route) => route.fulfill({ json: { type: "FeatureCollection", features: [feature] } }));
    await page.route("**/data/epping_forest_folklore_locations.json", (route) => route.fulfill({ json: { locations: [] } }));
    await setup(page, "/nearby?filters=false");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.landmarks.some((p) => p.name === "The Snapshot Sundial"));
    await page.locator("#inspectorBody .nearest-item", { hasText: "The Snapshot Sundial" }).click();
    await expect(page.locator("#inspectorTitle")).toContainText("The Snapshot Sundial");
    const link = page.locator("#inspectorBody .place-detail dl .row .ext-link");
    await expect(link).toBeVisible();
    await expect(link).toContainText("example.org");
    await settle(page);
    await expect(page).toHaveScreenshot("place-detail-website-link.png", { fullPage: false });
  });

  async function openFolkloreFixture(page, fixture) {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await page.route("**/data/local-landmarks-*.geojson", (route) => route.fulfill({ json: EMPTY_LANDMARKS }));
    await page.route("**/data/epping_forest_folklore_locations.json", (route) => route.fulfill({ json: { locations: [fixture], link_titles: {} } }));
    await setup(page, "/nearby?filters=false");
    await page.waitForFunction((id) => state.userLocation && !state.userLocation.isDefault && state.landmarks.some((p) => p.id === id), fixture.id);
    await page.locator("#inspectorBody .nearest-item", { hasText: fixture.name }).click();
    await expect(page.locator("#inspectorTitle")).toContainText(fixture.name);
  }

  test("snapshot: low-confidence legend place detail explains its confidence label", async ({ page }) => {
    await openFolkloreFixture(page, {
      id: "folklore-low-confidence-snapshot",
      name: "The Snapshot Warren Ghost",
      type: "folklore / ghost story",
      category: ["legend", "folklore"],
      area: "Wake Arms Roundabout / Epping New Road",
      coordinates: { latitude: 51.6652, longitude: 0.0452 },
      story: "A fixture ghost story with a low-confidence location.",
      confidence: "low-medium",
    });
    await expect(page.locator("#inspectorBody .place-detail")).toContainText("Low confidence");
    await expect(page.locator("#inspectorBody .place-detail")).toContainText("not sure it belongs to this exact spot");
    await settle(page);
    await expect(page).toHaveScreenshot("place-detail-legend-low-confidence.png", { fullPage: false });
  });

  test("snapshot: history place detail shows a Location row and no confidence", async ({ page }) => {
    await openFolkloreFixture(page, {
      id: "folklore-138",
      name: "Hollow Ponds",
      type: "history",
      category: ["pond", "history"],
      area: "Hollow Ponds, Leytonstone",
      coordinates: { latitude: 51.6652, longitude: 0.0452 },
      story: "A fixture history record for the Hollow Ponds.",
      confidence: "high",
    });
    const detail = page.locator("#inspectorBody .place-detail");
    await expect(detail).toContainText("Hollow Ponds, Leytonstone");
    await expect(detail).not.toContainText(/confidence/i);
    await settle(page);
    await expect(page).toHaveScreenshot("place-detail-history-location.png", { fullPage: false });
  });

  test("snapshot: a contested History place carries its Disputed label", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    const fixture = {
      id: "history-disputed-snapshot",
      name: "The Snapshot Disputed Camp",
      type: "antiquarian claim / contested history",
      coordinates: { latitude: 51.6652, longitude: 0.0452 },
      story: "A fixture contested claim.",
      confidence: "low",
    };
    await page.route("**/data/local-landmarks-*.geojson", (route) => route.fulfill({ json: EMPTY_LANDMARKS }));
    await page.route("**/data/epping_forest_folklore_locations.json", (route) => route.fulfill({ json: { locations: [fixture] } }));
    await setup(page, "/nearby?filters=false");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.landmarks.some((p) => p.id === "history-disputed-snapshot"));
    await page.locator("#inspectorBody .nearest-item", { hasText: "The Snapshot Disputed Camp" }).click();
    await expect(page.locator("#inspectorTitle")).toContainText("The Snapshot Disputed Camp");
    await expect(page.locator("#inspectorBody")).toContainText("Disputed");
    await settle(page);
    await expect(page).toHaveScreenshot("place-history-disputed.png", { fullPage: false });
  });

  test("snapshot: folklore place with its sources and external links", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    const fixture = {
      id: "folklore-links-snapshot",
      name: "The Snapshot Links Oak",
      type: "Legend",
      category: ["legend", "folklore"],
      coordinates: { latitude: 51.6652, longitude: 0.0452 },
      story: "A fixture legend with references.",
      confidence: "high",
      source_links: ["https://www.example.org/sources/legend-oak", "https://www.untitled.test/notes"],
      external_links: [{ title: "machine-made label", url: "https://www.example.org/archive/legend-oak" }],
    };
    const linkTitles = {
      "https://www.example.org/sources/legend-oak": "The Legend of the Snapshot Oak",
      "https://www.example.org/archive/legend-oak": "Forest folklore archive",
    };
    await page.route("**/data/local-landmarks-*.geojson", (route) => route.fulfill({ json: EMPTY_LANDMARKS }));
    await page.route("**/data/epping_forest_folklore_locations.json", (route) => route.fulfill({ json: { locations: [fixture], link_titles: linkTitles } }));
    await setup(page, "/nearby?filters=false");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.landmarks.some((p) => p.id === "folklore-links-snapshot"));
    await page.locator("#inspectorBody .nearest-item", { hasText: "The Snapshot Links Oak" }).click();
    await expect(page.locator("#inspectorTitle")).toContainText("The Snapshot Links Oak");
    const links = page.locator("#inspectorBody .place-detail > .sources-block .sources-row");
    await expect(links).toHaveCount(3);
    await expect(links.first()).toBeVisible();
    await expect(links.nth(0)).toContainText("The Legend of the Snapshot Oak");
    await expect(links.nth(1)).toContainText("untitled.test");
    await expect(links.nth(2)).toContainText("Forest folklore archive");
    const order = await page.locator("#inspectorBody .place-detail").evaluate((panel) => {
      const children = [...panel.children];
      const sourceIndexes = children.map((child, index) => child.matches(".sources-block") ? index : -1).filter((index) => index >= 0);
      const reportIndex = children.findIndex((child) => child.matches(".report-issue"));
      return { sourceIndexes, reportIndex };
    });
    expect(order.sourceIndexes.length).toBe(2);
    expect(order.sourceIndexes.every((index) => index > order.reportIndex), "sources are the final place panels").toBe(true);
    await links.last().scrollIntoViewIfNeeded();
    await settle(page);
    await expect(links.first()).toBeInViewport();
    await expect(links.last()).toBeInViewport();
    await expect(page).toHaveScreenshot("place-folklore-links.png", { fullPage: false });
  });

  test("snapshot: named tree with a linked source and one with no link", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    // The tree register is chunked: the index carries the named-tree stories, the chunk the tree's match.
    await page.route("**/data/trees/index.json", async (route) => {
      const response = await route.fetch();
      const index = await response.json();
      index.historicalNamedTreeEnrichment = {
        namedTreeStories: [{
          name: "The Snapshot Oak",
          historicalSignificance: ["A fixture tree with a story."],
          verificationStatus: "Fixture",
          sources: [
            { title: "Forest history society", url: "https://www.example.org/history/snapshot-oak" },
            { title: "Parish notebook, undated" },
          ],
        }],
      };
      await route.fulfill({ response, json: index });
    });
    await page.route("**/data/trees/chunk-lat5164_lon2.json", async (route) => {
      const response = await route.fetch();
      const chunk = await response.json();
      for (const tree of chunk.trees) {
        if (String(tree.recordNumber) === String(FIXTURE_TREE.recordNumber)) {
          tree.namedTreeMatches = [{ name: "The Snapshot Oak", matchStatus: "Matched", confidence: "High", matchedBy: ["tag"] }];
        }
      }
      await route.fulfill({ response, json: chunk });
    });
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    const link = page.locator("#inspectorBody .tree-detail > .sources-block .sources-row").first();
    await expect(link).toHaveCount(1);
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeVisible();
    await expect(page.locator("#inspectorBody .tree-detail > .sources-block")).toContainText("Parish notebook, undated");
    const order = await page.locator("#inspectorBody .tree-detail").evaluate((panel) => {
      const children = [...panel.children];
      const sourceIndex = children.findIndex((child) => child.matches(".sources-block"));
      return { sourceIndex, lastIndex: children.length - 1 };
    });
    expect(order.sourceIndex).toBe(order.lastIndex);
    await settle(page);
    await expect(page).toHaveScreenshot("tree-named-tree-sources.png", { fullPage: false });
  });
});

test("snapshot: place with community reports expanded to their GitHub link", async ({ page }) => {
  const place = require("../../data/business-slugs.json").entries.find((e) => e.key === "pubs" && e.lat != null);
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await page.route("https://api.github.com/search/issues**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ total_count: 2, items: [{ state: "open", title: "The place may have closed" }, { state: "closed", title: "Opening hours need checking" }] }) }));
  await setup(page, `/nearby#place=id:${place.id}`);
  const status = page.locator(".community-place-status");
  await expect(status).toContainText("2 reports");
  await status.locator("summary").click();
  await expect(status).toContainText("The place may have closed");
  const link = status.locator(".ext-link");
  await link.scrollIntoViewIfNeeded();
  await expect(link).toBeVisible();
  await settle(page);
  await expect(page).toHaveScreenshot("place-community-reports-expanded.png", { fullPage: false });
});

// Signed in, with a check of this pub made on another device and pulled from the account's log.
test.describe("A report from another device", () => {
  const place = require("../../data/business-slugs.json").entries.find((e) => e.key === "pubs" && e.lat != null);
  test.use({ permissions: ["geolocation"], geolocation: { latitude: place.lat, longitude: place.lon, accuracy: 5 } });

  test("snapshot: place, your report from another device expanded", async ({ page }) => {
    const now = new Date("2026-06-13T11:00:00Z");
    await page.clock.setFixedTime(now);
    const json = (route, body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    const me = { signedIn: true, name: "Sam Walker", account: "acct-sam" };
    await page.addInitScript((account) => localStorage.setItem("ff-community-account-v1", JSON.stringify(account)), me);
    await page.route("**/api/auth/me", (route) => json(route, me));
    await page.route("**/api/auth/link", (route) => json(route, { ok: true }));
    await page.route("https://api.github.com/search/issues**", (route) => json(route, { total_count: 0, items: [] }));
    await page.route("**/api/community/overlay**", (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.get("list")) return json(route, { generatedAt: 1, reports: [{ id: "otherdevicecheck00000001", kind: "place", status: "OPEN_CONFIRMED", target: `place:id:${place.id}`, ts: now.getTime() - 60_000, outcome: "pending" }] });
      if (query.get("me")) return json(route, { points: 0 });
      return json(route, { generatedAt: 1, entries: {} });
    });
    await setup(page, `/nearby#place=id:${place.id}`);
    const chip = page.locator("#inspectorBody .detail-top-row .community-verified-chip");
    await expect(chip).toContainText("1");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-expanded", "true");
    const detail = page.locator("#inspectorBody #communityPlaceStatusDetail");
    await expect(detail).toBeVisible();
    await expect(detail).toContainText("You confirmed this is still right.");
    await expect(detail).not.toContainText("on this device");
    await settle(page);
    // The line opens below the address card, under the fold on a phone. "nearest" keeps the chip in shot.
    await detail.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    await settle(page);
    await expect(detail).toBeInViewport();
    await expect(page).toHaveScreenshot("place-report-from-another-device.png", { fullPage: false });
  });
});

// A pub's history card with its Sources section at the page bottom; the second has no monarch, so its card shows the generic history icon.
for (const [name, pickPub, file] of [
  ["its monarch history card", (e) => e.royal.monarch, "place-pub-monarch-history.png"],
  ["its history card without a monarch portrait", (e) => !e.royal.monarch, "place-pub-history-no-portrait.png"],
]) {
  test(`snapshot: pub place page with ${name}`, async ({ page }) => {
    const pub = require("../../data/business-slugs.json").entries.find((e) => e.key === "pubs" && e.royal && e.royal.sources && e.royal.sources.length && e.lat != null && pickPub(e));
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await setup(page, `/nearby#place=id:${pub.id}`);
    const royal = page.locator("#inspectorBody [data-town-royal]");
    await expect(royal).toContainText(pub.royal.fact);
    const sources = page.locator("#inspectorBody .sources-block");
    await expect(page.locator("#inspectorBody .sources-heading")).toHaveText("Sources");
    await sources.scrollIntoViewIfNeeded();
    await expect(sources).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot(file, { fullPage: false });
  });
}

// A blue plaque's own /plaques/ page once the app has booted: the plaque header, its inscription, address and Sources.
test("snapshot: plaque page", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await setup(page, "/plaques/ken-campbell/");
  await expect(page.locator("#inspectorTitle")).toHaveText("Ken Campbell");
  await expect(page.locator("#inspectorType")).toHaveText("Blue plaque");
  await expect(page.locator("#inspectorBody")).toContainText("Ken Campbell lived here");
  await settle(page);
  await expect(page).toHaveScreenshot("plaque-page.png", { fullPage: false });
});

// The public-page notice on the feedback and missing-place forms (a tree report has none) ends in a "Privacy & Terms" link. It sits below the fields, so these
// scroll it into view rather than changing the existing form snapshots above.
for (const [reportType, name] of [["feedback", "feedback"], ["place", "add-place"]]) {
  test(`snapshot: ${reportType} form notice with its Privacy & Terms link`, async ({ page }) => {
    await setup(page, "/feedback");
    if (reportType === "place") {
      await page.getByRole("button", { name: "Something missing from the map?" }).click();
      await page.getByRole("radio", { name: "Place" }).check();
    }
    const link = page.locator(".community-public-notice .ext-link:visible").last();
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeVisible();
    await expect(link).toContainText("Privacy & Terms");
    await settle(page);
    await expect(page).toHaveScreenshot(`feedback-${name}-privacy-link.png`, { fullPage: false });
  });
}

// A member's way to describe what the tree choices do not cover, inside "Something not right?".
test("snapshot: tree check, describe a problem link in Something not right", async ({ page }) => {
  await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  const fold = page.locator("#inspectorBody .community-quiet-toggle");
  if (await fold.isVisible()) await fold.click();
  await page.getByRole("button", { name: "Something not right?" }).click();
  const describe = page.getByRole("button", { name: "Something else wrong? Describe it" });
  await describe.scrollIntoViewIfNeeded();
  await settle(page);
  await expect(page).toHaveScreenshot("tree-check-describe-link.png", { fullPage: false });
});

test("snapshot: tree check, answered card with the describe a problem link", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await page.addInitScript((target) => localStorage.setItem("ff-community-local-v1", JSON.stringify({
    [target]: { id: "answered-tree", status: "VERIFIED", ts: Date.now() - 60_000 },
  })), `tree:${FIXTURE_TREE.recordNumber}`);
  await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  const describe = page.getByRole("button", { name: "Something else wrong? Describe it" });
  await describe.scrollIntoViewIfNeeded();
  await settle(page);
  await expect(page).toHaveScreenshot("tree-check-answered-describe-link.png", { fullPage: false });
});

// Underground and National Rail stations draw their own glyph on the pin head (white in light, dimmed white in dark,
// see "Map pin contrast" in 74-contrast-audit.spec.js). Only the two station filters are on, with everything beyond the
// walking radius shown, so every station stands alone and the scene does not depend on what else is nearby.
test.describe("Station pin snapshots", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
  const STATIONS = [["Buckhurst Hill", "underground"], ["Highams Park", "national_rail"]];

  async function openStationScene(page) {
    await setup(page, "/nearby");
    const lone = await page.evaluate((stations) => {
      state.walkingDistanceMinutes = 600;
      setOverviewFilters(["underground", "national_rail"], { persist: false });
      selectOverview();
      stopViewportAnimation();
      const places = stations.map(([name, type]) => state.landmarks.find((p) => p.name === name && isTransportCategory(p) && getTransportType(p) === type));
      fitToPoints(places.map((p) => p.point), false, { focusVisibleArea: true, assumeInspectorOpen: true, padding: 60 });
      state.emojiScaleAnimated = zoomEmojiScaleTarget();
      resetMarkerGroupMemory();
      const markers = buildActiveMapMarkers(worldToScreen);
      return stations.map(([name]) => markers.some((m) => m.items.length === 1 && m.items[0].name === name));
    }, STATIONS);
    expect(lone, "the Underground and the National Rail station are each a single-item marker").toEqual([true, true]);
    await page.evaluate(() => { settleClusterJoinAnimations(); });
    await waitForUiToSettle(page);
    await page.waitForFunction(() => !mapPinFadeInProgress());
    await settleMapIconsAndDraw(page);
  }

  test("snapshot: map, lone station pins", async ({ page }) => {
    await openStationScene(page);
    await expect(page).toHaveScreenshot("map-station-pins.png", { fullPage: false });
  });

  test("snapshot: dark, map, lone station pins", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await openStationScene(page);
    expect(await page.evaluate(() => document.documentElement.dataset.theme), "the dark theme is applied").toBe("dark");
    await expectDimmedPinHeads(page, "the station pins are drawn on the dark map");
    await expect(page).toHaveScreenshot("dark-map-station-pins.png", { fullPage: false });
  });
});

test("snapshot: reload message when part of the app fails to load", async ({ page }) => {
  await mockCowApi(page);
  // app.js is the last script and starts everything: without it the screen is the bare shell, the same every time.
  await page.route("**/js/app.js*", (route) => route.abort());
  await page.goto("/nearby");
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("boot-part-missing.png", { fullPage: false });
});

test.describe("from far away", () => {
  test.use({ geolocation: { latitude: 51.508, longitude: -0.1281, accuracy: 10 }, permissions: ["geolocation"] });

  test("snapshot: walk stop that is too far to walk to", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/walks/loughton-pub-crawl");
    await page.waitForFunction(() => loadedWalks() && hasRealLocation());
    await page.getByRole("button", { name: "Start the walk" }).click();
    await expect(page.locator(".walk-travel")).toHaveAccessibleName("Too far away to walk");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-stop-too-far.png", { fullPage: false });
  });
});

test("snapshot: station departures with a long line name and a Due row", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await page.route("**/.netlify/functions/transport-departures*", (route) => route.fulfill({ json: { departures: [
    { mode: "bus", line: "SL2", lineId: "sl2", direction: "Walthamstow Central Bus Station via King George Hospital", minutesAway: 4 },
    { mode: "tube", line: "Central", lineId: "central", direction: "Ealing Broadway via Newbury Park", due: true, minutesAway: 0 },
  ] } }));
  await setup(page, "/nearby");
  // Opened by its address, as a shared link would.
  const key = await page.evaluate(() => placeHashKey(state.landmarks.find((place) => place.name === "South Woodford" && isTrainCategory(place))));
  await page.goto(`/nearby#place=${encodeURIComponent(key)}`);
  await expect(page.locator(".departure-direction")).toHaveCount(2);
  await expect(page.locator(".departure-time.due")).toHaveText("Due");
  await settle(page);
  await page.locator(".station-board").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(page.locator(".departure-time.due")).toBeInViewport();
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("station-departures-long-line.png", { fullPage: false });
});

test.describe("offline, with the service worker", () => {
  test.use({ serviceWorkers: "allow" });

  // Walk badges are not saved ahead of use: one never shown online is answered with the plain walking picture.
  test("snapshot: walks list offline, badges never seen shown as the walking picture", async ({ page, context }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    // The one-off "Saved for offline" note fades on a timer: mark it as already seen.
    await page.addInitScript(() => localStorage.setItem("ff-offline-saved-toast-v1", "1"));
    await page.goto("/nearby");
    await page.waitForFunction(() => state.dataLoaded === true && navigator.serviceWorker?.controller, null, { timeout: 60_000 });
    await expect.poll(() => page.evaluate(async () => Boolean(await caches.match("/data/icons/walks-walking.png")))).toBe(true);
    // The walks and their towns are read while online, without drawing any card.
    await page.waitForFunction(() => loadedTowns() && loadedWalks());
    await waitForNearbyListStable(page);
    expect(await page.evaluate(async () => {
      const keys = (await Promise.all((await caches.keys()).map(async (name) => (await caches.open(name)).keys()))).flat();
      return keys.map((request) => request.url).filter((url) => url.includes("/data/icons/walk-badges/"));
    }), "no real walk badges cached before the first offline visit").toEqual([]);
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.evaluate(() => chooseTown("loughton"));
    await page.locator("#inspectorBody .town-tabs").getByText("Walks").click();
    const badge = page.locator('#inspectorBody .walk-card img[src*="walk-badges/"]').first();
    await expect(badge).toBeVisible();
    // A late list redraw can replace the image. Record the loaded image's address with its readiness,
    // not in a second locator lookup that could see a newly created, not-yet-decoded image.
    let badgeSrc;
    await expect.poll(async () => {
      badgeSrc = await badge.evaluate((img) => img.complete && img.naturalWidth > 0 ? img.currentSrc : "");
      return Boolean(badgeSrc);
    }).toBe(true);
    expect(badgeSrc).toContain("/data/icons/walk-badges/");
    // What that actual badge address answers with is the walking picture, byte for byte.
    expect(await page.evaluate(async (src) => {
      const bytes = async (url) => new Uint8Array(await (await fetch(url)).arrayBuffer()).join();
      return (await bytes(src)) === (await bytes("/data/icons/walks-walking.png"));
    }, badgeSrc)).toBe(true);
    await badge.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(badge).toBeInViewport({ ratio: 1 });
    await settle(page);
    await expect(page).toHaveScreenshot("walks-offline-plain-badges.png", { fullPage: false });
  });
});

// A station's own screen has its card (js/station-card.js): loading, the live board, none due, unavailable and offline. The departures endpoint is mocked, so nothing depends on TfL or the time of day.
test.describe("Station card snapshots", () => {
  const STATION = "/nearby#place=id:node/3076573914";
  const DEPARTURES = {
    departures: [
      { mode: "tube", line: "Central", lineId: "central", direction: "West Ruislip", minutesAway: 0, due: true },
      { mode: "bus", line: "167", lineId: "167", direction: "Loughton", minutesAway: 2, due: false },
      { mode: "tube", line: "Central", lineId: "central", direction: "Epping", minutesAway: 4, due: false },
    ],
  };

  async function openStation(page, respond) {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await page.route("https://api.github.com/search/issues**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ total_count: 0, items: [] }) }));
    await page.route("**/.netlify/functions/transport-departures?**", respond);
    await setup(page, STATION);
    await expect(page.locator("#inspectorTitle")).toContainText("Buckhurst Hill");
  }

  async function shoot(page, state, file) {
    await expect(state).toBeVisible();
    await page.locator("#inspectorBody .station-card").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await settle(page);
    await expect(state).toBeInViewport();
    await expect(page).toHaveScreenshot(file, { fullPage: false });
  }

  const answer = (body, status = 200) => (route) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  test("snapshot: station page, live trains and buses", async ({ page }) => {
    await openStation(page, answer(DEPARTURES));
    await expect(page.locator(".departure-item")).toHaveCount(3);
    await shoot(page, page.locator(".station-board-live"), "station-departures.png");
  });

  test("snapshot: dark, station page, live trains and buses", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await openStation(page, answer(DEPARTURES));
    await expect(page.locator(".departure-item")).toHaveCount(3);
    await shoot(page, page.locator(".station-board-live"), "dark-station-departures.png");
  });

  test("snapshot: station page, no departures due", async ({ page }) => {
    await openStation(page, answer({ departures: [] }));
    await shoot(page, page.locator(".station-board .departures-empty"), "station-departures-empty.png");
  });

  test("snapshot: station page, departures unavailable", async ({ page }) => {
    await openStation(page, answer({ error: "Departures lookup failed" }, 502));
    await shoot(page, page.locator(".station-board .departures-error"), "station-departures-unavailable.png");
  });

  test("snapshot: station page, offline", async ({ page, context }) => {
    await openStation(page, answer(DEPARTURES));
    await expect(page.locator(".departure-item")).toHaveCount(3);
    await context.setOffline(true);
    // Opened again with no connection.
    await page.evaluate(() => { state.transportLookupCache.clear(); const { item } = state.selected; showLandmarkDetails(item); });
    await expect(page.locator(".station-board .departures-error")).toHaveText("Live times need a connection.");
    await shoot(page, page.locator(".station-board .departures-error"), "station-departures-offline.png");
  });

  test("snapshot: station page, departures loading", async ({ page }) => {
    let release;
    const released = new Promise((resolve) => { release = resolve; });
    try {
      await openStation(page, async (route) => {
        await released;
        await answer(DEPARTURES)(route);
      });
      await shoot(page, page.locator(".station-board .departures-loading"), "station-departures-loading.png");
    } finally {
      release();
    }
  });
});

// A bus stop's board (js/app.js keepDeparturesLive): a bus on a route the 3D map follows is a button.
test.describe("Bus stop departures board", () => {
  const STOP = "/nearby#place=id:node/281480053";
  const BOARD = {
    stopName: "Southend Road",
    stopDirection: "Debden",
    departures: [
      // `expected` holds the time of day in the picture still, however long the page takes to load.
      { line: "20", lineId: "20", vehicleId: "LX1", direction: "Debden", minutesAway: 3, due: false, expected: "2026-06-13T11:03:00Z" },
      { line: "20", lineId: "20", vehicleId: "LX2", direction: "Walthamstow", minutesAway: 9, due: false, expected: "2026-06-13T11:09:00Z" },
    ],
  };

  async function openStop(page) {
    const board = { answer: BOARD };
    await page.clock.install({ time: new Date("2026-06-13T11:00:00Z") });
    await page.route("https://api.github.com/search/issues**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ total_count: 0, items: [] }) }));
    await page.route("**/.netlify/functions/transport-departures?**", (route) =>
      route.fulfill(board.answer ? { json: board.answer } : { status: 502, json: { error: "Departures lookup failed" } }));
    await setup(page, STOP);
    await expect(page.locator(".departure-go")).toHaveCount(2);
    await expect(page.locator(".departure-time").first()).toHaveText(/^\d{2}:03 · 3 min$/);
    return board;
  }

  async function shoot(page, state, file) {
    await page.locator("#inspectorBody .departures-section").evaluate((el) => {
      for (let node = el.parentElement; node; node = node.parentElement) node.scrollTop = node.scrollHeight;
    });
    await settle(page);
    await expect(state).toBeInViewport();
    await expect(page).toHaveScreenshot(file, { fullPage: false });
  }

  test("snapshot: bus stop page, departures that lead to their bus", async ({ page }) => {
    await openStop(page);
    await shoot(page, page.locator(".departure-go").first(), "bus-stop-departures-buttons.png");
  });

  test("snapshot: bus stop page, live times lost", async ({ page }) => {
    const board = await openStop(page);
    board.answer = null;
    await page.clock.fastForward(65000);
    await page.clock.fastForward(900000);
    await expect(page.locator(".departures-error")).toHaveText("Live times are not available right now.");
    await expect(page.locator(".departures-empty")).toHaveCount(0);
    await shoot(page, page.locator(".departures-error"), "bus-stop-departures-lost.png");
  });

  test("the keyboard stays on the same bus as the board counts down @desktop", async ({ page }) => {
    const board = await openStop(page);
    const row = page.locator('.departure-go[data-bus="LX2"]');
    await row.focus();
    board.answer = { ...BOARD, departures: [{ ...BOARD.departures[1], minutesAway: 8 }] };
    await page.clock.fastForward(65000);
    await expect(row).toContainText("8 min");
    await expect(row).toBeFocused();
  });

  test("closing the bus panel gives the keyboard back to the departure it was opened from @desktop", async ({ page }) => {
    await openStop(page);
    const row = page.locator('.departure-go[data-bus="LX2"]');
    await row.press("Enter");
    await expect(page.locator(".transit-title")).toBeFocused();
    await page.clock.fastForward(65000);
    await page.locator(".transit-close").press("Enter");
    await expect(row).toBeFocused();
  });
});
