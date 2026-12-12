// @ts-check
// The walking-radius ring is frosted glass: the circle stays sharp and untouched, the map outside is softly blurred and
// fogged toward the ground colour (no black wash), the blur and fog fade in across a soft band instead of starting at a hard edge, and a soft glow (no crisp line) sits on the
// boundary. Measured on real canvas pixels.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle } = require("./helpers");

// In-page probe: window.__frost.measure(opacity) draws the map with and without the ring (the glow is left out, to
// isolate the blur and fog), and returns the average change at points a given distance outside the boundary, over the
// angles where they are on screen and clear of `skip(angle)`.
async function installFrostProbe(page) {
  await page.evaluate(() => {
    window.__frost = {
      // Strips the map content (layers, pastures, environment, roads, paths, and the user dot and pins painted over the ring), so only the base
      // ground is left (plus a solid fill, when given), whatever the viewport or map data: nothing measured below depends
      // on incidental content. Returns the restore function.
      bare(fill = null) {
        const names = ["drawLayer", "drawCowPastures", "drawEnvironment", "drawRoads", "drawPaths", "drawUser", "drawMapMarkers", "drawSelectionExitMarkers"];
        const real = names.map((name) => window[name]);
        for (const name of names) window[name] = () => {};
        if (fill) window.drawPaths = (ctx) => { ctx.fillStyle = fill; ctx.fillRect(0, 0, state.canvasLogicalWidth, state.canvasLogicalHeight); };
        return () => names.forEach((name, i) => { window[name] = real[i]; });
      },
      measure(distances, { skip = () => false, opacity = 1, angles = null } = {}) {
        const canvas = els.canvas;
        const context = canvas.getContext("2d");
        const { center, radiusPx, dpr } = walkingRadiusScreenGeometry();
        const snap = () => { draw(); return context.getImageData(0, 0, canvas.width, canvas.height); };
        const restoreMap = window.__frost.bare("#000");
        const realRing = window.drawWalkingRadius;
        const realGlow = window.drawWalkingRadiusGlow;
        Object.assign(_ringFade, { from: opacity, to: opacity, startedAt: 0, duration: 0 });
        window.drawWalkingRadius = () => {};
        const plain = snap();
        window.drawWalkingRadius = realRing;
        window.drawWalkingRadiusGlow = () => {};
        const ringed = snap();
        window.drawWalkingRadiusGlow = realGlow;
        restoreMap();
        Object.assign(_ringFade, { from: 1, to: 1, startedAt: 0, duration: 0 });
        const delta = (x, y) => {
          const i = (Math.round(y) * canvas.width + Math.round(x)) * 4;
          return Math.abs(plain.data[i] - ringed.data[i]) + Math.abs(plain.data[i + 1] - ringed.data[i + 1]) + Math.abs(plain.data[i + 2] - ringed.data[i + 2]);
        };
        const sums = distances.map(() => 0);
        let n = 0;
        for (const t of angles || Array.from({ length: 72 }, (_, k) => k * Math.PI / 36)) {
          if (skip(t, { center, radiusPx, dpr })) continue;
          const pts = distances.map((d) => [center.x + (radiusPx + d * dpr) * Math.cos(t), center.y + (radiusPx + d * dpr) * Math.sin(t)]);
          if (!pts.every(([x, y]) => x >= 0 && y >= 0 && x < canvas.width && y < canvas.height)) continue;
          pts.forEach(([x, y], k) => { sums[k] += delta(x, y); });
          n += 1;
        }
        return { averages: sums.map((v) => (n ? v / n : 0)), n };
      },
    };
  });
}

