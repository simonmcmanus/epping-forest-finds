package uk.eppingforestfinds.core;

/** The Wearable Data Layer items the phone app and the watch app pass each other (spec/spec-native.md "Wear OS"). */
public final class WatchPaths {
    /** Phone to watch: one string each, in the data item's map under the key beside its path. */
    public static final String WALK = "/eff/walk";
    public static final String WALK_KEY = "snapshot";
    public static final String DESTINATION = "/eff/destination";
    public static final String DESTINATION_KEY = "destination";
    /** The reader's state, cut to what the watch's ranking reads ({@link WatchState}). */
    public static final String STATE = "/eff/state";
    public static final String STATE_KEY = "state";

    /** Watch to phone: CHECK_IN + walkId + "/" + stopIndex, holding walkId, stopIndex and checkedAt. */
    public static final String CHECK_IN = "/eff/checkin/";

    private WatchPaths() {}
}
