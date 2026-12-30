// The hourly limits count per clock hour, so a test that counts up to a cap holds Date.now() half way through one: a run
// that crossed into the next hour would start the count again. node:test restores the clock when the test ends.
module.exports = function holdClockMidHour(t) {
  const held = Math.floor(Date.now() / 3600000) * 3600000 + 1800000;
  t.mock.method(Date, "now", () => held);
};
