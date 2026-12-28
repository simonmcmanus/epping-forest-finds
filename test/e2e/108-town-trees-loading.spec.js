/**
 * Town trees on a slow or failing connection: #towntree links and the background download.
 * spec/spec-data-fetching.md "Town trees".
 */

const { test, expect } = require("@playwright/test");
const { useSourcePlaces, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, settleCamera, expectAbove, waitForNearbyListStable } = require("./helpers");

const HERE = { latitude: 51.632, longitude: 0.0095, accuracy: 10 };
const AWAY = { latitude: 51.5074, longitude: -0.1278, accuracy: 10 };
test.use({ geolocation: HERE, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

// Cell lat5163_lon0 holds the linked tree. FAR is a second Chingford cell well outside the walking ring round HERE,
// so only the background download asks for it.
const FAR = "chunk-lat5161_lonm2.json";
const INDEX = {
  version: 1,
  sources: [],
  towns: { chingford: { ordinary: 1, protected: 0 } },
  chunks: [
    { key: "lat5163_lon0", count: 1, file: "chunk-lat5163_lon0.json" },
    { key: "lat5161_lon-2", count: 0, file: FAR },
  ],
};
const TREE = { id: "gla:1", kind: "ordinary", lat: 51.63205, lon: 0.00952, towns: ["chingford"], species: { latin: "Acer campestre", common: "Field Maple" }, attributes: {} };
const LINK = "/nearby#towntree=lat5163_lon0~gla:1";

/** Serves the fixture; `chunk` decides what happens to the linked tree's cell. Returns the files asked for. */
async function serveTownTrees(page, chunk = (route) => route.fulfill({ json: { trees: [TREE] } })) {
  const asked = [];
  await page.route(/\/data\/town-trees\//, (route) => {
    const file = route.request().url().split("/data/town-trees/")[1];
    asked.push(file);
    if (file === "index.json") return route.fulfill({ json: INDEX });
    if (file === FAR) return route.fulfill({ json: { trees: [] } });
    return chunk(route);
  });
  return asked;
}

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, urlPath, { suppressAdventure: true });
}

const title = (page) => page.locator("#inspectorTitle");
// The app's own shell for the town's address: a generated page has the whole count in it already, and rightly keeps it while the index loads.
const serveAppShell = (page) => page.route("**/places/chingford/", async (route) => route.fulfill({ response: await route.fetch({ url: new URL("/app.html", route.request().url()).href }) }));