for (const theme of /** @type {const} */ (["light", "dark"])) {
  test.describe(`Frosted walking ring (${theme})`, () => {
    test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

    test(`${theme}: the circle is untouched, the map outside it is blurred and fogged, not blacked out`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
      await setup(page);
      await installFrostProbe(page);
      const result = await page.evaluate(() => {
        const canvas = els.canvas;
        const context = canvas.getContext("2d");
        const geometry = walkingRadiusScreenGeometry();
        const { center, radiusPx, dpr } = geometry;
        // A thick dark line just outside the circle, standing in for a road: the sharpest thing blur can soften.
        // It runs along whichever side of the circle has room on this screen (the ring can fill a short window).
        const lineHalf = Math.round(3 * dpr);
        // Past the feather band (14 CSS px) and the glow, so the line sits in the fully blurred and fogged outside.
        const offset = Math.round(radiusPx + 75 * dpr);
        const room = lineHalf + 1;
        const axes = [
          { vertical: false, side: 1, fits: center.y + offset + room < canvas.height },
          { vertical: false, side: -1, fits: center.y - offset - room >= 0 },
          { vertical: true, side: 1, fits: center.x + offset + room < canvas.width },
          { vertical: true, side: -1, fits: center.x - offset - room >= 0 },
        ];
        const axis = axes.find((candidate) => candidate.fits);
        if (!axis) throw new Error("no side of the ring is on screen to hold the test line");
        const { vertical, side } = axis;
        const along = vertical ? Math.round(center.y) : Math.round(center.x);
        const across = Math.round((vertical ? center.x : center.y) + side * offset);
        const pointAt = (acrossPx) => (vertical ? [acrossPx, along] : [along, acrossPx]);
        // The circle's interior, with the real map and the glow included: identical with and without the ring, whatever the map holds.
        const draws = (ringOn) => {
          const real = window.drawWalkingRadius;
          if (!ringOn) window.drawWalkingRadius = () => {};
          draw();
          window.drawWalkingRadius = real;
          return context.getImageData(0, 0, canvas.width, canvas.height).data;
        };
        const mapWithout = draws(false);
        const mapWith = draws(true);
        let insideMax = 0;
        for (let a = 0; a < 360; a += 15) for (const f of [0, 0.4, 0.85]) {
          const r = radiusPx * f, t = a * Math.PI / 180;
          const i = (Math.round(center.y + r * Math.sin(t)) * canvas.width + Math.round(center.x + r * Math.cos(t))) * 4;
          for (let k = 0; k < 3; k += 1) insideMax = Math.max(insideMax, Math.abs(mapWith[i + k] - mapWithout[i + k]));
        }
        // Only flat ground and the injected line below: no map content to land on.
        const restoreMap = window.__frost.bare();
        window.drawPaths = (ctx) => {
          ctx.fillStyle = "#000";
          if (vertical) ctx.fillRect(across - lineHalf, 0, lineHalf * 2, state.canvasLogicalHeight);
          else ctx.fillRect(0, across - lineHalf, state.canvasLogicalWidth, lineHalf * 2);
        };
        const realRing = window.drawWalkingRadius;
        const snap = () => { draw(); return context.getImageData(0, 0, canvas.width, canvas.height); };
        window.drawWalkingRadius = () => {};
        const plain = snap();
        window.drawWalkingRadius = realRing;
        // The glow is measured on its own below; leaving it out here isolates the blur and fog.
        const realGlow = window.drawWalkingRadiusGlow;
        window.drawWalkingRadiusGlow = () => {};
        const ringed = snap();
        window.drawWalkingRadiusGlow = realGlow;
        restoreMap();
        const at = (image, x, y) => {
          const i = (Math.round(y) * canvas.width + Math.round(x)) * 4;
          return [image.data[i], image.data[i + 1], image.data[i + 2]];
        };
        const delta = (x, y) => at(plain, x, y).reduce((sum, v, k) => sum + Math.abs(v - at(ringed, x, y)[k]), 0);
        return {
          insideMax,
          lineCentre: delta(...pointAt(across)),
          lineNeighbour: delta(...pointAt(across - side * (lineHalf + 2 * dpr))),
          // Plain ground outside the ring, past the feather band and well clear of the line and the circle.
          groundFar: delta(...pointAt(across - side * 30 * dpr)),
        };
      });
      expect(result.insideMax, "inside the circle every pixel is exactly as drawn without the ring").toBe(0);
      expect(result.lineCentre, "a dark line outside is lifted by blur and fog").toBeGreaterThan(40);
      expect(result.lineNeighbour, "the dark line bleeds softly into the ground next to it (blurred), beyond what the fog alone changes").toBeGreaterThan(result.groundFar + 10);
      expect(result.groundFar, "plain ground outside is fogged toward the ground colour, never dimmed to black").toBeLessThan(70);
    });

    test(`${theme}: a soft glow sits on the boundary, brightest there and fading both ways with no crisp line`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
      await setup(page);
      const alphas = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 160;
        const ctx = canvas.getContext("2d");
        drawWalkingRadiusGlow(ctx, { x: 80, y: 80 }, 60, false, 1);
        const row = ctx.getImageData(0, 80, 160, 1).data;
        // The right-hand half: the boundary at x=140 (the left one mirrors it).
        return Array.from({ length: 160 }, (_, x) => (x < 80 ? 0 : row[x * 4 + 3]));
      });
      // x 140 is the boundary (the circle runs from 20 to 140 on this row).
      const peak = Math.max(...alphas);
      const peakAt = alphas.indexOf(peak);
      expect(peak, "the glow is visible").toBeGreaterThan(25);
      expect(Math.abs(peakAt - 140), "brightest on the boundary").toBeLessThanOrEqual(1);
      expect(alphas[80], "the middle of the circle is untouched").toBe(0);
      expect(alphas[100], "so is the circle well inside the boundary").toBe(0);
      for (let x = peakAt; x < 159; x += 1) expect(alphas[x + 1], `fading outward at x=${x}`).toBeLessThanOrEqual(alphas[x] + 1);
      for (let x = peakAt; x > 120; x -= 1) expect(alphas[x - 1], `fading inward at x=${x}`).toBeLessThanOrEqual(alphas[x] + 1);
      const steps = alphas.slice(1).map((a, i) => Math.abs(a - alphas[i]));
      expect(Math.max(...steps), "no pixel-to-pixel jump: a feathered glow, not a line").toBeLessThan(peak * 0.5);
      expect(alphas[136], "it reaches a little inside the boundary").toBeGreaterThan(0);
      expect(alphas[150], "and further outside it").toBeGreaterThan(0);
    });

    test(`${theme}: the fog ramps in outside the boundary, and the ring's fade scales the feather with it`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
      await setup(page);
      await installFrostProbe(page);
      const full = await page.evaluate(() => window.__frost.measure([2, 9, 60], { opacity: 1 }));
      const half = await page.evaluate(() => window.__frost.measure([2, 9, 60], { opacity: 0.5 }));
      expect(full.n).toBeGreaterThanOrEqual(2);
      const [near, mid, far] = full.averages;
      expect(far, "well outside the boundary the map is fogged").toBeGreaterThan(8);
      expect(near, "the fog barely starts at the boundary").toBeLessThan(far * 0.6);
      expect(mid).toBeGreaterThan(near);
      // Only the middle and far samples: just outside the boundary the change is a couple of 8-bit levels, too coarse to halve.
      // The far sample is one full draw at the ring's opacity, so about half. Across the feather the nested draws compound,
      // so the middle one only has to come out clearly lower than at full opacity.
      expect(half.averages[2], "at half the ring's opacity the far change is about half").toBeGreaterThan(full.averages[2] * 0.3);
      expect(half.averages[2], "at half the ring's opacity the far change is about half").toBeLessThan(full.averages[2] * 0.7);
      expect(half.averages[1], "and the feather fades with it").toBeLessThan(full.averages[1] * 0.85);
      expect(half.averages[1], "and the feather fades with it").toBeGreaterThan(full.averages[1] * 0.1);
    });

    test(`${theme}: while browsing a spot the cone stays a light tint, with no blur, inside the feather band`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
      await setup(page);
      await page.evaluate(() => {
        // Browse a spot south of the user, so the cone runs north from the ring (towards the room above it on screen).
        const latitude = state.userLocation.latitude - 0.02;
        const longitude = state.userLocation.longitude;
        setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
      });
      await waitForUiToSettle(page);
      await installFrostProbe(page);
      // Pixel positions below are canvas pixels: wait for the canvas to be back at full resolution after the camera move.
      await page.waitForFunction(() => state.canvasMotion.scale === 1);
      const result = await page.evaluate(() => {
        const canvas = els.canvas;
        const context = canvas.getContext("2d");
        const { center, radiusPx, dpr } = walkingRadiusScreenGeometry();
        const user = worldToScreenFlat(state.userLocation.point);
        // Two dark bars across the map just beyond the ring on the user's side: one inside the feather band, one past it.
        // Each crosses the cone (above the ring's centre) and the ordinary outside (off to the side of the ring).
        const half = Math.round(3 * dpr);
        const bars = [12, 40].map((d) => Math.round(center.y - radiusPx - d * dpr));
        const restoreMap = window.__frost.bare();
        window.drawPaths = (ctx) => {
          ctx.fillStyle = "#000";
          for (const y of bars) ctx.fillRect(0, y - half, state.canvasLogicalWidth, half * 2);
        };
        const realRing = window.drawWalkingRadius;
        const realGlow = window.drawWalkingRadiusGlow;
        const snap = () => { draw(); return context.getImageData(0, 0, canvas.width, canvas.height); };
        window.drawWalkingRadius = () => {};
        const plain = snap();
        window.drawWalkingRadius = realRing;
        window.drawWalkingRadiusGlow = () => {};
        const ringed = snap();
        window.drawWalkingRadiusGlow = realGlow;
        restoreMap();
        const delta = (x, y) => {
          const i = (Math.round(y) * canvas.width + Math.round(x)) * 4;
          return Math.abs(plain.data[i] - ringed.data[i]) + Math.abs(plain.data[i + 1] - ringed.data[i + 1]) + Math.abs(plain.data[i + 2] - ringed.data[i + 2]);
        };
        const sideX = center.x + radiusPx * 1.3;
        return {
          coneExists: Math.hypot(user.x - center.x, user.y - center.y) > radiusPx * 1.04 && user.y < center.y,
          sideOnScreen: sideX < canvas.width && bars.every((y) => y - half >= 0),
          band: { cone: delta(center.x, bars[0]), outside: delta(sideX, bars[0]) },
          beyond: { cone: delta(center.x, bars[1]), outside: delta(sideX, bars[1]) },
        };
      });
      expect(result.coneExists, "the user is outside the ring and above it, so a cone runs up from the ring").toBe(true);
      expect(result.sideOnScreen, "the bars and a point off to the side of the ring are on screen").toBe(true);
      for (const where of /** @type {const} */ (["band", "beyond"])) {
        expect(result[where].outside, `a dark bar ${where === "band" ? "within the feather band" : "past it"} is blurred and fogged outside the cone`).toBeGreaterThan(60);
        expect(result[where].cone, `the same bar inside the cone only gets the light tint, no blur (${where})`).toBeLessThan(result[where].outside * 0.4);
      }
    });

    for (const blur of [true, false]) {
      test(`${theme}: the feather is a smooth ramp${blur ? "" : " even without the blur canvases"}, with no stripe at the seams between its rings`, async ({ page }) => {
        await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
        await setup(page);
        await installFrostProbe(page);
        const profile = await page.evaluate((withBlur) => {
          const canvas = els.canvas;
          const context = canvas.getContext("2d");
          const { center, radiusPx, dpr } = walkingRadiusScreenGeometry();
          const restoreMap = window.__frost.bare("#000");
          const realGlow = window.drawWalkingRadiusGlow;
          window.drawWalkingRadiusGlow = () => {};
          Object.assign(_ringFade, { from: 1, to: 1, startedAt: 0, duration: 0 });
          const realGetContext = HTMLCanvasElement.prototype.getContext;
          if (!withBlur) {
            // Canvases that are not on the page (the blur chain) cannot make a context, so the flat fog is used.
            HTMLCanvasElement.prototype.getContext = function (...args) { return this.isConnected ? realGetContext.apply(this, args) : null; };
            _ringBlur.width = -1;
          }
          draw();
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          HTMLCanvasElement.prototype.getContext = realGetContext;
          window.drawWalkingRadiusGlow = realGlow;
          restoreMap();
          // A ray from just inside the boundary to well past the 14 CSS px feather, along a direction that stays on screen.
          const from = radiusPx - 3 * dpr;
          const to = radiusPx + 24 * dpr;
          for (let a = 0; a < 360; a += 15) {
            const t = a * Math.PI / 180;
            const end = [center.x + to * Math.cos(t), center.y + to * Math.sin(t)];
            if (end[0] < 1 || end[1] < 1 || end[0] >= canvas.width - 1 || end[1] >= canvas.height - 1) continue;
            const values = [];
            for (let d = from; d <= to; d += 0.5) {
              const x = Math.round(center.x + d * Math.cos(t)), y = Math.round(center.y + d * Math.sin(t));
              const i = (y * canvas.width + x) * 4;
              values.push(image.data[i] + image.data[i + 1] + image.data[i + 2]);
            }
            return values;
          }
          return null;
        }, blur);
        expect(profile, "a direction across the feather is on screen").not.toBeNull();
        const rise = profile[profile.length - 1] - profile[0];
        // Without the blur copy each of the eleven fills adds under one 8-bit level of the dark fog, so it comes out weaker.
        expect(rise, "the fog builds up across the feather").toBeGreaterThan(blur ? 25 : 12);
        let worstDip = 0, worstStep = 0, worstBelowRamp = 0, overshoot = 0;
        // The ramp is a straight line between where the fog starts and where it ends.
        const first = profile.findIndex((v) => v > profile[0] + rise * 0.05);
        const last = profile.length - 1 - [...profile].reverse().findIndex((v) => v < profile[profile.length - 1] - rise * 0.05);
        for (let k = 1; k < profile.length; k += 1) {
          worstDip = Math.max(worstDip, profile[k - 1] - profile[k]);
          worstStep = Math.max(worstStep, profile[k] - profile[k - 1]);
          overshoot = Math.max(overshoot, profile[k] - profile[profile.length - 1]);
          if (k > first && k < last) {
            const line = profile[first] + (profile[last] - profile[first]) * (k - first) / (last - first);
            worstBelowRamp = Math.max(worstBelowRamp, Math.abs(profile[k] - line));
          }
        }
        expect(worstDip, "never darker further out: no stripe where one ring meets the next").toBeLessThanOrEqual(4);
        expect(overshoot, "the ramp ends at the fog's strength and does not step back down").toBeLessThanOrEqual(4);
        expect(worstStep, "no single jump: a ramp, not a step").toBeLessThan(Math.max(rise * 0.25, 7));
        expect(worstBelowRamp, "the ramp stays near a straight line").toBeLessThan(Math.max(rise * 0.2, 6));
      });
    }
  });
}
