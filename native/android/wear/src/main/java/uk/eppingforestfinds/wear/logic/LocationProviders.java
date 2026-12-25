package uk.eppingforestfinds.wear.logic;

import java.util.List;

/** Which of the watch's location providers to listen to. The names are LocationManager's. */
public final class LocationProviders {
    private LocationProviders() {}

    public static String choose(List<String> all, int sdk) {
        if (all.contains("gps")) return "gps";
        if (sdk >= 31 && all.contains("fused")) return "fused";
        // A watch need not have a network provider, and asking for one that is not there throws; passive always is.
        return all.contains("network") ? "network" : "passive";
    }
}
