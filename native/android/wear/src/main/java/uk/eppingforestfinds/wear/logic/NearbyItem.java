package uk.eppingforestfinds.wear.logic;

import java.util.Objects;

/** A tree or place near the watch. */
public final class NearbyItem {
    /** Tells one find from another. A tree's is its visit key, "tree:<page key>", or the page key alone. */
    public final String id;
    public final String name;
    /** The app's icon key, as in ICON_PATHS (js/categories.js); may be null. */
    public final String icon;
    public final double lat;
    public final double lon;
    public final boolean isTree;
    /** A tree's tag number; null for a place or an untagged tree. */
    public final String tag;
    /**
     * 1 for a tree a verify pays at, said as "a coin" (how many cannot be known here); 0 where it pays nothing or this
     * person cannot earn coins.
     */
    public final int coins;

    public NearbyItem(String id, String name, String icon, double lat, double lon, boolean isTree, String tag, int coins) {
        this.id = id;
        this.name = name;
        this.icon = icon;
        this.lat = lat;
        this.lon = lon;
        this.isTree = isTree;
        this.tag = tag;
        this.coins = coins;
    }

    NearbyItem withCoins(int now) {
        return now == coins ? this : new NearbyItem(id, name, icon, lat, lon, isTree, tag, now);
    }

    @Override
    public boolean equals(Object other) {
        if (!(other instanceof NearbyItem)) return false;
        NearbyItem item = (NearbyItem) other;
        return id.equals(item.id) && name.equals(item.name) && coins == item.coins && lat == item.lat && lon == item.lon
                && Objects.equals(tag, item.tag);
    }

    @Override
    public int hashCode() {
        return id.hashCode();
    }
}
