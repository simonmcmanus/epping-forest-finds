package uk.eppingforestfinds.wear.logic;

/** A location fix. A negative accuracy is an invalid one; speed is metres a second, null when unknown. */
public final class Fix {
    public final double latitude;
    public final double longitude;
    public final double accuracy;
    public final long time;
    public final Double speed;

    public Fix(double latitude, double longitude, double accuracy, long time, Double speed) {
        this.latitude = latitude;
        this.longitude = longitude;
        this.accuracy = accuracy;
        this.time = time;
        this.speed = speed;
    }

    public Fix(double latitude, double longitude, double accuracy, long time) {
        this(latitude, longitude, accuracy, time, null);
    }

    public double metresTo(double lat, double lon) {
        return Geo.distanceMetres(latitude, longitude, lat, lon);
    }
}
