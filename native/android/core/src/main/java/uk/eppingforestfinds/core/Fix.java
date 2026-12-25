package uk.eppingforestfinds.core;

/** One reading of where the phone is. Never sent. What is kept for the widget is the app's StateStore's, on the phone. */
public final class Fix {
    /** A tree or stop is reached within this (ForestWalkController.swift). */
    public static final double AT_METRES = 10;
    public static final double WORST_ACCURACY_METRES = 20;
    public static final long LIFETIME_MS = 20_000;

    public final double lat;
    public final double lon;
    public final double accuracy;
    public final long at;
    /** Metres per second, negative when unknown. */
    public final double speed;

    public Fix(double lat, double lon, double accuracy, long at, double speed) {
        this.lat = lat;
        this.lon = lon;
        this.accuracy = accuracy;
        this.at = at;
        this.speed = speed;
    }

    public boolean fresh(long now) {
        return Math.abs(now - at) <= LIFETIME_MS;
    }

    public boolean usable(long now) {
        return accuracy >= 0 && accuracy <= WORST_ACCURACY_METRES && fresh(now);
    }

    public double metresTo(double toLat, double toLon) {
        return Geo.metres(lat, lon, toLat, toLon);
    }
}
