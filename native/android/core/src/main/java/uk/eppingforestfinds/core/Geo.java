package uk.eppingforestfinds.core;

/** Distance and bearing between two points, as EFFWidgets/Core/Geo.swift and the Watch app measure them. */
public final class Geo {
    public static final double EARTH_RADIUS_METRES = 6_371_000.0;

    private Geo() {}

    /** Haversine, as js/normalize.js distanceMetres. */
    public static double metres(double lat1, double lon1, double lat2, double lon2) {
        double dPhi = Math.toRadians(lat2 - lat1);
        double dLambda = Math.toRadians(lon2 - lon1);
        double a = Math.pow(Math.sin(dPhi / 2), 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) * Math.pow(Math.sin(dLambda / 2), 2);
        return 2 * EARTH_RADIUS_METRES * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
    }

    /** Degrees clockwise from true north, 0 up to 360, to set out in from the first point towards the second. */
    public static double bearing(double lat1, double lon1, double lat2, double lon2) {
        double dLambda = Math.toRadians(lon2 - lon1);
        double phi1 = Math.toRadians(lat1);
        double phi2 = Math.toRadians(lat2);
        double y = Math.sin(dLambda) * Math.cos(phi2);
        double x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
        return (Math.toDegrees(Math.atan2(y, x)) + 360) % 360;
    }
}
