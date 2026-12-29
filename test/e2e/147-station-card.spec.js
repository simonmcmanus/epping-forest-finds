// @ts-check
// The card on a station's page (js/station-card.js): the next stop, live trains and buses, and the way to them on the map.
const { test, expect } = require("@playwright/test");
const { useSourcePlaces, setup } = require("./helpers");

test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

const LEYTONSTONE = "/nearby#place=id:node/5183791821";
const BOARD = {
  departures: [
    { mode: "tube", line: "Central", lineId: "central", direction: "Epping", minutesAway: 3, due: false },
    { mode: "bus", line: "145", lineId: "145", direction: "Dagenham", minutesAway: 5, due: false },
  ],
};

async function openStation(page) {
  const board = { answer: BOARD, asked: [] };
  await page.clock.install({ time: new Date("2026-06-13T11:00:00Z") });
  await page.route("**/.netlify/functions/transport-departures?**", (route) => {
    board.asked.push(route.request().url());
    return route.fulfill(board.answer ? { json: board.answer } : { status: 502, json: { error: "lookup failed" } });
  });
  await setup(page, LEYTONSTONE);
  return board;
}

test("a station page shows the next stop and live trains and buses, counted down and refreshed", async ({ page }) => {
  const board = await openStation(page);
  const card = page.locator("#inspectorBody .station-card");
  await expect(card.locator(".station-next")).toContainText("Next stop: Snaresbrook");
  await expect(card.getByRole("list", { name: /Central line/ }).getByRole("listitem")).toHaveText(["Leytonstone", "Snaresbrook", "South Woodford", "Woodford"]);
  await expect(card.getByRole("heading", { name: "Real buses and trains" })).toBeVisible();
  await expect(card.locator(".departure-direction")).toHaveText(["Epping", "Dagenham"]);
  await expect(card.locator(".station-board-live")).toHaveText("Live");
  expect(new URL(board.asked[0]).searchParams.get("station")).toBe("leytonstone");

  board.answer = { departures: [{ mode: "tube", line: "Central", lineId: "central", direction: "West Ruislip", minutesAway: 2 }] };
  await page.clock.fastForward(65000);
  await expect(card.locator(".departure-direction")).toHaveText(["West Ruislip"]);
  await expect(card.locator(".station-next")).toContainText("Next stop: Leyton");

  board.answer = null;
  await page.clock.fastForward(65000);
  await page.clock.fastForward(900000);
  await expect(card.locator(".departures-error")).toHaveText("Live times are not available right now.");
  await expect(card.locator(".station-board-live")).toHaveCount(0);
  await expect(card.getByRole("link", { name: "See transport on the map" })).toBeVisible();
});

test("See transport on the map opens the station's town with transport showing, without a reload", async ({ page }) => {
  await openStation(page);
  await page.evaluate(() => { window.__stayed = true; });
  await page.getByRole("link", { name: "See transport on the map" }).click();
  await expect(page).toHaveURL(/\/places\/leytonstone\/nearby\/\?show=/);
  await expect.poll(() => page.evaluate(() => state.overviewFilters.join())).toBe("bus,underground,national_rail,parking");
  expect(await page.evaluate(() => window.__stayed)).toBe(true);
});

test("a station page keeps one visit stamp, beside the heading", async ({ page }) => {
  await openStation(page);
  await expect(page.locator("#inspectorBody .station-card")).toBeVisible();
  await expect(page.locator('#inspectorBody [data-live-field="visit-log"]')).toHaveCount(1);
  await page.evaluate(() => {
    const { item } = state.selected;
    localStorage.setItem("ff-visit-log-v1", JSON.stringify({ [placeHashKey(item)]: { count: 2, firstAt: Date.UTC(2026, 0, 1), lastAt: Date.UTC(2026, 0, 2) } }));
    refreshVisitLogLine();
  });
  await expect(page.locator("#inspectorBody .station-card-title .visit-stamp")).toContainText("2");
  await expect(page.locator("#inspectorBody .visit-stamp")).toHaveCount(1);
});
