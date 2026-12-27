// The one description of a walk in progress that other surfaces read (the iPhone lock screen, spec/spec-native.md "Walk on
// the lock screen"): the walk's stops and tree checkpoints in journey order, which are reached, and its coins. It carries walk
// data only, never the reader's position. A classic script, `require`d by the unit tests. Loaded after walk-screen.js.

/**
 * { v, walkId, title, coins: { earned, total }, items, completedAt, updatedAt }. `journey` is walkJourneyItems' list (null for
 * stops alone). A checkpoint item also says whether its tree pays a coin and has been verified. `story` is what the card says on
 * arriving (js/arrival-story.js), left out when there is nothing true to say; `treeStory` gives a checkpoint's.
 */
function buildWalkSnapshot(walk, { journey = null, progress, reachedIds = [], earnedIds = [], coins = { earned: 0, total: 0 }, treeStory = () => "", now = Date.now() } = {}) {
  const list = journey && journey.length ? journey : walk.stops.map((stop, stopIndex) => ({ kind: "stop", stopIndex }));
  const stopStory = typeof walkStopArrivalStory === "function" ? walkStopArrivalStory : require("./arrival-story.js").walkStopArrivalStory;
  const told = (story) => (story ? { story } : {});
  const items = list.map((item) => {
    if (item.kind === "stop") {
      const stop = walk.stops[item.stopIndex];
      // A tree stop pays a coin like a checkpoint's tree does.
      const coin = stop.tree ? { coin: true, verified: earnedIds.includes(`${walk.id}#stop-${item.stopIndex}`) } : {};
      return { kind: "stop", name: stop.name, lat: stop.lat, lon: stop.lon, reached: progress.reached.includes(item.stopIndex), stopIndex: item.stopIndex, ...coin, ...told(stopStory(stop)) };
    }
    const cp = item.cp;
    const id = `${walk.id}#${cp.order}`;
    return {
      kind: "checkpoint", name: checkpointTitleText(cp), lat: cp.lat, lon: cp.lon, reached: reachedIds.includes(id), order: cp.order,
      coin: checkpointEarnsCoin(cp), verified: earnedIds.includes(id), ...told(treeStory(cp)),
    };
  });
  return { v: 1, walkId: walk.id, title: walk.title, coins: { earned: coins.earned, total: coins.total }, items, completedAt: progress.completedAt || null, updatedAt: now };
}

// A veteran-tree checkpoint's story: from the register tree as tree alerts tell it, else from the checkpoint's own facts.
function walkSnapshotTreeStory(cp) {
  const feature = cp.feature;
  if (!feature || feature.type !== "veteran-tree") return "";
  const tree = state.trees.find((item) => String(item.recordNumber) === String(feature.recordNumber));
  return tree ? treeAlertsTreeStory(tree) : treeArrivalStory(feature);
}

/** The snapshot of a loaded walk from what this device knows now. */
function walkSnapshotFor(walk, now = Date.now()) {
  return buildWalkSnapshot(walk, {
    journey: walkJourneyFor(walk),
    progress: walkProgressOf(walk),
    reachedIds: readWalkCheckpoints()[walk.id] || [],
    earnedIds: walkCheckpointEarnedIds(walk),
    coins: { earned: walkCheckpointCoinsNow(walk), total: walkCheckpointCoinTotalFor(walk) },
    treeStory: walkSnapshotTreeStory,
    now,
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { buildWalkSnapshot };
}
