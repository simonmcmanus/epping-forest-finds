// @ts-check
// The iPhone app opened from Siri, Shortcuts, the Action button or Spotlight (spec/spec-native.md "Opening a screen from
// outside" and "Siri, Shortcuts and Spotlight"). window.__FORCE_NATIVE_SHIM__ stands in for the Capacitor shell.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, waitForFrames } = require("./helpers");

async function runAsIPhoneApp(page, { permission = "granted", launchUrl = null, walks = true, siri = true, fix: sendsFix = true, choice = null } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript((community) => localStorage.setItem("ff-features-v1", JSON.stringify({ community, at: Date.now(), v: 2 })), walks);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: walks }) }));
  if (choice) await page.addInitScript((value) => localStorage.setItem("ff-location-v1", value), choice);
  await page.addInitScript(({ permission, launchUrl, siri, sendsFix }) => {
    window.__native = { walksRemoved: 0, walks: null, categories: null, trees: null, spotlight: null, places: null, placeSends: 0, shortcutsOpened: 0, open: null, positionAsks: 0, sendFix: null };
    const fix = () => ({ timestamp: Date.now(), coords: { latitude: 51.665, longitude: 0.045, accuracy: 8, ...window.__native.at } });
    window.__FORCE_NATIVE_SHIM__ = {
      platform: "ios",
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: permission }),
          getCurrentPosition: async () => { window.__native.positionAsks += 1; if (permission === "denied") throw new Error("Location permission was denied"); if (permission !== "granted" || !sendsFix) throw new Error("Location request timed out"); return fix(); },
          watchPosition: (options, callback) => { window.__native.sendFix = () => callback(fix()); if (permission === "granted" && sendsFix) setTimeout(window.__native.sendFix, 0); return "w1"; },
          clearWatch: async () => {},
        },
        App: {
          addListener: (event, callback) => { if (event === "appUrlOpen") window.__native.open = (url) => callback({ url }); return Promise.resolve({ remove() {} }); },
          getLaunchUrl: async () => (launchUrl ? { url: launchUrl } : null),
          getInfo: async () => ({ version: "1.0.0", build: "7" }),
        },
        ...(siri ? {
          ForestIntents: {
            available: async () => ({ available: true }),
            setWalks: async ({ walks }) => { window.__native.walks = walks; },
            setCategories: async ({ categories }) => { window.__native.categories = categories; },
            setSpotlight: async ({ items }) => { window.__native.spotlight = items; },
            setPlaces: async (sent) => { if (window.__native.refusePlaces) throw new Error("Not taken"); window.__native.places = sent; window.__native.placeSends += 1; },
            setTrees: async (trees) => { window.__native.trees = trees; },
            removeWalks: async () => {
              window.__native.walksRemoved += 1;
              const kept = (path) => !path.startsWith("/walks");
              if (window.__native.categories) window.__native.categories = window.__native.categories.filter((entry) => kept(entry.id));
              if (window.__native.spotlight) window.__native.spotlight = window.__native.spotlight.filter((item) => kept(item.path));
            },
            openShortcuts: async () => { window.__native.shortcutsOpened += 1; },
          },
        } : {}),
      },
    };
    navigator.geolocation.getCurrentPosition = () => {};
    navigator.geolocation.watchPosition = () => 1;
    if (navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {});
  }, { permission, launchUrl, siri, sendsFix });
}

const openLink = (page, path) => page.evaluate((url) => window.__native.open(url), `eppingforestfinds://open${path}`);
const ready = (page) => page.waitForFunction(() => typeof routerBooting !== "undefined" && !routerBooting && loadedWalks() && loadedTowns());
const GOLDEN = "golden-hill-trail";

