package uk.eppingforestfinds.wear.logic;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/** The walk as the phone sends it (walkSnapshotOf, js/walks.js). Fields the watch does not use are not read. */
public final class WalkSnapshot {
    public static final class Item {
        public final String kind;
        /** Null for a checkpoint. */
        public final Integer stopIndex;
        public final String name;
        public final double lat;
        public final double lon;
        public final boolean reached;
        /** A stop's arrival story; null when there is nothing to tell. */
        public final String story;

        public Item(String kind, Integer stopIndex, String name, double lat, double lon, boolean reached, String story) {
            this.kind = kind;
            this.stopIndex = stopIndex;
            this.name = name;
            this.lat = lat;
            this.lon = lon;
            this.reached = reached;
            this.story = story;
        }
    }

    public final String walkId;
    public final String title;
    public final List<Item> items;
    public final Long completedAt;
    public final long updatedAt;
    /** Set on a snapshot sent only for a coin: when the walk was last sent for its own sake, which staleness counts from. */
    public final Long activeAt;
    /** When the walk screen was last opened on the phone, or the walk started again; 0 when not since it launched. */
    public final long openedAt;
    private final String json;

    private WalkSnapshot(JSONObject from) throws JSONException {
        if (from.getInt("v") != 1) throw new JSONException("unknown version");
        walkId = from.getString("walkId");
        title = from.getString("title");
        completedAt = from.isNull("completedAt") ? null : from.getLong("completedAt");
        updatedAt = from.getLong("updatedAt");
        activeAt = from.isNull("activeAt") ? null : from.getLong("activeAt");
        openedAt = from.optLong("openedAt", 0);
        JSONArray list = from.getJSONArray("items");
        List<Item> read = new ArrayList<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject item = list.getJSONObject(i);
            read.add(new Item(item.getString("kind"), item.isNull("stopIndex") ? null : item.getInt("stopIndex"),
                    item.getString("name"), item.getDouble("lat"), item.getDouble("lon"), item.getBoolean("reached"),
                    item.isNull("story") ? null : item.getString("story")));
        }
        items = Collections.unmodifiableList(read);
        json = from.toString();
    }

    /** Null for anything that is not a version 1 snapshot. */
    public static WalkSnapshot parse(String json) {
        if (json == null || json.isEmpty()) return null;
        try {
            return new WalkSnapshot(new JSONObject(json));
        } catch (JSONException e) {
            return null;
        }
    }

    public String toJson() {
        return json;
    }

    /** The walk's stops in walking order; tree checkpoints are not shown on the watch. */
    public List<Item> stops() {
        List<Item> stops = new ArrayList<>();
        for (Item item : items) if (item.kind.equals("stop") && item.stopIndex != null) stops.add(item);
        Collections.sort(stops, Comparator.comparingInt(item -> item.stopIndex));
        return stops;
    }
}
