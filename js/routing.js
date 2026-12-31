// Builds a walkable routing graph from the app's normalized road/path features
// (js/normalize.js's toRoadFeature/toPathFeature output, state.roads/state.paths) and finds
// shortest routes across it for the selected-target route line (drawSelectedRoute in
// js/renderer.js). Pure functions only -- no `state`/DOM access -- so this can be unit tested
// in isolation, matching js/normalize.js's own no-DOM-dependency convention.
//
// Coordinate space: graph nodes are the same projected world {x,y} points already sitting in
// state.roads[].segments / state.paths[].segments (see projectLonLat in index.html) -- callers
// snap and draw with those points directly, no extra conversion. Edge weights are real-world
// metres, computed once at build time from caller-supplied `toLatLon`/`distanceMetresFn`
// (index.html's unprojectPoint/distanceMetres) rather than raw Euclidean distance in world
// units, so the shortest path found is the shortest real walk.
//
// Junction topology: OSM ways sharing a junction share the exact same node coordinate from
// Overpass ("out geom"), so snapping every segment vertex to a coordinate-rounded key
// reconstructs the network without needing real OSM node IDs (normalize.js's segments are plain
// {x,y} arrays with no IDs attached). See ROUTING_NODE_PRECISION below for the rounding.

// World-unit coordinate rounding used to merge shared way endpoints into one graph node.
// 1e-6 degrees of longitude/Mercator-y is sub-millimetre at this projection's scale -- far
// tighter than any real floating-point noise, so it only ever merges genuinely coincident OSM
// nodes, never two distinct nearby junctions.
const ROUTING_NODE_PRECISION = 6;

// Highway/path types the router will cross, each mapped to a weight multiplier applied to its
// real distance. Every value is >=1: it *penalises* a type relative to a plain dedicated path,
// steering the search toward footpaths and quiet streets over busier roads when more than one
// way connects two points, without ever ruling a road out outright (some destinations are only
// reachable by street). motorway/trunk (and their _link variants) are deliberately absent --
// not walkable/safe, so those ways never enter the graph at all.
const ROUTING_TYPE_WEIGHTS = {
  path: 1, footway: 1, bridleway: 1, track: 1, byway: 1, cycleway: 1,
  pedestrian: 1.05, living_street: 1.05,
  residential: 1.15, service: 1.15, unclassified: 1.15,
  tertiary: 1.3, tertiary_link: 1.3,
  secondary: 1.6, secondary_link: 1.6,
  primary: 2, primary_link: 2,
};

// Alleys are highway=service ways additionally tagged service=alley -- OSM's way of marking a
// narrow pedestrian/service cut-through, distinct from a car park aisle or loading bay (also
// highway=service, but not walkable-shortcut in the same way). js/normalize.js's toRoadFeature
// already tells the two apart (roadType: "alley" vs "service") and js/renderer.js already
// draws alleys as the thinnest, faintest road line for the same reason -- so route them like a
// footpath too, rather than penalising them at the generic "service" rate.
function routingWeightForFeature(feature) {
  if (!feature) return null;
  const highway = feature.highway;
  if (highway === "service" && feature.service === "alley") return ROUTING_TYPE_WEIGHTS.path;
  return Object.prototype.hasOwnProperty.call(ROUTING_TYPE_WEIGHTS, highway)
    ? ROUTING_TYPE_WEIGHTS[highway]
    : null;
}

function routingNodeKey(point) {
  return point.x.toFixed(ROUTING_NODE_PRECISION) + "," + point.y.toFixed(ROUTING_NODE_PRECISION);
}

// The app works its network out so many points at a time and lets the page draw in between: all of it at once holds a phone up for 150 ms.
const ROUTING_PIECE = 6000;

// Flood-fills `adjacency` to find every node's connected component, via a plain iterative
// stack (not recursion -- the biggest component here is 160k+ nodes deep) since OSM road/path
// data is never one single connected graph: small fenced-off fragments, mapped-but-unlinked
// station forecourts, and similar data gaps are common and expected (see findRoutePoints below
// for why the *size* of each node's component matters, not just its existence). Returns a
// `componentId` array parallel to `nodes`/`adjacency`, plus `largestComponentId` -- across this
// app's own regional data the largest component holds ~98.5% of all nodes, with every other
// component two orders of magnitude smaller, so "largest" reliably means "the real, walkable
// network" rather than a coin flip between comparably-sized regions.
function computeRoutingComponents(adjacency) {
  return routingComponentsInPieces(adjacency, Infinity).next().value;
}

// The same as a generator that stops after every `piece` nodes.
function* routingComponentsInPieces(adjacency, piece) {
  const n = adjacency.length;
  const componentId = new Int32Array(n).fill(-1);
  const componentSizes = [];
  let looked = 0;
  for (let start = 0; start < n; start += 1) {
    if (componentId[start] !== -1) continue;
    const id = componentSizes.length;
    let size = 0;
    const stack = [start];
    componentId[start] = id;
    while (stack.length) {
      const u = stack.pop();
      size += 1;
      for (const edge of adjacency[u]) {
        if (componentId[edge.to] === -1) {
          componentId[edge.to] = id;
          stack.push(edge.to);
        }
      }
      looked += 1;
      if (looked % piece === 0) yield;
    }
    componentSizes.push(size);
  }
  let largestComponentId = 0;
  for (let i = 1; i < componentSizes.length; i += 1) {
    if (componentSizes[i] > componentSizes[largestComponentId]) largestComponentId = i;
  }
  return { componentId, componentSizes, largestComponentId };
}

async function inPieces(work, pause) {
  let step = work.next();
  while (!step.done) {
    await pause();
    step = work.next();
  }
  return step.value;
}

