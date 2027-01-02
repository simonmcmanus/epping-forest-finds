// @ts-check
// Hand-offs from pages outside the app: the one-time "You’re in the beta" welcome (beta.html leaves
// localStorage ff-beta-welcome-v1 = "pending", and ff-beta-name-v1 when it has a name) and the "Sign-in didn’t work" notice (auth-callback sets the
// ff_signin_result=failed cookie). Baselines for the snapshot tests are written by CI, never by hand.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, settleMapIconsAndDraw } = require("./helpers");
const { GOOD_NAMES, BAD_NAMES } = require("../helpers/beta-names");

const KEY = "ff-beta-welcome-v1";
const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

// Seeds once per tab (the init script runs on every load, and a reload must not re-arm the welcome).
async function seedWelcome(page, { community = true, name = null } = {}) {
  await page.route("**/api/features**", (route) => route.fulfill(json({ community })));
  await page.addInitScript(({ enabled, name }) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("forest-finds-onboarding-v1", "done");
    localStorage.setItem("ff-features-v1", JSON.stringify({ community: enabled }));
    localStorage.setItem("ff-beta-welcome-v1", "pending");
    if (name !== null) localStorage.setItem("ff-beta-name-v1", name);
  }, { enabled: community, name });
  await mockCowApi(page);
}

async function open(page, path = "/nearby") {
  await gotoAndWaitForMap(page, path);
}

const NEAR = { latitude: 51.665, longitude: 0.045 };
const HIGH_BEACH = { latitude: 51.667591, longitude: 0.037454 };

const welcomeDialog = (page) => page.getByRole("dialog", { name: /^You’re in the beta/ });
const findButton = (page) => page.getByRole("button", { name: "Find my nearest tree" });
const stored = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);

// The key of the veteran tree nearest a point, worked out by the app's own register.
const nearestKey = (page, at) => page.evaluate(({ latitude, longitude }) => treeHashKey(nearestTreeTo(latitude, longitude).tree), at);
const openTreeKey = (page) => page.evaluate(() => (state.selected && state.selected.type === "tree" ? treeHashKey(state.selected.item) : null));
// `addressed: false` while boot is still running: like a row tapped then, the address is written when boot ends.
async function expectTreeOpen(page, at, { timeout = 8000, addressed = true } = {}) {
  await expect.poll(() => openTreeKey(page), { timeout }).not.toBeNull();
  expect(await openTreeKey(page)).toBe(await nearestKey(page, at));
  if (addressed) await expect(page).toHaveURL(/tree=/);
}

// A location permission the app reads as `permission`, and a request answered only when the test calls __fix().
async function stubLocation(page, permission) {
  await page.addInitScript((state) => {
    window.__forestFindsGeolocationStubbed = true;
    const waiting = [];
    navigator.geolocation.getCurrentPosition = (success) => { waiting.push(success); };
    navigator.geolocation.watchPosition = (success) => { window.__watch = success; return 1; };
    navigator.geolocation.clearWatch = () => {};
    window.__fix = (latitude, longitude) => waiting.splice(0).concat(window.__watch || []).forEach((success) => success({ coords: { latitude, longitude, accuracy: 10 }, timestamp: Date.now() }));
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) => (d && d.name === "geolocation" ? Promise.resolve({ state, onchange: null }) : query(d));
  }, permission);
}

