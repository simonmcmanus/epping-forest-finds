package uk.eppingforestfinds.wear.logic;

import java.util.List;

/** The one "also near" row under a place or walk stop being walked to. */
public final class AlsoNear {
    private AlsoNear() {}

    /** A find this close to the target is the target itself. */
    static final double SAME_PLACE_METRES = 15;

    /** The best ranked find that is not the target; null when there is none. */
    public static NearbyItem pick(List<NearbyItem> items, String targetName, double targetLat, double targetLon) {
        for (NearbyItem item : items) {
            if (item.name.equalsIgnoreCase(targetName)) continue;
            if (Geo.distanceMetres(item.lat, item.lon, targetLat, targetLon) <= SAME_PLACE_METRES) continue;
            return item;
        }
        return null;
    }

    /** The tree standing at a picked place, which carries its tag and coins; null when the source has none there. */
    public static NearbyItem treeAt(List<NearbyItem> items, double lat, double lon) {
        NearbyItem best = null;
        double bestMetres = SAME_PLACE_METRES;
        for (NearbyItem item : items) {
            double metres = Geo.distanceMetres(item.lat, item.lon, lat, lon);
            if (item.isTree && metres <= bestMetres) {
                best = item;
                bestMetres = metres;
            }
        }
        return best;
    }
}
