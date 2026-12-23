/**
 * Town trees on a slow or failing connection: #towntree links and the background download.
 * spec/spec-data-fetching.md "Town trees".
 */

const { test, expect } = require("@playwright/test");
const { useSourcePlaces, skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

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
  await expect(note).toContainText("couldn't be loaded");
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
  await expect(page.locator(".town-trees-note")).toContainText("couldn't be loaded");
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
  await page.waitForTimeout(1500);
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
  // Past the 3 s delay, with the reader outside every town.
  await page.waitForTimeout(4000);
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
  // The download would have been due 3 s after load.
  await page.waitForTimeout(6000);
  expect(asked).not.toContain(FAR);
});
