// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, tapCanvasPoint, FIXTURE_TREE, skipOnboarding, mockCowApi, denyGeolocationUnlessGranted, waitForViewportToSettle, waitForFrames, waitForUiToSettle, sampleEvery } = require("./helpers");

// Lands on a linked Nearby URL and waits until the app has booted AND applied the link's own
// browse anchor, rather than trusting setup()'s overlay check: on a direct #near= load the
// overlay can read as hidden before app.js has defined `state`, so setup()'s first evaluate hit
// "state is not defined" on CI's 2-vCPU runners. Use /nearby, not a /nearby/<slug>/ page: those
// are gitignored build output that only 30-find-pages generates, so a cold load 404s here.
async function gotoLinkedNearby(page, path) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
  await page.goto(path);
  await page.waitForFunction(() => typeof state !== "undefined" && state.nearbyAnchor != null, null, { timeout: 30_000 });
}

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

test.describe("Map interaction", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test.describe("Selecting a group", () => {
    test("tapping a group of pins browses the Nearby view to that group", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      // Find a real multi-item tree cluster at the current camera and tap its pin. Which pins
      // cluster together depends on the live dataset and the settled camera, so the target is
      // read from the same clustering the renderer draws from rather than guessed at in pixels.
      // The expected anchor/radius are computed here the same way focusNearbyOnClusterGroup
      // (js/nav.js) does, so the assertions below check that function's actual contract --
      // covering the group's own footprint -- rather than exact list membership, which the
      // Nearby list's existing nearest-N cap (state.nearestItemsCount) can still trim in a
      // register this dense, same as it does for any other browsed spot.
      const target = await page.evaluate(() => {
        stopViewportAnimation();
        const lookup = buildNearbyIconLookup();
        const clusters = buildMapMarkers(lookup, worldToScreen);
        const cluster = clusters.find((c) => c.items.length > 1);
        if (!cluster) return null;
        const iconSize = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const item of cluster.items) {
          minX = Math.min(minX, item.point.x);
          maxX = Math.max(maxX, item.point.x);
          minY = Math.min(minY, item.point.y);
          maxY = Math.max(maxY, item.point.y);
        }
        const center = unprojectPoint({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
        let maxMetres = 0;
        for (const item of cluster.items) {
          maxMetres = Math.max(maxMetres, distanceMetres(center.latitude, center.longitude, item.latitude, item.longitude));
        }
        return {
          point: { x: cluster.screenPt.x, y: cluster.screenPt.y - iconSize * 0.64 },
          center,
          maxMetres,
        };
      });
      expect(target, "a multi-item group marker is on screen at this camera").not.toBeNull();

      await tapCanvasPoint(page, target.point);

      // The state change (anchor, radius, list) lands synchronously on tap, but the camera eases
      // to its new framing afterwards (focusNearbyOnClusterGroup, js/nav.js) -- wait for the
      // state rather than asserting before the draw that reflects it has had a chance to run.
      await page.waitForFunction(() => Boolean(state.nearbyAnchor));

      // Tapping a group behaves like tapping open ground on that spot: the Nearby browse anchor
      // moves to the group's centre and the radius grows to cover it, so the Nearby list -- the
      // same screen, no separate cluster-detail screen -- now reads as "what's around here".
      const after = await page.evaluate((center) => ({
        hasAnchor: Boolean(state.nearbyAnchor),
        anchorDistanceFromGroupCentre: state.nearbyAnchor
          ? distanceMetres(state.nearbyAnchor.latitude, state.nearbyAnchor.longitude, center.latitude, center.longitude)
          : null,
        radiusMetres: walkingDistanceToMetres(state.walkingDistanceMinutes),
        hasListedItems: document.querySelectorAll("#inspectorBody .nearest-item").length > 0,
      }), target.center);

      expect(after.hasAnchor, "tapping a group sets a browse anchor, same as tapping open ground").toBe(true);
      expect(after.anchorDistanceFromGroupCentre, "the anchor sits at the group's own centre").toBeLessThan(1);
      expect(after.radiusMetres, "the walking radius grows to cover the group's farthest member").toBeGreaterThanOrEqual(target.maxMetres);
      expect(after.hasListedItems, "the Nearby list is populated around the new anchor").toBe(true);
      await expect(page.locator("#inspectorTitle")).toContainText("Nearby");
    });

    test("the browser back button undoes a cluster tap and returns to the previous anchor", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      const anchorBefore = await page.evaluate(() => state.nearbyAnchor);

      const target = await page.evaluate(() => {
        stopViewportAnimation();
        const lookup = buildNearbyIconLookup();
        const clusters = buildMapMarkers(lookup, worldToScreen);
        const cluster = clusters.find((c) => c.items.length > 1);
        if (!cluster) return null;
        const iconSize = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
        return { point: { x: cluster.screenPt.x, y: cluster.screenPt.y - iconSize * 0.64 } };
      });
      expect(target, "a multi-item group marker is on screen at this camera").not.toBeNull();

      await tapCanvasPoint(page, target.point);
      await page.waitForFunction(() => Boolean(state.nearbyAnchor));
      const anchorAfterTap = await page.evaluate(() => state.nearbyAnchor);

      // The browser back button retraces the cluster tap the same way it retraces a selection
      // (see pushNearbyAnchorHistory/restoreNearbyAnchorFromHistory, js/router.js and js/nav.js).
      // The restored anchor is re-derived from a lat/lon snapshot (history.state has no room for
      // live object references), so it is compared by value rather than by exact float equality.
      await page.goBack();
      await expect.poll(() => page.evaluate(() => state.nearbyAnchor)).toEqual(anchorBefore);

      // And forward replays it, landing back on the cluster's own anchor.
      await page.goForward();
      await expect.poll(() => page.evaluate(() => {
        const a = state.nearbyAnchor;
        return a ? { latitude: a.latitude, longitude: a.longitude } : null;
      })).toEqual(anchorAfterTap ? { latitude: anchorAfterTap.latitude, longitude: anchorAfterTap.longitude } : null);
    });

    test("while a tree is selected the map shows only that destination: no group markers are drawn or tappable", async ({ page }) => {
      await setup(page);
      await page.waitForFunction(() => state.trees.length > 0);

      // A multi-item cluster exists on the Nearby map before anything is selected.
      const clustersBefore = await page.evaluate(() => {
        stopViewportAnimation();
        return buildMapMarkers(buildNearbyIconLookup(), worldToScreen).filter((c) => c.items.length > 1).length;
      });
      expect(clustersBefore, "the Nearby map has multi-item group markers").toBeGreaterThan(0);

      await page.evaluate(() => {
        const [first] = [...buildNearbyIconLookup().tree];
        state.selected = { type: "tree", item: first };
        requestDraw();
        stopViewportAnimation();
      });
      await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("tree");

      const during = await page.evaluate(() => {
        const iconSize = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
        const lookup = activeIconLookup();
        const clusters = buildMapMarkers(buildNearbyIconLookup(), worldToScreen).filter((c) => c.items.length > 1);
        return {
          drawnTrees: lookup.tree.size,
          tappableClusters: clusters.filter((c) => findClusterHit({ x: c.screenPt.x, y: c.screenPt.y - iconSize * 0.64 })).length,
        };
      });
      expect(during.drawnTrees, "other trees are not drawn behind the selected destination").toBe(0);
      expect(during.tappableClusters, "so no cluster badge can be tapped").toBe(0);
    });
  });

  test.describe("The nearest area", () => {
    test("a tap on a street beyond the walking radius moves the nearest area instead of selecting it", async ({ page }) => {
      await setup(page);
      await page.waitForFunction(() => Boolean(state.userLocation) && state.roads.length > 0);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      // Auto zoom frames the five nearest rows, well inside the ring, so nothing out of radius is on
      // screen to tap. To browse beyond the ring the reader zooms out by hand, which frames the ring
      // (auto zoom off), so the out-of-radius region on screen is the corners.
      await page.evaluate(() => { state.nearbyAutoZoomOff = true; state.nearbyZoomOffByGesture = true; state.nearbyZoomRatio = null; });
      // Read a real road vertex that lands there from the road geometry itself rather than
      // guessing at pixels -- which vertices qualify depends on the live dataset and camera.
      const target = await page.evaluate(() => {
        stopViewportAnimation();
        ensureOverviewTargetsVisible({ animate: false, force: true });
        stopViewportAnimation();
        const rect = (els.mapStage || els.canvas).getBoundingClientRect();
        const dpr = pixelRatio();
        for (const road of state.roads) {
          if (!road.segments) continue;
          for (const segment of road.segments) {
            for (const point of segment) {
              const screen = worldToScreen(point);
              const clientX = rect.left + (screen.x - state.canvasInsetX) / dpr;
              const clientY = rect.top + (screen.y - state.canvasInsetY) / dpr;
              if (clientX < 20 || clientX > rect.width * 0.55 || clientY < 40 || clientY > rect.height - 30) continue;
              if (!isOutsideNearestArea(unprojectPoint(point))) continue;
              return { clientX, clientY };
            }
          }
        }
        return null;
      });
      expect(target, "an out-of-radius road vertex is on screen at this camera").not.toBeNull();

      await tapCanvasPoint(page, target, { alreadyClient: true });

      const after = await page.evaluate(() => ({
        selected: state.selected,
        hasAnchor: Boolean(state.nearbyAnchor),
      }));
      expect(after.selected, "a street out there is somewhere to browse, not navigate to").toBeNull();
      expect(after.hasAnchor, "the nearest area moves to the tapped spot").toBe(true);
      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
    });

    test("a tree pin beyond the walking radius opens its detail instead of moving the nearest area", async ({ page }) => {
      await setup(page);
      await page.waitForFunction(() => Boolean(state.userLocation) && state.trees.length > 0);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      // Near the forest the nearest trees all lie inside the ring, and the only genuine way to draw
      // one beyond it (a free pan) is exempt from the rule under test, so no organic out-of-ring,
      // non-pan-reach pin exists to find. The one injection is therefore adding a real register tree
      // beyond the ring to the drawn set at a close zoom; the test then asserts the renderer lays it
      // out as a single-item (non-clustered) tree marker, and that a tap there resolves to that tree,
      // before it taps it. This is not a free-panned map, so the pan-reach exemption is not in play.
      const target = await page.evaluate(() => {
        stopViewportAnimation();
        const iconSize = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
        const scale = Math.max(state.fitScale * 8, 200000);
        const lookup = buildNearbyIconLookup();
        const candidates = state.trees.filter((t) => t.point && isOutsideNearestArea(unprojectPoint(t.point)));
        for (const tree of candidates.slice(0, 40)) {
          state.viewport = { scale, tx: els.canvas.width / 2 - tree.point.x * scale, ty: els.canvas.height / 2 - tree.point.y * scale };
          lookup.tree.add(tree);
          const single = buildMapMarkers(lookup, worldToScreen)
            .find((c) => c.itemType === "tree" && c.items.includes(tree));
          if (single && single.items.length === 1) {
            const point = { x: single.screenPt.x, y: single.screenPt.y - iconSize * 0.416 };
            const hit = findHit(point, screenToWorld(point.x, point.y));
            if (!findClusterHit(point) && hit?.type === "tree" && hit.item === tree && !isPanReachPin(hit)) {
              requestDraw();
              return { point, name: tree.name ?? null, key: tree.id ?? tree.key ?? null };
            }
          }
          lookup.tree.delete(tree);
        }
        return null;
      });
      expect(target, "a lone tree pin beyond the ring is drawn at this camera").not.toBeNull();
      expect(target.key ?? target.name, "the target tree can be told apart from any other").not.toBeNull();

      const before = await page.evaluate(() => state.nearbyAnchor);
      await tapCanvasPoint(page, target.point);

      const after = await page.evaluate(() => ({
        selectedType: state.selected && state.selected.type,
        name: state.selected && state.selected.item ? state.selected.item.name ?? null : null,
        key: state.selected && state.selected.item ? state.selected.item.id ?? state.selected.item.key ?? null : null,
        anchor: state.nearbyAnchor,
      }));
      expect(after.selectedType, "the pin beyond the ring is selected, not treated as open ground").toBe("tree");
      expect(after.key, "and it is the tree that was tapped").toBe(target.key);
      expect(after.name).toBe(target.name);
      expect(after.anchor, "the nearest area does not move to the tap").toEqual(before);
      await expect(page.locator("#inspectorType")).toHaveText(/tree/i);
    });

    test("repeated taps outside the nearest area keep moving it, at a steady zoom", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      // As above: the corners are only out of radius once the reader has zoomed out to the ring.
      await page.evaluate(() => {
        state.nearbyAutoZoomOff = true; state.nearbyZoomOffByGesture = true;
        state.nearbyZoomRatio = null;
        ensureOverviewTargetsVisible({ animate: false, force: true });
      });
      await waitForViewportToSettle(page);

      // How big the ring is drawn and where its centre sits on screen are what "still in nearby
      // mode" means visually -- both must survive relocation, or the view walks out to
      // whole-forest scale a tap at a time.
      const framing = () => page.evaluate(() => {
        const dpr = pixelRatio();
        const origin = worldToScreen(nearbyOrigin().point);
        const edge = worldToScreen({ x: nearbyOrigin().point.x + walkingRadiusWorldUnits(), y: nearbyOrigin().point.y });
        return {
          selected: state.selected,
          anchor: state.nearbyAnchor ? [state.nearbyAnchor.latitude, state.nearbyAnchor.longitude] : null,
          ringRadiusCssPx: Math.round((edge.x - origin.x) / dpr),
          originScreen: [Math.round(origin.x), Math.round(origin.y)],
        };
      });

      const box = await page.locator("#mapCanvas").boundingBox();
      const before = await framing();
      const spots = [
        // Clear of the Zoom to nearest button, which sits in the bottom-left corner once the reader has zoomed.
        { x: box.x + 240, y: box.y + box.height - 30 },
        { x: box.x + 20, y: box.y + 30 },
        { x: box.x + box.width * 0.45, y: box.y + box.height - 30 },
      ];

      let previousAnchor = before.anchor;
      for (const spot of spots) {
        await page.mouse.click(spot.x, spot.y);
        await waitForUiToSettle(page);
        const after = await framing();
        expect(after.selected, "the Nearby view is never left").toBeNull();
        expect(after.anchor, "each tap moves the nearest area again").not.toEqual(previousAnchor);
        expect(after.ringRadiusCssPx).toBe(before.ringRadiusCssPx);
        expect(after.originScreen).toEqual(before.originScreen);
        previousAnchor = after.anchor;
      }
      await expect(page.locator("#inspectorTitle")).toContainText("Nearby");
    });
  });

  test.describe("Browsing in 3D", () => {
    // Drives the same state the compass/orientation handlers write, matching 13-tilt-3d.spec.js,
    // so this exercises the real projection rather than a test-only path.
    async function tiltTo(page, beta) {
      await page.evaluate(async (b) => {
        state.compassHeadingTarget = 20;
        state.compassHeading = 20;
        state.renderedNavigationHeading = 20;
        state.compassLastEventAt = performance.now();
        state.map3dEnabled = true;
        state.tiltBetaTarget = b;
        state.tiltBetaSmoothed = b;
        // The fit reads the tilt camera cached for the current frame and then changes the
        // scale, which moves the pivot the next frame's camera is built from -- so it converges
        // over a frame or two, exactly as it does in the live compass loop (which clears both
        // caches at the top of every tick). Settle it here rather than measuring mid-converge.
        for (let i = 0; i < 3; i += 1) {
          prepareCanvasForDraw();
          stopViewportAnimation();
          ensureOverviewTargetsVisible({ animate: false, force: true });
          stopViewportAnimation();
          draw();
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        }
      }, beta);
    }

    const ringFraming = (page) => page.evaluate(() => {
      // prepareCanvasForDraw clears the per-frame tilt-camera cache; the fit just moved the
      // scale, so the pivot has to be re-read before the ring is measured through it.
      prepareCanvasForDraw();
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const points = walkingRadiusCirclePoints(64).map((p) => worldToScreen(p));
      const inside = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)
        && p.x >= rect.x && p.x <= rect.x + rect.width
        && p.y >= rect.y && p.y <= rect.y + rect.height);
      const xs = points.map((p) => p.x);
      const ys = points.map((p) => p.y);
      return {
        inside: inside.length,
        total: points.length,
        widthFraction: (Math.max(...xs) - Math.min(...xs)) / rect.width,
        heightFraction: (Math.max(...ys) - Math.min(...ys)) / rect.height,
      };
    });

    test("the whole walking radius stays in the map area at every tilt angle", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      await page.evaluate(() => {
        const origin = state.userLocation;
        // ~1km away: far enough that the ring sits nowhere near the real GPS fix, which is what
        // used to leave the 3D framing solved around a pivot that had gone off screen.
        const latitude = origin.latitude - 0.005;
        const longitude = origin.longitude - 0.012;
        focusNearbyOnMapPoint({ latitude, longitude }, projectLonLat(longitude, latitude));
      });
      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
      // This assertion measures the settled browse view. The anchor bar appears before
      // the 520ms origin slide finishes, and stopping the camera does not stop that slide.
      // Measuring mid-slide mixes the moving ring with the destination's camera fit.
      await page.waitForFunction(() => !state.nearbyOriginTransition);


      for (const beta of [20, 40, 60, 85]) {
        await tiltTo(page, beta);
        const framing = await ringFraming(page);
        expect(framing.inside, `beta=${beta}: ring points inside the map area`).toBe(framing.total);
        // Framed, not merely on screen: a ring shrunk into a corner would also pass the check
        // above. Before the pivot was centred for browsing it came out around a third of this.
        expect(framing.widthFraction, `beta=${beta}: fraction of the map width the ring fills`).toBeGreaterThan(0.4);
      }
    });

    test("the content inside the browsed radius is not hidden as 'behind you'", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await tiltTo(page, 60);

      const firstPerson = await page.evaluate(() => {
        const origin = state.userLocation.point;
        const radius = walkingRadiusWorldUnits();
        const behind = { x: origin.x, y: origin.y + radius * 0.8 };
        return { tilted: tiltActive(), culled: isBehindTiltHeading(behind), pinScale: tiltPinScale(behind) };
      });
      expect(firstPerson.tilted, "sanity: the app should be in full 3D").toBe(true);
      expect(firstPerson.culled, "standing somewhere, what is behind you is still hidden").toBe(true);
      expect(firstPerson.pinScale).toBeLessThan(1);

      await page.evaluate(() => {
        const latitude = state.userLocation.latitude - 0.005;
        const longitude = state.userLocation.longitude - 0.012;
        focusNearbyOnMapPoint({ latitude, longitude }, projectLonLat(longitude, latitude));
      });
      await tiltTo(page, 60);

      const browsing = await page.evaluate(() => {
        const origin = state.nearbyAnchor.point;
        const radius = walkingRadiusWorldUnits();
        const behind = { x: origin.x, y: origin.y + radius * 0.8 };
        return { culled: isBehindTiltHeading(behind), pinScale: tiltPinScale(behind) };
      });
      expect(browsing.culled, "a browsed spot has no behind-you half to hide").toBe(false);
      expect(browsing.pinScale, "so its pins stay full size").toBe(1);
    });
  });

  test.describe("Moving the nearby point", () => {
    test("the radius circle holds still on screen while the map slides behind it", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await waitForViewportToSettle(page);

      const sampleBody = () => {
        // prepareCanvasForDraw is the frame boundary: it advances the slide, re-derives the
        // camera from the interpolated origin, and unfreezes the per-frame origin.
        prepareCanvasForDraw();
        const circle = worldToScreenFlat(nearbyRenderOriginPoint());
        const mapPoint = worldToScreenFlat(state.trees[0].point);
        return {
          circle: [Math.round(circle.x), Math.round(circle.y)],
          mapX: Math.round(mapPoint.x),
          sliding: nearbyOriginTransitionActive(),
        };
      };
      const sample = () => page.evaluate(sampleBody);

      await page.evaluate(() => { stopViewportAnimation(); });
      const before = await sample();

      const startSlide = () => {
        const latitude = state.userLocation.latitude - 0.005;
        const longitude = state.userLocation.longitude - 0.012;
        focusNearbyOnMapPoint({ latitude, longitude }, projectLonLat(longitude, latitude));
      };

      const frames = await sampleEvery(page, startSlide, sampleBody, 10, 60);
      await page.waitForFunction(() => !nearbyOriginTransitionActive());
      const settled = await sample();

      expect(frames.some((f) => f.sliding), "the slide should have been observed running").toBe(true);
      for (const [i, f] of frames.entries()) {
        expect(Math.abs(f.circle[0] - before.circle[0]), `frame ${i}: circle x`).toBeLessThanOrEqual(1);
        expect(Math.abs(f.circle[1] - before.circle[1]), `frame ${i}: circle y`).toBeLessThanOrEqual(1);
      }
      expect(settled.circle, "and it ends where it started").toEqual(before.circle);
      expect(Math.abs(settled.mapX - before.mapX), "while the map behind it moved").toBeGreaterThan(10);
    });

    test("the old pins fade out once as the map slides, and the new set reveals once when it lands, rather than regrouping on the way", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await waitForUiToSettle(page);

      const sampleBody = () => {
        prepareCanvasForDraw();
        return { sliding: nearbyOriginTransitionActive(), paused: markerGroupingPaused(), fade: mapPinFadeOpacity() };
      };
      const sample = () => page.evaluate(sampleBody);
      expect((await sample()).fade, "settled, the nearby set is fully drawn").toBe(1);

      const startSlide = () => {
        const latitude = state.userLocation.latitude - 0.005;
        const longitude = state.userLocation.longitude - 0.012;
        focusNearbyOnMapPoint({ latitude, longitude }, projectLonLat(longitude, latitude));
      };

      const during = await sampleEvery(page, startSlide, sampleBody, 10, 60);
      const sliding = during.filter((s) => s.sliding);
      expect(sliding.length, "the slide should have been observed running").toBeGreaterThan(0);
      expect(sliding.every((s) => s.paused), "grouping stays paused for the whole slide").toBe(true);
      // Falls to nothing and stays there while the map travels: never comes back early.
      for (let i = 1; i < sliding.length; i++) {
        expect(sliding[i].fade, `frame ${i}: the old set only ever fades out`).toBeLessThanOrEqual(sliding[i - 1].fade);
      }

      await page.waitForFunction(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1);
    });
  });

  test.describe("Browsing away from where you are standing", () => {
    // The Nearby view used to plant a black arrow on the ring's edge pointing back at the
    // user's real position, with a "You · 1.2 km" label and a tap target of its own. Between
    // the amber browse-anchor marker, the cone from the dot to the ring and the "Use my
    // location" bar, the map was already saying it three times over -- so the arrow is gone.
    test("no arrow is planted on the ring pointing back at the user", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      await page.evaluate(() => {
        const latitude = state.userLocation.latitude - 0.005;
        const longitude = state.userLocation.longitude - 0.012;
        focusNearbyOnMapPoint({ latitude, longitude }, projectLonLat(longitude, latitude));
      });
      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
      await page.waitForFunction(
        () => !state.nearbyOriginTransition && state.viewportAnimationFrame == null
      );

      const drawn = await page.evaluate(() => ({
        drawFn: typeof window.drawUserDirectionFromAnchor,
        hitFn: typeof window.hitUserDirectionPointer,
      }));
      expect(drawn.drawFn, "the off-ring pointer is no longer drawn").toBe("undefined");
      expect(drawn.hitFn, "and leaves no invisible tap target behind").toBe("undefined");

      // The way back to the real location is the bar, which is still there and still works.
      await page.locator("[data-action='reset-nearby-anchor']").click();
      const after = await page.evaluate(() => ({ anchor: state.nearbyAnchor, selected: state.selected }));
      expect(after.anchor, "the anchor bar still returns to the real location").toBeNull();
      expect(after.selected, "and selects nothing on the way").toBeNull();
    });

    test("selecting a real pin while browsing another spot resets Nearby to the user's own location", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      await page.evaluate(() => {
        const latitude = state.userLocation.latitude - 0.005;
        const longitude = state.userLocation.longitude - 0.012;
        focusNearbyOnMapPoint({ latitude, longitude }, projectLonLat(longitude, latitude));
      });
      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
      await page.waitForFunction(() => !state.nearbyOriginTransition);

      // A single (unclustered) tree pin on screen, found the same way the cluster tests above
      // locate their own target -- which pins exist at this camera depends on the live dataset.
      const target = await page.evaluate(() => {
        stopViewportAnimation();
        const lookup = activeIconLookup();
        const clusters = buildMapMarkers(lookup, worldToScreen);
        const iconSize = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
        for (const single of clusters.filter(c => c.items.length === 1 && c.itemType === 'tree')) {
          const point = { x: single.screenPt.x, y: single.screenPt.y - iconSize * 0.416 };
          const hit = findHit(point, screenToWorld(point.x, point.y));
          if (!findClusterHit(point) && hit?.type === 'tree' && hit.item === single.items[0]) return { point };
        }
        return null;
      });
      expect(target, "a single tree pin is on screen at this camera").not.toBeNull();

      await tapCanvasPoint(page, target.point);
      await page.waitForFunction(() => state.selected?.type === "tree");

      // Selecting the pin must hand Nearby back to the real GPS fix rather than leaving the
      // browsed spot -- and its map dot (drawNearbyAnchorMarker, js/renderer.js, which only
      // checks state.nearbyAnchor) -- behind the new selection.
      const anchor = await page.evaluate(() => state.nearbyAnchor);
      expect(anchor, "the browse anchor is cleared once a real selection is made").toBeNull();
    });

    test("a selected place's \"Everything within N min walk\" button drops the selection and browses the Nearby list from its own spot at the reader's own walking radius, showing every category", async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("tree");
      const treeCoords = await page.evaluate(() => ({
        latitude: state.selected.item.latitude,
        longitude: state.selected.item.longitude,
      }));
      const radiusBefore = await page.evaluate(() => state.walkingDistanceMinutes);

      await page.locator("#inspectorBody [data-action='walk-radius']").click();

      await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
      const after = await page.evaluate(() => ({
        anchorLatitude: state.nearbyAnchor && state.nearbyAnchor.latitude,
        anchorLongitude: state.nearbyAnchor && state.nearbyAnchor.longitude,
        minutes: state.walkingDistanceMinutes,
      }));
      expect(after.anchorLatitude).toBeCloseTo(treeCoords.latitude, 6);
      expect(after.anchorLongitude).toBeCloseTo(treeCoords.longitude, 6);
      expect(after.minutes).toBe(radiusBefore);
      const everything = await page.evaluate(() => state.overviewFilters.includes("pubs") && state.overviewFilters.includes("national_rail"));
      expect(everything, "Everything ignores the saved filters").toBe(true);
    });

    test("a related link to a place's nearby view opens on that place's spot, not the reader's own location, and names it", async ({ page }) => {
      await gotoLinkedNearby(page, "/nearby#near=51.650000,0.050000&label=The%20Foresters");
      await expect.poll(() => page.evaluate(() => state.nearbyAnchor && state.nearbyAnchor.latitude)).toBeCloseTo(51.65, 5);
      await expect(page.locator(".nearby-anchor-bar-text")).toHaveText("Showing places near The Foresters");
    });

    test.describe("with a real GPS fix elsewhere", () => {
      test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

      test("a related link keeps its place's spot rather than the reader's own location, and names it", async ({ page }) => {
        await gotoLinkedNearby(page, "/nearby#near=51.650000,0.050000&label=The%20Foresters");
        await expect.poll(() => page.evaluate(() => state.userLocation && state.userLocation.latitude)).toBeCloseTo(51.665, 3);
        await expect.poll(() => page.evaluate(() => state.nearbyAnchor && state.nearbyAnchor.latitude)).toBeCloseTo(51.65, 5);
        await expect(page.locator(".nearby-anchor-bar-text")).toHaveText("Showing places near The Foresters");
      });
    });

    test("a selected veteran tree gets the same Nearest section a business gets, and a Related link to its own category", async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("tree");
      const body = page.locator("#inspectorBody");
      await expect(body.locator('h3.detail-section-heading:has-text("Nearest")')).toHaveCount(1);
      await expect(body.locator('h3.detail-section-heading:has-text("Related")')).toHaveCount(1);
      await expect(body.locator('a.nearest-item[href^="/nearby/trees/"]').first()).toBeVisible();
      await expect(body.locator("button.nearest-item[data-action='walk-radius']")).toHaveCount(1);
    });

    test("a /nearby?filters=false link shows every category, ignoring the reader's saved filters", async ({ page }) => {
      await setup(page, "/nearby?filters=false");
      await expect.poll(() => page.evaluate(() => state.overviewFilters.includes("pubs") && state.overviewFilters.includes("national_rail"))).toBe(true);
    });
  });

  test.describe("The cone from you to the nearby circle", () => {
    // Browsing a spot puts the walking-radius circle somewhere the user is not standing. The
    // cone is what ties the two together on screen, so the relationship between "where I am"
    // and "what this circle is around" is readable at a glance instead of being two unrelated
    // markers -- and it has to bridge exactly the gap, apex on the dot, far edge on the ring.
    test("it bridges the You dot and the ring while browsing a distant spot", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      const shape = await page.evaluate(() => {
        const latitude = state.userLocation.latitude - 0.005;
        const longitude = state.userLocation.longitude - 0.012;
        setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
        state.nearbyOriginTransition = null;
        stopViewportAnimation();
        prepareCanvasForDraw();

        const origin = nearbyRenderOriginPoint();
        const center = worldToScreenFlat(origin);
        const edge = worldToScreenFlat({ x: origin.x + walkingRadiusWorldUnits(), y: origin.y });
        const radiusPx = Math.hypot(edge.x - center.x, edge.y - center.y);
        const cone = nearbyUserCone(center, radiusPx, false);
        if (!cone) return null;
        const user = worldToScreenFlat(state.userLocation.point);
        return {
          apexOffUser: Math.hypot(cone[0].x - user.x, cone[0].y - user.y),
          maxRingError: Math.max(...cone.slice(1).map((p) => Math.abs(Math.hypot(p.x - center.x, p.y - center.y) - radiusPx))),
          corners: cone.length,
        };
      });

      expect(shape, "a cone should be drawn while the user stands outside the ring").not.toBeNull();
      expect(shape.corners).toBeGreaterThan(2);
      expect(shape.apexOffUser, "the cone starts at the You dot").toBeLessThan(0.5);
      expect(shape.maxRingError, "and opens out onto the ring itself").toBeLessThan(0.5);
    });

    test("it is not drawn once the user is standing inside the ring", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      const cone = await page.evaluate(() => {
        const latitude = state.userLocation.latitude + 0.0002;
        const longitude = state.userLocation.longitude + 0.0002;
        setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
        state.nearbyOriginTransition = null;
        stopViewportAnimation();
        prepareCanvasForDraw();
        const origin = nearbyRenderOriginPoint();
        const center = worldToScreenFlat(origin);
        const edge = worldToScreenFlat({ x: origin.x + walkingRadiusWorldUnits(), y: origin.y });
        return nearbyUserCone(center, Math.hypot(edge.x - center.x, edge.y - center.y), false);
      });

      expect(cone, "the You dot is already inside the circle, saying it more directly").toBeNull();
    });
  });

  test.describe("Selecting a street", () => {
    test("a selected street becomes a navigation target with a route and distance", async ({ page }) => {
      await setup(page);
      await page.waitForFunction(() => Boolean(state.userLocation) && state.roads.length > 0);

      const navigating = await page.evaluate(() => {
        const road = state.roads.find((r) => r.segments && r.segments.length && (r.name || r.ref));
        if (!road) return null;
        state.selected = { type: "road", item: road };
        showRoadDetails(road, distanceFromUserToRoad(road));
        startCompassNavigation();
        const target = selectedCompassTarget();
        return {
          hasTarget: Boolean(target),
          routePointCount: target ? selectedRoutePoints(target).length : 0,
        };
      });
      expect(navigating, "the roads dataset should contain a named road").not.toBeNull();

      expect(navigating.hasTarget, "a street is navigable, not just a records list").toBe(true);
      expect(navigating.routePointCount).toBeGreaterThanOrEqual(2);
      // startCompassNavigation awaits the compass-permission check before it reveals the arrow.
      await page.waitForFunction(
        () => document.getElementById("compassArrow").hidden === false
      );
      await expect(page.locator("#inspectorBody .detail-top-row")).toBeVisible();
    });
  });
});