// Shared graph-accumulation state used by both buildRoutingGraph (synchronous, for tests and
// small inputs) and buildRoutingGraphAsync (chunked/yielding, used by the app itself so a
// ~120k-node build never blocks a frame -- see ensureRoutingGraph in js/loader.js). Keeping one
// implementation of the actual graph-building logic behind this factory means the sync and
// async entry points can never drift apart into producing different graphs.
function createRoutingGraphBuilder(toLatLon, distanceMetresFn) {
  const nodeIndex = new Map();
  const nodes = [];
  const adjacency = [];

  function nodeId(point) {
    const key = routingNodeKey(point);
    let id = nodeIndex.get(key);
    if (id === undefined) {
      id = nodes.length;
      nodeIndex.set(key, id);
      nodes.push(point);
      adjacency.push([]);
    }
    return id;
  }

  function addEdge(fromId, toId, point1, point2, weight) {
    const a = toLatLon(point1);
    const b = toLatLon(point2);
    const metres = distanceMetresFn(a.latitude, a.longitude, b.latitude, b.longitude);
    if (!(metres > 0)) return; // skip zero-length / degenerate segments
    const cost = metres * weight;
    adjacency[fromId].push({ to: toId, metres, cost });
    adjacency[toId].push({ to: fromId, metres, cost });
  }

  return {
    // Adds every routable feature in `features` (a state.roads/state.paths-shaped array) to the
    // graph being built. Safe to call repeatedly with successive slices of a larger array --
    // that's exactly what buildRoutingGraphAsync below does to spread the work across ticks.
    addFeatures(features) {
      for (const feature of features || []) {
        const weight = routingWeightForFeature(feature);
        if (weight == null) continue;
        for (const segment of feature.segments || []) {
          let prevId = null;
          let prevPoint = null;
          for (const point of segment) {
            const id = nodeId(point);
            if (prevId !== null && prevId !== id) {
              addEdge(prevId, id, prevPoint, point, weight);
            }
            prevId = id;
            prevPoint = point;
          }
        }
      }
    },
    build() {
      return { nodes, adjacency, ...computeRoutingComponents(adjacency) };
    },
    async buildInPieces(pause) {
      return { nodes, adjacency, ...await inPieces(routingComponentsInPieces(adjacency, ROUTING_PIECE), pause) };
    },
  };
}

// Builds the graph in one synchronous pass. `roadFeatures`/`pathFeatures` are state.roads/
// state.paths-shaped arrays (each with .highway and .segments -- see js/normalize.js).
// `toLatLon` converts a world {x,y} point back to {latitude,longitude} (index.html's
// unprojectPoint); `distanceMetresFn(lat1, lon1, lat2, lon2)` returns real metres between two
// lat/lon pairs (index.html's distanceMetres). Both are injected rather than imported so this
// module stays dependency-free for testing. Fine for tests and small inputs; the app itself
// uses buildRoutingGraphAsync below so the full ~28k-way regional network doesn't build inside
// a single blocking call.
function buildRoutingGraph(roadFeatures, pathFeatures, toLatLon, distanceMetresFn) {
  const builder = createRoutingGraphBuilder(toLatLon, distanceMetresFn);
  builder.addFeatures(roadFeatures);
  builder.addFeatures(pathFeatures);
  return builder.build();
}

// How long the async build holds the main thread before it yields.
const ROUTING_SLICE_MS = 24;

// Same result as buildRoutingGraph, but processes `featureBatchSize` features at a time (default
// 500, matching loadMapData's own road-processing batch size in js/loader.js) and yields to the
// main thread with a zero-delay setTimeout once a slice is used up, so building the full regional graph
// (~28k ways) never blocks a frame or an in-flight input handler. Returns a Promise.
function buildRoutingGraphAsync(roadFeatures, pathFeatures, toLatLon, distanceMetresFn, featureBatchSize) {
  const batchSize = featureBatchSize || 500;
  const builder = createRoutingGraphBuilder(toLatLon, distanceMetresFn);
  const allFeatures = [...(roadFeatures || []), ...(pathFeatures || [])];
  // A yield waits behind whatever frame the page is drawing, which over the 3D map on a slow phone is long: so pieces
  // are run on until this slice is used up, rather than one piece a frame.
  let since = performance.now();
  const yieldToMainThread = () => (performance.now() - since < ROUTING_SLICE_MS
    ? undefined
    : new Promise((resolve) => setTimeout(() => { since = performance.now(); resolve(); }, 0)));

  async function run() {
    for (let i = 0; i < allFeatures.length; i += batchSize) {
      builder.addFeatures(allFeatures.slice(i, i + batchSize));
      if (i + batchSize < allFeatures.length) await yieldToMainThread();
    }
    await yieldToMainThread();
    const graph = await builder.buildInPieces(yieldToMainThread);
    await yieldToMainThread();
    // Made here, and not in the tap that asks for the first route.
    await inPieces(routingEdgeCellsInPieces(graph, graph.largestComponentId, ROUTING_PIECE), yieldToMainThread);
    return graph;
  }

  return run();
}

