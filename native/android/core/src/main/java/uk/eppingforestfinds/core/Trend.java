package uk.eppingforestfinds.core;

/** Warmer or colder towards one place, from the distance to it (ForestTrend in ForestGlance.swift). */
public final class Trend {
    public enum Word { WARMER, COLDER }

    /** Less than this from the reference is GPS noise. */
    private static final double CHANGE_METRES = 10;
    /** Below this the walker is taken to be standing still. */
    private static final double MOVING_SPEED = 0.5;

    private String target;
    private double reference;
    private Word word;

    /** One usable fix. A new target starts again from its distance. */
    public Word feed(String next, double metres, double speed) {
        if (!next.equals(target)) {
            target = next;
            reference = metres;
            word = null;
        } else if (speed < MOVING_SPEED) {
            // The reference stays, so a slow walker's metres still add up.
            word = null;
        } else if (Math.abs(metres - reference) >= CHANGE_METRES) {
            word = metres < reference ? Word.WARMER : Word.COLDER;
            reference = metres;
        }
        return word;
    }

    /** Without a usable fix there is nothing to compare with. */
    public void reset() {
        target = null;
        word = null;
    }
}
