package uk.eppingforestfinds.wear.logic;

import java.util.Locale;

public final class Geo {
    private Geo() {}

    public static double distanceMetres(double lat1, double lon1, double lat2, double lon2) {
        double rad = Math.PI / 180;
        double a = Math.pow(Math.sin((lat2 - lat1) * rad / 2), 2)
                + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.pow(Math.sin((lon2 - lon1) * rad / 2), 2);
        return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
    }

    /** Degrees clockwise from true north, 0 up to 360. */
    public static double bearing(double lat1, double lon1, double lat2, double lon2) {
        double rad = Math.PI / 180;
        double y = Math.sin((lon2 - lon1) * rad) * Math.cos(lat2 * rad);
        double x = Math.cos(lat1 * rad) * Math.sin(lat2 * rad)
                - Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos((lon2 - lon1) * rad);
        return (Math.atan2(y, x) / rad + 360) % 360;
    }

    /** The angle to draw the arrow at, taken the short way round from {@code previous} so it never spins the long way. */
    public static double unwrapped(double angle, double previous) {
        double turn = (angle - previous) % 360;
        if (turn > 180) turn -= 360;
        if (turn < -180) turn += 360;
        return previous + turn;
    }

    /** The app's distance format (formatDistance, js/normalize.js): "240m", "1.2km". */
    public static String format(double metres) {
        long whole = Math.round(metres);
        if (whole < 1000) return whole + "m";
        double km = metres / 1000;
        String text = String.format(Locale.UK, km < 10 ? "%.1f" : "%.0f", km);
        if (text.endsWith(".0")) text = text.substring(0, text.length() - 2);
        return text + "km";
    }
}
