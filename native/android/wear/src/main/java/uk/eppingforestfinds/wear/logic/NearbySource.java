package uk.eppingforestfinds.wear.logic;

import java.util.Collections;
import java.util.List;

/**
 * Where "nearby" comes from. The ranking is the shared Java module's job, not the watch's.
 *
 * An implementation returns the finds that match the person's filters and are within reach of the position (stations
 * reach further), best first, without trees already verified. It is called on the main thread on every location change,
 * so it must answer quickly (cache if need be).
 */
public interface NearbySource {
    /** @param widgetState the phone's widget state JSON (filters, visits, verifiedTrees), or null: the phone does not send it yet. */
    List<NearbyItem> near(double lat, double lon, String widgetState, long nowMs);

    /** Nothing nearby: stands in until the shared module is wired up. */
    NearbySource EMPTY = (lat, lon, widgetState, nowMs) -> Collections.emptyList();
}