// Finds the graph node nearest to `point` (plain nearest-vertex search, not nearest-point-on-
// edge -- OSM way vertices sit ~20m apart on average across this dataset, so the extra accuracy
// of projecting onto edges isn't worth the added complexity for a walking-directions line).
// Returns null only if the graph has no nodes at all (or, with `componentId` given, no nodes in
// that component). Pass `componentId` to restrict the search to one connected component -- see
// findRoutePoints below, which snaps to the graph's largest component specifically, so a target
// sitting a few metres from a small disconnected stub (a mapped-but-unlinked station forecourt
// footway is a real, recurring example) doesn't strand the search there instead of on the real,
// reachable network just slightly further away.
// Pass `preferredDirection` (the destination) to bias the pick toward nodes lying in the direction of
// travel. Direction is only a tiebreaker among comparably close nodes: the pick is capped at 2.5x the
// distance of the truly nearest node, beyond which the nearest node wins.
function nearestRoutingNode(graph, point, componentId, preferredDirection) {
  const nodes = graph && graph.nodes;
  if (!nodes || !nodes.length) return null;
  const componentIds = componentId != null ? graph.componentId : null;
  let bestId = -1;
  let bestScore = Infinity;
  
  // Direction of travel: from the point being snapped toward the preferred point (the destination).
  const toDestX = preferredDirection ? preferredDirection.x - point.x : 0;
  const toDestY = preferredDirection ? preferredDirection.y - point.y : 0;
  const toDestLen = Math.sqrt(toDestX * toDestX + toDestY * toDestY);
  
  for (let i = 0; i < nodes.length; i += 1) {
    if (componentIds && componentIds[i] !== componentId) continue;
    const dx = nodes[i].x - point.x;
    const dy = nodes[i].y - point.y;
    const distSq = dx * dx + dy * dy;
    
    let score = distSq;
    
    // If we have a direction preference, weight the squared distance by how far the node lies from the
    // direction of travel. A node exactly under the point has no direction and is simply the nearest possible.
    if (preferredDirection && toDestLen > 0 && distSq > 0) {
      // Cosine of the angle between the direction of travel and the way to this node, from the same point.
      const dot = (nodes[i].x - point.x) * toDestX + (nodes[i].y - point.y) * toDestY;
      const cosAngle = dot / (Math.sqrt(distSq) * toDestLen);
      
      // Nodes toward the destination score better, nodes behind or to the side score worse. The final
      // pick is still capped at 2.5x the nearest node's distance (see below), so this only decides
      // between comparably close nodes.
      // cosAngle ranges from -1 (behind) to 1 (directly ahead)
      // Convert to a multiplier: -1 -> 3x penalty, 0 -> 1x, 1 -> 0.3x bonus
      const directionMultiplier = Math.pow(Math.max(0.1, 1 - cosAngle), 1.5);
      score = distSq * directionMultiplier;
    }
    
    if (score < bestScore) {
      bestScore = score;
      bestId = i;
    }
  }
  if (bestId === -1) return null;
  // Direction is only a tiebreaker within a 2.5x distance cap. Left unchecked, the directional weighting
  // lets a node several times further away win just for lying toward the destination, and the straight
  // connector to it then cuts across buildings and open ground. Cap the pick at 2.5x the truly nearest
  // node's distance; beyond that, take the nearest node.
  if (preferredDirection) {
    let nearestId = -1;
    let nearestSq = Infinity;
    for (let i = 0; i < nodes.length; i += 1) {
      if (componentIds && componentIds[i] !== componentId) continue;
      const dx = nodes[i].x - point.x;
      const dy = nodes[i].y - point.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < nearestSq) { nearestSq = distSq; nearestId = i; }
    }
    const bdx = nodes[bestId].x - point.x;
    const bdy = nodes[bestId].y - point.y;
    const maxPickFactor = 2.5;
    if (bdx * bdx + bdy * bdy > nearestSq * maxPickFactor * maxPickFactor) bestId = nearestId;
  }
  return { nodeId: bestId, point: nodes[bestId] };
}

// Minimal binary min-heap keyed by priority, used by dijkstraPath below. Kept inline rather than
// a naive O(n) scan for the frontier -- the graph has 100k+ nodes (the full Epping Forest area's
// roads+paths), so an unindexed scan per pop would make every query far too slow.
function createRoutingHeap() {
  const items = [];
  function swap(i, j) { const t = items[i]; items[i] = items[j]; items[j] = t; }
  return {
    get size() { return items.length; },
    push(priority, value) {
      items.push({ priority, value });
      let i = items.length - 1;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (items[parent].priority <= items[i].priority) break;
        swap(parent, i);
        i = parent;
      }
    },
    pop() {
      const top = items[0];
      const last = items.pop();
      if (items.length) {
        items[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = i * 2 + 2;
          let smallest = i;
          if (l < items.length && items[l].priority < items[smallest].priority) smallest = l;
          if (r < items.length && items[r].priority < items[smallest].priority) smallest = r;
          if (smallest === i) break;
          swap(smallest, i);
          i = smallest;
        }
      }
      return top;
    },
  };
}

// Dijkstra's algorithm from startNode to endNode over `graph`, prioritising each edge by
// `edge[priorityKey]` -- by default `.cost` (real metres * the type preference multiplier, see
// ROUTING_TYPE_WEIGHTS), which is what produces the footpath/quiet-street-preferring route
// findRoutePoints normally draws. Pass priorityKey "metres" to instead find the plain shortest
// real-world walk, ignoring the type preference entirely -- findRoutePoints below falls back to
// this when the preferred route is a pathological detour (see its own comment). Either way the
// path's actual `.metres` (real, unweighted distance) is reported alongside it, so callers can
// sanity-check the result against the straight-line distance without re-walking the path.
// Returns null when the two nodes aren't connected (the road/path network isn't one single
// connected component -- small fenced-off fragments exist, see spec-data-rendering.md).
function dijkstraPath(graph, startNode, endNode, priorityKey) {
  const key = priorityKey || "cost";
  const n = graph.adjacency.length;
  if (startNode < 0 || endNode < 0 || startNode >= n || endNode >= n) return null;
  const cost = new Float64Array(n).fill(Infinity);
  const metres = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const visited = new Uint8Array(n);
  cost[startNode] = 0;
  metres[startNode] = 0;
  const heap = createRoutingHeap();
  heap.push(0, startNode);

  while (heap.size) {
    const { priority: d, value: u } = heap.pop();
    if (visited[u]) continue;
    visited[u] = 1;
    if (d > cost[u]) continue; // stale heap entry
    if (u === endNode) break; // shortest path to the target is finalised
    for (const edge of graph.adjacency[u]) {
      if (visited[edge.to]) continue;
      const nextCost = d + edge[key];
      if (nextCost < cost[edge.to]) {
        cost[edge.to] = nextCost;
        metres[edge.to] = metres[u] + edge.metres;
        prev[edge.to] = u;
        heap.push(nextCost, edge.to);
      }
    }
  }

  if (!Number.isFinite(cost[endNode])) return null;

  const nodeIds = [];
  for (let cur = endNode; cur !== -1; cur = prev[cur]) nodeIds.push(cur);
  nodeIds.reverse();
  return { nodeIds, metres: metres[endNode] };
}