test.describe("beta welcome", () => {
  test("shows once with Community, focuses Find my nearest tree, and never returns", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    const dialog = welcomeDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Check trees and places, follow walks and earn coins as you explore. Start with the tree closest to you.");
    await expect(findButton(page)).toBeFocused();
    await expect(page.getByRole("button", { name: "Open Community" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Got it" })).toHaveCount(0);
    expect(await stored(page, KEY)).toBe("shown");
    await page.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await page.waitForLoadState("load");
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test("Open Community goes to the Community screen", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await page.getByRole("button", { name: "Open Community" }).click();
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    await expect(page).toHaveURL(/\/community/);
    await expect(page.locator("#inspectorTitle")).toHaveText("Community");
  });

  test("Escape and a tap on the backdrop close it", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await expect(welcomeDialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    await page.evaluate(() => { sessionStorage.removeItem("seeded"); });
    await page.reload();
    await expect(welcomeDialog(page)).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test("without Community it offers Find my nearest tree and Got it", async ({ page }) => {
    await seedWelcome(page, { community: false });
    await open(page);
    const dialog = welcomeDialog(page);
    await expect(dialog).toContainText("Thanks for helping test Epping Forest Finds.");
    await expect(dialog).not.toContainText("Community");
    await expect(findButton(page)).toBeFocused();
    await page.getByRole("button", { name: "Got it" }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("someone who had opened the app before joining is welcomed with Community, not the answer stored then", async ({ page }) => {
    await seedWelcome(page, { community: false });
    let answer;
    const held = new Promise((resolve) => { answer = resolve; });
    await page.route("**/api/features**", async (route) => { await held; await route.fulfill(json({ community: true })); });
    await page.goto("/nearby");
    await page.waitForFunction(() => state.dataLoaded);
    answer();
    await expect(welcomeDialog(page)).toContainText("Check trees and places");
    await expect(page.getByRole("button", { name: "Open Community" })).toBeVisible();
  });

  test("a device that was told Community was off before redeeming its invite is welcomed with Community", async ({ page }) => {
    await seedWelcome(page, { community: false });
    await page.route("**/api/features**", (route) => route.fulfill(json({ community: true })));
    await open(page);
    await expect(welcomeDialog(page)).toContainText("Check trees and places");
    await expect(page.getByRole("button", { name: "Open Community" })).toBeVisible();
  });

  test("a slow features answer still welcomes with Community", async ({ page }) => {
    await seedWelcome(page, { community: false });
    await page.addInitScript(() => localStorage.removeItem("ff-features-v1"));
    await page.route("**/api/features**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      await route.fulfill(json({ community: true }));
    });
    await open(page);
    await expect(page.getByRole("button", { name: "Open Community" })).toBeVisible({ timeout: 15_000 });
  });

  test("a device that was never sent from an invite sees nothing", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await open(page);
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  for (const [name, shown] of [["Sam", "Sam"], ["  Zoë O’Brien-Smith Jr. ", "Zoë O’Brien-Smith Jr."], ["Σοφία", "Σοφία"], ["प्रिया", "प्रिया"]]) {
    test(`greets the tester by name: ${shown}`, async ({ page }) => {
      await seedWelcome(page, { name });
      await open(page);
      await expect(page.getByRole("dialog", { name: `You’re in the beta, ${shown}`, exact: true })).toBeVisible();
      expect(await stored(page, "ff-beta-name-v1")).toBeNull();
    });
  }

  for (const name of ['<img src=x onerror="window.__pwned=1">', "Sam<b>", "Visit evil.example/now", "Bob123", "-. '", "a".repeat(31), "Sam\nAdmin"]) {
    test(`ignores a name that is not a name: ${JSON.stringify(name).slice(0, 40)}`, async ({ page }) => {
      await seedWelcome(page, { name });
      await open(page);
      await expect(page.getByRole("dialog", { name: "You’re in the beta", exact: true })).toBeVisible();
      await expect(page.locator("#betaWelcomeTitle")).toHaveText("You’re in the beta");
      expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
    });
  }

  test("greets by the same names the server accepts and no others", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    const read = (names) => page.evaluate((list) => list.map((name) => { localStorage.setItem("ff-beta-name-v1", name); return betaWelcomeName(); }), names);
    expect(await read(GOOD_NAMES)).toEqual(GOOD_NAMES);
    expect(await read(BAD_NAMES)).toEqual(BAD_NAMES.map(() => ""));
  });

  test.describe("from the invite", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("a named invite greets the tester in the app before the location and cookies card", async ({ page }) => {
      const json200 = (body) => (route) => route.fulfill(json(body));
      await page.route("**/api/features**", json200({ community: true }));
      await page.route("**/api/auth/me", json200({ signedIn: true, name: "Sam" }));
      await page.route("**/api/beta/redeem", json200({ ok: true, greeting: "Sam" }));
      await page.route("**/app-links.json", json200({}));
      await mockCowApi(page);
      await stubLocation(page, "prompt");
      await page.goto("/beta/a234e#Sam");
      await page.waitForURL("**/nearby");
      const dialog = page.getByRole("dialog", { name: "You’re in the beta, Sam", exact: true });
      await expect(dialog).toBeVisible();
      await expect(page.locator("#consentBanner")).toBeHidden();
      await page.getByRole("button", { name: "Close" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#consentBannerTitle")).toHaveText("Allow location & cookies");
    });
  });

  test.describe("first visit", () => {
    test.use({ storageState: { cookies: [], origins: [] } });
    let tracked;
    test.beforeEach(async ({ page }) => {
      tracked = [];
      page.on("request", (request) => { if (request.url().includes("/api/track") || request.url().includes("google-analytics")) tracked.push(request.url()); });
      await page.route("**/api/features**", (route) => route.fulfill(json({ community: true })));
      await page.addInitScript(() => {
        if (sessionStorage.getItem("seeded")) return;
        sessionStorage.setItem("seeded", "1");
        localStorage.setItem("ff-beta-welcome-v1", "pending");
      });
      await mockCowApi(page);
    });

    test("the welcome comes before the location and cookies card, which follows when it closes", async ({ page }) => {
      await stubLocation(page, "prompt");
      await open(page);
      await expect(welcomeDialog(page)).toBeVisible();
      await expect(page.locator("#consentBanner")).toBeHidden();
      await expect(page.locator("#locationInviteBanner")).toBeHidden();
      // The welcome makes no choice and sends nothing.
      expect(await page.evaluate(() => [storedLocationChoice(), analyticsChoice()])).toEqual([null, "undecided"]);
      await page.getByRole("button", { name: "Close" }).click();
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#consentBannerTitle")).toHaveText("Allow location & cookies");
      await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
      expect(await page.evaluate(() => [storedLocationChoice(), analyticsChoice()])).toEqual([null, "undecided"]);
      expect(tracked).toEqual([]);
    });

    test("a reload while the welcome is open keeps the location and cookies card", async ({ page }) => {
      await stubLocation(page, "prompt");
      await open(page);
      await expect(welcomeDialog(page)).toBeVisible();
      await page.reload();
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    });

    test("Open Community is followed by the location and cookies card", async ({ page }) => {
      await stubLocation(page, "prompt");
      await open(page);
      await page.getByRole("button", { name: "Open Community" }).click();
      await expect(page.locator("#inspectorTitle")).toHaveText("Community");
      await expect(page.locator("#consentBanner")).toBeVisible();
    });

    test("when features never answer, the welcome still appears and then the card", async ({ page }) => {
      await page.route("**/api/features**", () => new Promise(() => {}));
      await stubLocation(page, "prompt");
      await page.goto("/nearby");
      await expect(welcomeDialog(page)).toBeVisible({ timeout: 12_000 });
      await page.getByRole("button", { name: "Got it" }).click();
      await expect(page.locator("#consentBanner")).toBeVisible();
    });

    test("when the welcome cannot be shown, the card still appears", async ({ page }) => {
      await page.addInitScript(() => {
        const append = Element.prototype.append;
        Element.prototype.append = function (...nodes) {
          if (nodes.some((node) => node && node.id === "betaWelcomeOverlay")) throw new Error("blocked");
          return append.apply(this, nodes);
        };
      });
      await stubLocation(page, "prompt");
      await page.goto("/nearby");
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    });

    test("with storage refusing the first-run flag, the card still follows the welcome", async ({ page }) => {
      await page.addInitScript(() => {
        const ONBOARDING = "forest-finds-onboarding-v1";
        const get = Storage.prototype.getItem;
        const set = Storage.prototype.setItem;
        Storage.prototype.getItem = function (k) { if (k === ONBOARDING) throw new Error("denied"); return get.call(this, k); };
        Storage.prototype.setItem = function (k, v) { if (k === ONBOARDING) throw new Error("denied"); return set.call(this, k, v); };
      });
      await page.goto("/nearby");
      await expect(welcomeDialog(page)).toBeVisible();
      await page.getByRole("button", { name: "Close" }).click();
      await expect(page.locator("#consentBanner")).toBeVisible();
    });

    test("Find my nearest tree waits for the card, then opens the tree nearest the fix", async ({ page }) => {
      await stubLocation(page, "prompt");
      await open(page);
      await findButton(page).click();
      await expect(page.locator("#consentBanner")).toBeVisible();
      expect(await openTreeKey(page)).toBeNull();
      await page.locator("#consentBannerAccept").click();
      await page.evaluate(({ latitude, longitude }) => window.__fix(latitude, longitude), NEAR);
      await expectTreeOpen(page, NEAR);
    });

    test("Find my nearest tree after Not now opens the tree nearest High Beach, and Back returns to Nearby", async ({ page }) => {
      await stubLocation(page, "prompt");
      await open(page);
      await findButton(page).click();
      await page.locator("#consentBannerDecline").click();
      await expectTreeOpen(page, HIGH_BEACH);
      // "Location is off" already explains it: no second card.
      await expect(page.locator("#consentBannerTitle")).toHaveText("Location is off");
      await page.goBack();
      await expect.poll(() => openTreeKey(page)).toBeNull();
      await expect(page).toHaveURL(/\/nearby$/);
    });

    test("the wish is dropped when the person goes somewhere else first", async ({ page }) => {
      await stubLocation(page, "prompt");
      await open(page);
      await findButton(page).click();
      await page.locator("#searchToggle").click();
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      await expect.poll(() => page.evaluate(() => betaTreeWish)).toBeNull();
      await page.locator("#consentBannerDecline").click();
      await page.locator("#nearbyToggle").click();
      expect(await openTreeKey(page)).toBeNull();
    });
  });

  // The welcome is up and the tree register fails to download; `permission` is what the browser says about location.
  async function treesCannotLoad(page, permission) {
    await seedWelcome(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    await stubLocation(page, permission);
    await page.route(/Veteran_Tree_Register\.json|data\/trees\//, (route) => route.abort());
    await page.goto("/nearby");
    await expect(welcomeDialog(page)).toBeVisible();
  }

  // Every title the floating card is visibly showing, from page load on. A hidden card keeps its last (or its
  // markup) text, so the title alone says nothing about what anyone saw.
  async function recordCardTitles(page) {
    await page.addInitScript(() => {
      window.__cardTitles = [];
      new MutationObserver(() => {
        const title = document.getElementById("consentBannerTitle");
        if (title && title.checkVisibility()) window.__cardTitles.push(title.textContent);
      }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    });
  }

  test.describe("with location already allowed", () => {
    test.use({ geolocation: { ...NEAR, accuracy: 10 }, permissions: ["geolocation"] });

    test("Find my nearest tree opens it straight away, with no card for someone who already answered", async ({ page }) => {
      await seedWelcome(page);
      await page.addInitScript(() => {
        localStorage.setItem("ff-track-v1", "0");
        localStorage.setItem("ff-location-v1", "granted");
      });
      await recordCardTitles(page);
      await open(page);
      await findButton(page).click();
      await expectTreeOpen(page, NEAR);
      const seen = await page.evaluate(() => window.__cardTitles);
      expect(seen.filter((title) => /Allow location|See what|Help improve/.test(title))).toEqual([]);
    });

    test("when the trees cannot load, one notice says so and it stays on Nearby", async ({ page }) => {
      await seedWelcome(page);
      await page.addInitScript(() => {
        localStorage.setItem("ff-location-v1", "declined");
        localStorage.setItem("ff-track-v1", "0");
      });
      await page.route(/Veteran_Tree_Register\.json|data\/trees\//, (route) => route.abort());
      await page.goto("/nearby");
      await findButton(page).click();
      await expect(page.locator("#consentBannerTitle")).toHaveText("Trees couldn’t load", { timeout: 20000 });
      await expect(page.locator("#consentBannerText")).toHaveText("Check your connection, then open the app again.");
      await expect(page.locator("#consentBannerDecline")).toHaveText("OK");
      await expect(page.locator("#locationInviteBanner")).toBeHidden();
      expect(await openTreeKey(page)).toBeNull();
      await expect(page).toHaveURL(/\/nearby$/);
      await page.locator("#consentBannerDecline").click();
      await expect(page.locator("#consentBannerTitle", { hasText: "Trees couldn’t load" })).toBeHidden();
    });
  });

  test("the trees could not load notice waits for the location card to be answered", async ({ page }) => {
    await treesCannotLoad(page, "denied");
    await expect.poll(() => page.evaluate(() => els.locationInviteBanner.hidden), { timeout: 20000 }).toBe(false);
    await findButton(page).click();
    await expect.poll(() => page.evaluate(() => betaTreeWish)).toBeNull();
    await expect(page.locator("#locationInviteBanner")).toBeVisible();
    await expect(page.locator("#consentBanner")).toBeHidden();
    await page.locator("#locationInviteDismiss").click();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Trees couldn’t load");
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
  });

  // An invited tester may well be at home: the tree to show is a forest one, as the Nearby list measures, not the
  // one on the edge nearest their town.
  async function fromHome(page) {
    await seedWelcome(page);
    await page.addInitScript(() => localStorage.setItem("ff-location-v1", "granted"));
    await stubLocation(page, "granted");
  }
  const landFix = (page, at) => page.evaluate(({ latitude, longitude }) => window.__fix(latitude, longitude), at);

  test("Find my nearest tree from many miles away says the visitor is too far, and opens no tree", async ({ page }) => {
    await fromHome(page);
    await page.goto("/nearby");
    await findButton(page).click();
    await landFix(page, { latitude: 51.5074, longitude: -0.1278 });
    await expect(page.locator("#inspectorBody .nearby-too-far")).toBeVisible();
    await expect.poll(() => page.evaluate(() => state.dataLoaded && state.trees.length > 0 && betaTreeWish === null)).toBe(true);
    expect(await openTreeKey(page)).toBeNull();
  });

  test("Find my nearest tree from a few miles away waits for the forest outline before saying it is too far", async ({ page }) => {
    await fromHome(page);
    let land;
    const held = new Promise((resolve) => { land = resolve; });
    await page.route(/epping-forest-land\.geojson/, async (route) => { await held; await route.continue(); });
    await page.goto("/nearby");
    await findButton(page).click();
    await landFix(page, { latitude: 51.652, longitude: -0.081 });
    await expect.poll(() => page.evaluate(() => hasRealLocation() && state.dataLoaded && state.trees.length > 0)).toBe(true);
    // Only the outline is missing, so there is nowhere to measure from yet.
    expect(await page.evaluate(() => betaTreeWishOrigin(betaTreeWish))).toBeNull();
    expect(await openTreeKey(page)).toBeNull();
    land();
    await expect(page.locator("#inspectorBody .nearby-too-far")).toBeVisible();
    expect(await openTreeKey(page)).toBeNull();
  });

  // Location already allowed, and boot's request never answered.
  async function wishWithNoFix(page, { order } = {}) {
    await page.clock.install();
    await seedWelcome(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-location-v1", "granted");
      localStorage.setItem("ff-track-v1", "0");
    });
    await stubLocation(page, "granted");
    // Not open(): that waits out boot's own location request, and this one is still out when the tree opens.
    // Both the boot retry and the wish use a bounded wait. Arrange their order only for tests that
    // care which of the two valid no-location cards occupies the shared slot.
    let releaseBoot;
    if (order === "wish-first") {
      const held = new Promise(resolve => { releaseBoot = resolve; });
      await page.route(/data\/boot-places\.json/, async route => { await held; await route.continue(); });
    }
    await page.goto("/nearby");
    if (order === "boot-first") {
      await page.waitForFunction(() => state.dataLoaded && state.userLocation);
      await page.clock.runFor(5000);
    }
    await findButton(page).click();
    if (releaseBoot) {
      await page.waitForFunction(() => betaTreeWish && betaTreeWish.deadline > 0);
      await page.clock.runFor(5000);
      releaseBoot();
    }
    await page.waitForFunction(() => state.dataLoaded && state.trees.length > 0 && betaTreeWish && betaTreeWish.deadline > 0);
  }
  // The fixture may already have spent part of the real 20-second wait on data loading.
  async function wishAge(page, milliseconds) {
    const remaining = await page.evaluate(age => betaTreeWish.deadline - 20000 + age - Date.now(), milliseconds);
    await page.clock.runFor(Math.max(0, remaining));
  }
  const standInNotice = (page) => page.locator("#consentBannerTitle", { hasText: "Showing a tree near High Beach" });

  test("it waits as long as the location request does, then opens a High Beach tree, says so, and a late fix leaves it open", async ({ page }) => {
    await wishWithNoFix(page, { order: "wish-first" });
    await wishAge(page, 15000);
    expect(await openTreeKey(page)).toBeNull();
    await wishAge(page, 21000);
    await expectTreeOpen(page, HIGH_BEACH, { addressed: false });
    await expect(standInNotice(page)).toBeVisible();
    await expect(page.locator("#consentBannerText")).toHaveText("We don't have your location, so this isn't the tree closest to you.");
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    const key = await openTreeKey(page);
    await landFix(page, NEAR);
    await expect.poll(() => page.evaluate(() => hasRealLocation())).toBe(true);
    await expect(page).toHaveURL(/tree=/);
    expect(await openTreeKey(page)).toBe(key);
  });

  test("the High Beach notice goes once a late fix arrives", async ({ page }) => {
    await wishWithNoFix(page, { order: "wish-first" });
    await wishAge(page, 21000);
    await expect(standInNotice(page)).toBeVisible();
    await landFix(page, NEAR);
    await page.clock.runFor(1000);
    await expect(standInNotice(page)).toBeHidden();
  });

  test("a boot retry invite already explains the High Beach stand-in, and a late fix clears it without changing the tree", async ({ page }) => {
    await wishWithNoFix(page, { order: "boot-first" });
    await wishAge(page, 21000);
    await expectTreeOpen(page, HIGH_BEACH, { addressed: false });
    await expect(page.locator("#locationInviteBanner")).toBeVisible();
    await expect(page.locator("#locationInviteBanner")).toContainText("High Beach");
    await expect(standInNotice(page)).toBeHidden();
    const opened = await openTreeKey(page);
    await landFix(page, NEAR);
    await page.clock.runFor(1000);
    await expect.poll(() => page.evaluate(() => hasRealLocation())).toBe(true);
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    await expect(standInNotice(page)).toBeHidden();
    expect(await openTreeKey(page)).toBe(opened);
  });

  test("a late fix leaves another notice that has taken the High Beach notice's place", async ({ page }) => {
    await wishWithNoFix(page, { order: "wish-first" });
    await wishAge(page, 21000);
    await expect(standInNotice(page)).toBeVisible();
    await page.evaluate(() => showOkNotice({ title: "3D view is off", text: "Turn it on in Settings." }));
    await landFix(page, NEAR);
    await page.clock.runFor(1000);
    await expect(page.locator("#consentBanner")).toBeVisible();
    await expect(page.locator("#consentBannerTitle")).toHaveText("3D view is off");
  });

  test("Find my nearest tree after location was turned down before says the tree is near High Beach", async ({ page }) => {
    await seedWelcome(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-location-v1", "declined");
      localStorage.setItem("ff-track-v1", "0");
    });
    await stubLocation(page, "prompt");
    await page.goto("/nearby");
    await findButton(page).click();
    await expectTreeOpen(page, HIGH_BEACH, { addressed: false });
    await expect(standInNotice(page)).toBeVisible();
    await page.locator("#consentBannerDecline").click();
    await expect(standInNotice(page)).toBeHidden();
  });

  // The reader's own request, which puts the "Finding your location" line over Nearby while the wish waits.
  async function slowLineWithWish(page) {
    await wishWithNoFix(page);
    await page.evaluate(() => locateUser({ initial: false }));
    await page.clock.runFor(8100);
    await expect(page.locator(".nearby-locating-inline--slow")).toBeVisible();
  }

  test("Continue without location ends the wish and stays on Nearby", async ({ page }) => {
    await slowLineWithWish(page);
    await page.getByRole("button", { name: "Continue without location" }).click();
    await page.clock.runFor(30000);
    expect(await openTreeKey(page)).toBeNull();
    await expect(page.locator(".nearest-item").first()).toBeVisible();
    await expect(standInNotice(page)).toHaveCount(0);
  });

  test("Try again keeps the wish and waits for the new request", async ({ page }) => {
    await slowLineWithWish(page);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.clock.runFor(15000);
    expect(await openTreeKey(page)).toBeNull();
    await landFix(page, NEAR);
    await page.clock.runFor(1000);
    await expectTreeOpen(page, NEAR, { addressed: false });
  });

  test("choosing another category in the rail drops the wish", async ({ page }) => {
    await wishWithNoFix(page);
    const fold = page.getByRole("button", { name: /^Show categories/ });
    if (await fold.isVisible()) await fold.click();
    const chip = page.locator('#inspectorBody .rail-chip[data-rail-sub="cows"]');
    if (!(await chip.isVisible())) await page.locator('#inspectorBody .rail-ico[data-rail-key="nature"]').click();
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    await page.clock.runFor(30000);
    expect(await openTreeKey(page)).toBeNull();
  });

  // Far from the forest, location allowed, cookies unanswered: the first-run card waits behind the welcome.
  async function heldCard(page) {
    await page.route("**/api/features**", (route) => route.fulfill(json({ community: true })));
    await page.addInitScript(() => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("ff-beta-welcome-v1", "pending");
      localStorage.setItem("ff-location-v1", "granted");
      localStorage.setItem("ff-motion-v1", "declined"); // the optional 3D offer is not what is under test
    });
    await mockCowApi(page);
    await stubLocation(page, "granted");
    await page.goto("/nearby");
    await expect(welcomeDialog(page)).toBeVisible();
  }

  test.describe("behind the welcome", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("the retry invite after no fix waits for the cookies card", async ({ page }) => {
      await page.clock.install();
      await heldCard(page);
      await page.clock.runFor(30000);
      await page.getByRole("button", { name: "Close" }).click();
      await expect(page.locator("#consentBannerTitle")).toHaveText("Help improve the map?");
      await expect(page.locator("#locationInviteBanner")).toBeHidden();
      await page.locator("#consentBannerDecline").click();
      await page.clock.runFor(1000);
      await expect(page.locator("#locationInviteBanner")).toBeVisible();
      await expect(page.locator("#locationInviteButton")).toBeVisible();
    });
  });

  test("keeps Tab inside, pulls stray focus back, and returns focus to the current nav tab", { tag: "@desktop" }, async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await expect(findButton(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Open Community" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Open Community" })).toBeFocused();
    await page.evaluate(() => document.getElementById("nearbyToggle").focus());
    await expect(findButton(page)).toBeFocused();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).toBe("nearbyToggle");
  });

  test("Escape returns focus to the current nav tab, not the page body", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await expect(welcomeDialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).toBe("nearbyToggle");
  });

  test("with the features answer unreachable, a generic welcome still appears", async ({ page }) => {
    await page.route("**/api/features**", (route) => route.abort());
    await page.addInitScript(() => {
      localStorage.setItem("forest-finds-onboarding-v1", "done");
      localStorage.setItem("ff-beta-welcome-v1", "pending");
    });
    await mockCowApi(page);
    await open(page);
    const dialog = welcomeDialog(page);
    await expect(dialog).toBeVisible({ timeout: 6000 });
    await expect(dialog).toContainText("Thanks for helping test Epping Forest Finds.");
    await expect(page.getByRole("button", { name: "Open Community" })).toHaveCount(0);
  });

  test("the welcome buttons are at least 44px tall and a long name wraps at 320px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await seedWelcome(page, { name: "W".repeat(30) });
    await open(page);
    for (const name of ["Find my nearest tree", "Open Community", "Close"]) {
      const box = await page.getByRole("button", { name }).boundingBox();
      expect(box.height, name).toBeGreaterThanOrEqual(43.5);
      expect(box.width, name).toBeGreaterThanOrEqual(43.5);
    }
    const card = await page.locator(".beta-welcome-card").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(card.scroll).toBeLessThanOrEqual(card.client);
  });

  test("snapshot: beta welcome, showing a tree near High Beach", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await seedWelcome(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-location-v1", "declined");
      localStorage.setItem("ff-track-v1", "0");
    });
    await stubLocation(page, "prompt");
    await open(page);
    await findButton(page).click();
    await expectTreeOpen(page, HIGH_BEACH);
    await expect(page.locator("#consentBannerTitle")).toHaveText("Showing a tree near High Beach");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("beta-welcome-high-beach-tree.png");
  });

  test("snapshot: beta welcome, trees could not load", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await page.addInitScript(() => localStorage.setItem("ff-location-v1", "declined"));
    await treesCannotLoad(page, "prompt");
    await findButton(page).click();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Trees couldn’t load", { timeout: 20000 });
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("beta-welcome-trees-could-not-load.png");
  });

  for (const [title, options, file] of [
    ["beta welcome, with Community", {}, "beta-welcome-community.png"],
    ["beta welcome, without Community", { community: false }, "beta-welcome-no-community.png"],
    ["beta welcome by name", { name: "Sam" }, "beta-welcome-named.png"],
  ]) {
    test(`snapshot: ${title}`, async ({ page }) => {
      await seedWelcome(page, options);
      await open(page);
      await expect(welcomeDialog(page)).toBeVisible();
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(file);
    });
  }
});

