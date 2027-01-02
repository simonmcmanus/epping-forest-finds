const { test, expect } = require('@playwright/test');
const { browseBesideReader, longPressCanvasPoint, setup, tapCanvasPoint, waitForUiToSettle } = require('./helpers');

// A group marker's tappable face, found from the renderer's own marker pass and geometry.
const FIND_GROUP = `(() => {
  const REQUIRE_CLEAR = false;
  const dpr = pixelRatio();
  for (const marker of buildMapMarkers(activeIconLookup(), worldToScreen)) {
    if (marker.items.length < 2) continue;
    const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
    const point = { x: box.left + 8 * dpr, y: box.top + box.height / 2 };
    const hit = findClusterHit(point);
    // A touch tap within a finger's width of the sheet is the sheet's, not the map's (isTouchTapBesidePanel).
    const canvasBox = els.canvas.getBoundingClientRect();
    const clientX = canvasBox.left + (point.x - state.canvasInsetX) / dpr, clientY = canvasBox.top + (point.y - state.canvasInsetY) / dpr;
    const besidePanel = [els.inspector, els.inspectorActions].some((panel) => {
      if (!panel || panel.hidden) return false;
      const r = panel.getBoundingClientRect();
      return r.width && r.height && clientX >= r.left - 24 && clientX <= r.right + 24 && clientY >= r.top - 24 && clientY <= r.bottom + 24;
    });
    // A lone pin drawn over the face takes the taps it covers: look for a spot of the face no pin reaches.
    const clear = !REQUIRE_CLEAR || findHit(point, screenToWorld(point.x, point.y)).type === 'none';
    if (!besidePanel && clear && hit && hit.items.length === marker.items.length && hit.items[0] === marker.items[0]) return { marker, box, point };
  }
  return null;
})()`;