// The edges of the graph (or of one component) by the square of ground that they begin in, each square with the box that holds all of its
// edges, so that a search looks only into the squares that can hold one of the nearest. In the world's units: about 200 metres.
const ROUTING_EDGE_CELL = 0.003;
const _routingEdgeCells = new WeakMap();
function routingEdgeCells(graph, componentId) {
  const kept = _routingEdgeCells.get(graph);
  if (kept && kept.nodes === graph.nodes.length && kept.componentId === componentId) return kept.cells;
  return routingEdgeCellsInPieces(graph, componentId, Infinity).next().value;
}
function* routingEdgeCellsInPieces(graph, componentId, piece) {
  const { nodes, adjacency } = graph;
  const componentIds = componentId != null ? graph.componentId : null;
  const byPlace = new Map();
  let order = 0;
  for (let a = 0; a < nodes.length; a += 1) {
    if (a && a % piece === 0) yield;
    if (componentIds && componentIds[a] !== componentId) continue;
    const pa = nodes[a];
    const place = Math.floor(pa.x / ROUTING_EDGE_CELL) * 1e6 + Math.floor(pa.y / ROUTING_EDGE_CELL);
    for (const { to: b } of adjacency[a]) {
      if (b < a) continue; // each undirected edge once
      const pb = nodes[b];
      let cell = byPlace.get(place);
      if (!cell) byPlace.set(place, cell = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, edges: [] });
      cell.minX = Math.min(cell.minX, pa.x, pb.x);
      cell.maxX = Math.max(cell.maxX, pa.x, pb.x);
      cell.minY = Math.min(cell.minY, pa.y, pb.y);
      cell.maxY = Math.max(cell.maxY, pa.y, pb.y);
      cell.edges.push(a, b, order);
      order += 1;
    }
  }
  const cells = [...byPlace.values()];
  _routingEdgeCells.set(graph, { nodes: nodes.length, componentId, cells });
  return cells;
}

// The `limit` edges of the graph (restricted to one component when `componentId` is given) closest to
// `point`, nearest first, each with the closest point on the edge: { a, b, t, point, distSq }, where t
// is how far along a->b the snap point lies. Edges are straight between their two vertices, which is
// exactly how the path or road is drawn. Of two as near as each other the one that the graph has first comes first.
function nearestRoutingEdges(graph, point, componentId, limit) {
  const nodes = graph && graph.nodes;
  if (!nodes || !nodes.length) return [];
  const cells = routingEdgeCells(graph, componentId);
  const best = [];
  // None of the nearest is further off than the furthest corner of a square that has as many edges as are asked for.
  let reach = Infinity;
  for (const { minX, maxX, minY, maxY, edges } of cells) {
    if (edges.length < limit * 3) continue;
    const dx = Math.max(Math.abs(point.x - minX), Math.abs(point.x - maxX));
    const dy = Math.max(Math.abs(point.y - minY), Math.abs(point.y - maxY));
    reach = Math.min(reach, (dx * dx + dy * dy) * (1 + 1e-9));
  }
  for (const { minX, maxX, minY, maxY, edges } of cells) {
    const wide = Math.max(0, minX - point.x, point.x - maxX);
    const high = Math.max(0, minY - point.y, point.y - maxY);
    if (wide * wide + high * high > reach) continue;
    for (let i = 0; i < edges.length; i += 3) {
      const a = edges[i], b = edges[i + 1], order = edges[i + 2];
      const pa = nodes[a];
      const pb = nodes[b];
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const lenSq = dx * dx + dy * dy;
      let t = lenSq > 0 ? ((point.x - pa.x) * dx + (point.y - pa.y) * dy) / lenSq : 0;
      t = Math.max(0, Math.min(1, t));
      const sx = pa.x + dx * t;
      const sy = pa.y + dy * t;
      const distSq = (point.x - sx) * (point.x - sx) + (point.y - sy) * (point.y - sy);
      const before = (one) => one.distSq < distSq || (one.distSq === distSq && one.order < order);
      if (best.length === limit && before(best[best.length - 1])) continue;
      let at = best.length;
      while (at > 0 && !before(best[at - 1])) at -= 1;
      best.splice(at, 0, { a, b, t, point: { x: sx, y: sy }, distSq, order });
      if (best.length > limit) best.pop();
      if (best.length === limit) reach = Math.min(reach, best[best.length - 1].distSq * (1 + 1e-9));
    }
  }
  return best;
}

const ROUTING_CONNECTOR_COST_FACTOR = 3;

// Temporarily adds one node per snap candidate, lying on its edge and joined to both ends of it, so
// the search can start and finish part-way along a path. `fromGroup` and `toGroup` are arrays of
// { candidate, metres }: every start candidate hangs off one new start node and every end candidate off
// one new end node, each joined by its straight connector length, so a single search picks the best
// pairing. detach() puts the graph back exactly as it was; callers do both within one synchronous call.
function attachVirtualNodes(graph, fromGroup, toGroup) {
  const undo = [];
  function addNode(point) {
    const id = graph.nodes.length;
    graph.nodes.push(point);
    graph.adjacency.push([]);
    undo.push(() => { graph.adjacency.pop(); graph.nodes.pop(); });
    return id;
  }
  function link(from, to, metres, cost) {
    graph.adjacency[from].push({ to, metres, cost });
    undo.push(() => graph.adjacency[from].pop());
  }
  function attachGroup(group, terminal, towardTerminal) {
    return group.map(({ candidate, metres }) => {
      const edge = graph.adjacency[candidate.a].find((e) => e.to === candidate.b);
      const id = addNode(candidate.point);
      const toA = { metres: edge.metres * candidate.t, cost: edge.cost * candidate.t };
      const toB = { metres: edge.metres * (1 - candidate.t), cost: edge.cost * (1 - candidate.t) };
      link(id, candidate.a, toA.metres, toA.cost);
      link(id, candidate.b, toB.metres, toB.cost);
      link(candidate.a, id, toA.metres, toA.cost);
      link(candidate.b, id, toB.metres, toB.cost);
      // Walking off the network is off-path ground, so it costs several times its length: a far join is
      // chosen only when it saves a great deal, never merely because the path is quicker per metre.
      if (towardTerminal) link(id, terminal, metres, metres * ROUTING_CONNECTOR_COST_FACTOR);
      else link(terminal, id, metres, metres * ROUTING_CONNECTOR_COST_FACTOR);
      return { id, candidate };
    });
  }
  const detach = () => { for (let i = undo.length - 1; i >= 0; i -= 1) undo[i](); };
  let start;
  let end;
  try {
    start = addNode({ x: 0, y: 0 });
    end = addNode({ x: 0, y: 0 });
    const fromNodes = attachGroup(fromGroup, start, false);
    const toNodes = attachGroup(toGroup, end, true);
    // Two snaps on the same edge must connect directly, not by walking out to a vertex and back.
    for (const f of fromNodes) {
      for (const t of toNodes) {
        if (f.candidate.a !== t.candidate.a || f.candidate.b !== t.candidate.b) continue;
        const edge = graph.adjacency[f.candidate.a].find((e) => e.to === f.candidate.b);
        const span = Math.abs(f.candidate.t - t.candidate.t);
        link(f.id, t.id, edge.metres * span, edge.cost * span);
        link(t.id, f.id, edge.metres * span, edge.cost * span);
      }
    }
  } catch (error) {
    detach();
    throw error;
  }
  return {
    start,
    end,
    detach,
  };
}

