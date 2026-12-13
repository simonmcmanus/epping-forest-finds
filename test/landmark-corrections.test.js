const test = require("node:test");
const assert = require("node:assert/strict");
const { correctedCoordinates } = require("../scripts/landmark-corrections");

test("a reviewed coordinate correction moves a landmark and leaves others where OSM put them", () => {
  const corrections = { "node/1": { coordinates: [0.0505, 51.6505], coordinatesReason: "wrong building" } };
  assert.deepEqual(correctedCoordinates("node/1", [0.05, 51.65], corrections), [0.0505, 51.6505]);
  assert.deepEqual(correctedCoordinates("node/2", [0.05, 51.65], corrections), [0.05, 51.65]);
});
