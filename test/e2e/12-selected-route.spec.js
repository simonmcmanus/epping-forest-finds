// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, gotoAndWaitForMap, FIXTURE_TREE } = require("./helpers");

// Same forest-area fix used by 09-location.spec.js/10-secondary-screen-camera.spec.js.
const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };

// Tree 11383 (English Oak, FIXTURE_TREE) sits at 51.6437884, 0.0236671 -- about 2.8km
// straight-line from FOREST_LOCATION, comfortably inside the local-roads/local-paths coverage
// area, and known (checked against the real dataset while building this test) to produce a
// genuinely bent route rather than a fallback straight line.
test.describe("Selected route line follows the road/path network", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("routes to a selected tree along mapped paths/roads instead of a straight line once the routing graph is ready", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);

    // Building the ~120k-node regional graph from the full roads+paths GeoJSON is deliberately
    // lazy (see "Routing Graph (Lazy, Derived)" in spec-data-fetching.md) and triggered only once
    // a real selection needs it, so give it a generous window here.
    await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });

    // Once the graph is ready, drawSelectedRoute's next frame should have populated the memoized
    // route cache for this selection (js/renderer.js's selectedRoutePoints).
    await page.waitForFunction(
      () => Boolean(state.selectedRouteCache && state.selectedRouteCache.tail && state.selectedRouteCache.tail.length > 1)
    );

    const result = await page.evaluate(() => {
      const points = selectedRoutePoints(state.selected.item);
      const from = state.userLocation.point;
      const to = points[points.length - 1];
      let routeMetres = 0;
      for (let i = 1; i < points.length; i += 1) {
        const a = unprojectPoint(points[i - 1]);
        const b = unprojectPoint(points[i]);
        routeMetres += distanceMetres(a.latitude, a.longitude, b.latitude, b.longitude);
      }
      const fromLatLon = unprojectPoint(from);
      const toLatLon = unprojectPoint(to);
      const straightMetres = distanceMetres(fromLatLon.latitude, fromLatLon.longitude, toLatLon.latitude, toLatLon.longitude);
      return { pointCount: points.length, routeMetres, straightMetres };
    });

    // A real routed path here has ~129 points (checked against the live dataset); a fallback to
    // the old straight line would be exactly 2. This is the core regression this test guards.
    expect(result.pointCount).toBeGreaterThan(10);
    expect(result.routeMetres).toBeGreaterThan(result.straightMetres);
    // Sanity bound so a runaway/disconnected-fragment route would still fail the test rather
    // than silently pass (findRoutePoints itself already rejects anything past 4x -- this just
    // confirms that guard is actually wired up end-to-end).
    expect(result.routeMetres).toBeLessThan(result.straightMetres * 4);

    // The displayed distance/walk-time chip must reflect this same routed figure, not the
    // straight-line one -- previously it stayed on the crow-flies distance even once the drawn
    // route line itself was following real paths/roads (see "Selected Detail Content" in
    // spec-data-rendering.md).
    await page.waitForFunction(
      (metres) => {
        const pill = document.querySelector('[data-live-field="distance"]');
        return Boolean(pill) && pill.innerHTML.includes(formatDistance(metres));
      },
      result.routeMetres
    );
    const pillText = await page.locator('[data-live-field="distance"]').first().innerText();
    expect(pillText).toContain(await page.evaluate((metres) => formatDistance(metres), result.routeMetres));
  });

  test("keeps a long selected walk on mapped roads when the destination is 167m from the final vertex", async ({ page }) => {
    // Sparse OSM vertices near a destination must not erase the entire multi-kilometre route.
    // Stub only map-data responses; loading, graph construction and selected navigation run normally.
    await page.route("**/data/local-roads.geojson*", (route) => route.fulfill({
      json: { type: "FeatureCollection", features: [{
        type: "Feature", properties: { highway: "residential", name: "Fixture road" },
        geometry: { type: "LineString", coordinates: [
          [FOREST_LOCATION.longitude, FOREST_LOCATION.latitude],
          [0.0236671, FOREST_LOCATION.latitude],
          [0.0236671, 51.6452884],
        ] },
      }] },
    }));
    await page.route("**/data/local-paths.geojson*", (route) => route.fulfill({
      json: { type: "FeatureCollection", features: [] },
    }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await page.waitForFunction(() => state.routingGraphReady);
    await expect.poll(() => page.evaluate(() => selectedRouteIsFallback(state.selected.item))).toBe(false);
    const result = await page.evaluate(() => {
      const points = selectedRoutePoints(state.selected.item);
      const bend = projectLonLat(0.0236671, state.userLocation.latitude);
      return {
        followsBend: points.some((point) => Math.hypot(point.x - bend.x, point.y - bend.y) < 1e-8),
        metres: selectedRouteMetres(state.selected.item),
        label: formatDistance(selectedRouteMetres(state.selected.item)),
      };
    });
    expect(result.followsBend).toBe(true);
    expect(result.metres).toBeGreaterThan(3000);
    await expect(page.locator('[data-live-field="distance"]').first()).toContainText(result.label);
  });

  test("says there is no walking route, and draws no line, when no walkable path reaches the place", async ({ page }) => {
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
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });
    await expect(page.locator('[data-live-field="distance"]').first()).toContainText("No walking route");
    const moves = await page.evaluate(() => {
      const moves = [];
      const noop = () => {};
      drawSelectedRoute({
        save: noop, restore: noop, beginPath: noop, closePath: noop,
        moveTo(x, y) { moves.push({ x, y }); },
        lineTo: noop, stroke: noop, fill: noop, setLineDash: noop,
      });
      return moves.length;
    });
    expect(moves, "a straight line across houses is never drawn in place of a route").toBe(0);
  });

  test("finds the short walk to the Ruth Rendell plaque on Millsmead Way along real streets and paths", async ({ page }) => {
    // Real roads, paths and buildings. The nearest path to the walker leads only a long way round; the
    // walk is found by also trying the other nearby paths (about 190m, against 620m by the nearest one).
    await setup(page, "/nearby");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await page.evaluate(() => ensureRoutingGraph());
    await page.waitForFunction(() => state.routingGraphReady && state.routingGraph, null, { timeout: 60_000 });
    await page.waitForFunction(() => state.buildingsLoaded, null, { timeout: 60_000 });
    const result = await page.evaluate(() => {
      const route = findRoutePoints(
        state.routingGraph, projectLonLat(0.064, 51.658), projectLonLat(0.06341, 51.65701),
        { toLatLon: unprojectPoint, distanceMetresFn: distanceMetres, connectorBlocked: routeConnectorBlocked },
      );
      if (!route) return null;
      let metres = 0;
      for (let i = 1; i < route.length; i += 1) {
        const a = unprojectPoint(route[i - 1]);
        const b = unprojectPoint(route[i]);
        metres += distanceMetres(a.latitude, a.longitude, b.latitude, b.longitude);
      }
      return { points: route.length, metres };
    });
    expect(result, "a walkable route exists").not.toBeNull();
    expect(result.metres).toBeLessThan(300);
  });

  test("draws nothing at all while the graph is still building, rather than a crow-flies line it is about to replace", async ({ page }) => {
    // The straight line is a fallback for "we looked and there is no walkable route", not a
    // placeholder for "we have not looked yet". Flashing it up and swapping it for a winding
    // route a moment later reads as the app changing its mind -- and points the walker the
    // wrong way in the meantime.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);

    // Boot may already have completed the idle graph build. Start a real new
    // build deterministically rather than erase the finished graph and then
    // wait on an idle callback that has already run.
    await page.waitForFunction(() => state.routingGraphReady && !state.routingGraphBuilding, undefined, { timeout: 20_000 });
    const whileBuilding = await page.evaluate(() => {
      // Put the app back into the state it boots into: graph not built, selection made.
      state.routingGraphReady = false;
      state.routingGraph = null;
      state.selectedRouteCache = null;
      ensureRoutingGraph();
      const moves = [];
      const noop = () => {};
      const probe = {
        save: noop, restore: noop, beginPath: noop, closePath: noop,
        moveTo(x, y) { moves.push({ x, y }); },
        lineTo: noop, stroke: noop, fill: noop, setLineDash: noop,
      };
      drawSelectedRoute(probe);
      return { moves: moves.length, isFallback: selectedRouteIsFallback(state.selected.item),
        building: state.routingGraphBuilding && !state.routingGraphReady };
    });
    expect(whileBuilding.building, "the actual asynchronous graph build is pending").toBe(true);
    expect(whileBuilding.isFallback, "there is no route yet, so anything drawn would be a fallback").toBe(true);
    expect(whileBuilding.moves, "so nothing is drawn").toBe(0);

    await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });

    const whenReady = await page.evaluate(() => {
      const moves = [];
      const noop = () => {};
      const probe = {
        save: noop, restore: noop, beginPath: noop, closePath: noop,
        moveTo(x, y) { moves.push({ x, y }); },
        lineTo: noop, stroke: noop, fill: noop, setLineDash: noop,
      };
      drawSelectedRoute(probe);
      return { moves: moves.length, isFallback: selectedRouteIsFallback(state.selected.item) };
    });
    expect(whenReady.isFallback, "this destination is reachable on the network").toBe(false);
    expect(whenReady.moves, "and the real route is drawn").toBe(1);
  });

  test("the drawn route starts where the walker is now, not where the journey began", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });
    await page.waitForFunction(
      () => Boolean(state.selectedRouteCache && state.selectedRouteCache.tail && state.selectedRouteCache.tail.length > 1)
    );

    const walked = await page.evaluate(() => {
      const target = state.selected.item;
      const startHead = selectedRoutePoints(target)[0];

      // A few metres of walking -- under the threshold that re-runs the route search, which is
      // exactly the case that used to leave the line trailing behind the walker.
      const latitude = state.userLocation.latitude - 0.00005;
      const longitude = state.userLocation.longitude;
      state.userLocation = { latitude, longitude, accuracy: 10, point: projectLonLat(longitude, latitude) };

      const movedHead = selectedRoutePoints(target)[0];
      return {
        headFollowedTheWalker: movedHead.x === state.userLocation.point.x && movedHead.y === state.userLocation.point.y,
        headMoved: startHead.y !== movedHead.y,
      };
    });

    expect(walked.headMoved, "the head of the line moved with the walker").toBe(true);
    expect(walked.headFollowedTheWalker, "and sits exactly on their current position").toBe(true);
  });

  test("re-fits the viewport once the routing graph is ready so the whole routed line stays on screen", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);

    // The selection's own viewport fit runs immediately, while the graph is still building, so it
    // can only fit the straight-line [user, destination] fallback. This is the regression guard
    // for that: once the real routed line exists it is much longer than that straight line (the
    // assertion above in the previous test), so without ensureRoutingGraph's re-fit its far end
    // lands off-screen or behind the inspector.
    await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });
    await page.waitForFunction(
      () => Boolean(state.selectedRouteCache && state.selectedRouteCache.tail && state.selectedRouteCache.tail.length > 1)
    );

    // Poll rather than assert-once: the re-fit deliberately waits out any in-flight viewport
    // animation and then animates for ~520ms, so the settled state is what matters here.
    const allPointsVisible = () => {
      if (state.viewportAnimationTo != null) return false;
      const rect = bestVisibleCanvasRect();
      return selectedRoutePoints(state.selected.item).every((point) => {
        const screen = worldToScreen(point);
        return screen.x >= rect.x
          && screen.x <= rect.x + rect.width
          && screen.y >= rect.y
          && screen.y <= rect.y + rect.height;
      });
    };

    await page.waitForFunction(allPointsVisible);

    // Re-assert on a settled viewport so a transient pass mid-animation cannot green the test.
    const offScreenCount = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      return selectedRoutePoints(state.selected.item).filter((point) => {
        const screen = worldToScreen(point);
        return screen.x < rect.x
          || screen.x > rect.x + rect.width
          || screen.y < rect.y
          || screen.y > rect.y + rect.height;
      }).length;
    });
    expect(offScreenCount).toBe(0);
  });

  test("the selected route is framed where the tilt camera draws it, at every tilt angle", async ({ page }) => {
    // The scale fit was solved on flat (untilted) coordinates while worldToScreen() projects
    // through the tilt camera, which compresses everything ahead of the pivot towards the
    // horizon -- so the scale that flat arithmetic said filled the screen rendered the route
    // into a fraction of it, worsening with tilt (measured 1.06x too wide at beta 20, 1.96x at
    // 60, 5.27x at 85). Reported from the field as the selected-route view being far too
    // zoomed out. See claude/heading-up-tilt-aware-fit.md.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });

    for (const beta of [20, 30, 45, 60]) {
      const framing = await page.evaluate(async (b) => {
        // Drive the same state the compass/orientation handlers write, and force the fit so
        // this measures the fit itself rather than the ease that smooths it (covered by the
        // unit tests). Then draw, so worldToScreen reads the settled viewport.
        // Face the walker toward the tree, so the route lies ahead: the framing this measures is the view
        // of a route in front of the walker. (Facing north put a tree to the south-west behind them.)
        const towardTree = bearingDegrees(state.userLocation.latitude, state.userLocation.longitude, 51.6437884, 0.0236671);
        state.compassHeadingTarget = towardTree;
        state.compassHeading = towardTree;
        state.renderedNavigationHeading = towardTree;
        state.compassLastEventAt = performance.now();
        state.map3dEnabled = true;
        state.tiltBetaTarget = b;
        state.tiltBetaSmoothed = b;
        state.viewportAnimationTo = null;
        state.viewportAnimationFrame = null;
        // Settle before measuring. The fit anchors the user at navigationFocusPoint(), whose
        // vertical anchor is mirrored by the destination's bearing -- which is derived from
        // selectedNavigationTargetPoints(), i.e. the memoized route. draw() is what recomputes
        // that route (and clears the per-frame tilt-camera cache), so a single align+draw can
        // fit against one focus and then be measured against another: the first tilt step used
        // to report the whole route off to one side, purely because the route the focus was
        // derived from changed underneath it. On a device this self-corrects on the next frame,
        // since the compass loop re-aligns continuously; here it has to be done explicitly.
        for (let i = 0; i < 2; i += 1) {
          alignHeadingUpNavigationViewport({ force: true });
          draw();
        }
        alignHeadingUpNavigationViewport({ force: true });
        draw();
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

        const rect = bestVisibleCanvasRect();
        const focus = navigationFocusPoint(rect);
        const margin = headingUpFitMarginPx(rect);
        const points = selectedNavigationTargetPoints();
        // How much of the space available to it the route actually occupies once projected, and
        // whether anything ended up outside the visible rect. Measured on both axes: the fit is
        // bound by whichever runs out first, and for a route that is wider than it is deep that
        // is the width, not the depth ahead.
        let deepest = focus.y;
        let minX = focus.x;
        let maxX = focus.x;
        let offScreen = 0;
        for (const point of points) {
          const screen = worldToScreen(point);
          if (screen.y < deepest) deepest = screen.y;
          if (screen.x < minX) minX = screen.x;
          if (screen.x > maxX) maxX = screen.x;
          if (screen.x < rect.x || screen.x > rect.x + rect.width
            || screen.y < rect.y || screen.y > rect.y + rect.height) offScreen += 1;
        }
        return {
          verticalFill: (focus.y - deepest) / (focus.y - (rect.y + margin)),
          horizontalFill: Math.max(
            (focus.x - minX) / (focus.x - (rect.x + margin)),
            (maxX - focus.x) / ((rect.x + rect.width - margin) - focus.x)
          ),
          offScreen,
          pointCount: points.length,
        };
      }, beta);

      expect(framing.pointCount).toBeGreaterThan(2);
      expect(framing.offScreen, `beta=${beta}: route points outside the visible rect`).toBe(0);
      // The fit is only as good as the axis that binds it. This route is wider than it is deep,
      // so past about 30 degrees of tilt it is the width that runs out first (measured: the
      // route fills ~95% of the available width at every angle while the depth it reaches falls
      // from 0.89 to 0.49) -- zooming in far enough to fill the vertical band too would push it
      // off the sides. Asserting the vertical fill alone therefore failed on a correctly-framed
      // view. The bug this guards against shrank the whole projection, both axes together
      // (~1.96x too wide at beta 60), so it is still caught: max() would be ~0.5 there.
      const fill = Math.max(framing.verticalFill, framing.horizontalFill);
      expect(fill, `beta=${beta}: fraction of the binding axis the route fills`).toBeGreaterThan(0.75);
      expect(fill).toBeLessThanOrEqual(1.001);
    }
  });

  test("the zoom glides while walking a route instead of jumping in and out", async ({ page }) => {
    // Field report ("JARRING ZOOM"): walking to a destination, the zoom jumped in and out.
    // The heading-up fit is re-solved on every compass frame against a live heading, a live
    // GPS fix and a route whose head is the walker's current position, so the scale it asks
    // for is never still. Zoom-*in* was eased, but any zoom-out -- however slight -- was
    // applied in a single frame, so the camera sawtoothed: snap out, ease back in, snap out.
    // See resolveHeadingUpTargetScale in js/app.js.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });

    const result = await page.evaluate(async () => {
      const FRAMES = 180;
      const GPS_EVERY = 16;       // ~1 fix per second at 60fps, which is what watchPosition gives
      const WARMUP_FRAMES = 16;   // let the boot framing settle before measuring the walk
      const WALK_METRES_PER_FIX = 1.4;
      const WANDER_METRES = 8;    // GPS wander under tree cover

      const start = state.userLocation;
      const target = state.selected.item.point;
      const dx = target.x - start.point.x;
      const dy = target.y - start.point.y;
      const len = Math.hypot(dx, dy);
      const origin = unprojectPoint(start.point);
      const oneUnitEast = unprojectPoint({ x: start.point.x + 1, y: start.point.y });
      const metresPerUnit = distanceMetres(origin.latitude, origin.longitude, oneUnitEast.latitude, oneUnitEast.longitude);

      let seed = 1;
      const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

      state.map3dEnabled = true;
      state.tiltBetaSmoothed = 40;
      state.tiltBetaTarget = 40;

      let walkedUnits = 0;
      let worstCoverage = 0;
      let measured = 0;
      let snapFrames = 0;
      let previousScale = null;

      for (let frame = 0; frame < FRAMES; frame += 1) {
        // A fix a second, advancing along the bearing to the destination and wandering
        // either side of it the way a real one does.
        if (frame % GPS_EVERY === 0) {
          walkedUnits += WALK_METRES_PER_FIX / metresPerUnit;
          const wander = WANDER_METRES / metresPerUnit;
          const x = start.point.x + (dx / len) * walkedUnits + (rnd() - 0.5) * wander;
          const y = start.point.y + (dy / len) * walkedUnits + (rnd() - 0.5) * wander;
          const here = unprojectPoint({ x, y });
          state.userLocation = { latitude: here.latitude, longitude: here.longitude, accuracy: 10, point: { x, y } };
        }
        // Body and hand swing while walking, which is the other half of what moves the fit.
        const heading = (Math.sin(frame / 40) * 20 + 360) % 360;
        state.compassHeading = heading;
        state.compassHeadingTarget = heading;
        state.renderedNavigationHeading = heading;
        state.compassLastEventAt = performance.now();

        const rect = bestVisibleCanvasRect();
        const wanted = maxHeadingUpNavigationScale(navigationFocusPoint(rect), rect) * (1 - 0.04); // HEADING_UP_SCALE_BUFFER_RATIO
        const before = state.viewport.scale;
        alignHeadingUpNavigationViewport();
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        const after = state.viewport.scale;

        if (previousScale != null && frame >= WARMUP_FRAMES) {
          // How much of the distance to the fit this one frame covered. Measured as a *fraction of
          // the gap*, not a percentage of the scale: the ease advances by at most the time its clock
          // has run (clamped to HEADING_UP_SCALE_EASE_MAX_DT), so a frame covers at most
          // 1-exp(-HEADING_UP_SCALE_EASE_OUT_RATE * HEADING_UP_SCALE_EASE_MAX_DT) of the gap however
          // large that gap is, and a loaded runner's longer frames cannot push it past that. A fixed
          // percentage of the scale did not have that property: a legitimate ease step over a large
          // fit change (a fix moving the target) is a bigger percentage, so the check failed without
          // any snap. A gap down to 0.5% of the scale is still measured, so a small snap is caught too.
          const gap = Math.abs(wanted - before);
          if (gap > before * 0.005) {
            measured += 1;
            const coverage = Math.abs(after - before) / gap;
            worstCoverage = Math.max(worstCoverage, coverage);
            if (coverage > 0.6) snapFrames += 1;
          }
        }
        previousScale = after;
      }

      state.userLocation = start;
      return { worstCoverage, measured, snapFrames };
    });

    expect(result.measured, "sanity: the walk should have moved the fit enough to measure").toBeGreaterThan(20);
    // The camera is allowed to move -- the route really is shortening underneath it, and
    // turning really does change what has to be framed. What it may not do is arrive in one
    // frame. A single eased step can cover at most 1-exp(-HEADING_UP_SCALE_EASE_OUT_RATE *
    // HEADING_UP_SCALE_EASE_MAX_DT) = 36% of the gap no matter how slow the frame was; a snap
    // covers 100%. Measured on this fixture: 1.00 with 4 snap frames before the fix, 0.14 with
    // none after.
    expect(result.snapFrames, "no frame may jump the zoom straight to the fit").toBe(0);
    expect(result.worstCoverage).toBeLessThan(0.6);
  });

  test("the map does not twitch once a second as GPS fixes arrive", async ({ page }) => {
    // Second half of the "JARRING ZOOM" report: "lots of reframing". watchPosition delivers
    // about one fix a second and consecutive fixes wander several metres under tree cover,
    // and state.userLocation.point is the camera anchor, the fit origin and the 3D pivot at
    // once -- so the whole map used to lurch on each fix and then sit perfectly still until
    // the next. Walking toward a destination ~80m away it moved 15.8px on average and 26.2px
    // at worst on a fix frame, against 0.3px on the frames between. See ingestLocationFix
    // and advanceLocationGlide in js/location-smoothing.js.
    //
    // The heading is held still throughout, so every pixel measured here is the position
    // moving the camera and nothing else.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });

    const result = await page.evaluate(async () => {
      const FRAMES = 180;
      const GPS_EVERY = 16;
      const WANDER_METRES = 8;

      // Start close in, where the camera is zoomed right down and a few metres of wander is
      // a large share of the frame -- which is where this is actually felt.
      const target = state.selected.item.point;
      const away = state.userLocation.point;
      const near = { x: target.x + (away.x - target.x) * 0.028, y: target.y + (away.y - target.y) * 0.028 };
      const dx = target.x - near.x;
      const dy = target.y - near.y;
      const len = Math.hypot(dx, dy);
      const o = unprojectPoint(near);
      const oEast = unprojectPoint({ x: near.x + 1, y: near.y });
      const metresPerUnit = distanceMetres(o.latitude, o.longitude, oEast.latitude, oEast.longitude);

      let seed = 1;
      const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

      state.map3dEnabled = true;
      state.tiltBetaSmoothed = 40;
      state.tiltBetaTarget = 40;
      state.compassHeading = 0;
      state.compassHeadingTarget = 0;
      state.renderedNavigationHeading = 0;
      state.rawUserLocation = null;
      state.locationGlide = null;
      state.locationSmoothedAt = null;
      // The walk starts somewhere new, so forget the page's own earlier fixes too: kept, the
      // jump from the boot fix reads as fast travel (recordFixAndDetectFastTravel), which
      // rightly turns smoothing off -- a real effect, but not the walk this measures.
      state.locationFixHistory = [];
      state.userLocation = null;

      // A fixed world landmark: how far it slides between frames IS the reframing.
      const landmark = { x: near.x + dx * 0.5, y: near.y + dy * 0.5 };

      let walked = 0;
      let previous = null;
      const onFixFrames = [];
      const betweenFrames = [];
      // Each fix's window: the frame it lands on plus the frames up to the next fix.
      const windows = [];

      for (let frame = 0; frame < FRAMES; frame += 1) {
        if (frame % GPS_EVERY === 0) {
          walked += 1.4 / metresPerUnit;
          const wander = WANDER_METRES / metresPerUnit;
          const x = near.x + (dx / len) * walked + (rnd() - 0.5) * wander;
          const y = near.y + (dy / len) * walked + (rnd() - 0.5) * wander;
          const here = unprojectPoint({ x, y });
          state.userLocation = ingestLocationFix(here.latitude, here.longitude, 10);
        }
        // Deliberately not calling advanceLocationGlide() here: the app drives it on its
        // own animation frames (ensureLocationGlideLoop), and this measures that pipeline
        // rather than a second one the test invents.
        state.compassLastEventAt = performance.now();
        alignHeadingUpNavigationViewport();
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

        const screen = worldToScreen(landmark);
        if (previous && frame >= GPS_EVERY) {
          const moved = Math.hypot(screen.x - previous.x, screen.y - previous.y);
          (frame % GPS_EVERY === 0 ? onFixFrames : betweenFrames).push(moved);
          if (frame % GPS_EVERY === 0) windows.push({ onFix: moved, total: moved, frames: 1 });
          else { windows[windows.length - 1].total += moved; windows[windows.length - 1].frames += 1; }
        }
        previous = screen;
      }

      const worst = (a) => (a.length ? Math.max(...a) : 0);
      const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
      // The share of a window's movement that happened on the fix frame. Both sides of the share
      // stretch together when a slow frame covers more time, so unlike a pixel count it does not
      // depend on how long the browser took to paint.
      // Only whole windows count. The walk ends mid-window (FRAMES is not a multiple of
      // GPS_EVERY), and a window cut to a few frames has its fix frame -- always the biggest ease
      // step -- over a much smaller total, so its share is large however gently the map glides:
      // that truncated last window (4 frames) is what read 0.51-0.54 on a loaded runner.
      const fixShares = windows.filter((w) => w.frames === GPS_EVERY && w.total > 0).map((w) => w.onFix / w.total);
      return {
        fixShare: { worst: worst(fixShares), samples: fixShares.length },
        onFix: { worst: worst(onFixFrames), mean: mean(onFixFrames), samples: onFixFrames.length },
        between: { worst: worst(betweenFrames), mean: mean(betweenFrames), samples: betweenFrames.length },
      };
    });

    expect(result.onFix.samples, "sanity: the walk should have delivered fixes to measure").toBeGreaterThan(5);
    // The camera may move -- the walker really is walking. What it may not do is do all its
    // moving in the one frame a fix lands on. Measured as the share of each fix's movement that
    // lands on the fix frame rather than as pixels, because a pixel count grows with the time the
    // frame covers and so flaked on a loaded runner. A step puts all of it (1.0)
    // on that frame; the glide eases in, so it puts about a fifth there at most.
    expect(result.fixShare.samples, "sanity: the walk should have measured fix windows").toBeGreaterThan(5);
    expect(result.fixShare.worst, "no single fix may lurch the map").toBeLessThan(0.5);
    // And the giveaway for a step rather than motion is the ratio: before the fix, a frame
    // carrying a GPS update moved ~46x further than one between updates. Now the movement is
    // spread evenly across every frame, so the two are comparable.
    const ratio = result.onFix.mean / Math.max(result.between.mean, 0.01);
    expect(ratio, "movement should be spread across frames, not concentrated on fix frames").toBeLessThan(5);
  });

  test("heading-up selection zoom is capped at the same minimum view as the flat fit, even for a destination right next to the user", async ({ page }) => {
    // Field report ("zoom all over the place"): maxHeadingUpNavigationScale had no ceiling of
    // its own (by design -- see spec-data-rendering.md), unlike the flat fit's own `220x of
    // base` cap (applyBoundsToViewport). A destination close enough to the user asked for an
    // arbitrarily large scale, worsening on every subsequent selection, and made the walk back
    // to the nearby overview look like it zoomed out far more than it needed to. Both fits now
    // share minSelectionFitScale instead of that flat-only ceiling -- see the second field
    // report ("very zoomed out ... better slightly zoomed out but its too much") that the flat
    // 220x cap itself produced for a close selection, fixed by replacing it with a scale tied
    // to MIN_SELECTION_VIEW_METRES rather than to the whole-forest baseFitScale.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);

    const result = await page.evaluate(() => {
      state.compassHeading = 45;
      state.compassHeadingTarget = 45;
      state.renderedNavigationHeading = 45;
      state.compassLastEventAt = performance.now();

      const userPoint = state.userLocation.point;
      const o = unprojectPoint(userPoint);
      const oEast = unprojectPoint({ x: userPoint.x + 1, y: userPoint.y });
      const metresPerUnit = distanceMetres(o.latitude, o.longitude, oEast.latitude, oEast.longitude);
      // A destination 2 metres away: close enough that an uncapped fit demands a scale many
      // times the ceiling.
      const nearPoint = { x: userPoint.x + 2 / metresPerUnit, y: userPoint.y };

      // routingGraphReady: false keeps selectedRoutePoints() on the straight-line fallback, so
      // this measures the fit itself rather than depending on pathfinding against a synthetic
      // destination.
      state.routingGraphReady = false;
      state.selected = { type: "tree", item: { point: nearPoint } };

      const rect = bestVisibleCanvasRect();
      const focus = navigationFocusPoint(rect);
      return {
        scale: maxHeadingUpNavigationScale(focus, rect),
        ceiling: minSelectionFitScale(rect, state.userLocation.latitude),
      };
    });

    expect(result.scale).toBeLessThanOrEqual(result.ceiling);
  });

  test("flat selection zoom reaches a usefully close view instead of stalling at the whole-forest-scaled ceiling", async ({ page }) => {
    // Field report (desktop, no compass): "navigating to a location seems to be very zoomed
    // out". ensureUserAndSelectionVisible's fit used to be clamped only by fitToPoints' shared
    // `baseFitScale * 220` ceiling (applyBoundsToViewport) -- on this dataset that only zooms
    // in enough to show a bit over a kilometre across the screen, so a destination a few
    // metres from the user rendered as two pins a dozen screen pixels apart in the middle of
    // an otherwise empty, still forest-wide-looking view: at the camera's hardest possible
    // zoom-in, yet reading as "very zoomed out". minSelectionFitScale (js/app.js) now gives
    // this fit its own, much closer ceiling instead.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);

    const result = await page.evaluate(() => {
      const userPoint = state.userLocation.point;
      const o = unprojectPoint(userPoint);
      const oEast = unprojectPoint({ x: userPoint.x + 1, y: userPoint.y });
      const metresPerUnit = distanceMetres(o.latitude, o.longitude, oEast.latitude, oEast.longitude);
      // A destination 19 metres away -- the exact distance reported in the field.
      const nearPoint = { x: userPoint.x + 19 / metresPerUnit, y: userPoint.y };

      state.routingGraphReady = false;
      state.selected = { type: "tree", item: { point: nearPoint } };
      ensureUserAndSelectionVisible({ animate: false, force: true });

      const userScreen = worldToScreen(userPoint);
      const targetScreen = worldToScreen(nearPoint);
      return {
        scale: state.viewport.scale,
        oldCeiling: state.baseFitScale * 220,
        spanPx: Math.hypot(targetScreen.x - userScreen.x, targetScreen.y - userScreen.y),
      };
    });

    // The old whole-forest-scaled ceiling pinned every close selection to this value
    // regardless of how close the destination was -- the fit must now ask for more.
    expect(result.scale).toBeGreaterThan(result.oldCeiling);
    // And the two pins must land comfortably apart on screen, not compressed into a corner.
    expect(result.spanPx).toBeGreaterThan(60);
  });

  test("the ahead/behind anchor split only reaches an extreme when the side extent isn't the tighter constraint", async ({ page }) => {
    // Field report ("too high up on the screen ... I would expect the you and location
    // marker to be close to the modal"): balancedNavigationAnchorY splits the vertical anchor
    // purely on the route's ahead/behind *distance* ratio, with no regard for the route's own
    // left/right extent. A route that strays far enough side-to-side (a winding street a real
    // routed path can easily take, even to a nearby destination) routinely ends up with the
    // zoom bound by that side extent instead of by ahead/behind -- so the split still reserved
    // the full ahead/behind room while the side-bound, zoomed-out fit only ever used a sliver
    // of it, stranding the walker and the destination in a small cluster near one edge with
    // the rest of the reserved area empty. Measured against a real 335 m routed destination
    // (27 points, winding through real streets): as little as 11% of the reserved room used,
    // across roughly half of all possible compass headings.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    // selectedRoutePoints (js/renderer.js) checks state.routingGraph itself, not just the
    // ready flag, before it will even look at a cache override -- so the real graph must have
    // finished building before the synthetic cache below takes effect.
    await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });

    const result = await page.evaluate(() => {
      state.compassHeading = 0;
      state.compassHeadingTarget = 0;
      state.renderedNavigationHeading = 0;
      state.compassLastEventAt = performance.now();

      const userPoint = state.userLocation.point;
      const o = unprojectPoint(userPoint);
      const oNorth = unprojectPoint({ x: userPoint.x, y: userPoint.y - 1 });
      const metresPerUnit = distanceMetres(o.latitude, o.longitude, oNorth.latitude, oNorth.longitude);
      // With compassHeading 0 (no rotation), dy < 0 is "ahead" and dy > 0 is "behind" --
      // see balancedNavigationAnchorY's own rotatedY convention.
      const north = (metres) => -metres / metresPerUnit;
      const south = (metres) => metres / metresPerUnit;
      const east = (metres) => metres / metresPerUnit;

      function anchorFractionFor(sideMetres) {
        const item = { point: { x: userPoint.x, y: userPoint.y + north(200) } };
        const tail = [
          { x: userPoint.x + east(sideMetres), y: userPoint.y + south(60) },
          item.point,
        ];
        state.selected = { type: "tree", item };
        state.selectedRouteCache = {
          graph: state.routingGraph,
          target: item, fromLatitude: state.userLocation.latitude, fromLongitude: state.userLocation.longitude,
          tail, routed: true,
        };
        const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        const anchorFraction = headingUpAnchorFraction(true);
        const anchorY = balancedNavigationAnchorY(rect, anchorFraction);
        return (anchorY - rect.y) / rect.height;
      }

      // Same 200m-ahead/60m-behind reach in both cases -- only how far the route strays
      // east/west differs. 5m is negligible next to that reach (side is nowhere near
      // binding); 3000m comfortably exceeds the rect's own aspect ratio applied to the
      // ahead/behind span, so side is unambiguously the tighter constraint there.
      return { narrow: anchorFractionFor(5), sprawling: anchorFractionFor(3000) };
    });

    // Narrow: side is nowhere near binding, so the split reaches close to its full, unchanged
    // extreme (toward the bottom of the rect here, since the route is mostly ahead of the
    // walker -- see the "nothing behind" case in the comment above).
    expect(result.narrow).toBeGreaterThan(0.65);
    // Sprawling: side is now the binding constraint, so the split must no longer claim that
    // same extreme -- it should land noticeably closer to centre instead.
    expect(result.sprawling).toBeLessThan(result.narrow - 0.15);
    expect(result.sprawling).toBeLessThan(0.6);
  });
});
