const test = require("node:test");
const assert = require("node:assert/strict");
const { engine } = require("../scripts/build-places-map.js");
const config = require("../data/places-map/buildings.json");
const spots = require("../places-map/data/spots.json");

test("surveyed Woodford Broadway parades retain distant size and restore physical width near", async () => {
  const [{ parse }, stature] = await Promise.all([engine("buildings.js"), engine("stature.js")]);
  const by = parse(config);
  const shapes = require("../places-map/data/shapes.json");
  for (const [id, metres] of [["historic-woodford-broadway-west", 77.11], ["historic-woodford-broadway-east", 67.14]]) {
    const own = by.get(id);
    assert.equal(own.latePhysicalWidth, true, id);
    assert.equal(own.realWidthMetres, metres, id);
    const shape = shapes[id];
    const m = { H: 3.4, scale: own.scale, outline: { shape }, latePhysicalWidth: own.latePhysicalWidth, realWidthMetres: metres };
    const original = 0.075;
    assert.equal(stature.measuredSize(m, original, 8.5), original, id + " has no distant upscaling floor");
    const close = stature.measuredSize(m, original, 340);
    const width = close * m.H * own.scale * stature.TOWN_POP * shape.size * shape.wide * 111.2;
    assert.ok(Math.abs(width - metres) < 0.05, id + ": measured " + width + " m");
    assert.deepEqual(spots[id], config.buildings.find(b => b.id === id).surveyedSpot, id + " remains reproducible");
  }
});

test("exterior old church retains surveyed site, not a displaced replacement", async () => {
  const [{ parse }, { MARKS }, { xy }] = await Promise.all([engine("buildings.js"), engine("monuments.js"), engine("util.js")]);
  const id = "church-chingford", before = MARKS.find(m => m.id === id), own = parse(config).get(id);
  assert.ok(before.shapeClose, "keeps the close 3D model");
  assert.equal(own.exteriorSite, true);
  assert.equal(own.east, 0);
  assert.equal(own.north, 0);
  assert.ok(Math.hypot(spots[id][0] - xy(before.x, before.y)[0], spots[id][1] - xy(before.x, before.y)[1]) * 111.2 < 3);
  assert.equal(spots[id].length, 4, "does not grow about an invented street anchor");
});