test.describe('Map markers: one compact pin per group, members inside its footprint', () => {
  // The pin fades, the origin slide and the selection hold these tests sample are skipped under the suite's reduced-motion default.
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ['geolocation'], contextOptions: { reducedMotion: 'no-preference' } });

  test('group markers show the exact count up to 999, then thousands (1k+), on a compact pin with a short pointer', async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d');
      const labels = [];
      ctx.fillText = text => labels.push(text);
      drawClusterMarker(ctx, 100, 100, 12, [iconPath('tree')], 1);
      drawClusterMarker(ctx, 100, 100, 12, [iconPath('tree'), iconPath('cafe')], 1);
      drawClusterMarker(ctx, 100, 100, 124, [iconPath('tree')], 1);
      drawClusterMarker(ctx, 100, 100, 1234, [iconPath('tree')], 1);
      const box = clusterBadgeGeometry(100, 100, 12, 1);
      return { labels, gap: 100 - box.bottom, width: box.width };
    });
    expect(result.labels).toEqual(['12', '12', '124', '1k+']);
    expect(result.gap).toBeLessThanOrEqual(7);
    expect(result.width).toBeLessThan(60);
  });

  test('one-artwork and mixed groups share one silhouette, colour and count position', async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(() => {
      const draw = sources => {
        const ctx = document.createElement('canvas').getContext('2d');
        const fills = [], texts = [];
        ctx.fill = () => fills.push(ctx.fillStyle);
        ctx.stroke = () => {};
        ctx.fillText = (text, x, y) => texts.push({ x, y });
        drawClusterMarker(ctx, 100, 100, 12, sources, 1);
        return { fills, texts };
      };
      // The canvas's own reading of the keyword "white", so the pin face is compared with a colour, not hex text.
      const probe = document.createElement('canvas').getContext('2d');
      probe.fillStyle = 'white';
      return { one: draw([iconPath('tree')]), two: draw([iconPath('tree'), iconPath('cafe')]), white: probe.fillStyle };
    });
    expect(result.one.fills).toEqual(result.two.fills);
    expect(result.one.fills[0]).toBe(result.white);
    expect(result.one.texts).toEqual(result.two.texts);
  });

  test('individual and grouped pins use rounded rectangular faces with attached pointers', async ({ page }) => {
    await setup(page);
    const shapes = await page.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d');
      const capture = drawPin => {
        const corners = [], tips = [];
        ctx.arc = (x, y, radius) => corners.push({ x, y, radius });
        ctx.lineTo = (x, y) => tips.push({ x, y });
        drawPin();
        return { corners, tips };
      };
      return [capture(() => drawMapPinShape(ctx, 100, 100, 60)),
        capture(() => drawClusterMarker(ctx, 100, 100, 5, [], 1))];
    });
    for (const shape of shapes) {
      expect(shape.tips).toContainEqual({ x: 100, y: 100 });
      expect(new Set(shape.corners.slice(0, 4).map(p => p.x)).size).toBe(2);
      expect(new Set(shape.corners.slice(0, 4).map(p => p.y)).size).toBe(2);
    }
    // A group's face is the same pin silhouette, just at the full 1x size.
    const width = shape => Math.max(...shape.corners.slice(0, 4).map(p => p.x + p.radius)) - Math.min(...shape.corners.slice(0, 4).map(p => p.x - p.radius));
    expect(width(shapes[0])).toBeLessThan(width(shapes[1]));
    expect(100 - Math.max(...shapes[1].corners.slice(0, 4).map(p => p.y + p.radius))).toBeLessThanOrEqual(7);
  });

  test('a group of mixed tree species previews one generic tree chip, then its other categories, and counts every member', async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(() => {
      stopViewportAnimation();
      const oak = { commonName: 'English oak', latinName: 'Quercus robur' };
      const beech = { commonName: 'Common beech', latinName: 'Fagus sylvatica' };
      const hornbeam = { commonName: 'Hornbeam', latinName: 'Carpinus betulus' };
      const chestnut = { commonName: 'Sweet chestnut', latinName: 'Castanea sativa' };
      const at = item => ({ ...item, point: { x: 100, y: 100 } });
      const lookup = { tree: new Set([hornbeam, beech, oak, oak, beech, oak, { ...oak }, chestnut].map(at)), landmark: new Set([at({ category: 'cafe' })]),
        cow: new Set(), path: new Set(), water: new Set() };
      const markers = buildMapMarkers(lookup, p => p);
      const ctx = document.createElement('canvas').getContext('2d');
      const chip = drawClusterIconChip, labels = [], sources = [];
      ctx.fillText = text => labels.push(text);
      drawClusterIconChip = (ctx, x, y, src) => sources.push(src);
      try { drawMapMarkers(ctx, markers, p => p); }
      finally { drawClusterIconChip = chip; }
      return { markers: markers.length, sources, labels, entries: clusterPreviewEntries(markers[0]).length,
        expected: [iconPath('tree'), iconPath('cafe')] };
    });
    expect(result.markers).toBe(1);
    expect(result.sources).toEqual(result.expected);
    expect(result.entries).toBe(2);
    expect(result.labels, 'the marker keeps only its total member count as text while the hidden kinds stack visually').toEqual(['9']);
  });

  test('a group of mixed town-tree species previews the generic tree chip', async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(() => {
      const tree = (commonName) => ({ townTree: true, kind: 'ordinary', commonName, latinName: '', point: { x: 100, y: 100 } });
      const markers = buildMapMarkers({ 'town-tree': new Set([tree('Field Maple'), tree('Field Maple'), tree('Silver Birch')]) }, p => p);
      return { sources: clusterPreviewEntries(markers[0]).map(entry => entry.src), expected: [iconPath('tree')] };
    });
    expect(result.sources).toEqual(result.expected);
  });

  test('station groups retain their Underground and National Rail symbols', async ({ page }) => {
    await setup(page);
    const glyphs = await page.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d');
      const underground = drawUndergroundGlyph, rail = drawNationalRailGlyph;
      const calls = [];
      drawUndergroundGlyph = () => calls.push('underground');
      drawNationalRailGlyph = () => calls.push('rail');
      try {
        const landmark = new Set();
        ['Underground station', 'Railway station'].forEach((name, row) => {
          for (let i = 0; i < 2; i++) landmark.add({ name, category: 'station', point: { x: 100, y: 100 + row * 200 } });
        });
        const markers = buildMapMarkers({ landmark }, p => p);
        drawMapMarkers(ctx, markers, p => p);
      } finally {
        drawUndergroundGlyph = underground;
        drawNationalRailGlyph = rail;
      }
      return calls;
    });
    expect(glyphs).toEqual(['underground', 'rail']);
  });

  test('zoomed-out phone pins use the available space once their painted pins no longer overlap', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'this before/after measurement is phone-specific');
    await setup(page);
    const result = await page.evaluate(() => {
      // One below the other, 100 px apart: the full-size pins overlap, yet two zoomed-out lone pins
      // (about a third of the height) leave clear space between them.
      const item = (type, id, y) => ({ type, item: { id, commonName: 'Oak', point: { x: 0, y } } });
      const items = [item('tree', 'a', 100), item('tree', 'b', 200)];
      const lookup = { tree: new Set(), landmark: new Set(), cow: new Set(), path: new Set(), water: new Set() };
      items.forEach(({ type, item: markerItem }) => lookup[type].add(markerItem));
    const canvas = document.createElement('canvas');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const ctx = canvas.getContext('2d');
    const centre = { x: canvas.width / 2, y: canvas.height / 2 };
    const drawPin = drawItemPin;
    const measureAt = scale => {
      state.emojiScaleAnimated = scale;
      resetMarkerGroupMemory();
      settleClusterJoinAnimations();
      let drawnPins = 0;
      drawItemPin = (...args) => {
        drawnPins++;
        return drawPin(...args);
      };
      try {
        const markers = buildMapMarkers(lookup,
          point => ({ x: centre.x + point.x, y: centre.y + point.y }), 'zoomed-out-phone');
        drawMapMarkers(ctx, markers,
          point => ({ x: centre.x + point.x, y: centre.y + point.y }));
        return { individual: drawnPins, places: markers.reduce((count, marker) => count + marker.items.length, 0) };
      } finally {
        drawItemPin = drawPin;
      }
    };
      const previousScale = state.emojiScaleAnimated;
      try {
      const before = measureAt(1);
      const after = measureAt(0.3);
        return {
        beforeIndividual: before.individual,
        afterIndividual: after.individual,
        beforePlaces: before.places,
        afterPlaces: after.places,
        };
      } finally {
        state.emojiScaleAnimated = previousScale;
        resetMarkerGroupMemory();
      }
    });
    expect(result.beforePlaces).toBe(2);
    expect(result.afterPlaces).toBe(2);
    expect(result.beforeIndividual).toBe(0);
    expect(result.afterIndividual).toBe(2);
    expect(result.afterIndividual - result.beforeIndividual,
      'zooming out exposes two places that fit beside the smaller pins').toBe(2);
  });

  // Records what draw() really paints on a settled frame and derives each rectangle from the
  // renderer's own geometry.
  const MEASURE_OVERLAPS = `(() => {
    settleClusterJoinAnimations();
    const dpr = pixelRatio();
    const drawnGroup = drawClusterMarker, drawnPin = drawItemPin;
    const drawn = [];
    drawClusterMarker = (ctx, x, y, count, sources, d, scale = 1) => {
      drawn.push({ ...clusterMarkerRect(x, y, count, dpr, scale), count });
      return drawnGroup(ctx, x, y, count, sources, d, scale);
    };
    drawItemPin = (ctx, type, item, x, y, size) => {
      drawn.push({ ...clusterMarkerRect(x, y, 1, dpr, size / (MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED * dpr)), count: 1 });
      return drawnPin(ctx, type, item, x, y, size);
    };
    try { draw(); } finally { drawClusterMarker = drawnGroup; drawItemPin = drawnPin; }
    let overlaps = 0;
    for (let i = 0; i < drawn.length; i++) {
      for (let j = i + 1; j < drawn.length; j++) {
        const a = drawn[i], b = drawn[j];
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlaps++;
      }
    }
    return { markers: drawn.length, groups: drawn.filter(m => m.count > 1).length, overlaps };
  })()`;

  // The rule every marker keeps: no lone pin is covered by another marker (they overlap by no more than the
  // 2 CSS px overlap threshold; two clusters may overlap), every place is in exactly one marker, and a tap on any
  // group's face opens a group. Built fresh on its own memory key, so remembered members (kept
  // until clearly separated while zooming) do not blur it.
  const MEASURE_FOOTPRINT = `(() => {
    const dpr = pixelRatio();
    const toScreen = tiltActive() ? worldToScreenForOverlayTilted
      : nearbyHeadingUpActive() ? worldToScreenForOverlay : worldToScreen;
    const tiltedView = tiltActive() || nearbyHeadingUpActive();
    const markers = buildMapMarkers(activeIconLookup(), toScreen, 'e2e-footprint', tiltedView);
    _markerMemory.delete('e2e-footprint');
    let covered = 0, members = 0, groups = 0, unopenable = 0;
    const seen = new Set();
    const painted = markers.map(marker => markerPaintedRects(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr,
      marker.items.length > 1 ? (tiltedView ? Math.max(0.65, tiltPinScale(marker.worldPt)) : 1) : markerLoneScale(marker.items[0], tiltedView)));
    const depth = (a, b) => Math.min(Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    for (let i = 0; i < markers.length; i++) {
      for (let j = i + 1; j < markers.length; j++) {
        // Two clusters may overlap where a big chain was cut into neighbours; a lone pin is never under anything.
        if (markers[i].items.length > 1 && markers[j].items.length > 1) continue;
        if (painted[i].some(a => painted[j].some(b => depth(a, b) > 2 * dpr + 0.01))) covered++;
      }
    }
    for (const marker of markers) {
      for (const item of marker.items) {
        members++;
        seen.add(item);
      }
      if (marker.items.length > 1) groups++;
    }
    // The tap check runs on the markers the map is really drawn from (with their memory).
    for (const marker of mapMarkersForHit(toScreen, tiltActive() || nearbyHeadingUpActive())) {
      if (marker.items.length < 2) continue;
      const scale = tiltActive() ? Math.max(0.65, tiltPinScale(marker.worldPt)) : 1;
      const face = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr, scale);
      const hit = findClusterHit({ x: face.left + face.width / 2, y: face.top + face.height / 2 });
      if (!hit || hit.items.length < 2) unopenable++;
    }
    return { markers: markers.length, groups, members, distinct: seen.size, covered, unopenable };
  })()`;

  function expectFootprintRule(view, label) {
    expect(view.covered, `${label}: painted pointers covered by another`).toBe(0);
    expect(view.members, `${label}: every place is in exactly one marker`).toBe(view.distinct);
    expect(view.unopenable, `${label}: a tap on a group's face opens a group, not a pin under it`).toBe(0);
  }

  test('no painted pointer is covered by another, at the default view and after zooming in and out', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    const seen = [];
    for (const factor of [1, 0.45, 2.2]) {
      const view = await page.evaluate(`((factor) => {
        stopViewportAnimation();
        const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
        const world = screenToWorld(centre.x, centre.y);
        state.viewport.scale *= factor;
        for (let i = 0; i < 2; i++) {
          const now = worldToScreen(world);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
        state.emojiScaleAnimated = zoomEmojiScaleTarget();
        return { ...${MEASURE_OVERLAPS}, ...${MEASURE_FOOTPRINT} };
      })(${factor})`);
      seen.push(view);
      expectFootprintRule(view, `zoom x${factor}`);
      expect(view.markers, `zoom x${factor}: something is drawn`).toBeGreaterThan(0);
    }
    expect(seen.some(view => view.groups > 0), 'the busy views do group things').toBe(true);
  });

  test('no painted pointer is covered by another in the heading-up 3D view', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    const view = await page.evaluate(`(() => {
      stopViewportAnimation();
      state.compassHeading = state.compassHeadingTarget = state.renderedNavigationHeading = 0;
      state.compassLastEventAt = performance.now();
      state.map3dEnabled = true;
      state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
      alignHeadingUpNavigationViewport({ force: true });
      const result = { ...${MEASURE_OVERLAPS}, ...${MEASURE_FOOTPRINT} };
      return { ...result, tilted: tiltActive() };
    })()`);
    expect(view.tilted).toBe(true);
    expect(view.markers, 'something is drawn').toBeGreaterThan(0);
    expectFootprintRule(view, 'heading-up 3D');
  });

  // Paints one flat frame, recording every marker rectangle and the real extent of the "You" text.
  const MEASURE_YOU_LABEL = `(() => {
    // The label is opt-in now: the interaction suite covers the dot tap itself, while these tests
    // exercise the label's placement once it has been enabled.
    state.userLabelVisible = true;
    settleClusterJoinAnimations();
    const dpr = pixelRatio();
    const drawnGroup = drawClusterMarker, drawnPin = drawItemPin;
    const rects = [];
    drawClusterMarker = (ctx, x, y, count, sources, d, scale = 1) => {
      rects.push(...markerPaintedRects(x, y, count, dpr, scale));
      return drawnGroup(ctx, x, y, count, sources, d, scale);
    };
    drawItemPin = (ctx, type, item, x, y, size) => {
      rects.push(...markerPaintedRects(x, y, 1, dpr, size / (MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED * dpr)));
      return drawnPin(ctx, type, item, x, y, size);
    };
    const overlay = els.overlayCanvas.getContext('2d');
    let label = null;
    overlay.fillText = function (text, x, y) {
      if (text === 'You') {
        const m = this.measureText(text);
        label = { left: x - m.actualBoundingBoxLeft, right: x + m.actualBoundingBoxRight, top: y - m.actualBoundingBoxAscent, bottom: y + m.actualBoundingBoxDescent };
      }
      return CanvasRenderingContext2D.prototype.fillText.apply(this, arguments);
    };
    try {
      draw();
    } finally { drawClusterMarker = drawnGroup; drawItemPin = drawnPin; delete overlay.fillText; }
    const covered = label ? rects.filter(r => label.left < r.right && r.left < label.right && label.top < r.bottom && r.top < label.bottom).length : -1;
    const dot = worldToScreen(state.userLocation.point);
    // Distance from the dot's centre to the nearest edge of the label box.
    const gap = label ? Math.hypot(Math.max(label.left - dot.x, 0, dot.x - label.right), Math.max(label.top - dot.y, 0, dot.y - label.bottom)) : null;
    return { markers: rects.length, labelDrawn: Boolean(label), covered, side: _userLabelSide, gap, dpr };
  })()`;

  test('the enabled You label never touches a marker and stays beside the dot, at the default view and after zooming', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    let shown = 0;
    for (const factor of [1, 0.45, 2.2]) {
      const view = await page.evaluate(`((factor) => {
        stopViewportAnimation();
        const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
        const world = screenToWorld(centre.x, centre.y);
        state.viewport.scale *= factor;
        for (let i = 0; i < 2; i++) {
          const now = worldToScreen(world);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
        state.emojiScaleAnimated = zoomEmojiScaleTarget();
        resetMarkerGroupMemory();
        if (${factor} === 1) {
          // Pins may now stand beside the dot instead of being absorbed into a group, so the spot
          // the reader happens to be on can be hemmed in on all four sides. This test is about the
          // label's placement, so stand the user on the nearest spot with a pin-free margin around
          // it (the crowded-dot case has its own tests below).
          const dpr = pixelRatio();
          const rects = buildMapMarkers(activeIconLookup(), worldToScreen).flatMap((m) =>
            markerPaintedRects(m.screenPt.x, m.screenPt.y, m.items.length, dpr, m.items.length > 1 ? 1 : mapEmojiScale()));
          const home = worldToScreen(state.userLocation.point);
          const margin = 45 * dpr;
          const clear = (x, y) => !rects.some((r) => x + margin > r.left && x - margin < r.right && y + margin > r.top && y - margin < r.bottom);
          let best = null;
          for (let dx = -300; dx <= 300; dx += 15) for (let dy = -300; dy <= 300; dy += 15) {
            const x = home.x + dx * dpr, y = home.y + dy * dpr;
            if (x < margin || y < margin || x > state.canvasLogicalWidth - margin || y > state.canvasLogicalHeight - margin || !clear(x, y)) continue;
            const d = Math.hypot(dx, dy);
            if (!best || d < best.d) best = { x, y, d };
          }
          if (best) state.userLocation = { ...state.userLocation, point: screenToWorld(best.x, best.y) };
        }
        return ${MEASURE_YOU_LABEL};
      })(${factor})`);
      if (factor === 1) expect(view.labelDrawn, 'a free side exists at the default view, so the label is drawn').toBe(true);
      if (!view.labelDrawn) continue;
      shown += 1;
      expect(view.covered, `zoom x${factor}: markers over the You label`).toBe(0);
      // The pill's horizontal inset is part of the gap between the puck and the visible glyph.
      expect(view.gap, `zoom x${factor}: the label sits beside the dot`).toBeLessThanOrEqual(20 * view.dpr);
    }
    expect(shown, 'the label is drawn in at least one of the views').toBeGreaterThan(0);
  });

  test('the You label steps aside when a marker stands right beside the user', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    const view = await page.evaluate(`(() => {
      stopViewportAnimation();
      const dpr = pixelRatio();
      const marker = buildMapMarkers(activeIconLookup(), worldToScreen).reduce((a, b) => (a.screenPt.x <= b.screenPt.x ? a : b));
      // The user stands just left of the marker's face, level with it: the default right-hand label
      // would land on the marker, while the other three sides are clear.
      const face = clusterMarkerRect(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr, marker.items.length > 1 ? 1 : mapEmojiScale());
      const dot = { x: face.left - 15 * dpr, y: (face.top + face.bottom) / 2 };
      state.userLocation = { ...state.userLocation, point: screenToWorld(dot.x, dot.y) };
      return ${MEASURE_YOU_LABEL};
    })()`);
    expect(view.labelDrawn).toBe(true);
    expect(view.covered, 'markers over the You label').toBe(0);
    expect(view.gap).toBeLessThanOrEqual(20 * view.dpr);
    expect(view.side, 'the label moved off the covered right side').not.toBe('right');
  });

  test('the You label is left out when markers cover every side of the dot', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    const view = await page.evaluate(`(() => {
      stopViewportAnimation();
      const dpr = pixelRatio();
      const marker = buildMapMarkers(activeIconLookup(), worldToScreen).find(m => m.items.length > 1);
      // The user stands in the middle of a group's face: right, left, below and above all touch it.
      const face = clusterMarkerRect(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr, 1);
      state.userLocation = { ...state.userLocation, point: screenToWorld((face.left + face.right) / 2, (face.top + face.bottom) / 2) };
      return ${MEASURE_YOU_LABEL};
    })()`);
    expect(view.labelDrawn, 'no label when every side is covered').toBe(false);
  });

  test('once the opening camera move has landed, the markers are exactly a fresh layout at that camera', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    const result = await page.evaluate(() => {
      const shape = (markers) => markers.map(m => `${Math.round(m.screenPt.x)},${Math.round(m.screenPt.y)}:${m.items.length}`).sort();
      // Seed a remembered layout, then exercise the synchronous programmatic-camera landing
      // path. It must clear that memory just like an animated landing does.
      resetMarkerGroupMemory();
      buildActiveMapMarkers(worldToScreen);
      moveCamera({ ...state.viewport }, 0);
      const settled = shape(buildActiveMapMarkers(worldToScreen));
      resetMarkerGroupMemory();
      const fresh = shape(buildActiveMapMarkers(worldToScreen));
      return { settled, fresh };
    });
    expect(result.fresh.length, 'something is drawn').toBeGreaterThan(0);
    expect(result.settled).toEqual(result.fresh);
  });

  test('a programmatic camera move that lands leaves exactly a fresh layout, however the camera got there', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    const result = await page.evaluate(() => new Promise((resolve) => {
      stopViewportAnimation();
      const home = { ...state.viewport };
      const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
      // A user-style zoom out and back in builds groups with memory.
      for (const factor of [0.8, 0.6, 0.45, 0.6, 0.8, 1.15, 1]) {
        const world = screenToWorld(centre.x, centre.y);
        state.viewport.scale *= factor;
        const now = worldToScreen(world);
        state.viewport.tx += centre.x - now.x;
        state.viewport.ty += centre.y - now.y;
        buildActiveMapMarkers(worldToScreen);
      }
      const shape = (markers) => markers.map(m => `${Math.round(m.screenPt.x)},${Math.round(m.screenPt.y)}:${m.items.length}`).sort();
      moveCamera({ scale: home.scale * 1.37, tx: home.tx, ty: home.ty }, 300, () => {
        const settled = shape(buildActiveMapMarkers(worldToScreen));
        resetMarkerGroupMemory();
        resolve({ settled, fresh: shape(buildActiveMapMarkers(worldToScreen)) });
      });
    }));
    expect(result.fresh.length, 'something is drawn').toBeGreaterThan(0);
    expect(result.settled).toEqual(result.fresh);
  });

  test('the user dot is behind every pin while its label is painted afterward, flat and heading-up', async ({ page }) => {
    await setup(page);
    const order = await page.evaluate(() => {
      stopViewportAnimation();
      const markers = drawMapMarkers, user = drawUser;
      const events = [];
      drawMapMarkers = (...args) => { events.push('pins'); return markers(...args); };
      drawUser = (...args) => { events.push(args[3] || 'all'); return user(...args); };
      try {
        draw();
        const flat = events.splice(0);
        state.compassHeading = state.compassHeadingTarget = state.renderedNavigationHeading = 0;
        state.compassLastEventAt = performance.now();
        state.map3dEnabled = true;
        state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
        alignHeadingUpNavigationViewport({ force: true });
        draw();
        return { flat, tilted: events.splice(0), tiltActive: tiltActive() };
      } finally {
        drawMapMarkers = markers;
        drawUser = user;
      }
    });
    expect(order.tiltActive).toBe(true);
    expect(order.flat).toEqual(['dot', 'pins', 'label']);
    expect(order.tilted).toEqual(['dot', 'pins', 'label']);
  });

  test('tapping a cluster that reads as one kind opens its members (at least 90% of that kind), and the badge count matches the list and map', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    const target = await page.evaluate(() => {
      stopViewportAnimation();
      const dpr = pixelRatio();
      for (const marker of buildMapMarkers(activeIconLookup(), worldToScreen)) {
        // Clusters are per kind: pick one that reads as a kind, so what opens is mostly that kind.
        if (marker.items.length < 2 || marker.kind === '_mixed') continue;
        const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
        // Neighbouring clusters may overlap at the seam: find a spot on this face that opens it.
        for (let x = box.left + 8 * dpr; x < box.left + box.width - 4 * dpr; x += 4 * dpr) {
          const point = { x, y: box.top + box.height / 2 };
          const hit = findClusterHit(point);
          if (hit && hit.items.length === marker.items.length && hit.items[0] === marker.items[0]) {
            return { point, count: marker.items.length, kind: marker.kind };
          }
        }
      }
      return null;
    });
    expect(target, 'a single-kind cluster is on screen at the default view').not.toBeNull();
    await tapCanvasPoint(page, target.point);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(target.count);
    expect(await page.evaluate((kind) => { let own = 0, all = 0; for (const [type, items] of Object.entries(state.clusterExpanded.itemsByType)) for (const item of items) { all += 1; if (clusterKindOf(type, item) === kind) own += 1; } return own / all; }, target.kind), 'at least 90% of the opened members are of the cluster\'s kind').toBeGreaterThanOrEqual(0.9);
    await waitForUiToSettle(page);
    const shown = await page.evaluate(() => {
      const lookup = activeIconLookup();
      return {
        onMap: ['tree', 'landmark', 'cow', 'path', 'water'].reduce((n, type) => n + lookup[type].size, 0),
        inList: document.querySelectorAll('#inspectorBody .nearest-item').length,
        listCap: state.nearestItemsCount,
      };
    });
    expect(shown.onMap, 'the map shows exactly the badge count').toBe(target.count);
    // The Nearby list always stops at the nearest-N cap, so a group bigger than that lists the cap.
    expect(shown.inList, 'the list shows the group, up to its usual cap').toBe(Math.min(target.count, shown.listCap));
  });

  // A pointer is never hidden under a badge: a place whose pin would be touched by a badge's face joins
  // that badge instead (the painted-overlap rule above). So every spot on a badge's face opens that badge.
  const SCAN_BADGE_FACES = `(() => {
    const dpr = pixelRatio();
    const groups = buildActiveMapMarkers(worldToScreen).filter(m => m.items.length > 1);
    let spots = 0, wrongTap = 0;
    for (const marker of groups) {
      const face = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
      for (let y = face.top + 2 * dpr; y < face.top + face.height; y += 4 * dpr) {
        for (let x = face.left + 2 * dpr; x < face.left + face.width; x += 4 * dpr) {
          // Faces may abut or overlap by the 2 CSS px threshold and a tap pads its face, so a spot that
          // another face also claims can fairly open either: judge only spots this face alone claims.
          const spot = { x, y };
          const claimed = groups.filter(g => clusterBadgeContains(spot, g.screenPt.x, g.screenPt.y, g.items.length, dpr));
          if (claimed.length !== 1) continue;
          spots++;
          const hit = findClusterHit(spot);
          if (!hit || hit.items[0] !== marker.items[0] || hit.items.length !== marker.items.length) wrongTap++;
        }
      }
    }
    return { faces: groups.length, spots, wrongTap };
  })()`;

  test('every spot on a badge face opens that badge, at several zooms', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    let faces = 0;
    for (const factor of [1, 1.6, 2.5, 4]) {
      const scan = await page.evaluate(`((factor) => {
        stopViewportAnimation();
        const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
        const world = screenToWorld(centre.x, centre.y);
        state.viewport.scale *= factor;
        for (let i = 0; i < 2; i++) {
          const now = worldToScreen(world);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
        state.emojiScaleAnimated = zoomEmojiScaleTarget();
        resetMarkerGroupMemory();
        settleClusterJoinAnimations();
        draw();
        return ${SCAN_BADGE_FACES};
      })(${factor})`);
      faces += scan.faces;
      expect(scan.wrongTap, `zoom x${factor}: a tap on a face opens another marker`).toBe(0);
      expect(scan.faces === 0 || scan.spots > 0, `zoom x${factor}: faces were actually probed`).toBe(true);
    }
    expect(faces, 'the views do show badges').toBeGreaterThan(0);
  });

  test('adjacent groups paint a faint footprint beneath their faces, and a long press inside it is an open-ground press', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    // Zoom in about the centre, step by step, to the first camera at which the one big badge has split
    // into two groups sitting close together; the data fixes which step that is, so the journey is the
    // same every run.
    const sceneOnce = () => page.evaluate(`(() => {
      stopViewportAnimation();
      const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
      const world = screenToWorld(centre.x, centre.y);
      // Only the groups the canvas paints a footprint for (their badge near it).
      const footprints = () => markerFootprints(buildActiveMapMarkers(worldToScreen), worldToScreenFlat,
        tiltActive() ? tiltProjectScreenPoint : p => p).flatMap(f => f.polygons.map(points => ({ marker: f.marker, points }))).filter(({ marker }) => isNearCanvas(marker.screenPt, 84 * pixelRatio()));
      for (let step = 0; step < 60; step++) {
        if (footprints().length >= 2) break;
        // Zoom in on the biggest group, as a user pinching on it would, so it splits into the groups it holds.
        const biggest = buildActiveMapMarkers(worldToScreen).sort((x, y) => y.items.length - x.items.length)[0];
        const target = biggest ? biggest.worldPt : world;
        state.viewport.scale *= 1.25;
        for (let i = 0; i < 2; i++) {
          const now = worldToScreen(target);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
        state.emojiScaleAnimated = zoomEmojiScaleTarget();
        resetMarkerGroupMemory();
      }
      const list = footprints();
      const markers = buildActiveMapMarkers(worldToScreen);
      const rects = markers.map(m => clusterMarkerRect(m.screenPt.x, m.screenPt.y, m.items.length, pixelRatio(),
        m.items.length > 1 ? 1 : mapEmojiScale()));
      const free = (x, y) => {
        const pad = 12 * pixelRatio();
        // Stay in the canvas's upper-left quarter: the canvas is re-laid after the first frame, and only that
        // part is on it before and after.
        if (x < pad || y < pad || x > els.canvas.width / 2 - pad || y > els.canvas.height / 2 - pad) return false;
        // And on the part of the map the sheet leaves open, where a finger reaches the canvas.
        // A touch tap within a finger's width of the sheet is the sheet's, not the map's (isTouchTapBesidePanel).
        const canvasBox = els.canvas.getBoundingClientRect();
        const clientX = canvasBox.left + (x - state.canvasInsetX) / pixelRatio(), clientY = canvasBox.top + (y - state.canvasInsetY) / pixelRatio();
        for (const panel of [els.inspector, els.inspectorActions]) {
          if (!panel || panel.hidden) continue;
          const r = panel.getBoundingClientRect();
          if (r.width && r.height && clientX >= r.left - 24 && clientX <= r.right + 24 && clientY >= r.top - 24 && clientY <= r.bottom + 24) return false;
        }
        const open = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        if (x < open.x + pad || y < open.y + pad || x > open.x + open.width - pad || y > open.y + open.height - pad) return false;
        if (rects.some(r => x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad)) return false;
        const screen = { x, y };
        const world = screenToWorld(x, y);
        return !findClusterHit(screen) && findHit(screen, world).type === 'none' && !findMapLabelHit(screen);
      };
      const inside = (pts, x, y) => {
        let on = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const a = pts[i], b = pts[j];
          if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) on = !on;
        }
        return on;
      };
      const pointInside = (pts, x, y) => {
        let on = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const a = pts[i], b = pts[j];
          if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) on = !on;
        }
        return on;
      };
      // Every member's pin head (just inside its corners) lies within its own group's footprint.
      const head = pinHeadExtent(pixelRatio(), mapEmojiScale());
      const proj = tiltActive() ? tiltProjectScreenPoint : p => p;
      // A head is cut off only where a neighbouring cluster's cell begins, so its member's own point and the middle of
      // its head are what must be covered, by one of its cluster's per-cell polygons.
      let coveredMembers = 0, allMembers = 0;
      for (const { marker } of list) for (const item of marker.items) {
        const a = proj(worldToScreenFlat(item.point));
        allMembers++;
        if (list.some(f => f.marker === marker && pointInside(f.points, a.x, a.y))) coveredMembers++;
      }
      const headsCovered = coveredMembers === allMembers;
      let point = null;
      for (const { marker, points } of list) {
        // A footprint is only painted while its group is near the canvas (drawMapMarkers).
        if (!isNearCanvas(marker.screenPt, 84 * pixelRatio())) continue;
        const xs = points.map(p => p.x), ys = points.map(p => p.y);
        for (let y = Math.min(...ys); y <= Math.max(...ys) && !point; y += 3) {
          for (let x = Math.min(...xs); x <= Math.max(...xs); x += 3) {
            // Well inside one footprint only: not on its outline, and not where two footprints overlap.
            const m = 5 * pixelRatio();
            const well = (pts) => [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]].every(([dx, dy]) => inside(pts, x + dx, y + dy));
            if (well(points) && list.filter(f => inside(f.points, x, y)).length === 1 && free(x, y)) { point = { x, y }; break; }
          }
        }
        if (point) break;
      }
      return { count: list.length, point, headsCovered };
    })()`);
    // Zoom on further, a step at a time, until a footprint has open ground well inside it that a finger can reach
    // (clear of the sheet), as a user looking for a spot to tap would.
    let scene = await sceneOnce();
    for (let extra = 0; extra < 30 && !scene.point; extra++) {
      await page.evaluate(() => {
        const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
        const biggest = buildActiveMapMarkers(worldToScreen).sort((x, y) => y.items.length - x.items.length)[0];
        const target = biggest ? biggest.worldPt : screenToWorld(centre.x, centre.y);
        state.viewport.scale *= 1.25;
        for (let i = 0; i < 2; i++) {
          const now = worldToScreen(target);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
        state.emojiScaleAnimated = zoomEmojiScaleTarget();
        resetMarkerGroupMemory();
      });
      scene = await sceneOnce();
    }
    expect(scene.count, 'two close groups both draw a footprint').toBeGreaterThanOrEqual(2);
    expect(scene.headsCovered, 'every member pin head sits inside its group footprint, none on bare ground').toBe(true);
    expect(scene.point, 'an open-ground spot inside a footprint, away from every face').not.toBeNull();

    const painted = await page.evaluate(`((point) => {
      const events = [];
      const proto = CanvasRenderingContext2D.prototype;
      const fill = proto.fill, face = drawClusterMarker, paintGroups = drawGroupFootprints;
      let without, footprintPainted;
      // Adaptive canvas resolution can change between draw() calls. Sample the same
      // backing pixel immediately before and after the real footprint paint, in one frame.
      const sample = ctx => Array.from(ctx.getImageData(Math.round(point.x), Math.round(point.y), 1, 1).data);
      drawGroupFootprints = function (ctx, ...args) {
        without = sample(ctx);
        const result = paintGroups.call(this, ctx, ...args);
        footprintPainted = sample(ctx);
        return result;
      };
      // The colours a footprint outline could be drawn in, as the canvas reports them.
      const probe = document.createElement('canvas').getContext('2d');
      const outlines = new Set(CLUSTER_KINDS.concat('_mixed').map((kind) => { probe.strokeStyle = clusterKindStroke(kind); return probe.strokeStyle; }));
      const stroke = proto.stroke;
      proto.stroke = function (...args) {
        if (outlines.has(this.strokeStyle)) events.push('outline');
        return stroke.apply(this, args);
      };
      proto.fill = function (...args) {
        if ((this.fillStyle === MP.footprint || Object.values(CLUSTER_KIND_COLOURS).includes(this.fillStyle)) && this.globalAlpha > 0 && this.globalAlpha < 0.2) events.push('footprint');
        return fill.apply(this, args);
      };
      drawClusterMarker = (...args) => { events.push('face'); return face(...args); };
      try {
        draw();
        const withFootprint = sample(els.canvas.getContext('2d'));
        return { order: events.slice(), withFootprint, without, footprintPainted };
      } finally {
        proto.fill = fill;
        proto.stroke = stroke;
        drawClusterMarker = face;
        drawGroupFootprints = paintGroups;
      }
    })(${JSON.stringify(scene.point)})`);
    expect(painted.order.filter(e => e === 'outline'), 'no unopened footprint is outlined').toEqual([]);
    const firstFace = painted.order.indexOf('face');
    expect(painted.order.filter(e => e === 'footprint').length).toBeGreaterThanOrEqual(2);
    expect(firstFace).toBeGreaterThan(-1);
    expect(painted.order.lastIndexOf('footprint'), 'every footprint is painted before the first face').toBeLessThan(firstFace);
    expect(painted.without, 'the real footprint paint was sampled').toHaveLength(4);
    expect(painted.withFootprint, 'the footprint tint remains visible after the faces paint').toEqual(painted.footprintPainted);
    const channelSum = px => px[0] + px[1] + px[2];
    // Each kind is tinted in its own hue, so the ground changes colour rather than only darkening: it must change, and only a little.
    expect(Math.abs(channelSum(painted.without) - channelSum(painted.withFootprint)), 'the ground inside the footprint is tinted').toBeGreaterThan(0);
    expect(Math.abs(channelSum(painted.without) - channelSum(painted.withFootprint)), 'only very slightly').toBeLessThan(120);

    await page.evaluate(() => draw());
    await longPressCanvasPoint(page, scene.point);
    await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
    expect(await page.evaluate(() => state.clusterExpanded)).toBeNull();
  });

  test('a group marker opens its members when tapped on either side of the count', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    const target = await page.evaluate(() => {
      stopViewportAnimation();
      const dpr = pixelRatio();
      // Neighbouring clusters may overlap at the seam: take a group whose face opens it at both ends of the count.
      for (const marker of buildMapMarkers(activeIconLookup(), worldToScreen)) {
        if (marker.items.length < 2) continue;
        const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
        const opens = (x, y) => { const h = findClusterHit({ x, y }); return h && h.items.length === marker.items.length && h.items[0] === marker.items[0] && ['none', 'road'].includes(findHit({ x, y }, screenToWorld(x, y)).type); };
        // Any row of the face will do (a road or pin showing through one row is not the cluster's fault).
        for (let y = box.top + box.height / 2; y < box.top + box.height - 2 * dpr; y += 3 * dpr) {
          const left = { x: box.left + 8 * dpr, y }, right = { x: box.left + box.width - 8 * dpr, y };
          if (opens(left.x, y) && opens(right.x, y)) return { point: left, count: marker.items.length };
        }
      }
      return null;
    });
    expect(target).not.toBeNull();
    await tapCanvasPoint(page, target.point);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(target.count);
  });

  // Records, every animation frame, what a user would see: the shared pin fade, whether grouping is
  // paused, whether any camera leg or slide is still running, how many marker layouts have been built
  // and how many pins were painted that frame.
  async function recordFlight(page) {
    await page.evaluate(() => {
      window.__flight = [];
      window.__builds = 0;
      window.__painted = 0;
      const build = window.buildMapMarkers;
      window.buildMapMarkers = function countedBuild(...args) { window.__builds += 1; return build.apply(this, args); };
      for (const name of ['drawItemPin', 'drawClusterMarker']) {
        const original = window[name];
        window[name] = function recordedPaint(...args) { window.__painted += 1; return original.apply(this, args); };
      }
      // One reading of what is on screen now. The fade is wall-clock driven, so a frame loop alone can
      // step over its low point on a slow frame; a caller that acts on the fade takes a reading itself.
      window.__sampleFlight = () => {
        window.__flight.push({
          fade: mapPinFadeOpacity(),
          paused: markerGroupingPaused(),
          moving: state.viewportAnimationTo != null || nearbyOriginTransitionActive(),
          builds: window.__builds,
          painted: window.__painted,
        });
        window.__painted = 0;
      };
      // The reveal starts the moment the last leg lands. Reading there (before it begins) pins the
      // fade's low point and the landing to the transition itself, not to which frames happened to run.
      const reveal = window.revealMapPinsAfterZoom;
      window.revealMapPinsAfterZoom = function sampledReveal(...args) {
        window.__sampleFlight();
        return reveal.apply(this, args);
      };
      const sample = () => {
        window.__sampleFlight();
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
  }

  // Taps the badge from inside the page and reads the flight in the same task, so the sample that
  // opens the flight (paused, camera moving) never depends on a frame or a Playwright round trip.
  async function tapAndSampleFlight(page, point) {
    await page.evaluate((target) => {
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rect = (els.mapStage || canvas).getBoundingClientRect();
      const dpr = pixelRatio();
      const clientX = rect.left + (target.x - state.canvasInsetX) / dpr;
      const clientY = rect.top + (target.y - state.canvasInsetY) / dpr;
      window.__sampleFlight(); // the resting set, fully visible, before the tap
      for (const type of ['pointerdown', 'pointerup']) {
        canvas.dispatchEvent(new PointerEvent(type, { pointerId: 2001, clientX, clientY, bubbles: true, cancelable: true, pointerType: 'touch' }));
      }
      window.__sampleFlight();
    }, point);
  }

  async function findGroupOnScreen(page, { smallest = false, central = false } = {}) {
    const build = 'buildMapMarkers(activeIconLookup(), worldToScreen)';
    expect(FIND_GROUP, 'FIND_GROUP builds the markers the way this helper expects').toContain(build);
    // central: the badge nearest the middle of the open map, which a flight toward it barely moves (a badge near an
    // edge would be carried off the canvas by the zoom).
    const centre = 'const c = bestVisibleCanvasRect(); const cx = c.x + c.width / 2, cy = c.y + c.height / 2;';
    const find = central
      ? FIND_GROUP.replace('REQUIRE_CLEAR = false', 'REQUIRE_CLEAR = true').replace(build, `(() => { ${centre} return ${build}.filter(m => m.items.length >= 10).sort((a, b) => Math.hypot(a.screenPt.x - cx, a.screenPt.y - cy) - Math.hypot(b.screenPt.x - cx, b.screenPt.y - cy)); })()`)
      : smallest
        ? FIND_GROUP.replace(build, `${build}.sort((a, b) => a.items.length - b.items.length)`)
        : FIND_GROUP;
    const target = await page.evaluate(`(() => {
      stopViewportAnimation();
      const found = ${find};
      return found ? { point: found.point, count: found.marker.items.length } : null;
    })()`);
    expect(target).not.toBeNull();
    return target;
  }

  // The pins are never faded, however long the flight takes.
  function expectNeverFaded(fades) {
    expect(Math.min(...fades), `pin opacity ${JSON.stringify(fades.map((f) => +f.toFixed(2)))} should stay full`).toBe(1);
  }

  test('tapping a cluster keeps the old pins painted and regroups nothing during the staged flight, then swaps in the fresh set after the last leg lands', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    const target = await findGroupOnScreen(page);
    await recordFlight(page);
    await tapAndSampleFlight(page, target.point);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(target.count);
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && !state.viewportAnimationTo && mapPinFadeOpacity() === 1)).toBe(true);
    await waitForUiToSettle(page);
    const flight = await page.evaluate(() => window.__flight);

    const started = flight.findIndex((f) => f.paused);
    const landed = flight.findIndex((f, i) => i > started && !f.paused);
    expect(started, 'the pause begins with the tap').toBeGreaterThanOrEqual(0);
    expect(landed, 'and ends once').toBeGreaterThan(started);
    const during = flight.slice(started, landed);
    expect(during.every((f) => f.builds === during[0].builds), 'no regrouped set is built while any leg or the slide is running').toBe(true);
    expect(during.some((f) => f.moving), 'the camera really was moving').toBe(true);
    expect(flight.slice(landed).every((f) => !f.paused), 'no second pause or flicker after it lands').toBe(true);
    expect(flight.slice(landed).every((f) => !f.moving), 'the pause outlasts every leg: nothing is still flying once it ends').toBe(true);
    expectNeverFaded(flight.map((f) => f.fade));
    expect(during.reduce((n, f) => n + f.painted, 0), 'pins are painted during the flight').toBeGreaterThan(0);
    const last = flight[flight.length - 1];
    expect(last.fade, 'fully visible at the end').toBe(1);
    expect(flight.slice(landed).reduce((n, f) => n + f.painted, 0), 'the fresh set is painted after landing').toBeGreaterThan(0);
  });

  test('tapping a cluster and going Back mid-flight keeps the pins visible and ends with the correct fresh set', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    const before = await page.evaluate(() => ({ anchor: state.nearbyAnchor, clusterExpanded: Boolean(state.clusterExpanded) }));
    const target = await findGroupOnScreen(page);
    await recordFlight(page);
    // Tap and, a few frames later, Back in one page task chain: a Playwright round trip alone can
    // outlast the whole flight on a slow device, so the "mid-flight" must not depend on it.
    const midFlight = await page.evaluate((point) => {
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rect = (els.mapStage || canvas).getBoundingClientRect();
      const dpr = pixelRatio();
      const clientX = rect.left + (point.x - state.canvasInsetX) / dpr;
      const clientY = rect.top + (point.y - state.canvasInsetY) / dpr;
      window.__sampleFlight(); // the resting set, fully visible, before the tap
      for (const type of ['pointerdown', 'pointerup']) {
        canvas.dispatchEvent(new PointerEvent(type, { pointerId: 2001, clientX, clientY, bubbles: true, cancelable: true, pointerType: 'touch' }));
      }
      // Still the same task as the tap: no frame has run, so the flight has provably just begun.
      const inFlight = markerGroupingPaused() && (state.viewportAnimationTo != null || nearbyOriginTransitionActive());
      window.__sampleFlight();
      history.back();
      return { inFlight, expanded: state.clusterExpanded?.items.length };
    }, target.point);
    expect(midFlight.expanded, 'the tap expanded the group').toBe(target.count);
    expect(midFlight.inFlight, 'Back lands while the flight is still running').toBe(true);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded)).toBeNull();
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && !state.viewportAnimationTo && mapPinFadeOpacity() === 1)).toBe(true);
    await waitForUiToSettle(page);
    const flight = await page.evaluate(() => window.__flight);
    expectNeverFaded(flight.map((f) => f.fade));
    const landed = flight.findIndex((f, i) => i > 0 && flight[i - 1].paused && !f.paused);
    expect(flight.slice(landed).every((f) => !f.paused), 'only one pause for the whole round trip').toBe(true);
    const after = await page.evaluate(() => ({
      anchor: state.nearbyAnchor,
      fade: mapPinFadeOpacity(),
      markers: buildActiveMapMarkers(worldToScreen, false).length,
    }));
    expect(after.anchor).toEqual(before.anchor);
    expect(after.fade).toBe(1);
    expect(after.markers, 'the fresh Nearby set is built and tappable').toBeGreaterThan(0);
  });

  test('a second tap on the same badge while the first flight holds it on screen leaves the first tap\'s anchor alone', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    // The default view is one big badge whose flight outlasts the impatient second tap's premise, so zoom in,
    // following the badge nearest the middle of the open map, until that one holds 10 to 100, and tap it.
    await page.evaluate(() => {
      stopViewportAnimation();
      for (let step = 0; step < 60; step++) {
        const open = bestVisibleCanvasRect();
        const centre = { x: open.x + open.width / 2, y: open.y + open.height / 2 };
        const away = (m) => Math.hypot(m.screenPt.x - centre.x, m.screenPt.y - centre.y);
        const nearest = buildMapMarkers(activeIconLookup(), worldToScreen).filter(m => m.items.length >= 10).sort((a, b) => away(a) - away(b))[0];
        if (!nearest) throw new Error('no badge of 10 or more places is left to zoom in on');
        const world = nearest.worldPt;
        const centred = away(nearest) < open.height / 8;
        if (centred && nearest.items.length <= 100) break;
        if (centred) state.viewport.scale *= 1.1;
        for (let i = 0; i < 2; i++) {
          const now = worldToScreen(world);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
        state.emojiScaleAnimated = zoomEmojiScaleTarget();
      }
      draw();
    });
    const target = await findGroupOnScreen(page, { central: true });
    expect(target.count, 'the tapped badge is a small one').toBeLessThanOrEqual(100);
    const onOpenMap = await page.evaluate((p) => {
      const open = bestVisibleCanvasRect();
      return p.x >= open.x && p.x <= open.x + open.width && p.y >= open.y && p.y <= open.y + open.height;
    }, target.point);
    expect(onOpenMap, 'the tapped badge is on the open map').toBe(true);
    // Both taps in one round trip: a Playwright round trip alone can outlast the flight.
    const taps = await page.evaluate(async ({ point, count }) => {
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rect = (els.mapStage || canvas).getBoundingClientRect();
      const dpr = pixelRatio();
      const tap = (id, at = point) => {
        const clientX = rect.left + (at.x - state.canvasInsetX) / dpr;
        const clientY = rect.top + (at.y - state.canvasInsetY) / dpr;
        for (const type of ['pointerdown', 'pointerup']) {
          canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX, clientY, bubbles: true, cancelable: true, pointerType: 'touch' }));
        }
      };
      // Drive the clock rather than wait on frames: a slow device can outlast the flight before a
      // single rAF fires. The clock is frozen at each step (not offset from the live one) so a slow tap
      // handler under load cannot land the flight before the next frame is drawn.
      const realNow = performance.now.bind(performance);
      const start = realNow();
      performance.now = () => start + 40;
      // The badge is told apart by its first member: several small badges can share a count.
      const firstHit = findClusterHit(point);
      const firstItem = firstHit && firstHit.items[0];
      // Where on the badge the first tap landed, so the second lands on the same part of it.
      const offset = firstHit ? { x: point.x - firstHit.screenPt.x, y: point.y - firstHit.screenPt.y } : { x: 0, y: -8 * dpr };
      try {
        tap(2001);
        const firstAnchor = { latitude: state.nearbyAnchor.latitude, longitude: state.nearbyAnchor.longitude };
        performance.now = () => start + 80;
        draw(); // the frame that paints the held old set
        const opacity = mapPinFadeOpacity();
        const stillPainted = markerGroupingPaused() && opacity === 1;
        // The impatient second tap lands on the badge where it is still painted, mid-flight: the camera
        // has moved since the first tap, and a large group moves a long way.
        // No public signal says where the held badge is painted now; the frozen set is what the renderer
        // draws (and taps) until the flight ends.
        const painted = _frozenPaintView && _frozenPaintView.markers.find(m => m.items.length === count && m.items[0] === firstItem);
        tap(2002, painted ? { x: painted.screenPt.x + offset.x, y: painted.screenPt.y + offset.y } : point);
        return { firstAnchor, stillPainted, badgePainted: Boolean(painted) };
      } finally {
        performance.now = realNow;
      }
    }, { point: target.point, count: target.count });
    const firstAnchor = taps.firstAnchor;
    expect(taps.badgePainted, 'the tapped badge itself is among the held pins').toBe(true);
    expect(taps.stillPainted, 'the old badge is still painted when the impatient second tap lands').toBe(true);
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && !state.viewportAnimationTo && mapPinFadeOpacity() === 1)).toBe(true);
    await waitForUiToSettle(page);
    const settled = await page.evaluate(() => ({
      anchor: { latitude: state.nearbyAnchor.latitude, longitude: state.nearbyAnchor.longitude },
      expanded: state.clusterExpanded?.items.length,
    }));
    expect(settled.anchor, 'the second tap did not relocate the browse anchor').toEqual(firstAnchor);
    expect(settled.expanded, 'and the first tap\'s cluster is still the one open').toBe(target.count);
  });

  test('a long press on a badge still shown under an open-ground slide is not open ground: it does not move the browse anchor again', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    await findGroupOnScreen(page);
    const result = await page.evaluate(async () => {
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rect = (els.mapStage || canvas).getBoundingClientRect();
      const dpr = pixelRatio();
      // A touch tap beside the open panel never reaches the map (isTouchTapBesidePanel, js/nav.js).
      const tapIsBesidePanel = (screen) => {
        const clientX = rect.left + (screen.x - state.canvasInsetX) / dpr;
        const clientY = rect.top + (screen.y - state.canvasInsetY) / dpr;
        return [els.inspector, els.inspectorActions].some((el) => {
          if (!el || el.hidden) return false;
          const r = el.getBoundingClientRect();
          const m = PANEL_EDGE_TAP_MARGIN_PX;
          return r.width && r.height && clientX >= r.left - m && clientX <= r.right + m && clientY >= r.top - m && clientY <= r.bottom + m;
        });
      };
      const pressScreen = async (screen, id) => {
        const clientX = rect.left + (screen.x - state.canvasInsetX) / dpr;
        const clientY = rect.top + (screen.y - state.canvasInsetY) / dpr;
        const fire = (type) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX, clientY, bubbles: true, cancelable: true, pointerType: 'touch' }));
        fire('pointerdown');
        await new Promise((resolve) => setTimeout(resolve, 600));
        fire('pointerup');
      };
      // Open ground: nothing at all under this spot.
      let open = null;
      for (let r = 60; r < 300 && !open; r += 20) {
        for (let angle = 0; angle < 360 && !open; angle += 20) {
          const screen = { x: canvas.width / 2 + r * dpr * Math.cos(angle * Math.PI / 180), y: canvas.height / 2 + r * dpr * Math.sin(angle * Math.PI / 180) };
          if (!tapIsBesidePanel(screen) && !findClusterHit(screen) && findHit(screen, screenToWorld(screen.x, screen.y)).type === 'none' && !findMapLabelHit(screen)) open = screen;
        }
      }
      if (!open) return { error: 'no open ground' };
      const before = { paused: markerGroupingPaused(), fade: mapPinFadeOpacity(), target: mapPinFadeTarget(), slide: nearbyOriginTransitionActive(), anim: state.viewportAnimationTo != null };
      const realNow = performance.now.bind(performance);
      // A frozen clock, not an offset on the live one: under load the tap's own work can take
      // longer than the whole slide, which would leave nothing held by the next frame.
      const frozen = realNow() + 60;
      performance.now = () => frozen;
      try {
      await pressScreen(open, 2001);
      if (!state.nearbyAnchor) return { error: 'the open-ground press did not move the browse anchor' };
      const firstAnchor = { latitude: state.nearbyAnchor.latitude, longitude: state.nearbyAnchor.longitude };
      performance.now = () => frozen + 40; // mid-slide, and still fixed
      draw(); // the frame that paints the held old set
      const painted = typeof _frozenPaintView !== 'undefined' && _frozenPaintView ? _frozenPaintView.markers : [];
      const badge = painted.find((marker) => marker.items.length >= 2 && !tapIsBesidePanel({ x: marker.screenPt.x, y: marker.screenPt.y - 12 * dpr }));
      const visible = markerGroupingPaused() && mapPinFadeOpacity() === 1;
      if (!badge || !visible) return { error: 'no painted badge', before, visible, painted: painted.map((m) => ({ n: m.items.length, beside: tapIsBesidePanel({ x: m.screenPt.x, y: m.screenPt.y - 12 * dpr }) })), fade: mapPinFadeOpacity(), paused: markerGroupingPaused(), open, panel: [els.inspector, els.inspectorActions].map((el) => el && !el.hidden ? JSON.stringify(el.getBoundingClientRect()) : null) };
      await pressScreen({ x: badge.screenPt.x, y: badge.screenPt.y - 12 * dpr }, 2002);
      return { firstAnchor, afterSecond: { latitude: state.nearbyAnchor.latitude, longitude: state.nearbyAnchor.longitude } };
      } finally {
        performance.now = realNow;
      }
    });
    expect(result.error, `sanity: an open spot and a painted badge exist: ${JSON.stringify(result)}`).toBeUndefined();
    expect(result.afterSecond, 'the press on the held badge did not relocate the anchor').toEqual(result.firstAnchor);
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    expect(await page.evaluate(() => ({ latitude: state.nearbyAnchor.latitude, longitude: state.nearbyAnchor.longitude }))).toEqual(result.firstAnchor);
  });

  test('selecting a place from an opened group mid-slide does not run an exit fade for the group', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    const target = await findGroupOnScreen(page);
    await recordFlight(page);
    await page.evaluate(() => {
      window.__draws = { user: 0, selected: 0, exitPainted: 0 };
      const exit = window.drawSelectionExitMarkers;
      window.drawSelectionExitMarkers = function recordedExit(...args) {
        const before = window.__painted;
        const result = exit.apply(this, args);
        window.__draws.exitPainted += window.__painted - before;
        return result;
      };
      for (const [name, key] of [['drawUser', 'user'], ['drawSelectedOverlay', 'selected']]) {
        const original = window[name];
        window[name] = function recordedDraw(...args) { window.__draws[key] += 1; return original.apply(this, args); };
      }
      const sample = () => {
        const f = window.__flight[window.__flight.length - 1];
        if (f) { f.selected = Boolean(state.selected); f.held = state.selectionTransition.mapHeld; }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await tapCanvasPoint(page, target.point);
    // Choose the place while the pins are held, from inside the page: a Playwright click is a
    // round trip that can outlast the whole slide on a slow device.
    const chose = await page.evaluate(async () => {
      for (let i = 0; i < 600 && !markerGroupingPaused(); i += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      const held = markerGroupingPaused();
      const midFlight = nearbyOriginTransitionActive() || state.viewportAnimationTo != null;
      window.__flight.length = 0;
      document.querySelector('#inspectorBody .nearest-item').click();
      return { held, midFlight };
    });
    expect(chose, 'sanity: the pins were held and the flight still running when the place was chosen').toEqual({ held: true, midFlight: true });
    await expect.poll(() => page.evaluate(() => Boolean(state.selected) && !state.selectionTransition.mapHeld && !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    await waitForUiToSettle(page);
    const flight = await page.evaluate(() => window.__flight);
    const heldFrames = flight.filter((f) => f.held);
    expect(heldFrames.length, 'sanity: the selection handoff was observed').toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__draws.exitPainted), 'no exit repaint for a pick from an opened group').toBe(0);
    expect(await page.evaluate(() => window.__draws.selected), 'the selected pin overlay is drawn').toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__draws.user), 'the You dot is drawn').toBeGreaterThan(0);
  });

  test('a cluster tap in 3D solves the camera tween against the slide\'s actual destination, not a stale snapshot of it', async ({ page }) => {
    // Field report: "clicking on a cluster ... it seems to zoom past the location and then
    // snap back to it", and the matching "back" report ("the camera angle seems to go down
    // and then snap"). alignHeadingUpNavigationViewport's animate:true path (the one
    // focusNearbyOnClusterGroup/refreshNearbyRadiusView/restoreNearbyAnchorFromHistory all
    // use) fed maxNearbyHeadingUpScale and nearbyNavigationFocusPoint straight into
    // moveCamera as a *fixed* target -- but both of those functions blend across the
    // browse-origin slide via nearbyOriginTransitionEasedProgress(), which is still ~0 the
    // instant the slide starts. Sampled once at that instant, the "fixed" target the tween
    // eased toward was close to the slide's *starting* framing, not its destination --
    // invisible without tilt (where the two framings barely differ) but, with tilt engaged,
    // the ahead-only first-person fit is dramatically tighter than the full-ring "browsing"
    // fit the slide actually lands on. The next un-animated per-frame call
    // (prepareCanvasForDraw, unblocked the instant the tween's own viewportAnimationTo
    // cleared) then recomputed the real, un-blended destination and snapped straight to it --
    // "animate to the wrong place, then pop to the right one".
    //
    // Fixed with a useFinalBrowseState flag threaded through both functions: an animate:true
    // caller now gets the slide's settled destination throughout, exactly what calling them
    // again once the slide has actually finished (no transition in flight) already returns --
    // asserted directly below rather than by timing a real animation, which is exactly the
    // kind of frame-timing race this bug itself depended on.
    await setup(page);
    await page.evaluate(() => {
      // The ring's own fit, so no compass: with one, plain Nearby is framed by the ahead view (js/nearby-ahead.js).
      state.map3dEnabled = true;
      state.tiltBetaTarget = 50;
      state.tiltBetaSmoothed = 50;
    });

    const result = await page.evaluate(() => {
      stopViewportAnimation();
      // state.nearbyAnchor starts null (plain GPS-centred browsing) -- tapping a cluster is
      // exactly the "not browsing -> browsing" crossing that makes the old and new pivot
      // rules (and so the fromScale/toScale blend) disagree.
      const cluster = buildMapMarkers(activeIconLookup(), worldToScreen).filter(candidate => candidate.items.length >= 2).sort((a, b) => b.items.length - a.items.length)[0] || null;
      if (!cluster) return null;

      const { centerPoint, center, targetMinutes } = clusterFocusTarget(cluster.items);
      const focusRect = bestVisibleCanvasRect({ assumeInspectorOpen: true });

      // Right at the instant the slide starts: nearbyOriginTransitionEasedProgress() is ~0.
      // clusterExpanded mirrors focusNearbyOnClusterGroup's own order -- it is what makes
      // nearbyCameraFitPoints() read the tapped group's own members directly rather than the
      // (still mid-slide) walking-radius ring, so this isolates the scale/anchor blend bug
      // from the ring's own origin-interpolation.
      startNearbyOriginTransition(nearbyRenderOriginPoint());
      state.nearbyAnchor = { latitude: center.latitude, longitude: center.longitude, point: centerPoint };
      state.walkingDistanceMinutes = targetMinutes;
      state.clusterExpanded = cluster;

      const blendedFocus = nearbyNavigationFocusPoint(focusRect, false);
      const blendedScale = maxNearbyHeadingUpScale(blendedFocus, focusRect, false);

      // What an animate:true caller should solve for instead -- the slide's own destination,
      // asked for right now while the slide is still live.
      const finalFocus = nearbyNavigationFocusPoint(focusRect, true);
      const finalScale = maxNearbyHeadingUpScale(finalFocus, focusRect, true);

      // Let the slide actually finish, then ask the plain (now un-blended, since
      // nearbyOriginTransitionEasedProgress() returns null with no transition in flight)
      // question again -- this is the real, settled destination the tween must land on.
      // nearbyRenderOriginPoint's own cache is keyed on the anchor object's identity and is
      // normally invalidated every frame (prepareCanvasForDraw); re-pointing state.nearbyAnchor
      // at a fresh object with the same coordinates forces that same real-frame invalidation
      // here, without which the cache would keep serving the mid-slide value measured above.
      state.nearbyOriginTransition = null;
      state.nearbyAnchor = { ...state.nearbyAnchor };
      const settledFocus = nearbyNavigationFocusPoint(focusRect, false);
      const settledScale = maxNearbyHeadingUpScale(settledFocus, focusRect, false);

      return { blendedScale, finalScale, settledScale, finalFocusY: finalFocus.y, settledFocusY: settledFocus.y };
    });

    expect(result, "sanity: a real multi-member group marker must exist in the fixture data").not.toBeNull();
    // Sanity: under tilt, the stale progress~0 snapshot really does diverge sharply from the
    // settled fit -- confirming this scenario actually exercises the bug this test guards.
    // The fixture's group (chosen by the data nearest the middle of the map) now sits where the stale and settled fits differ
    // by about 17%; 10% still proves the stale snapshot diverges, which is all this sanity check is for.
    expect(Math.abs(result.blendedScale - result.settledScale) / result.settledScale).toBeGreaterThan(0.1);

    // The fix: useFinalBrowseState:true must already equal the settled destination, in both
    // scale and vertical anchor, so a tween built from it has nothing left to correct.
    expect(Math.abs(result.finalScale - result.settledScale) / result.settledScale).toBeLessThan(0.001);
    expect(Math.abs(result.finalFocusY - result.settledFocusY)).toBeLessThan(0.5);
  });

  test('going back from a browsed spot in 3D solves the same way, for the opposite crossing', async ({ page }) => {
    // The matching "back" half of the field report ("the camera angle seems to go down and
    // then snap"): restoreNearbyAnchorFromHistory clears state.nearbyAnchor through the same
    // refreshNearbyRadiusView({animate:true}) path focusNearbyOnClusterGroup uses, just with
    // the crossing reversed (browsing -> not browsing instead of not browsing -> browsing).
    await setup(page);
    await page.evaluate(() => {
      // No compass, as above: the ring is what "back" lands on.
      state.map3dEnabled = true;
      state.tiltBetaTarget = 50;
      state.tiltBetaSmoothed = 50;
    });

    const result = await page.evaluate(() => {
      stopViewportAnimation();
      // Start already browsing a spot (the state a "back" press is leaving), mirroring
      // focusNearbyOnClusterGroup's own end state but without clusterExpanded, so the fit
      // reads the plain walking-radius ring -- what restoreNearbyAnchorFromHistory actually
      // falls back to once no anchor remains.
      state.nearbyAnchor = { latitude: 51.666, longitude: 0.046, point: projectLonLat(0.046, 51.666) };
      state.walkingDistanceMinutes = 10;
      const focusRect = bestVisibleCanvasRect({ assumeInspectorOpen: true });

      startNearbyOriginTransition(nearbyRenderOriginPoint());
      state.nearbyAnchor = null; // what "back" to plain GPS browsing actually does

      const blendedFocus = nearbyNavigationFocusPoint(focusRect, false);
      const blendedScale = maxNearbyHeadingUpScale(blendedFocus, focusRect, false);

      const finalFocus = nearbyNavigationFocusPoint(focusRect, true);
      const finalScale = maxNearbyHeadingUpScale(finalFocus, focusRect, true);

      state.nearbyOriginTransition = null;
      // No anchor object to re-point this time (it is null, the whole point of "back" here) --
      // nearbyRenderOriginPoint's cache key still changes (object -> null), which is enough to
      // force the same real-frame invalidation the forward test needed a clone for.
      const settledFocus = nearbyNavigationFocusPoint(focusRect, false);
      const settledScale = maxNearbyHeadingUpScale(settledFocus, focusRect, false);

      return { blendedScale, finalScale, settledScale, finalFocusY: finalFocus.y, settledFocusY: settledFocus.y };
    });

    expect(Math.abs(result.blendedScale - result.settledScale) / result.settledScale).toBeGreaterThan(0.2);
    expect(Math.abs(result.finalScale - result.settledScale) / result.settledScale).toBeLessThan(0.001);
    expect(Math.abs(result.finalFocusY - result.settledFocusY)).toBeLessThan(0.5);
  });

  test('group footprints follow the pins through a zoom and a tilt, as ground shapes', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    // Each footprint's centre against where its own pins are drawn, and against where they would be flat.
    const MEASURE = `(() => {
      const tilted = tiltActive();
      const toScreen = tilted ? worldToScreenForOverlayTilted : worldToScreen;
      const markers = mapMarkersToPaint(toScreen, tilted);
      const projection = footprintProjection(toScreen, tilted);
      // One entry per cluster: points is every polygon corner (for bounding boxes), polygons the per-cell shapes.
      const list = markerFootprints(markers, projection.toFlat, projection.project, null, tilted).map(f => ({ marker: f.marker, points: f.polygons.flat(), polygons: f.polygons }));
      // Flat map: the footprint runs from each member's ground point up to its pin head's top, so its centre
      // is the centre of its bounding box, compared with the bounding box of the members' head boxes. Tilted:
      // the footprint is only the ground hull tilted, so it is compared with the members' own tilted points.
      const headOf = item => tilted ? { halfWidth: 0, height: 0 } : pinHeadExtent(pixelRatio(), mapMarkerPinScale(item, false));
      const boxCentre = pts => {
        const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
        return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      };
      const headBoxes = (member, at) => member.items.flatMap(item => {
        const p = at(item.point), h = headOf(item);
        return [{ x: p.x - h.halfWidth, y: p.y - h.height }, { x: p.x + h.halfWidth, y: p.y }];
      });
      const pointInside = (pts, x, y) => {
        let on = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const a = pts[i], b = pts[j];
          if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) on = !on;
        }
        return on;
      };
      // Each member's pin head, sized at that pin's own drawn (tilt) scale, sits inside its footprint.
      // Cut off only where a neighbouring cluster cell begins, so the middle of the head is what is checked.
      const headsCovered = tilted || list.every(({ marker, polygons }) => marker.items.every(item => {
        const a = toScreen(item.point);
        const head = pinHeadExtent(pixelRatio(), mapMarkerPinScale(item, tilted));
        return [[0, -0.05], [0, -0.5], [0, -0.95]]
          .every(([fx, fy]) => polygons.some(points => pointInside(points, a.x + fx * head.halfWidth, a.y + fy * head.height)));
      }));
      // ...and does not reach above the tallest of those heads by more than its small ground padding,
      // so a head sized without the tilt scale (a collapsed far pin drawn full size) is caught.
      const headsTight = tilted || list.every(({ marker, points }) => {
        const tops = marker.items.map(item => toScreen(item.point).y - pinHeadExtent(pixelRatio(), mapMarkerPinScale(item, tilted)).height);
        return Math.min(...points.map(p => p.y)) >= Math.min(...tops) - 8 * pixelRatio();
      });
      // Per polygon (one cell of a cluster) against the heads of the members standing inside it. A piece cut at a seam
      // by a neighbouring cluster (a head box runs past its box) is not compared: only whole pieces are centred.
      let ownOffset = 0, flatOffset = 0, spread = 0, whole = 0;
      for (const { marker, polygons } of list) {
        for (const polygon of polygons) {
          const mine = { items: marker.items.filter(item => { const a = toScreen(item.point); return pointInside(polygon, a.x, a.y - 1); }) };
          if (!mine.items.length) continue;
          const drawnBoxes = headBoxes(mine, toScreen);
          const box = boxCentre(polygon);
          const xs = polygon.map(p => p.x), ys = polygon.map(p => p.y);
          const cut = drawnBoxes.some(b => b.x < Math.min(...xs) - 0.5 || b.x > Math.max(...xs) + 0.5 || b.y < Math.min(...ys) - 0.5 || b.y > Math.max(...ys) + 0.5);
          spread = Math.max(spread, Math.max(...xs) - Math.min(...xs));
          // Whole: no head runs past the piece (not cut at a seam) and the piece reaches past its heads by no more than its
          // padding (not a strip left over from cutting around a neighbour's face).
          const dxs = drawnBoxes.map(b => b.x), dys = drawnBoxes.map(b => b.y), slack = 12 * pixelRatio();
          const loose = Math.min(...dxs) - Math.min(...xs) > slack || Math.max(...xs) - Math.max(...dxs) > slack
            || Math.min(...dys) - Math.min(...ys) > slack || Math.max(...ys) - Math.max(...dys) > slack;
          if (cut || loose) continue;
          whole++;
          const drawn = boxCentre(drawnBoxes);
          const flat = boxCentre(headBoxes(mine, worldToScreenFlat));
          ownOffset = Math.max(ownOffset, Math.hypot(box.x - drawn.x, box.y - drawn.y));
          flatOffset = Math.max(flatOffset, Math.hypot(box.x - flat.x, box.y - flat.y));
        }
      }
      return { tilted, count: list.length, whole, headsCovered, headsTight, ownOffset, flatOffset, spread, scale: state.viewport.scale, dpr: pixelRatio() };
    })()`;
    // The default view tiles the forest edge to edge, so every footprint piece is cut at a neighbour's seam; zoom in until
    // some stand apart, so the centring bound below has whole pieces to measure.
    await page.evaluate(`(() => {
      stopViewportAnimation();
      const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
      const world = screenToWorld(centre.x, centre.y);
      state.viewport.scale *= 5;
      for (let i = 0; i < 2; i++) {
        const now = worldToScreen(world);
        state.viewport.tx += centre.x - now.x;
        state.viewport.ty += centre.y - now.y;
      }
      state.emojiScaleAnimated = zoomEmojiScaleTarget();
      resetMarkerGroupMemory();
      draw();
    })()`);
    await waitForUiToSettle(page);
    const flat = await page.evaluate(MEASURE);
    expect(flat.count, 'the view draws footprints').toBeGreaterThan(0);
    expect(flat.whole, 'some footprint piece is whole, so the centring bound is not vacuous').toBeGreaterThan(0);
    expect(flat.ownOffset, 'a footprint is centred on its own pins\' heads (each whole cell piece)').toBeLessThan(20 * flat.dpr);

    // Zoom in about the centre and settle: the footprints are rebuilt for the new view.
    await page.evaluate(`(() => {
      stopViewportAnimation();
      const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
      const world = screenToWorld(centre.x, centre.y);
      state.viewport.scale *= 1.8;
      for (let i = 0; i < 2; i++) {
        const now = worldToScreen(world);
        state.viewport.tx += centre.x - now.x;
        state.viewport.ty += centre.y - now.y;
      }
      state.emojiScaleAnimated = zoomEmojiScaleTarget();
      resetMarkerGroupMemory();
      draw();
    })()`);
    await waitForUiToSettle(page);
    const zoomed = await page.evaluate(MEASURE);
    expect(zoomed.scale, 'the view zoomed in').toBeGreaterThan(flat.scale);
    expect(zoomed.count).toBeGreaterThan(0);
    expect(zoomed.whole, 'some footprint piece is whole, so the centring bound is not vacuous').toBeGreaterThan(0);
    expect(zoomed.ownOffset, 'after the zoom a footprint is still centred on its own pins\' heads').toBeLessThan(20 * zoomed.dpr);

    // Tilt: the footprints are ground shapes, so they move with the tilted pins and not with the flat ground.
    await page.evaluate(async () => {
      state.map3dEnabled = true;
      state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
      state.compassLastEventAt = performance.now();
      state.tiltBetaTarget = 60; state.tiltBetaSmoothed = 60;
      stopViewportAnimation();
      for (let i = 0; i < 3; i += 1) { alignHeadingUpNavigationViewport({ force: true }); draw(); }
      await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    });
    await waitForUiToSettle(page);
    await browseBesideReader(page);
    const tilted = await page.evaluate(MEASURE);
    expect(tilted.tilted).toBe(true);
    expect(tilted.count).toBeGreaterThan(0);
    // Tilted, upright head boxes are not added (they would stretch the footprint across the group's depth).
    expect(tilted.whole, 'some footprint piece is whole, so the centring bound is not vacuous').toBeGreaterThan(0);
    expect(tilted.ownOffset, 'tilted, a footprint is centred on its own tilted ground points').toBeLessThan(20 * tilted.dpr);
    expect(tilted.flatOffset, 'and the flat ground is not where it is drawn').toBeGreaterThan(tilted.ownOffset);
  });

  test('group footprints keep their tilted ground shape while the heading eases in', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#inspectorBody .nearest-item').first()).toBeVisible();
    await waitForUiToSettle(page);
    await page.evaluate(async () => {
      state.map3dEnabled = true;
      state.compassHeadingTarget = 30; state.compassHeading = 30; state.renderedNavigationHeading = 30;
      state.compassLastEventAt = performance.now();
      state.tiltBetaTarget = 60; state.tiltBetaSmoothed = 60;
      stopViewportAnimation();
      for (let i = 0; i < 3; i += 1) { alignHeadingUpNavigationViewport({ force: true }); draw(); }
      await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    });
    await waitForUiToSettle(page);
    await browseBesideReader(page);
    // One synchronous measure, so no frame advances the ease between the two outlines: the same view drawn
    // settled, then mid-ease at the same drawn heading, must give the same footprints.
    const result = await page.evaluate(() => {
      const hulls = () => {
        const markers = mapMarkersToPaint(worldToScreenForOverlayTilted, true);
        const projection = footprintProjection(worldToScreenForOverlayTilted, true);
        return markerFootprints(markers, projection.toFlat, projection.project, null, true).map(({ points }) => points);
      };
      const settled = hulls();
      state.headingUpEntryAnim = { from: 0, to: 30, delta: 30, startTime: performance.now(), duration: 1e9 };
      _flatProjectionEpoch++;
      let easing;
      try { easing = hulls(); } finally { state.headingUpEntryAnim = null; _flatProjectionEpoch++; }
      let worst = 0;
      settled.forEach((points, i) => points.forEach((p, j) => {
        worst = Math.max(worst, Math.hypot(p.x - easing[i][j].x, p.y - easing[i][j].y));
      }));
      return { count: settled.length, same: easing.length === settled.length, worst, dpr: pixelRatio() };
    });
    expect(result.count, 'footprints are drawn').toBeGreaterThan(0);
    expect(result.same).toBe(true);
    expect(result.worst, 'the 3D footprint does not flatten during the heading ease').toBeLessThan(1);
  });
});
