// @ts-check
// Clusters hold at most 60 places, so the real forest's dense patch is several neighbouring clusters, never one
// "99+" blob; and a tap on any cluster visibly makes progress toward separating it: the map zooms in until it
// splits (up to the zoom ceiling), never reopening the same single badge.
const { test, expect } = require("@playwright/test");
const { setup, tapCanvasPoint, waitForUiToSettle } = require("./helpers");

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

const LAYOUT = () => {
  const markers = buildActiveMapMarkers(worldToScreen, false);
  const groups = markers.filter((m) => m.items.length > 1).sort((a, b) => b.items.length - a.items.length);
  return {
    markers: markers.length,
    clusters: groups.length,
    sizes: groups.map((g) => g.items.length),
    largest: groups.length ? groups[0].items.length : 0,
    scale: state.viewport.scale,
    expanded: state.clusterExpanded ? state.clusterExpanded.items.length : 0,
  };
};

// The largest group's face, found the way a finger would: a spot on the visible map that opens exactly that group.
const FIND_LARGEST = () => {
  stopViewportAnimation();
  const dpr = pixelRatio();
  const markers = buildMapMarkers(activeIconLookup(), worldToScreen).filter((m) => m.items.length > 1)
    .sort((a, b) => b.items.length - a.items.length);
  const rect = bestVisibleCanvasRect();
  for (const marker of markers) {
    const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
    for (let y = box.top + box.height / 2; y < box.top + box.height; y += 2 * dpr) {
      for (let x = box.left + 4 * dpr; x < box.left + box.width - 4 * dpr; x += 2 * dpr) {
        if (x < rect.x || x > rect.x + rect.width || y < rect.y || y > rect.y + rect.height) continue;
        const hit = findClusterHit({ x, y });
        if (hit && hit.items.length === marker.items.length && hit.items[0] === marker.items[0]
          && findHit({ x, y }, screenToWorld(x, y)).type === "none") return { point: { x, y }, count: marker.items.length };
      }
    }
  }
  return null;
};

test.describe("Tapping a huge cluster", () => {
  test("each tap on the largest group at the default view splits it further, down to lone pins, and Back steps out", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    const first = await page.evaluate(LAYOUT);
    // A dense patch is several neighbouring clusters: none holds more than the cap (60), bar the odd lone pin a
    // neighbour's face absorbed, so no "99+" blob covers the forest.
    console.log("SIZES", first.clusters, "clusters, largest", first.largest, "p95", first.sizes.slice().sort((a, b) => a - b)[Math.floor(first.sizes.length * 0.95)]);
    expect(first.largest, "no cluster at the default view is a 99+ blob").toBeLessThanOrEqual(70);
    expect(first.clusters, "the real forest's dense patch is several clusters").toBeGreaterThan(5);
    let previous = first;
    const trail = [first.largest];
    for (let round = 0; round < 12 && previous.largest > 1; round += 1) {
      const target = await page.evaluate(FIND_LARGEST);
      if (!target) break;
      await tapCanvasPoint(page, target.point);
      await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length), { timeout: 8000 }).toBe(target.count);
      await waitForUiToSettle(page);
      await page.waitForFunction(() => !mapPinFadeInProgress());
      const after = await page.evaluate(LAYOUT);
      expect(after.markers, `tap ${round + 1} on a group of ${target.count} leaves more than one marker (${trail.join(" > ")}, scale ${previous.scale} -> ${after.scale})`).toBeGreaterThan(1);
      expect(after.largest, `tap ${round + 1} leaves the group smaller than the one tapped`).toBeLessThan(target.count);
      expect(after.scale, "the map zoomed in").toBeGreaterThan(previous.scale);
      previous = after;
      trail.push(after.largest);
    }
    expect(trail.length, "it took more than one tap to reach small groups, and every one made progress").toBeGreaterThan(1);
    expect(previous.largest, `the taps keep going until lone pins remain (${trail.join(" > ")})`).toBe(0);
    // Back steps out of the last cluster opened, to the cluster that was open before it, restored with its own members
    // (a cluster holds at most 60 places, under CLUSTER_HISTORY_MAX_MEMBERS, 200).
    const expandedSizes = trail.slice(0, -1);
    expect(expandedSizes.length, "fixture: at least two groups were opened in a row").toBeGreaterThan(1);
    const before = expandedSizes[expandedSizes.length - 2];
    await page.goBack();
    await waitForUiToSettle(page);
    const back = await page.evaluate(LAYOUT);
    expect(Math.max(...expandedSizes), "every cluster tapped is within the 60-place cap (bar absorbed lone pins), so the history entry (200) always holds it").toBeLessThanOrEqual(70);
    expect(back.expanded, `Back restores the previous cluster (${before} places), exactly its members`).toBe(before);
    expect(back.scale, "and the map is back out from the lone-pin zoom").toBeLessThan(previous.scale);
  });
});
