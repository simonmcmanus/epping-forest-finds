package uk.eppingforestfinds.wear.logic;

/** The check-in rules of js/walks.js (WALK_STOP_RANGE_METRES, WALK_STOP_LEAVE_METRES, walkFixIssue). */
public final class Reach {
    private Reach() {}

    public static final double RANGE_METRES = 75;
    public static final double LEAVE_METRES = 90;
    public static final long MAX_FIX_AGE_MS = 2 * 60 * 1000;

    /** A stop checks in by itself within this distance, on a fix at least this accurate and this recent. */
    public static final double AUTO_METRES = 10;
    public static final double AUTO_ACCURACY_METRES = 20;
    public static final long AUTO_MAX_FIX_AGE_MS = 15 * 1000;
    /** How far away counts as having left a held stop; more than AUTO_METRES so GPS wobble does not release it. */
    public static final double AUTO_LEAVE_METRES = 15;

    public static boolean supportsAutoCheckIn(Fix fix, long nowMs) {
        return fix != null && fix.accuracy >= 0 && fix.accuracy <= AUTO_ACCURACY_METRES && nowMs - fix.time <= AUTO_MAX_FIX_AGE_MS;
    }

    public static boolean isTrusted(Fix fix, long nowMs) {
        return fix != null && fix.accuracy >= 0 && fix.accuracy <= RANGE_METRES && nowMs - fix.time <= MAX_FIX_AGE_MS;
    }

    public static boolean inRange(double metres, boolean wasInRange) {
        return metres <= (wasInRange ? LEAVE_METRES : RANGE_METRES);
    }
}
