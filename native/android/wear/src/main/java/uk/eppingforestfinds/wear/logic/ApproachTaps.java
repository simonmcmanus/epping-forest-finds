package uk.eppingforestfinds.wear.logic;

/**
 * Warmer and colder taps on the way to the next stop: slow ticks within FAR_METRES, quicker within NEAR_METRES, one
 * "colder" when walking away, and nothing while standing still.
 */
public final class ApproachTaps {
    public enum Tap { CLOSER, COLDER }

    static final double FAR_METRES = 100;
    static final double NEAR_METRES = 35;
    static final long FAR_INTERVAL_MS = 5000;
    static final long NEAR_INTERVAL_MS = 2000;
    /** This much further than the closest so far is walking away. */
    static final double AWAY_METRES = 10;
    /** Closing in again by this much after that brings the taps back. */
    static final double BACK_METRES = 3;
    /** Not moving for this long is standing still. */
    static final long STILL_AFTER_MS = 10_000;
    static final double MOVING_SPEED = 0.5;
    /** Without a speed, how far a fix must be from the last mark to count as movement. */
    static final double MOVED_METRES = 5;
    /** No taps this long after the arrival or check-in buzz. */
    static final long QUIET_AFTER_ALERT_MS = 3000;
    /** The least gap between a tap and a following alert, so the alert is not swallowed. */
    static final long GAP_BEFORE_ALERT_MS = 500;

    private String target;
    private Double closest;
    /** The furthest reached since "colder"; null when not walking away. */
    private Double farthest;
    private Long lastTap;
    private long quietUntil;
    private Fix mark;
    private Long movedAt;

    /** For a new walk or an ended one. A quiet spell after an alert still runs out. */
    public void reset() {
        target = null;
        closest = null;
        farthest = null;
        lastTap = null;
        mark = null;
        movedAt = null;
    }

    /** An arrival or check-in buzz is about to play; returns how long to hold it so it clears the last tap. */
    public long alert(long nowMs) {
        long wait = lastTap == null ? 0 : Math.max(0, GAP_BEFORE_ALERT_MS - (nowMs - lastTap));
        quietUntil = nowMs + wait + QUIET_AFTER_ALERT_MS;
        return wait;
    }

    /** The tap to play now, or null. {@code next} names the stop being walked to. Call about once a second. */
    public Tap tap(String next, double metres, Fix fix, long nowMs) {
        if (!next.equals(target)) {
            target = next;
            closest = null;
            farthest = null;
            lastTap = null;
        }
        if (!Reach.supportsAutoCheckIn(fix, nowMs)) return null;

        if (fix.speed != null) {
            if (fix.speed >= MOVING_SPEED) movedAt = fix.time;
            mark = fix;
        } else if (mark != null) {
            if (mark.metresTo(fix.latitude, fix.longitude) >= MOVED_METRES) {
                movedAt = fix.time;
                mark = fix;
            }
        } else {
            mark = fix;
        }
        if (movedAt == null || nowMs - movedAt >= STILL_AFTER_MS) return null;

        if (metres > FAR_METRES) {
            closest = null;
            farthest = null;
            return null;
        }
        if (farthest != null) {
            double furthest = Math.max(farthest, metres);
            farthest = furthest;
            if (furthest - metres < BACK_METRES) return null;
            farthest = null;
            closest = metres;
        }
        double best = closest == null ? metres : Math.min(closest, metres);
        closest = best;
        // Within AUTO_METRES the check-in takes over.
        if (metres <= Reach.AUTO_METRES || nowMs < quietUntil) return null;
        if (metres - best >= AWAY_METRES) {
            farthest = metres;
            lastTap = nowMs;
            return Tap.COLDER;
        }
        long interval = metres > NEAR_METRES ? FAR_INTERVAL_MS : NEAR_INTERVAL_MS;
        // A little slack, so a once-a-second timer firing early does not stretch the gap by a whole second.
        if (lastTap != null && nowMs - lastTap < interval - 250) return null;
        lastTap = nowMs;
        return Tap.CLOSER;
    }
}
