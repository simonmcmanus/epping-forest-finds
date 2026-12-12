// @ts-check
// The walking-radius ring is frosted glass: the circle stays sharp and untouched, the map outside is softly blurred and
// fogged toward the ground colour (no black wash), the blur and fog fade in across a soft band instead of starting at a hard edge, and a soft glow (no crisp line) sits on the
// boundary. Measured on real canvas pixels.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

for (const theme of /** @type {const} */ (["light", "dark"])) {
  test.describe(`Frosted walking ring (${theme})`, () => {
    test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

    test(`${theme}: the circle is untouched, the map outside it is blurred and fogged, not blacked out`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
      await setup(page);
      const result = await page.evaluate(() => {
        const canvas = els.canvas;
        const context = canvas.getContext("2d");
        const geometry = walkingRadiusScreenGeometry();
        const { center, radiusPx, dpr } = geometry;
        // A thick dark line just outside the circle, standing in for a road: the sharpest thing blur can soften.
        // It runs along whichever side of the circle has room on this screen (the ring can fill a short window).
        const lineHalf = Math.round(3 * dpr);
        const offset = Math.round(radiusPx + 30 * dpr);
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
        const realPaths = window.drawPaths;
        window.drawPaths = (ctx) => {
          realPaths(ctx);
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
        window.drawPaths = realPaths;
        const at = (image, x, y) => {
          const i = (Math.round(y) * canvas.width + Math.round(x)) * 4;
          return [image.data[i], image.data[i + 1], image.data[i + 2]];
        };
        const delta = (x, y) => at(plain, x, y).reduce((sum, v, k) => sum + Math.abs(v - at(ringed, x, y)[k]), 0);
        // Everything well inside the circle (clear of the glow's short inner falloff).
        let insideMax = 0;
        for (let a = 0; a < 360; a += 15) for (const f of [0, 0.4, 0.85]) {
          const r = radiusPx * f, t = a * Math.PI / 180;
          insideMax = Math.max(insideMax, delta(center.x + r * Math.cos(t), center.y + r * Math.sin(t)));
        }
        // The fog ramp: average change at points just outside the boundary, partway across the feather band and
        // beyond it, over every angle where all three are on screen and off the test line.
        let ramp = { near: 0, mid: 0, far: 0, n: 0 };
        for (let a = 0; a < 360; a += 10) {
          const t = a * Math.PI / 180;
          const pts = [2, 9, 60].map((d) => [center.x + (radiusPx + d * dpr) * Math.cos(t), center.y + (radiusPx + d * dpr) * Math.sin(t)]);
          if (!pts.every(([x, y]) => x >= 0 && y >= 0 && x < canvas.width && y < canvas.height)) continue;
          if (pts.some(([x, y]) => Math.abs((vertical ? x : y) - across) < lineHalf + 12 * dpr)) continue;
          ramp = { near: ramp.near + delta(...pts[0]), mid: ramp.mid + delta(...pts[1]), far: ramp.far + delta(...pts[2]), n: ramp.n + 1 };
        }
        return {
          ramp,
          insideMax,
          lineCentre: delta(...pointAt(across)),
          lineNeighbour: delta(...pointAt(across - side * (lineHalf + 2 * dpr))),
          // Plain ground outside the ring, away from the line and the circle.
          groundFar: delta(...pointAt(across - side * 20 * dpr)),
        };
      });
      expect(result.ramp.n, "enough angles on screen to measure the fade-in").toBeGreaterThanOrEqual(2);
      const { near, mid, far } = result.ramp;
      expect(far, "well outside, the ground is visibly fogged").toBeGreaterThan(result.ramp.n * 8);
      expect(near, "just outside the boundary the blur and fog have barely started (no hard step)").toBeLessThan(far * 0.6);
      expect(mid, "and they build up across the band").toBeGreaterThan(near);
      expect(mid, "and they build up across the band").toBeLessThan(far);
      expect(result.insideMax, "inside the circle every pixel is exactly as drawn without the ring").toBe(0);
      expect(result.lineCentre, "a dark line outside is lifted by blur and fog").toBeGreaterThan(40);
      expect(result.lineNeighbour, "the dark line bleeds softly into the ground next to it (blurred)").toBeGreaterThan(25);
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
  });
}
