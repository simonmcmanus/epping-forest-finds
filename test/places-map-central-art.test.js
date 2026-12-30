const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const shapes = require("../places-map/data/shapes.json");
const locals = require("../places-map/data/locals.json");
const config = require("../data/places-map/buildings.json");
const spots = require("../places-map/data/spots.json");
const { engine } = require("../scripts/build-places-map.js");
const SITE = [
  ["historic-odeon-south-woodford", "manual/odeon-south-woodford", "woodford", 27.1, 54.84],
  ["historic-essex-county-cricket-pavilion", "manual/essex-county-cricket-pavilion", "leyton", 35.54, 16.5]
];

test("the cinema and county pavilion are original surveyed 3D buildings with clickable existing place identities", async () => {
  const { parse } = await engine("buildings.js");
  const { measuredSize, TOWN_POP } = await engine("stature.js");
  const parsed = parse(config);
  const png = (file) => fs.readFileSync(path.join(__dirname, "../assets/towns/landmarks", file));
  for (const [id, record, town, width, depth] of SITE) {
    const asset = shapes[id], own = parsed.get(id), local = locals.find((m) => m.id === id);
    const line = config.buildings.find((b) => b.id === id);
    assert.ok(asset.footprint.length > 4 && asset.faces.length > 15, id);
    assert.equal(local.t, town);
    assert.equal(local.link, "/nearby#place=id:" + record);
    assert.equal(local.replaceFootprint, true);
    assert.equal(own.latePhysicalWidth, true);
    assert.deepEqual(spots[id], line.surveyedSpot);
    const m = { H: 4, scale: own.scale, outline: {shape:asset}, latePhysicalWidth:true, realWidthMetres: width };
    const unit = m.H * m.scale * TOWN_POP * asset.size * measuredSize(m, .1, 340);
    assert.ok(Math.abs(unit * asset.wide * 111.2 - width) < .02);
    assert.ok(Math.abs(unit * asset.deep * 111.2 - depth) < .02);
    for (const view of ["front", "side", "back"]) {
      const b = png(id + "-" + view + ".png");
      assert.equal(b.readUInt32BE(16), 512);
      assert.equal(b.readUInt32BE(20), 512);
      assert.equal(b[25], 6, "RGBA transparent artwork");
    }
  }
});
