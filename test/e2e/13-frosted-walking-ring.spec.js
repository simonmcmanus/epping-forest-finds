// @ts-check
// The walking-radius ring is frosted glass: the circle stays sharp and untouched, the map outside is softly blurred and
// fogged toward the ground colour (no black wash), and the cone/edge keep their own tiers. Measured on real canvas pixels.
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
        const ringed = snap();
        window.drawPaths = realPaths;
        const at = (image, x, y) => {
          const i = (Math.round(y) * canvas.width + Math.round(x)) * 4;
          return [image.data[i], image.data[i + 1], image.data[i + 2]];
        };
        const delta = (x, y) => at(plain, x, y).reduce((sum, v, k) => sum + Math.abs(v - at(ringed, x, y)[k]), 0);
        // Everything well inside the circle (clear of the edge line).
        let insideMax = 0;
        for (let a = 0; a < 360; a += 15) for (const f of [0, 0.4, 0.85]) {
          const r = radiusPx * f, t = a * Math.PI / 180;
          insideMax = Math.max(insideMax, delta(center.x + r * Math.cos(t), center.y + r * Math.sin(t)));
        }
        return {
          insideMax,
          lineCentre: delta(...pointAt(across)),
          lineNeighbour: delta(...pointAt(across - side * (lineHalf + 2 * dpr))),
          // Plain ground outside the ring, away from the line and the circle.
          groundFar: delta(...pointAt(across - side * 20 * dpr)),
        };
      });
      expect(result.insideMax, "inside the circle every pixel is exactly as drawn without the ring").toBe(0);
      expect(result.lineCentre, "a dark line outside is lifted by blur and fog").toBeGreaterThan(40);
      expect(result.lineNeighbour, "the dark line bleeds softly into the ground next to it (blurred)").toBeGreaterThan(25);
      expect(result.groundFar, "plain ground outside is fogged toward the ground colour, never dimmed to black").toBeLessThan(70);
    });
  });
}
