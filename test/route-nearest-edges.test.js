const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// js/routing.js as the page loads it: plain functions, no modules.
// Its clock moves a whole slice on (ROUTING_SLICE_MS, 24) at every reading: each piece of work is then long enough for
// the build to hand the page a turn after it, however fast this machine is.
let clock = 0;
const context = vm.createContext({ setTimeout, performance: { now: () => (clock += 25) } });
vm.runInContext(`${fs.readFileSync(path.join(__dirname, "..", "js", "routing.js"), "utf8")}
this.routing = { buildRoutingGraph, buildRoutingGraphAsync, nearestRoutingEdges };`, context);
const { buildRoutingGraph, buildRoutingGraphAsync, nearestRoutingEdges } = context.routing;

let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
// Ways as they lie in a town: short legs on a coarse raster, so that many meet at the same corners and are as near as each other.
function ways(count) {
  return Array.from({ length: count }, () => {
    let x = random() * 0.12, y = random() * 0.12;
    const segment = [];
    for (let i = 0; i < 14; i += 1) {
      segment.push({ x: Math.round(x * 2500) / 2500, y: Math.round(y * 2500) / 2500 });
      x += (random() - 0.5) * 0.002;
      y += (random() - 0.5) * 0.002;
    }
    return { highway: "residential", segments: [segment] };
  });
}
// Every edge looked at, in the order of the graph.
function lookedAtOneByOne(graph, point, component, limit) {
  const all = [];
  graph.adjacency.forEach((edges, a) => {
    if (component != null && graph.componentId[a] !== component) return;
    for (const { to: b } of edges) {
      if (b < a) continue;
      const [pa, pb] = [graph.nodes[a], graph.nodes[b]];
      const [dx, dy] = [pb.x - pa.x, pb.y - pa.y];
      const long = dx * dx + dy * dy;
      const t = long > 0 ? Math.max(0, Math.min(1, ((point.x - pa.x) * dx + (point.y - pa.y) * dy) / long)) : 0;
      const at = { x: pa.x + dx * t, y: pa.y + dy * t };
      all.push({ a, b, distSq: (point.x - at.x) * (point.x - at.x) + (point.y - at.y) * (point.y - at.y) });
    }
  });
  return all.map((edge, i) => ({ edge, i })).sort((p, q) => p.edge.distSq - q.edge.distSq || p.i - q.i).slice(0, limit).map(({ edge }) => `${edge.a}-${edge.b}`);
}

test("a route joins the paths at the edges that a look at every single one of them finds nearest, in the same order", () => {
  const graph = buildRoutingGraph(ways(900), [], ({ x, y }) => ({ latitude: y, longitude: x }), (a, b, c, d) => Math.hypot(a - c, b - d));
  for (let i = 0; i < 120; i += 1) {
    // Some of them off the edge of the network.
    const point = { x: random() * 0.16 - 0.02, y: random() * 0.16 - 0.02 };
    for (const component of [graph.largestComponentId, null]) {
      for (const limit of [1, 40]) {
        const found = nearestRoutingEdges(graph, point, component, limit).map(({ a, b }) => `${a}-${b}`);
        assert.deepEqual([...found], lookedAtOneByOne(graph, point, component, limit));
      }
    }
  }
});

test("the app finds its network a piece at a time, so that the page can draw in between, and it is the one that is found in one go", async () => {
  // One long way, so that all the turns the page gets are in what is worked out from the network once every way is in it.
  const points = Array.from({ length: 60000 }, (_, i) => ({ x: (i % 300) * 1e-4, y: Math.floor(i / 300) * 1e-4 }));
  const args = [[{ highway: "residential", segments: [points] }], ways(40), ({ x, y }) => ({ latitude: y, longitude: x }), (a, b, c, d) => Math.hypot(a - c, b - d)];
  let turns = 0;
  let building = true;
  const page = (async () => { for (; building; turns += 1) await new Promise((next) => setTimeout(next, 0)); })();
  let inPieces;
  // A build that fails ends the page's turns too: left running, they would hold the test run open for ever.
  try {
    inPieces = await buildRoutingGraphAsync(...args);
  } finally {
    building = false;
    await page;
  }
  assert.ok(turns >= 16, `the page had ${turns} turns`);
  const inOneGo = buildRoutingGraph(...args);
  assert.deepEqual(inPieces, inOneGo);
  for (const point of [{ x: 0.01, y: 0.013 }, { x: -0.004, y: 0.03 }]) {
    const [found, all] = [inPieces, inOneGo].map((graph) => nearestRoutingEdges(graph, point, graph.largestComponentId, 40).map(({ a, b }) => `${a}-${b}`));
    assert.deepEqual([...found], [...all]);
  }
});