// Top-level entry point: finds a walking route from `fromPoint` to `toPoint` (both world {x,y})
// across `graph`, and returns it as an array of world points ready to draw -- the real start and
// end points followed by the graph's node path in between -- or null when a sensible route
// can't be found, in which case the caller should fall back to a plain straight line:
//   - either point is further than options.maxSnapMetres from the nearest node in the graph's
//     largest connected component (there's no real, reachable path/road near it -- see below for
//     why "largest component" specifically, rather than just "nearest node anywhere"), or
//   - neither the type-weighted route nor the plain-shortest one (see below) comes in under
//     options.maxDetourRatio times the straight-line distance -- both points are on the real
//     network, but only reachable from each other via a pathologically long walk.
//
// Both points snap only onto the graph's largest component (computeRoutingComponents, computed
// once at build time), never onto whichever node happens to be geometrically nearest. Real OSM
// road/path data is never one single connected graph -- small fenced-off fragments, and mapped-
// but-unlinked station forecourt/platform footways, are common -- and since those fragments are
// two-plus orders of magnitude smaller than the real network here (confirmed against this app's
// own regional data: ~98.5% of all graph nodes sit in one component), a target a few metres from
// one of them is far better served by walking the extra distance onto the real network than by
// being snapped onto a two- or three-node dead end that goes nowhere. Snapping both ends to the
// same component also means they can never be "disconnected from each other" -- any two nodes in
// one connected component are reachable from each other by definition -- so that failure mode,
// which used to require a maxDetourRatio rejection to catch after the fact, is avoided upfront.
//
// The search itself runs twice at most. The first pass prioritises ROUTING_TYPE_WEIGHTS-weighted
// cost, same as ever, so a quiet footpath is still preferred over a busier road when the two are
// real-world comparable. But on a longer, multi-junction walk, a chain of individually-reasonable
// preferences for the quieter option at each junction can compound into a route that is, in
// aggregate, many times longer than a plain direct one would be -- reproduced against this app's
// own regional data (see test/forest-finds.test.js's "falls back to the plain-shortest route"
// test for a worked example and the exact numbers). Rejecting that outright and falling back to
// an as-the-crow-flies line is a worse experience than a real (if slightly less scenic) walking
// route, so when the weighted route fails the detour check, a second pass re-runs Dijkstra
// prioritising real distance (`priorityKey: "metres"`, ignoring the type preference entirely)
// and uses that route instead if it, in turn, passes the same check.
function findRoutePoints(graph, fromPoint, toPoint, options) {
  if (!graph || !graph.nodes || !graph.nodes.length) return null;
  const toLatLon = options.toLatLon;
  const distanceMetresFn = options.distanceMetresFn;
  const maxSnapMetres = options.maxSnapMetres != null ? options.maxSnapMetres : 250;
  const maxDetourRatio = options.maxDetourRatio != null ? options.maxDetourRatio : 4;

  const fromLatLon = toLatLon(fromPoint);
  const toLatLonValue = toLatLon(toPoint);
  const straightLineMetres = distanceMetresFn(
    fromLatLon.latitude, fromLatLon.longitude,
    toLatLonValue.latitude, toLatLonValue.longitude
  );
  if (!(straightLineMetres > 0)) return null;

  // A ratio alone refuses almost every short trip, since reaching a path at all can take more walking
  // than the straight gap: a place 11m away is routinely 60m by the nearest path. So when both searches
  // fail the ratio, the plain-shortest walk is still accepted if it is within a flat allowance of the gap.
  const detourLimitMetres = straightLineMetres * maxDetourRatio;
  const shortTripLimitMetres = straightLineMetres + 300;
  const mainComponent = graph.largestComponentId;
  // Both ends snap to the nearest point on the nearest real path or road (an edge, not just its
  // vertices) whose straight connector to the walker does not cross a building. A path vertex can be
  // 20m or more from where the nearest edge actually passes, so snapping to vertices alone drew
  // connectors across gardens and houses. options.connectorBlocked(a, b) reports a world-space
  // segment that is not walkable (it crosses a building); when no candidate within maxSnapMetres has
  // a clear connector there is no walkable route and the caller is told so with null.
  const connectorBlocked = typeof options.connectorBlocked === "function" ? options.connectorBlocked : null;
  // Several candidates per end are kept: the nearest clear edge is not always the one that leads
  // somewhere (a footpath running past the back of a garden, say), so the search chooses between them.
  const MAX_SNAP_CANDIDATES = 6;
  function pickSnaps(point) {
    const picks = [];
    const pointLatLon = toLatLon(point);
    for (const candidate of nearestRoutingEdges(graph, point, mainComponent, 40)) {
      const snapped = toLatLon(candidate.point);
      const metres = distanceMetresFn(pointLatLon.latitude, pointLatLon.longitude, snapped.latitude, snapped.longitude);
      if (metres > maxSnapMetres) break; // nearest first, the rest are further
      if (connectorBlocked && metres > 0 && connectorBlocked(point, candidate.point)) continue;
      // Nearby alternatives only: a join much further out than the nearest clear one is a shortcut
      // across open ground, not a way onto the network.
      if (picks.length && metres > Math.max(picks[0].metres * 2.5, picks[0].metres + 10)) break;
      picks.push({ candidate, metres });
      if (picks.length === MAX_SNAP_CANDIDATES) break;
    }
    return picks;
  }
  const fromPicks = pickSnaps(fromPoint);
  if (!fromPicks.length) return null;
  const toPicks = pickSnaps(toPoint);
  if (!toPicks.length) return null;

  let virtual = null;
  let path;
  let routeMetres;
  try {
    virtual = attachVirtualNodes(graph, fromPicks, toPicks);
    const fromId = virtual.start;
    const toId = virtual.end;
    path = dijkstraPath(graph, fromId, toId);
    if (!path) return null;
    routeMetres = path.metres; // includes both connectors
    if (routeMetres > detourLimitMetres) {
      const shortestPath = dijkstraPath(graph, fromId, toId, "metres");
      const shortestRouteMetres = shortestPath ? shortestPath.metres : Infinity;
      if (shortestPath && (shortestRouteMetres <= detourLimitMetres || shortestRouteMetres <= shortTripLimitMetres)) {
        path = shortestPath;
        routeMetres = shortestRouteMetres;
      } else {
        return null;
      }
    }
    // The first and last ids are the temporary start and end nodes, not places on the map.
    const points = path.nodeIds.slice(1, -1).map((id) => graph.nodes[id]);
    return [fromPoint, ...points, toPoint];
  } finally {
    if (virtual) virtual.detach();
  }
}