test("a town tree link on a hanging connection still shows the map, and opens the tree when it arrives", async ({ page }) => {
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  await serveTownTrees(page, async (route) => { await released; await route.fulfill({ json: { trees: [TREE] } }); });
  try {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto(LINK);
    // Well inside the 20 s the cell request is allowed.
    await expect(page.locator(".map-stage.map-revealed, #mapStage.map-revealed").first()).toBeVisible({ timeout: 12000 });
    await page.waitForFunction(() => routerBooting === false, null, { timeout: 12000 });
    await expect(page).toHaveURL(/#towntree=/);
  } finally {
    release();
  }
  await expect(title(page)).toHaveText("Field Maple");
  await expect(page).toHaveURL(/#towntree=/);
});

test("a town tree link whose file fails keeps its address, and Retry opens the tree", async ({ page }) => {
  // Outside the towns, so nothing but the link asks for the tree's cell.
  await page.context().setGeolocation(AWAY);
  let failing = true;
  await serveTownTrees(page, (route) => (failing ? route.abort() : route.fulfill({ json: { trees: [TREE] } })));
  await open(page, LINK);
  const note = page.locator(".town-trees-note");
  await expect(note).toContainText("Couldn't load the tree from your link.");
  await expect(note).toBeInViewport();
  // Out here Nearby is the too-far state rather than a list; the note still leads it.
  const body = page.locator("#inspectorBody .nearby-too-far");
  await expect(body).toBeAttached();
  await expectAbove(note, body, "said before the screen's content, not after it");
  await expect(page).toHaveURL(/#towntree=/);
  failing = false;
  await note.getByRole("button", { name: "Retry" }).click();
  await expect(title(page)).toHaveText("Field Maple");
  await expect(page).toHaveURL(/#towntree=/);
});

test("a town tree link whose file fails opens the tree when the connection comes back", async ({ page }) => {
  await page.context().setGeolocation(AWAY);
  let failing = true;
  await serveTownTrees(page, (route) => (failing ? route.abort() : route.fulfill({ json: { trees: [TREE] } })));
  await open(page, LINK);
  await expect(page.locator(".town-trees-note")).toContainText("Couldn't load the tree from your link.");
  failing = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(title(page)).toHaveText("Field Maple");
});

test("a reader who taps Explore while a linked tree is still loading is not pulled to it later", async ({ page }) => {
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  await serveTownTrees(page, async (route) => { await released; await route.fulfill({ json: { trees: [TREE] } }); });
  try {
    await open(page, LINK);
    await page.locator("#nearbyToggle").click();
    await expect(page).not.toHaveURL(/towntree/);
  } finally {
    release();
  }
  await page.waitForFunction(() => state.townTrees.length === 1);
  // Past the late-data refresh that would have applied the link.
  await page.waitForFunction(() => !overviewRefreshPending());
  await expect(title(page)).not.toHaveText("Field Maple");
});

test("a town tree link to a tree its file no longer holds is cleared", async ({ page }) => {
  await serveTownTrees(page, (route) => route.fulfill({ json: { trees: [] } }));
  await open(page, LINK);
  await expect(page).not.toHaveURL(/towntree/);
});

test("inside Chingford the town's other tree files are downloaded in the background", async ({ page }) => {
  const asked = await serveTownTrees(page);
  await open(page, "/nearby");
  await expect.poll(() => asked, { timeout: 15000 }).toContain(FAR);
});

test("a location fix that arrives after the background download was due still starts it", async ({ page }) => {
  await page.context().setGeolocation(AWAY);
  const asked = await serveTownTrees(page);
  await open(page, "/nearby");
  // Past the download's delay, with the reader outside every town.
  await page.waitForFunction(() => townTreePrefetch.due);
  expect(asked).not.toContain(FAR);
  await page.context().setGeolocation(HERE);
  await expect.poll(() => asked, { timeout: 15000 }).toContain(FAR);
});

test("data saver keeps the background download off inside Chingford", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "connection", { configurable: true, get: () => ({ saveData: true, effectiveType: "4g" }) });
  });
  const asked = await serveTownTrees(page);
  await open(page, "/nearby");
  await expect.poll(() => asked).toContain("chunk-lat5163_lon0.json");
  // Past the download's delay, when it would have started.
  await page.waitForFunction(() => townTreePrefetch.due);
  expect(await page.evaluate(() => townTreePrefetch.started)).toBe(false);
  expect(asked).not.toContain(FAR);
});

const note = (page) => page.locator(".town-trees-note");
const status = (page) => page.locator("#inspectorStatus");

/** A request the test lets go when it likes. */
function held() {
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  return { released, release };
}

