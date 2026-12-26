package uk.eppingforestfinds.core;

/** Where the reader last was. Times are milliseconds since 1970. */
public final class LocationFix {
    /** A live fix reads as "live" only this long after it was taken. */
    public static final long LIVE_MS = 2L * 60_000L;

    public final double lat;
    public final double lon;
    /** Metres; negative when unknown. */
    public final double accuracy;
    public final long at;
    /** Taken by something that is following the reader (the walk or directions card). */
    public final boolean live;

    public LocationFix(double lat, double lon, double accuracy, long at, boolean live) {
        this.lat = lat;
        this.lon = lon;
        this.accuracy = accuracy;
        this.at = at;
        this.live = live;
    }

    public boolean isLive(long now) {
        return live && now - at < LIVE_MS;
    }
}