// --- Building guard for the short connector from a pin or walker to the nearest path ---
//
// One rule, shared by the live app (routeConnectorBlocked in js/renderer.js) and the walk-route script
// (scripts/compute-walk-routes.js, which loads this file), so stored routes and the app cannot drift apart.
// A building that holds an end of the connector is never held against it, and neither is one with a wall
// within ROUTE_OWN_BUILDING_METRES of exactly one end: a pin on a building outline, or a centroid a few
// centimetres outside it, belongs to that house and has to leave it. Anyone further outside, even 1.5m, is a
// walker, and a connector through the house to its far side is not a walk (#1352). With both ends that close to
// the same building (a 1m shed with an end beside each wall) the connector is a walk across it, so it stays
// blocked.
const ROUTE_OWN_BUILDING_METRES = 0.5;

// True when `p` ({x, y} world point) is within `tolerance` of a wall of `ring` (flat [x0, y0, x1, y1, ...]).
function routePointNearRing(ring, p, tolerance) {
  const limitSq = tolerance * tolerance;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const ax = ring[j * 2], ay = ring[j * 2 + 1], dx = ring[i * 2] - ax, dy = ring[i * 2 + 1] - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / lenSq)) : 0;
    const ex = p.x - ax - dx * t, ey = p.y - ay - dy * t;
    if (ex * ex + ey * ey <= limitSq) return true;
  }
  return false;
}

function routePointInRing(ring, p) {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = ring[i * 2], yi = ring[i * 2 + 1], xj = ring[j * 2], yj = ring[j * 2 + 1];
    if ((yi > p.y) !== (yj > p.y) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function routeSegmentCrossesRing(ring, a, b) {
  const n = ring.length / 2;
  const orient = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const cx = ring[j * 2], cy = ring[j * 2 + 1], dx = ring[i * 2], dy = ring[i * 2 + 1];
    const o1 = orient(a.x, a.y, b.x, b.y, cx, cy);
    const o2 = orient(a.x, a.y, b.x, b.y, dx, dy);
    const o3 = orient(cx, cy, dx, dy, a.x, a.y);
    const o4 = orient(cx, cy, dx, dy, b.x, b.y);
    if (((o1 > 0) !== (o2 > 0)) && ((o3 > 0) !== (o4 > 0))) return true;
  }
  return false;
}

// True when the straight connector a-b (world points) crosses any of `rings` (building outlines as flat
// [x, y, ...] arrays) that it is not exempt from. The app and the script use different world units, so the caller
// passes `metresToWorld`, the size of one metre in world x at the connector (see ROUTE_OWN_BUILDING_METRES).
// With `fromWalker`, `a` is a person's position rather than a pin and `b` a point on the network: only a building
// that holds `a` is exempt, so standing right against a wall is no licence to walk through that house (#1389).
function connectorBlockedByRings(rings, a, b, metresToWorld, fromWalker = false) {
  const tolerance = ROUTE_OWN_BUILDING_METRES * metresToWorld;
  // Both ends are pulled in a hair so a pin lying exactly on a wall, walking away from it, does not read as
  // touching that wall.
  const inner = {
    a: { x: a.x + (b.x - a.x) * 1e-3, y: a.y + (b.y - a.y) * 1e-3 },
    b: { x: b.x + (a.x - b.x) * 1e-3, y: b.y + (a.y - b.y) * 1e-3 },
  };
  for (const ring of rings) {
    if (!ring || ring.length < 6) continue;
    if (routePointInRing(ring, a)) continue;
    if (!fromWalker) {
      if (routePointInRing(ring, b)) continue;
      if (routePointNearRing(ring, a, tolerance) !== routePointNearRing(ring, b, tolerance)) continue;
    }
    if (routeSegmentCrossesRing(ring, inner.a, inner.b)) return true;
  }
  return false;
}


// --- Water: a walk goes round a pond, never through it ---
//
// Shared, like the building guard above, by the live app (js/renderer.js), the walk-route script (scripts/compute-walk-routes.js)
// and the homepage's generator (scripts/build-home-story.js). Two things put a line in the water. A connector is straight, and is
// refused where it crosses any water (routeConnectorBlocked). And a mapped path beside a pond can be drawn a few metres into it,
// because path and shore were surveyed apart: that stretch is moved along the shore. One that goes further in, or whose way round
// is much longer, is a causeway or a bridge, and stays, as does any path that the map has as one (isRouteBridge).
const ROUTE_SHORE_CLEAR_METRES = 3;
const ROUTE_SHORE_DEEPEST_METRES = 8;
const ROUTE_SHORE_LONGEST = 2;
const ROUTE_SHORE_LONGEST_CONNECTOR = 8;
const ROUTE_RUNNING_WATER = /^(river|canal|lock|stream|ditch|drain|moat)$/;

// Is this environment feature an area of water, and (with `standing`) one that no bridge is expected over? A marsh is neither.
function isRouteWater(properties, standing = false) {
  return Boolean(properties) && properties.natural === "water" && !(standing && ROUTE_RUNNING_WATER.test(properties.water || ""));
}

// Does the map say that this path or road is carried over what is under it? By the OSM tags `bridge` (also a boardwalk) and `embankment`.
function isRouteBridge(properties) {
  return ["bridge", "embankment"].some((key) => properties && properties[key] && properties[key] !== "no");
}

// How far `p` is from the shore of a pond (`rings`: its outline and then its islands, flat), below 0 in the water.
function routeShoreDistance(rings, p) {
  let least = Infinity;
  let wet = false;
  for (const ring of rings) {
    if (routePointInRing(ring, p)) wet = !wet;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      least = Math.min(least, routePointSegmentDistance(p, ring[j], ring[j + 1], ring[i], ring[i + 1]));
    }
  }
  return wet ? -least : least;
}

