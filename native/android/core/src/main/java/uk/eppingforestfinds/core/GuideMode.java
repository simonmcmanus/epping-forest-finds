package uk.eppingforestfinds.core;

/**
 * What the widget, the lock screen and the watch should be doing. The one place for the rule: a picked
 * destination beats a walk under way, which beats what is nearby.
 */
public enum GuideMode {
    DESTINATION,
    WALK,
    NEARBY;

    /** A walk left unfinished longer than this is no longer under way (AroundYou.walkLifetime on iPhone). */
    public static final long WALK_LIFETIME_MS = 24L * 3_600_000L;

    /** A picked destination is forgotten this long after it was picked, as on the Apple Watch. */
    public static final long DESTINATION_LIFETIME_MS = 3L * 3_600_000L;

    /** {@code state} is null until the app has sent one; {@code now} is milliseconds since 1970. */
    public static GuideMode of(GuideState state, long now) {
        if (state == null) return NEARBY;
        GuideState.Destination place = state.destination;
        if (place != null && place.at != null && now <= place.at + DESTINATION_LIFETIME_MS) return DESTINATION;
        return of(false, walkUnderWay(state, now));
    }

    /** The rule for a surface that keeps its own destination and walk, as the watch does. */
    public static GuideMode of(boolean destinationPicked, boolean walkUnderWay) {
        if (destinationPicked) return DESTINATION;
        return walkUnderWay ? WALK : NEARBY;
    }

    private static boolean walkUnderWay(GuideState state, long now) {
        GuideState.ActiveWalk walk = state.activeWalk;
        if (!state.walksMember || walk == null) return false;
        return walk.startedAt == null || now <= walk.startedAt + WALK_LIFETIME_MS;
    }
}
