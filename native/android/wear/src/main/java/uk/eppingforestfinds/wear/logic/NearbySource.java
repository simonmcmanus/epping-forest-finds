package uk.eppingforestfinds.wear.logic;

import java.util.List;

/**
 * Where "nearby" comes from. The ranking is the shared Java module's job ({@link CoreNearbySource}), not the watch's.
 *
 * An implementation returns the finds that match the person's filters and are within reach of the position (stations
 * reach further), nearest first; a tree already verified stays, paying nothing, as on the widget. It is called on the
 * main thread on every location and compass change, so it must answer quickly (cache if need be).
 */
public interface NearbySource {
    /** @param widgetState what the phone sent of the reader's state, or null before it has: the app's default filters. */
    List<NearbyItem> near(double lat, double lon, String widgetState, long nowMs);

    /** Whether the last {@link #near} had data to choose from: false means "not yet", not "nothing close". */
    default boolean isReady() {
        return true;
    }

    /** What a verify of a tree pays as things stand, for one held after it has left the list. */
    default int treeCoins(NearbyItem tree, String widgetState) {
        return tree.coins;
    }

    /** The tree standing at a picked place, which carries its tag and coins; null when the source has none there. */
    default NearbyItem treeAt(double lat, double lon, String widgetState, long nowMs) {
        return AlsoNear.treeAt(near(lat, lon, widgetState, nowMs), lat, lon);
    }
}