function routePointSegmentDistance(p, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / lenSq)) : 0;
  return Math.hypot(p.x - ax - dx * t, p.y - ay - dy * t);
}

// True when the stretch of shore x,y-u,v is so far to one side of the box round a-b that it cannot be within `clear` of it. At a large
// lake nearly all are, and that is seen much faster than a length is measured.
function routeShoreFar(x, y, u, v, a, b, clear) {
  return (x < a.x - clear && x < b.x - clear && u < a.x - clear && u < b.x - clear) || (x > a.x + clear && x > b.x + clear && u > a.x + clear && u > b.x + clear)
    || (y < a.y - clear && y < b.y - clear && v < a.y - clear && v < b.y - clear) || (y > a.y + clear && y > b.y + clear && v > a.y + clear && v > b.y + clear);
}

// True when the segment a-b keeps `clear` from every shore of `ponds`. Its ends are known to be on land.
function routeSegmentDry(ponds, a, b, clear) {
  for (const { rings, box } of ponds) {
    if (Math.max(a.x, b.x) < box[0] - clear || Math.min(a.x, b.x) > box[2] + clear
      || Math.max(a.y, b.y) < box[1] - clear || Math.min(a.y, b.y) > box[3] + clear) continue;
    for (const ring of rings) {
      if (routeSegmentCrossesRing(ring, a, b)) return false;
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        if (routeShoreFar(ring[j], ring[j + 1], ring[i], ring[i + 1], a, b, clear)) continue;
        if (routePointSegmentDistance({ x: ring[i], y: ring[i + 1] }, a.x, a.y, b.x, b.y) < clear
          || routePointSegmentDistance(a, ring[j], ring[j + 1], ring[i], ring[i + 1]) < clear
          || routePointSegmentDistance(b, ring[j], ring[j + 1], ring[i], ring[i + 1]) < clear) return false;
      }
    }
  }
  return true;
}

// True when `p` is on land, `clear` of every shore of `ponds`.
function routePointDry(ponds, p, clear) {
  return ponds.every(({ rings }) => {
    let wet = false;
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        if (!routeShoreFar(ring[j], ring[j + 1], ring[i], ring[i + 1], p, p, clear)
          && routePointSegmentDistance(p, ring[j], ring[j + 1], ring[i], ring[i + 1]) < clear) return false;
      }
      if (routePointInRing(ring, p)) wet = !wet;
    }
    return !wet;
  });
}

// The shortest way over land from `from` to `to`, `clear` of the shores: from corner to corner of the ponds, each with eight places
// round it. Both ends may be nearer the shore than that. Null when there is none of at most `most` long.
function routeAlongShore(ponds, from, to, clear, most) {
  const ends = [from, to].map((p) => Math.min(clear, ...ponds.map(({ rings }) => routeShoreDistance(rings, p))));
  if (ends[0] < 0 || ends[1] < 0) return null;
  const places = [from, to];
  for (const { rings } of ponds) {
    for (let i = 0; i < rings[0].length; i += 2) {
      for (let k = 0; k < 8; k += 1) {
        const p = { x: rings[0][i] + Math.cos((k * Math.PI) / 4) * clear * 1.09, y: rings[0][i + 1] + Math.sin((k * Math.PI) / 4) * clear * 1.09 };
        if (Math.hypot(p.x - from.x, p.y - from.y) + Math.hypot(p.x - to.x, p.y - to.y) > most) continue;
        if (routePointDry(ponds, p, clear * 0.99)) places.push(p);
      }
    }
  }
  // A* towards `to`, and a piece of the way is tried only when it is the shortest that is left: trying one is the dear part, and at a large
  // lake most never have to be.
  const length = (i, j) => Math.hypot(places[j].x - places[i].x, places[j].y - places[i].y);
  const rest = places.map((_, i) => length(i, 1));
  const back = new Map();
  const open = createRoutingHeap();
  for (let at = 0, gone = 0; at !== 1;) {
    back.has(at) || back.set(at, -1);
    for (let i = 1; i < places.length; i += 1) {
      const d = gone + length(at, i);
      if (!back.has(i) && d + rest[i] <= most) open.push(d + rest[i], [at, i, d]);
    }
    for (;;) {
      if (!open.size) return null;
      const [last, next, d] = open.pop().value;
      if (back.has(next)) continue;
      const need = Math.min(clear, last ? clear : ends[0], next === 1 ? ends[1] : clear) * 0.98;
      if (!routeSegmentDry(ponds, places[last], places[next], need)) continue;
      back.set(next, last);
      [at, gone] = [next, d];
      break;
    }
  }
  const way = [];
  for (let i = 1; i >= 0; i = back.get(i)) way.unshift(places[i]);
  return way;
}

// `points` (a route to a place in the water, {x, y}) ended on the bank: `clear` short of where it last leaves dry land for that
// water. `ponds` as for routeRoundWater. The same array where it ends on dry land or is nowhere dry.
function routeStopAtShore(points, ponds, clear) {
  const end = points[points.length - 1];
  const rings = ponds.find((pond) => routeShoreDistance(pond, end) < 0);
  if (!rings) return points;
  for (let i = points.length - 1; i > 0; i -= 1) {
    const [a, b] = [points[i - 1], points[i]];
    if (routeShoreDistance(rings, a) < 0) continue;
    let first = 1;
    for (const ring of rings) {
      for (let k = 0, j = ring.length - 2; k < ring.length; j = k, k += 2) {
        const [dx, dy, ex, ey] = [b.x - a.x, b.y - a.y, ring[k] - ring[j], ring[k + 1] - ring[j + 1]];
        const across = dx * ey - dy * ex;
        const t = ((ring[j] - a.x) * ey - (ring[j + 1] - a.y) * ex) / across;
        const u = ((ring[j] - a.x) * dy - (ring[j + 1] - a.y) * dx) / across;
        if (t >= 0 && t < first && u >= 0 && u <= 1) first = t;
      }
    }
    const stop = Math.max(0, first - clear / (Math.hypot(b.x - a.x, b.y - a.y) || 1));
    return [...points.slice(0, i), { x: a.x + (b.x - a.x) * stop, y: a.y + (b.y - a.y) * stop }];
  }
  return points;
}