async function snapshot(page, name) {
  await waitForUiToSettle(page);
  await settleCamera(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

test("Nearby with no filters says the town trees are loading, then that they failed, with a Retry that keeps focus", async ({ page }) => {
  const gate = held();
  let failing = true;
  await serveTownTrees(page, async (route) => {
    await gate.released;
    return failing ? route.abort() : route.fulfill({ json: { trees: [TREE] } });
  });
  await open(page, "/nearby");
  await expect(note(page)).toHaveText("Loading public and protected trees…");
  await expect(status(page)).toHaveText("Loading public and protected trees…");
  gate.release();
  await expect(note(page)).toContainText("Some public and protected trees couldn't be loaded.");
  await expect(status(page)).toHaveText("Some public and protected trees couldn't be loaded.");
  // Coming back to the list says it again, and so does a Retry that fails at once.
  await page.locator("#settingsToggle").click();
  await expect(note(page)).toHaveCount(0);
  await expect(status(page)).not.toContainText("couldn't be loaded");
  await page.locator("#nearbyToggle").click();
  await expect(status(page)).toHaveText("Some public and protected trees couldn't be loaded.");
  await page.evaluate(() => { document.getElementById("inspectorStatus").textContent = ""; });
  await note(page).getByRole("button", { name: "Retry" }).click();
  await expect(status(page)).toHaveText("Some public and protected trees couldn't be loaded.");
  failing = false;
  await note(page).getByRole("button", { name: "Retry" }).focus();
  await page.keyboard.press("Enter");
  await expect(note(page)).toHaveCount(0);
  await expect(page.locator("#inspectorTitle")).toBeFocused();
});

test("with the Trees filter off, Nearby still says the tree from a link is loading", async ({ page }) => {
  await page.context().setGeolocation(AWAY);
  const gate = held();
  await serveTownTrees(page, async (route) => { await gate.released; await route.fulfill({ json: { trees: [TREE] } }); });
  try {
    await open(page, "/nearby/pubs#towntree=lat5163_lon0~gla:1");
    await expect(note(page)).toHaveText("Loading the tree from your link…");
    await expect(status(page)).toHaveText("Loading the tree from your link…");
    // Something else is said meanwhile; a redraw of the same note does not read it out again.
    await page.evaluate(async () => {
      document.getElementById("inspectorStatus").textContent = "3 results";
      invalidateOverviewListKey();
      selectOverview();
      if (_loadingStatusTimers.size) throw new Error("the note is waiting to be said again");
    });
    await expect(note(page)).toHaveText("Loading the tree from your link…");
    expect(await status(page).textContent()).not.toContain("Loading the tree");
  } finally {
    gate.release();
  }
  await expect(title(page)).toHaveText("Field Maple");
});

test("snapshot: a tree link still loading, with the Trees filter off", async ({ page }) => {
  await page.context().setGeolocation(AWAY);
  const gate = held();
  await serveTownTrees(page, async (route) => { await gate.released; await route.abort(); });
  try {
    await open(page, "/nearby/pubs#towntree=lat5163_lon0~gla:1");
    await expect(note(page)).toHaveText("Loading the tree from your link…");
    await snapshot(page, "town-tree-link-loading.png");
  } finally {
    gate.release();
  }
});

test("snapshot: town About while the public and protected tree counts load", async ({ page }) => {
  const gate = held();
  await page.route(/\/data\/town-trees\//, async (route) => { await gate.released; await route.abort(); });
  await serveAppShell(page);
  try {
    await open(page, "/places/chingford/");
    await expect(note(page)).toHaveText("Loading public and protected tree counts…");
    // A late data refresh redraws the note, so the scroll waits for the page to stop rebuilding.
    await waitForNearbyListStable(page);
    await note(page).scrollIntoViewIfNeeded();
    await snapshot(page, "town-trees-about-loading.png");
  } finally {
    gate.release();
  }
});

test("snapshot: a tree link that could not be loaded, with the Trees filter off", async ({ page }) => {
  await page.context().setGeolocation(AWAY);
  await serveTownTrees(page, (route) => route.abort());
  await open(page, "/nearby/pubs#towntree=lat5163_lon0~gla:1");
  await expect(note(page)).toContainText("Couldn't load the tree from your link.");
  await waitForNearbyListStable(page);
  await note(page).scrollIntoViewIfNeeded();
  await snapshot(page, "town-tree-link-failed.png");
});

test("a town's About tab never calls the veteran count its notable trees total while the other counts are missing", async ({ page }) => {
  const gate = held();
  let failing = true;
  await page.route(/\/data\/town-trees\//, async (route) => {
    if (!route.request().url().endsWith("index.json")) return route.fulfill({ json: { trees: [] } });
    await gate.released;
    return failing ? route.abort() : route.fulfill({ json: INDEX });
  });
  await serveAppShell(page);
  await open(page, "/places/chingford/");
  const tile = page.locator('.town-stat[data-town-chip="trees"]');
  await expect(tile).toContainText("veteran trees");
  await expect(tile).not.toContainText("notable");
  await expect(note(page)).toHaveText("Loading public and protected tree counts…");
  gate.release();
  await expect(note(page)).toContainText("Public and protected tree counts aren't available.");
  await expect(tile).toContainText("veteran trees");
  failing = false;
  await note(page).getByRole("button", { name: "Retry" }).click();
  await expect(tile).toContainText("notable trees");
  await expect(note(page)).toHaveCount(0);
});