test.describe("opening the iPhone app from Siri, Shortcuts and Spotlight", () => {
  test("\"start a walk\" opens the walk and starts it, as its Start button does, on a cold launch", async ({ page }) => {
    await runAsIPhoneApp(page, { launchUrl: `eppingforestfinds://open/walks/${GOLDEN}?start=1` });
    await gotoAndWaitForMap(page);
    await expect(page.locator("#inspectorBody .walk-stop-panel")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/walks/${GOLDEN}#stop-1$`));
  });

  test("\"start a walk\" while the app is running starts it, and a link without the flag only opens it", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await openLink(page, `/walks/${GOLDEN}`);
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await waitForFrames(page, 20);
    await expect(page.locator("#inspectorBody .walk-stop-panel")).toHaveCount(0);
    await openLink(page, "/nearby/search");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await openLink(page, `/walks/${GOLDEN}?start=1`);
    await expect(page.locator("#inspectorBody .walk-stop-panel")).toBeVisible();
  });

  for (const [name, choice] of [["not yet answered", null], ["declined", "declined"]]) {
    test(`a "start a walk" link with location ${name} opens the first stop without asking for location`, async ({ page }) => {
      await runAsIPhoneApp(page, { permission: "prompt", choice });
      await gotoAndWaitForMap(page);
      await ready(page);
      const asks = await page.evaluate(() => window.__native.positionAsks);
      await openLink(page, `/walks/${GOLDEN}?start=1`);
      await expect(page.locator("#inspectorBody .walk-stop-panel")).toBeVisible();
      await expect(page.getByRole("button", { name: "Use my location to check in" })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/walks/${GOLDEN}#stop-1$`));
      expect(await page.evaluate(() => [window.__native.positionAsks, localStorage.getItem("ff-location-v1")])).toEqual([asks, choice]);
    });
  }

  test("the widgets' Filters link opens the filters on a cold launch, and Done hands the change back to them", async ({ page }) => {
    await runAsIPhoneApp(page, { launchUrl: "eppingforestfinds://open/nearby/filter" });
    await page.addInitScript(() => {
      window.__FORCE_NATIVE_SHIM__.plugins.ForestWidget = { setState: async ({ json }) => { window.__native.widgetState = JSON.parse(json); } };
    });
    await gotoAndWaitForMap(page);
    const dialog = page.getByRole("dialog", { name: "Map setup" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("checkbox", { name: "Show Food" }).click({ force: true });
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    await page.waitForFunction(() => window.__native.widgetState && !window.__native.widgetState.filters.includes("pubs"));
  });

  test("\"start a walk\" without walks turned on opens Nearby", async ({ page }) => {
    await runAsIPhoneApp(page, { walks: false, launchUrl: `eppingforestfinds://open/walks/${GOLDEN}?start=1` });
    await gotoAndWaitForMap(page);
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#inspectorBody .walk-detail, #inspectorBody .walk-stop-panel")).toHaveCount(0);
  });

  test("\"nearest find\" opens the first thing in the Nearby list", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const rows = page.locator("#inspectorBody .nearest-list.overview-list [data-overview-type][data-overview-key]");
    await expect(rows.first()).toBeVisible();
    // What tapping the first row selects, to compare the link against.
    await rows.first().click();
    await page.waitForFunction(() => Boolean(state.selected && state.selected.item));
    const tapped = await page.evaluate(() => currentScreenRoute());
    await openLink(page, "/nearby/search");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await openLink(page, "/nearby?nearest=1");
    await page.waitForFunction(() => Boolean(state.selected && state.selected.item));
    expect(await page.evaluate(() => currentScreenRoute())).toBe(tapped);
    await expect(page).not.toHaveURL(/nearest=/);
  });

  test("a tap before the Nearby list is ready cancels \"nearest find\"", async ({ page }) => {
    await runAsIPhoneApp(page, { fix: false });
    await gotoAndWaitForMap(page);
    await ready(page);
    const selected = () => page.evaluate(() => Boolean(state.selected && state.selected.item));
    await openLink(page, "/nearby?nearest=1");
    await page.waitForFunction(() => Boolean(window.__native.sendFix));
    await page.locator("#inspectorTitle").click();
    await page.evaluate(() => window.__native.sendFix());
    await page.waitForFunction(() => hasRealLocation());
    await expect(page.locator("#inspectorBody .nearest-list.overview-list .nearest-item").first()).toBeVisible();
    // Longer than the two looks (OPEN_POLL_MS apart) the flag needs before it taps: 60 frames is about a second.
    await waitForFrames(page, 60);
    expect(await selected()).toBe(false);
    // The same link, left alone, does select.
    await openLink(page, "/nearby?nearest=1");
    await expect.poll(selected).toBe(true);
  });

  test("\"nearest find\" with location off says so and never selects anything later", async ({ page }) => {
    await runAsIPhoneApp(page, { permission: "denied" });
    await gotoAndWaitForMap(page);
    await ready(page);
    await openLink(page, "/nearby?nearest=1");
    await expect(page.getByText("Location is turned off for Epping Forest Finds.").filter({ visible: true }).first()).toBeVisible();
    await page.evaluate(() => applyLocationFix({ timestamp: Date.now(), coords: { latitude: 51.665, longitude: 0.045, accuracy: 8 } }));
    await waitForFrames(page, 30);
    expect(await page.evaluate(() => Boolean(state.selected && state.selected.item))).toBe(false);
  });

  test("a Spotlight place opens that place on a cold launch", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await expect.poll(() => page.evaluate(() => window.__native.spotlight && window.__native.spotlight.length), { timeout: 30000 }).toBeGreaterThan(0);
    const items = await page.evaluate(() => window.__native.spotlight);
    const walk = items.find((item) => item.path === "/walks/golden-hill-trail");
    expect(walk.title).toBe("Golden Hill Trail");
    expect(walk.subtitle).toMatch(/^Walk · .+ · \d+\.\d km$/);
    const place = items.find((item) => item.kind === "place" && item.path.startsWith("/find/"));
    expect(place).toBeTruthy();
    expect(items.some((item) => /tree=/.test(item.path))).toBe(false);
    const walks = await page.evaluate(() => window.__native.walks);
    expect(walks.find((entry) => entry.id === "golden-hill-trail").synonyms).toEqual(["Golden Hill"]);
    const second = await page.context().newPage();
    await runAsIPhoneApp(second, { launchUrl: `eppingforestfinds://open${place.path}` });
    await gotoAndWaitForMap(second);
    await expect(second.locator("#inspectorTitle")).toContainText(place.title);
  });

  test("a link to a tree opens that tree on a cold launch, though the trees arrive after the app has started", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await page.waitForFunction(() => state.trees.length > 0);
    const key = await page.evaluate(() => treeHashKey(state.trees[0]));
    const second = await page.context().newPage();
    await runAsIPhoneApp(second, { launchUrl: `eppingforestfinds://open/nearby#tree=${encodeURIComponent(key)}` });
    // Held until the app has booted, so the trees are certainly late.
    let release;
    const booted = new Promise((resolve) => { release = resolve; });
    await second.route("**/data/trees/**", async (route) => { await booted; await route.continue(); });
    // Not gotoAndWaitForMap, which waits for the trees too.
    await second.goto("/nearby");
    await second.waitForFunction(() => typeof routerBooting !== "undefined" && !routerBooting);
    expect(await second.evaluate(() => state.trees.length)).toBe(0);
    release();
    await expect.poll(() => second.evaluate(() => (state.selected && state.selected.type === "tree" ? treeHashKey(state.selected.item) : null))).toBe(key);
  });

  const indexed = async (page) => {
    await page.waitForFunction(() => window.__native.spotlight && window.__native.categories && window.__native.trees, null, { timeout: 30000 });
    return page.evaluate(() => ({ items: window.__native.spotlight, categories: window.__native.categories, trees: window.__native.trees }));
  };
  const matching = (items, word) => items.filter((item) => (item.keywords || []).includes(word));

  test("Spotlight and Siri list every category and tree species, and each opens its own screen", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const { items, categories } = await indexed(page);
    const titles = items.filter((item) => item.kind === "category").map((item) => item.title);
    for (const title of ["Trees", "Cows", "Ponds & streams", "Pubs & bars", "Cafés", "Food", "Walks"]) expect(titles).toContain(title);
    // Events are listed only while there is one to show, and once.
    const anyEvent = await page.evaluate(() => state.landmarks.some((place) => matchesPlaceFilter(place, "events")));
    expect(titles.filter((title) => title === "Events")).toHaveLength(anyEvent ? 1 : 0);
    console.log(`indexed: ${JSON.stringify(Object.fromEntries(["walk", "category", "species", "place"].map((kind) => [kind, items.filter((item) => item.kind === kind).length])))} ponds=${items.filter((item) => item.path.includes("#water=")).length} items=${JSON.stringify(items).length}B titles=${titles.join("|")} species=${items.filter((item) => item.kind === "species").map((item) => item.title).join("|")}`);
    for (const [word, path] of [["pub", "/nearby/pubs/"], ["pubs", "/nearby/pubs/"], ["tree", "/nearby/trees/"], ["pond", "/nearby/ponds-streams/"], ["coffee", "/nearby/cafes/"]]) {
      expect(matching(items, word).map((item) => item.path), word).toContain(path);
    }
    const species = items.filter((item) => item.kind === "species");
    expect(species.map((item) => item.title)).toContain("Beech trees");
    for (const word of ["oak", "oaks", "oak tree"]) expect(matching(species, word).map((item) => item.title)).toEqual(["Oak trees"]);
    // Siri is offered the same list.
    const listed = items.filter((item) => item.kind === "category" || item.kind === "species");
    expect(categories.map((entry) => [entry.id, entry.title])).toEqual(listed.map((item) => [item.path, item.title]));
    expect(categories.find((entry) => entry.title === "Pubs & bars").synonyms).toContain("pub");

    for (const item of listed) {
      await openLink(page, item.path);
      if (item.kind === "species") {
        await expect(page.locator(".search-species-heading"), item.path).toContainText(item.title.replace(/ trees$/, ""));
      } else if (item.path === "/walks") {
        await expect(page).toHaveURL(/\/walks$/);
      } else {
        const expected = await page.evaluate((path) => filterKeysFromFindPath(path).sort(), item.path);
        expect(expected.length, item.path).toBeGreaterThan(0);
        await expect.poll(() => page.evaluate(() => [...state.overviewFilters].sort()), { message: item.path }).toEqual(expected);
        expect(await page.evaluate(() => [state.searchScreenOpen, Boolean(state.selected)]), item.path).toEqual([false, false]);
      }
    }
  });

  test("a species link while Search is already open shows that species", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await openLink(page, "/nearby/search?species=oak");
    await expect(page.locator(".search-species-heading")).toContainText("Oak trees");
    await openLink(page, "/nearby/search?species=beech");
    await expect(page.locator(".search-species-heading")).toContainText("Beech trees");
    await openLink(page, "/nearby/search?q=pub");
    await expect(page.locator("#mapSearchInput")).toHaveValue("pub");
    await expect(page.locator(".search-species-heading")).toHaveCount(0);
  });

  test("tagged trees are found by their number alone, and open that tree or a search for it", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const { trees } = await indexed(page);
    expect(trees.rows.length).toBeGreaterThan(10000);
    console.log(`trees: rows=${trees.rows.length} shared=${trees.rows.filter((row) => row.length === 2).length} bytes=${JSON.stringify(trees).length} species=${trees.species.join("|")}`);
    const tags = trees.rows.map((row) => row[0]);
    expect(new Set(tags).size).toBe(tags.length);
    expect(tags.filter((tag) => tag === "0" || /no\s*tag/i.test(tag))).toEqual([]);
    expect(JSON.stringify(trees).length).toBeLessThan(500000);
    // The path the shell builds (ForestIntentsPlugin.setTrees).
    const pathOf = ([tag, , key]) => (key ? trees.treePath + encodeURIComponent(key) : trees.searchPath + encodeURIComponent(tag));

    const single = trees.rows.find((row) => row.length === 3);
    await openLink(page, pathOf(single));
    await expect.poll(() => page.evaluate(() => (state.selected && state.selected.type === "tree" ? [treeTagLabel(state.selected.item), treeHashKey(state.selected.item)] : null))).toEqual([single[0], single[2]]);

    const shared = trees.rows.find((row) => row.length === 2 && row[0].length > 3);
    await openLink(page, pathOf(shared));
    await expect(page.locator("#mapSearchInput")).toHaveValue(shared[0]);
    await expect(page.locator("#mapSearchResults .nearest-item").filter({ hasText: `#${shared[0]}` }).nth(1)).toBeVisible();
  });

  test("named ponds and pubs are found by the generic word and open on the map", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const { items } = await indexed(page);
    const pub = matching(items, "pub").find((item) => item.kind === "place");
    const pond = matching(items, "pond").find((item) => item.kind === "place" && item.path.includes("#water="));
    for (const item of [pub, pond]) {
      await openLink(page, item.path);
      await expect(page.locator("#inspectorTitle")).toContainText(item.title);
    }
  });

  test("the index is not rewritten when nothing in it changed", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await indexed(page);
    const sent = await page.evaluate(async () => {
      window.__native.spotlight = window.__native.categories = window.__native.trees = null;
      // Somewhere else in the forest: the walks re-order for Siri, nothing else moves.
      applyLocationFix({ timestamp: Date.now(), coords: { latitude: 51.64, longitude: 0.02, accuracy: 8 } });
      const before = performance.now();
      await syncNativeIndex();
      return { spotlight: window.__native.spotlight, categories: window.__native.categories, trees: window.__native.trees, ms: performance.now() - before };
    });
    console.log(`native index rebuild: ${Math.round(sent.ms)} ms`);
    expect([sent.spotlight, sent.categories, sent.trees]).toEqual([null, null, null]);
  });

  // The nearest thing of a kind from where the reader stands, worked out from the loaded data.
  const nearestOf = (page, kind) => page.evaluate((wanted) => {
    const items = wanted === "oak" ? treeGuideSpeciesTrees("oak") : wanted === "ponds_streams" ? state.waterFeatures : wanted === "cows" ? state.cows : state.landmarks.filter((place) => matchesPlaceFilter(place, wanted));
    const { latitude, longitude } = state.userLocation;
    const best = items.map((item) => ({ item, metres: distanceMetres(latitude, longitude, item.latitude, item.longitude) })).sort((a, b) => a.metres - b.metres)[0];
    return { id: String(best.item.id ?? best.item.serialNo ?? best.item.name), metres: Math.round(best.metres) };
  }, kind);
  const selectedId = (page) => page.evaluate(() => (state.selected && state.selected.item ? String(state.selected.item.id ?? state.selected.item.serialNo ?? state.selected.item.name) : null));
  const located = async (page) => {
    await gotoAndWaitForMap(page);
    await ready(page);
    await page.waitForFunction(() => hasRealLocation() && !treesLoading() && loadStepStatus.get("environment") === "done");
  };

  test("\"nearest\" links select the truly nearest of a species or category, also beyond the walking radius", async ({ page }) => {
    await runAsIPhoneApp(page);
    await located(page);
    for (const [path, kind] of [["/nearby/search?species=oak&nearest=1", "oak"], ["/nearby/pubs/?nearest=1", "pubs"], ["/nearby/campsites/?nearest=1", "campsites"], ["/nearby/ponds-streams/?nearest=1", "ponds_streams"], ["/nearby/cows/?nearest=1", "cows"]]) {
      const expected = await nearestOf(page, kind);
      console.log(`${path}: ${expected.metres} m`);
      await openLink(page, path);
      await expect.poll(() => selectedId(page), { message: path }).toBe(expected.id);
      await expect(page, path).not.toHaveURL(/nearest=/);
      // Guided there, as after tapping it.
      await expect.poll(() => page.evaluate(() => Boolean(guideDestination())), { message: path }).toBe(true);
    }
  });

  test("\"nearest oak tree\" opens at the nearest oak on a cold launch", async ({ page }) => {
    await runAsIPhoneApp(page, { launchUrl: "eppingforestfinds://open/nearby/search?species=oak&nearest=1" });
    await gotoAndWaitForMap(page);
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    expect(await selectedId(page)).toBe((await nearestOf(page, "oak")).id);
  });

  test("\"nearest oak tree\" still selects it on a cold launch when the trees are downloaded but not yet on the map", async ({ page }) => {
    await runAsIPhoneApp(page, { launchUrl: "eppingforestfinds://open/nearby/search?species=oak&nearest=1" });
    // The named-tree stories hold the downloaded trees back. Held in the page, so the loader's own timeout cannot end the wait.
    await page.addInitScript(() => {
      const real = window.fetch.bind(window);
      const held = new Promise((resolve) => { window.__releaseNamedTrees = resolve; });
      window.fetch = (url, options) => (String(url).includes("named-trees") ? held.then(() => real(url)) : real(url, options));
    });
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof routerBooting !== "undefined" && !routerBooting && state.dataLoaded && hasRealLocation() && loadStepStatus.get("trees") === "done" && loadStepStatus.get("places") !== "loading");
    // Several looks (OPEN_POLL_MS apart) with the trees still held.
    await waitForFrames(page, 60);
    expect(await page.evaluate(() => state.trees.length)).toBe(0);
    await page.evaluate(() => window.__releaseNamedTrees());
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    expect(await selectedId(page)).toBe((await nearestOf(page, "oak")).id);
  });

  test("searching from Siri or Spotlight runs the app's own search, and \"nearest\" goes to the nearest one", async ({ page }) => {
    await runAsIPhoneApp(page);
    await located(page);
    const search = (words) => openLink(page, `/nearby/search?q=${encodeURIComponent(words)}`);
    const rows = page.locator("#mapSearchResults .nearest-item[data-search-type]");
    await search("forest road");
    await expect(page.locator("#mapSearchInput")).toHaveValue("forest road");
    await expect(rows.first()).toBeVisible();
    expect(await selectedId(page)).toBeNull();
    const oak = await nearestOf(page, "oak");
    await search("nearest oak tree");
    await expect.poll(() => selectedId(page)).toBe(oak.id);
    const pub = await nearestOf(page, "pubs");
    await search("the closest pubs");
    await expect.poll(() => selectedId(page)).toBe(pub.id);
    // Not a category or species: the first result of the app's search.
    const first = await page.evaluate(() => { const [result] = searchMapFeatures("forest road"); return result.key; });
    await search("nearest forest road");
    await expect.poll(() => page.evaluate(() => (state.selected && state.selected.item ? searchResultKey(state.selected.type, state.selected.item) : null))).toBe(first);
    await search("nearest zzzzqqq");
    await expect(page.locator("#mapSearchResults")).toContainText("No matches");
  });

  for (const [name, permission, words] of [["refused", "denied", "Location is turned off for Epping Forest Finds."], ["not yet allowed", "prompt", "Enable location"]]) {
    test(`a "nearest" link with location ${name} shows the app's own message and selects nothing`, async ({ page }) => {
      await runAsIPhoneApp(page, { permission });
      await gotoAndWaitForMap(page);
      await ready(page);
      const asks = await page.evaluate(() => window.__native.positionAsks);
      for (const path of ["/nearby/search?species=oak&nearest=1", "/nearby/pubs/?nearest=1"]) {
        await openLink(page, path);
        await expect(page.getByText(words).filter({ visible: true }).first(), path).toBeVisible();
        await waitForFrames(page, 30);
        expect(await selectedId(page), path).toBeNull();
      }
      expect(await page.evaluate(() => window.__native.positionAsks)).toBe(asks);
    });
  }

  test("Spotlight offers the nearest of every category and species, named for one of it", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const { items, categories } = await indexed(page);
    const nearest = items.filter((item) => item.kind === "nearest");
    expect(nearest.length).toBe(categories.length);
    const titled = (title) => nearest.find((item) => item.title === title);
    for (const [title, path] of [["Nearest oak tree", "/nearby/search?species=oak&nearest=1"], ["Nearest beech tree", "/nearby/search?species=beech&nearest=1"], ["Nearest pub or bar", "/nearby/pubs/?nearest=1"], ["Nearest tree", "/nearby/trees/?nearest=1"], ["Nearest walk", "/walks?nearest=1"]]) {
      expect(titled(title) && titled(title).path, title).toBe(path);
    }
    expect(titled("Nearest oak tree").keywords).toEqual(expect.arrayContaining(["oak", "oak tree"]));
    // Siri's category list answers to the same words.
    for (const word of ["oak", "oak tree"]) expect(categories.filter((entry) => entry.synonyms.includes(word)).map((entry) => entry.title)).toEqual(["Oak trees"]);
    expect(categories.filter((entry) => entry.synonyms.includes("beech tree")).map((entry) => entry.title)).toEqual(["Beech trees"]);
    // Siri allows about 1000 phrases, one for each name of each entry in each phrase (ForestAppIntents.swift): a category
    // or species is in 8 phrases, a walk in 2, a featured place in 1, and 11 phrases name nothing.
    const species = categories.filter((entry) => entry.id.includes("species="));
    expect(species.find((entry) => entry.title === "Oak trees").synonyms).toEqual(["oak tree", "oak"]);
    expect(Math.max(...species.map((entry) => entry.synonyms.length))).toBeLessThanOrEqual(2);
    const spoken = (title) => categories.find((entry) => entry.title === title).synonyms;
    // "Show pubs" and "Show pub" both work, and so for every "&" title.
    expect(spoken("Pubs & bars")).toEqual(["pub", "pubs"]);
    expect(spoken("Ponds & streams")).toEqual(["pond", "ponds"]);
    // The natural word first: "Show car park" rather than "Show parking".
    expect(spoken("Car parks")).toEqual(["car park"]);
    const others = categories.filter((entry) => !species.includes(entry));
    for (const entry of others) expect(entry.synonyms.length, entry.title).toBeLessThanOrEqual(entry.title.includes("&") ? 2 : 1);
    const walks = await page.evaluate(() => window.__native.walks);
    await page.waitForFunction(() => window.__native.places);
    const featured = await page.evaluate(() => window.__native.places.featured.length);
    const names = (list) => list.reduce((total, entry) => total + 1 + entry.synonyms.length, 0);
    expect(names(categories) * 8 + names(walks) * 2 + featured + 11).toBeLessThanOrEqual(980);
  });

  // What Siri can head to (PlaceEntity), once everything it is drawn from has loaded.
  const headingPlaces = async (page) => {
    await page.waitForFunction(() => window.__native.places, null, { timeout: 30000 });
    return page.evaluate(() => window.__native.places);
  };
  // The kind and distance of each featured place, from the loaded data.
  const described = (page, ids) => page.evaluate((wanted) => {
    const pathOf = (place) => placePagePath(place) || `/nearby#${routeParam("place", placeHashKey(place))}`;
    const all = new Map(state.landmarks.map((place) => [pathOf(place), place]));
    for (const water of state.waterFeatures) all.set(`/nearby#${routeParam("water", waterHashKey(water))}`, water);
    return wanted.map((id) => {
      const item = all.get(id);
      const kinds = ["pubs", "cafes", "underground", "national_rail", "leisure", "historic", "monuments", "bus", "events"].filter((key) => matchesPlaceFilter(item, key));
      const metres = hasRealLocation() ? distanceMetres(state.userLocation.latitude, state.userLocation.longitude, item.latitude, item.longitude) : null;
      return { id, kinds, category: item.category || item.featureType, metres };
    });
  }, ids);

  test("Siri can head to any named place or pond, and hears the 75 nearest worth visiting by name", async ({ page }) => {
    await runAsIPhoneApp(page);
    await located(page);
    const { places, featured } = await headingPlaces(page);
    const { items } = await indexed(page);
    // Every place and pond Spotlight lists, under the same id and name; no streams.
    const listed = items.filter((item) => item.kind === "place" && !item.subtitle.startsWith("Stream or river"));
    expect(places).toEqual(listed.map((item) => ({ id: item.path, title: item.title, subtitle: item.subtitle })));
    expect(featured).toHaveLength(75);
    expect(new Set(featured).size).toBe(75);
    const found = await described(page, featured);
    for (const entry of found) {
      expect(entry.kinds.some((kind) => !["bus", "events"].includes(kind)) || ["attraction", "museum", "hydrology_area"].includes(entry.category), JSON.stringify(entry)).toBe(true);
      expect(entry.kinds, entry.id).not.toContain("bus");
    }
    const metres = found.map((entry) => entry.metres);
    expect(metres).toEqual([...metres].sort((a, b) => a - b));
    // Nothing of a featured kind left out is nearer than the furthest taken.
    const nearerLeftOut = (await described(page, places.map((place) => place.id).filter((id) => !featured.includes(id))))
      .filter((entry) => entry.kinds.some((kind) => ["pubs", "cafes", "underground", "national_rail"].includes(kind)) && entry.metres < metres[74] - 1);
    expect(nearerLeftOut).toEqual([]);
  });

  test("with no location, pubs and stations are heard by name first", async ({ page }) => {
    await runAsIPhoneApp(page, { permission: "denied" });
    await gotoAndWaitForMap(page);
    await ready(page);
    const { featured } = await headingPlaces(page);
    expect(featured).toHaveLength(75);
    for (const entry of await described(page, featured)) {
      expect(entry.kinds.some((kind) => ["pubs", "underground", "national_rail"].includes(kind)), entry.id).toBe(true);
    }
  });

  test("the places Siri hears are sent again only when the set of them changes", async ({ page }) => {
    await runAsIPhoneApp(page);
    await located(page);
    const first = await headingPlaces(page);
    const move = (latitude, longitude) => page.evaluate(async ([lat, lon]) => {
      applyLocationFix({ timestamp: Date.now(), coords: { latitude: lat, longitude: lon, accuracy: 8 } });
      // The smoothed position would take a while to get there.
      state.userLocation = { ...state.userLocation, latitude: lat, longitude: lon };
      await syncNativeIndex();
      return window.__native.placeSends;
    }, [latitude, longitude]);
    const sends = await page.evaluate(() => window.__native.placeSends);
    // A few metres: the order shifts, the 75 do not.
    expect(await move(51.66501, 0.04501)).toBe(sends);
    expect(await move(51.60, 0.01)).toBe(sends + 1);
    expect((await headingPlaces(page)).featured).not.toEqual(first.featured);
    // A later launch with no fix keeps the last ones.
    const last = (await headingPlaces(page)).featured;
    const second = await page.context().newPage();
    await runAsIPhoneApp(second, { fix: false });
    await gotoAndWaitForMap(second);
    await ready(second);
    await second.waitForFunction(() => loadedTowns() && ["places", "trees", "environment"].every((step) => loadStepStatus.get(step) === "done") && state.trees.length);
    expect(await second.evaluate(async () => { await syncNativeIndex(); return [hasRealLocation(), window.__native.places]; })).toEqual([false, null]);
  });

  test("the places Siri hears follow the reader about a kilometre on, while fixes keep arriving", async ({ page }) => {
    await runAsIPhoneApp(page);
    await located(page);
    const first = await headingPlaces(page);
    // The phone's own fixes, more often than the index waits before sending.
    await page.evaluate(() => { window.__native.at = { latitude: 51.60, longitude: 0.01 }; setInterval(window.__native.sendFix, 500); });
    await expect.poll(() => page.evaluate(() => window.__native.placeSends)).toBe(2);
    expect((await headingPlaces(page)).featured).not.toEqual(first.featured);
    // Kept without the order that would say where the reader was.
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("ff-native-featured-v1")));
    expect(kept).toEqual([...kept].sort());
  });

  test("coming back to the app sends Siri the places it did not take before", async ({ page }) => {
    await runAsIPhoneApp(page);
    await page.addInitScript(() => { window.__native.refusePlaces = true; });
    await located(page);
    // The trees go last, so the refused send is over.
    await page.waitForFunction(() => window.__native.trees, null, { timeout: 30000 });
    await page.evaluate(() => { window.__native.refusePlaces = false; document.dispatchEvent(new Event("visibilitychange")); });
    expect((await headingPlaces(page)).featured.length).toBeGreaterThan(0);
  });

  test("more walks leave fewer places heard by name, so Siri's phrases stay within its limit", async ({ page, browser }) => {
    // A category or species name is in 8 phrases, a walk's in 2, a featured place in 1, and 11 phrases name nothing.
    const heard = async (target) => {
      await runAsIPhoneApp(target);
      await located(target);
      const { featured } = await headingPlaces(target);
      const { categories } = await indexed(target);
      const walks = await target.evaluate(() => window.__native.walks);
      const names = (list) => list.reduce((total, entry) => total + 1 + entry.synonyms.length, 0);
      return { featured: featured.length, walkNames: names(walks), phrases: names(categories) * 8 + names(walks) * 2 + featured.length + 11 };
    };
    const now = await heard(page);
    const context = await browser.newContext();
    const more = await context.newPage();
    await more.route("**/data/walks.json", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      const extra = Array.from({ length: 40 }, (_, i) => ({ ...data.walks[0], id: `extra-${i}`, title: `Extra ${i}` }));
      await route.fulfill({ response, json: { ...data, walks: [...data.walks, ...extra] } });
    });
    const grown = await heard(more);
    await context.close();
    expect(grown.walkNames).toBe(now.walkNames + 40);
    expect(now.featured).toBe(75);
    expect(now.phrases).toBeLessThanOrEqual(980);
    // Full to the limit and no further: the places give way.
    expect(grown.featured).toBeLessThan(now.featured);
    expect(grown.phrases).toBe(980);
  });

  test("\"take me to\" a place or pond selects it and guides the reader there, on a cold launch too", async ({ page }) => {
    await runAsIPhoneApp(page);
    await located(page);
    const { places, featured } = await headingPlaces(page);
    const named = (test) => places.find((place) => test(place.id));
    const sample = [
      named((id) => id.startsWith("/find/")),
      named((id) => id.startsWith("/plaques/")),
      named((id) => id.startsWith("/nearby#place=")),
      named((id) => id.startsWith("/nearby#water=")),
      places.find((place) => place.id === featured[0]),
    ];
    const guided = (target) => target.evaluate(() => {
      const destination = guideDestination();
      return destination && { name: destination.name, routed: Boolean(selectedRoutePoints(selectedCompassTarget())) };
    });
    for (const place of sample) {
      expect(place).toBeTruthy();
      await openLink(page, "/nearby/search");
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      await openLink(page, place.id);
      await expect(page.locator("#inspectorTitle"), place.id).toContainText(place.title.replace(/^blue plaque:\s*/i, ""));
      await expect.poll(() => guided(page), { message: place.id }).toMatchObject({ routed: true });
    }
    const second = await page.context().newPage();
    await runAsIPhoneApp(second, { launchUrl: `eppingforestfinds://open${sample[0].id}` });
    await gotoAndWaitForMap(second);
    await expect.poll(() => guided(second)).toMatchObject({ routed: true });
  });

  test("\"take me to\" a place that has since gone opens the app without selecting anything", async ({ page }) => {
    await runAsIPhoneApp(page);
    await located(page);
    await openLink(page, "/nearby#place=id%3Ano-such-place");
    await waitForFrames(page, 30);
    expect(await selectedId(page)).toBeNull();
    await expect(page.locator("#inspectorBody")).toBeVisible();
  });

  test("\"nearest walk\" opens the walk that starts nearest", async ({ page }) => {
    await runAsIPhoneApp(page);
    await located(page);
    const id = await page.evaluate(() => {
      const { latitude, longitude } = state.userLocation;
      const away = (walk) => distanceMetres(latitude, longitude, walk.start.lat, walk.start.lon);
      return [...loadedWalks()].sort((a, b) => away(a) - away(b))[0].id;
    });
    await openLink(page, "/walks?nearest=1");
    await expect(page).toHaveURL(new RegExp(`/walks/${id}$`));
  });

  test("walks leave Spotlight and Siri when walks are off", async ({ page }) => {
    await runAsIPhoneApp(page, { walks: false });
    await gotoAndWaitForMap(page);
    await expect.poll(() => page.evaluate(() => window.__native.spotlight && window.__native.spotlight.length), { timeout: 30000 }).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__native.spotlight.filter((item) => item.kind === "walk").length)).toBe(0);
    expect(await page.evaluate(() => window.__native.walks)).toEqual([]);
    const { items, categories } = await indexed(page);
    expect(items.filter((item) => item.path.startsWith("/walks"))).toEqual([]);
    expect(categories.filter((entry) => entry.id.startsWith("/walks"))).toEqual([]);
  });

  test("the Walks category leaves Spotlight and Siri when walks are taken away", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const { categories } = await indexed(page);
    expect(categories.map((entry) => entry.id)).toContain("/walks");
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: false }) }));
    await page.evaluate(() => communityRefreshFeatures());
    await expect.poll(() => page.evaluate(() => window.__native.categories.some((entry) => entry.id === "/walks") || window.__native.spotlight.some((item) => item.path.startsWith("/walks"))), { timeout: 20000 }).toBe(false);
  });

  test("walks leave Spotlight and Siri when taken away, without waiting for the trees to load", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await indexed(page);
    await page.route("**/data/trees/**", () => {});
    await page.reload();
    await ready(page);
    expect(await page.evaluate(() => window.__native.walksRemoved)).toBe(0);
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: false }) }));
    await page.evaluate(() => communityRefreshFeatures());
    await expect.poll(() => page.evaluate(() => window.__native.walksRemoved)).toBe(1);
    expect(await page.evaluate(() => [window.__native.categories, state.trees.length])).toEqual([null, 0]);
  });

  test("categories and Spotlight wait for the places to load, walks do not", async ({ page }) => {
    await runAsIPhoneApp(page);
    // Both ways the places can arrive (the boot file and the source files) stall, so the places stay loading.
    await page.route("**/data/boot-places.json", () => {});
    await page.route("**/data/local-landmarks-*.geojson", () => {});
    await page.goto("/nearby");
    await expect.poll(() => page.evaluate(() => window.__native.walks), { timeout: 30000 }).not.toBeNull();
    await waitForFrames(page, 30);
    expect(await page.evaluate(() => [window.__native.categories, window.__native.spotlight])).toEqual([null, null]);
  });

  test("a link to anywhere but the app's own screens goes to Nearby", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const origin = new URL(page.url()).origin;
    for (const path of ["//evil.example/x", "/admin.html", "/walks/../api/auth/logout"]) {
      await openLink(page, "/nearby/search");
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      await openLink(page, path);
      await expect(page).toHaveURL(`${origin}/nearby`);
    }
  });

  test("a link cannot pre-fill the Feedback form", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await openLink(page, "/feedback#report=Send%20me%20money");
    await expect(page.locator("#reportDetails")).toBeVisible();
    await expect(page.locator("#reportDetails")).toHaveValue("");
    await openLink(page, "/nearby#report=Send%20me%20money");
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#reportDetails")).toBeHidden();
  });

  test.describe("the Siri and Action button settings", () => {
    test("suggest the walk phrase only while walks are on", async ({ page }) => {
      await runAsIPhoneApp(page, { walks: false });
      await gotoAndWaitForMap(page, "/settings");
      const section = page.locator("#settingsSiri");
      await expect(section).toBeVisible();
      await expect(section).toContainText("Say “Take me to the nearest pub in Epping Forest Finds”.");
      await expect(section).not.toContainText("walk");
      // The beta answer changes with Settings open.
      for (const community of [true, false]) {
        await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community }) }));
        await page.evaluate(() => communityRefreshFeatures());
        if (community) await expect(section).toContainText("Say “Take me to the nearest pub in Epping Forest Finds”, or “Start the Golden Hill walk in Epping Forest Finds”.");
        else await expect(section).not.toContainText("Golden Hill");
      }
    });

    test("sit above Appearance and open Shortcuts", async ({ page }) => {
      await runAsIPhoneApp(page);
      await gotoAndWaitForMap(page, "/settings");
      const section = page.locator("#settingsSiri");
      await expect(section.getByRole("heading", { name: "Siri and Action button" })).toBeVisible();
      expect(await page.evaluate(() => document.querySelector("#settingsSiri").nextElementSibling.classList.contains("settings-appearance"))).toBe(true);
      await section.getByRole("button", { name: "Open in Shortcuts" }).click();
      expect(await page.evaluate(() => window.__native.shortcutsOpened)).toBe(1);
    });

    test("are not shown without the iPhone plugin", async ({ page }) => {
      await runAsIPhoneApp(page, { siri: false });
      await gotoAndWaitForMap(page, "/settings");
      await expect(page.locator(".settings-appearance")).toBeVisible();
      await expect(page.locator("#settingsSiri")).toHaveCount(0);
    });

    test("snapshot: settings Siri and Action button", async ({ page }) => {
      await runAsIPhoneApp(page);
      await gotoAndWaitForMap(page, "/settings");
      const section = page.locator("#settingsSiri");
      await expect(section).toBeVisible();
      await section.scrollIntoViewIfNeeded();
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(section).toHaveScreenshot("settings-siri.png");
    });

    test("snapshot: settings Siri and Action button with walks off", async ({ page }) => {
      await runAsIPhoneApp(page, { walks: false });
      await gotoAndWaitForMap(page, "/settings");
      const section = page.locator("#settingsSiri");
      await expect(section).toContainText("Say “Take me to the nearest pub in Epping Forest Finds”.");
      await expect(section).not.toContainText("walk");
      await section.scrollIntoViewIfNeeded();
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(section).toHaveScreenshot("settings-siri-walks-off.png");
    });
  });
});
