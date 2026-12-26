package uk.eppingforestfinds.wear.logic;

/**
 * Warmer or colder towards one place, from the distance to it (ForestTrend, ForestGlance.swift): the tile's stand-in for
 * a direction, which it cannot keep up to date.
 */
public final class Trend {
    public enum Word { WARMER, COLDER }

    /** Less than this from the reference is GPS noise. */
    static final double CHANGE_METRES = 10;
    static final double MOVING_SPEED = 0.5;

    private Word word;
    private String target;
    private double reference;

    /** One usable fix. A speed of null is unknown and taken as standing still. */
    public Word feed(String next, double metres, Double speed) {
        if (!next.equals(target)) {
            target = next;
            reference = metres;
            word = null;
        } else if (speed == null || speed < MOVING_SPEED) {
            // The reference stays, so a slow walker's metres still add up.
            word = null;
        } else if (Math.abs(metres - reference) >= CHANGE_METRES) {
            word = metres < reference ? Word.WARMER : Word.COLDER;
            reference = metres;
        }
        return word;
    }

    public void reset() {
        word = null;
        target = null;
    }
}
