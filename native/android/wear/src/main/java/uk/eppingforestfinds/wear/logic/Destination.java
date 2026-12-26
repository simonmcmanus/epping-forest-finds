package uk.eppingforestfinds.wear.logic;

import org.json.JSONException;
import org.json.JSONObject;

/** The place the phone is navigating to, as the client sends it (js/watch-destination.js). */
public final class Destination {
    public static final long LIFETIME_MS = 3 * 3_600_000L;

    public final String name;
    public final double latitude;
    public final double longitude;
    /** The app's picture for the place. */
    public final String icon;
    /** When it was picked. */
    public final long at;

    public Destination(String name, double latitude, double longitude, String icon, long at) {
        this.name = name;
        this.latitude = latitude;
        this.longitude = longitude;
        this.icon = icon;
        this.at = at;
    }

    /** Null when there is none, which the phone says with "". */
    public static Destination parse(String json) {
        if (json == null || json.isEmpty()) return null;
        try {
            JSONObject from = new JSONObject(json);
            return new Destination(from.getString("name"), from.getDouble("latitude"), from.getDouble("longitude"),
                    from.getString("icon"), from.getLong("at"));
        } catch (JSONException e) {
            return null;
        }
    }

    public boolean isCurrent(long nowMs) {
        return nowMs - at < LIFETIME_MS;
    }

    public boolean isTree() {
        return icon.equals("tree") || icon.startsWith("tree-");
    }
}