// `points` (a route, {x, y}) with every stretch that is in one of `ponds` (each its rings, flat: the outline, then its islands) taken
// round it, `clear` of the shore. All lengths are in the units of the points. `touch`: a stretch this near the shore counts as in it.
// `ease`: how much earlier the way round leaves the line and how much later it comes back to it, so that it bends gently.
// `bridges`: lines (flat) of the bridges and causeways; a stretch that goes over the water by one stays as it is.
// A stretch deeper in than `deepest`, or whose way round is more than `longest` times its length, is left as it is, and so is one that
// begins or ends in the water: that is where the walk goes to.
function routeRoundWater(points, ponds, { clear, touch = 0, ease = 0, deepest = Infinity, longest = 3, bridges = [] }) {
  if (!points || points.length < 2) return points;
  const boxed = ponds.map((rings) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < rings[0].length; i += 2) {
      box[0] = Math.min(box[0], rings[0][i]); box[2] = Math.max(box[2], rings[0][i]);
      box[1] = Math.min(box[1], rings[0][i + 1]); box[3] = Math.max(box[3], rings[0][i + 1]);
    }
    return { rings, box };
  });
  const touches = (box, a, b, by) => Math.max(a.x, b.x) >= box[0] - by && Math.min(a.x, b.x) <= box[2] + by
    && Math.max(a.y, b.y) >= box[1] - by && Math.min(a.y, b.y) <= box[3] + by;
  const long = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const step = clear / 4;
  const onBridge = (p) => bridges.some((bridge) => {
    for (let i = 2; i < bridge.length; i += 2) if (routePointSegmentDistance(p, bridge[i - 2], bridge[i - 1], bridge[i], bridge[i + 1]) < step) return true;
    return false;
  });
  let line = points;
  for (const pond of boxed) {
    // A line that crosses no shore is nowhere in the water, or all of it is: nearly every pond is done with here.
    if (!line.some((p, i) => i && touches(pond.box, line[i - 1], p, touch)
      && (touch > 0 || pond.rings.some((ring) => routeSegmentCrossesRing(ring, line[i - 1], p))))) continue;
    // The line in small steps where it is near the pond: how far along it, how far from the shore, and the point of the line before it.
    const steps = [];
    let along = 0;
    line.forEach((p, i) => {
      const a = line[i - 1];
      const d = i ? long(a, p) : 0;
      const near = i && touches(pond.box, a, p, clear + ease);
      const parts = near ? Math.max(1, Math.ceil(d / step)) : 1;
      const piece = { cut: touch > 0 || !near || pond.rings.some((ring) => routeSegmentCrossesRing(ring, a, p)), wet: null };
      for (let k = i ? 1 : 0; k <= (i ? parts : 0); k += 1) {
        const q = k === parts || !i ? p : { x: a.x + ((p.x - a.x) * k) / parts, y: a.y + ((p.y - a.y) * k) / parts };
        steps.push({ p: q, at: along + (i ? (d * k) / parts : 0), shore: null, piece, corner: k === parts || !i });
      }
      along += d;
    });
    // The shore is measured only for the steps that are asked for: on a long way beside a large lake those are few.
    const shoreAt = (one) => (one.shore ??= touches(pond.box, one.p, one.p, clear) ? routeShoreDistance(pond.rings, one.p) : Infinity);
    // A piece of the line that crosses no shore is in the water with all of its steps, or with none.
    const isWet = (one) => (one.piece.cut ? shoreAt(one) < touch : (one.piece.wet ??= shoreAt(one) < touch));
    const out = [];
    let kept = 0; // the steps up to here are in `out`
    for (let i = 0; i < steps.length; i += 1) {
      if (!isWet(steps[i])) continue;
      let first = i;
      let last = i;
      while (first > kept && shoreAt(steps[first]) < clear && steps[i].at - steps[first].at < clear * 4) first -= 1;
      let wet = i;
      let deep = 0;
      while (last < steps.length - 1 && shoreAt(steps[last]) < clear && steps[last].at - steps[wet].at < clear * 4) {
        last += 1;
        if (isWet(steps[last])) wet = last;
      }
      const [leaves, comes] = [steps[first].at - ease, steps[last].at + ease];
      while (first > kept && steps[first - 1].at >= leaves && shoreAt(steps[first - 1]) >= clear) first -= 1;
      while (last < steps.length - 1 && steps[last + 1].at <= comes && shoreAt(steps[last + 1]) >= clear) last += 1;
      for (let k = first; k <= last; k += 1) deep = Math.max(deep, -shoreAt(steps[k]));
      const [from, to] = [steps[first], steps[last]];
      const most = Math.max(to.at - from.at, clear) * longest;
      const others = boxed.filter(({ box }) => touches(box, { x: Math.min(from.p.x, to.p.x) - most, y: Math.min(from.p.y, to.p.y) - most },
        { x: Math.max(from.p.x, to.p.x) + most, y: Math.max(from.p.y, to.p.y) + most }, 0));
      const crosses = bridges.length > 0 && steps.slice(i, wet + 1).some((one) => isWet(one) && onBridge(one.p));
      const way = deep <= deepest && !crosses ? routeAlongShore(others, from.p, to.p, clear, most) : null;
      if (way) {
        for (; kept < first; kept += 1) if (steps[kept].corner) out.push(steps[kept].p);
        out.push(...way);
        kept = last + 1;
      }
      i = last;
    }
    for (; kept < steps.length; kept += 1) if (steps[kept].corner) out.push(steps[kept].p);
    if (out.length === line.length && out.every((p, i) => p === line[i])) continue; // nothing was moved
    line = out.filter((p, i) => !i || p.x !== out[i - 1].x || p.y !== out[i - 1].y);
  }
  return line;
}
