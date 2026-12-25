package uk.eppingforestfinds.wear.logic;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Positions are metres north of 51.65, 0.05, as in the Apple Watch tests. */
final class Samples {
    static final long NOW = 1_800_000_000_000L;
    static final double LON = 0.05;

    static double lat(double metresNorth) {
        return 51.65 + metresNorth / 111195;
    }

    static Fix at(double metres) {
        return at(metres, 8, 1);
    }

    static Fix at(double metres, double accuracy, long ageSeconds) {
        return new Fix(lat(metres), LON, accuracy, NOW - ageSeconds * 1000, 1.2);
    }

    static NearbyItem tree(String id, double metres, int coins) {
        return new NearbyItem("tree:" + id, "Oak", "tree-english-oak", lat(metres), LON, true, "4021", coins);
    }

    static NearbyItem place(String name, double metres) {
        return new NearbyItem(name, name, "beer", lat(metres), LON, false, null, 0);
    }

    static Destination destination(double metres, long at) {
        return new Destination("The Owl", lat(metres), LON, "beer", at);
    }

    /** Stops at the given metres north; those listed in reached are marked so. */
    static WalkSnapshot walk(String walkId, long updatedAt, long openedAt, double[] stops, int... reached) {
        try {
            JSONArray items = new JSONArray();
            for (int i = 0; i < stops.length; i++) {
                boolean done = false;
                for (int index : reached) done |= index == i;
                items.put(new JSONObject().put("kind", "stop").put("stopIndex", i).put("name", "Stop " + (i + 1))
                        .put("lat", lat(stops[i])).put("lon", LON).put("reached", done).put("story", "Story " + (i + 1)));
            }
            items.put(new JSONObject().put("kind", "checkpoint").put("name", "A tree").put("lat", lat(0)).put("lon", LON)
                    .put("reached", false));
            return WalkSnapshot.parse(new JSONObject().put("v", 1).put("walkId", walkId).put("title", "Boudica walk")
                    .put("items", items).put("completedAt", JSONObject.NULL).put("updatedAt", updatedAt)
                    .put("openedAt", openedAt).toString());
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    static WalkSnapshot walk(int... reached) {
        return walk("w", NOW, 0, new double[] {0, 300, 600}, reached);
    }
}
