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

    /** Whether the point is inside any of the rings of [lon, lat] points. */
    public static boolean contains(double[][][] rings, double lat, double lon) {
        for (double[][] ring : rings) {
            boolean inside = false;
            for (int i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                double[] a = ring[i];
                double[] b = ring[j];
                if ((a[1] > lat) != (b[1] > lat) && lon < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
            }
            if (inside) return true;
        }
        return false;
    }

    /** Metres to the nearest edge (0 inside). Flat projection round the point: plenty at these distances. */
    public static double metresTo(double[][][] rings, double lat, double lon) {
        if (contains(rings, lat, lon)) return 0;
        double ky = EARTH_RADIUS_METRES * Math.PI / 180;
        double kx = ky * Math.cos(Math.toRadians(lat));
        double best = Double.POSITIVE_INFINITY;
        for (double[][] ring : rings) {
            for (int i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                double ax = (ring[j][0] - lon) * kx;
                double ay = (ring[j][1] - lat) * ky;
                double dx = (ring[i][0] - lon) * kx - ax;
                double dy = (ring[i][1] - lat) * ky - ay;
                double length = dx * dx + dy * dy;
                double t = length > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
                best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
            }
        }
        return best;
    }
}