test.describe("sign-in failed notice", () => {
  async function seedFailure(page, context, baseURL) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await context.addCookies([{ name: "ff_signin_result", value: "failed", url: baseURL }]);
  }

  for (const path of ["/nearby", "/settings", "/community"]) {
    test(`shows once on ${path}, offers Try again to that screen, and clears the cookie`, async ({ page, context, baseURL }) => {
      await seedFailure(page, context, baseURL);
      await open(page, path);
      const notice = page.getByRole("alert").filter({ hasText: "Sign-in didn’t work. Please try again." });
      await expect(notice).toBeVisible();
      await expect(notice.getByRole("link", { name: "Try again" })).toHaveAttribute("href", `/api/auth/login?return=${encodeURIComponent(path)}`);
      expect((await context.cookies()).some((c) => c.name === "ff_signin_result")).toBe(false);
      await page.reload();
      await page.waitForLoadState("load");
      await expect(page.locator("#signinFailedNotice")).toHaveCount(0);
    });
  }

  test("Try again keeps the query and hash, URL-encoded", async ({ page, context, baseURL }) => {
    await seedFailure(page, context, baseURL);
    await open(page, "/settings?from=beta#top");
    const retry = page.getByRole("alert").getByRole("link", { name: "Try again" });
    await expect(retry).toHaveAttribute("href", "/api/auth/login?return=%2Fsettings%3Ffrom%3Dbeta%23top");
  });

  test("the toast buttons are at least 44px tall", async ({ page, context, baseURL }) => {
    await seedFailure(page, context, baseURL);
    await open(page);
    for (const loc of [page.getByRole("link", { name: "Try again" }), page.getByRole("button", { name: "Dismiss" })]) {
      expect((await loc.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
    }
  });

  test("Dismiss removes it", async ({ page, context, baseURL }) => {
    await seedFailure(page, context, baseURL);
    await open(page);
    await page.getByRole("button", { name: "Dismiss" }).click();
    await expect(page.locator("#signinFailedNotice")).toHaveCount(0);
  });

  test("snapshot: sign-in failed notice", async ({ page, context, baseURL }) => {
    await seedFailure(page, context, baseURL);
    await open(page, "/settings");
    await expect(page.getByRole("alert").filter({ hasText: "Sign-in didn’t work" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("signin-failed-notice.png");
  });

  test("snapshot: sign-in failed notice over first-run setup", async ({ page, context, baseURL }) => {
    await mockCowApi(page);
    await context.addCookies([{ name: "ff_signin_result", value: "failed", url: baseURL }]);
    await open(page, "/nearby");
    await expect(page.locator("#signinFailedNotice")).toBeVisible();
    // The first-run question waits behind the notice rather than sitting under it.
    await expect(page.locator("#consentBanner")).toBeHidden();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("signin-failed-over-first-run.png");
  });
});
