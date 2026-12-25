package uk.eppingforestfinds.core;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** How the lock-screen cards write distances, times and coins. */
public final class LockText {
    private LockText() {}

    public static String distance(double metres) {
        if (Math.round(metres) < 1000) return Math.round(metres) + " m";
        double km = metres / 1000;
        String text = String.format(Locale.UK, km < 10 ? "%.1f" : "%.0f", km);
        if (text.endsWith(".0")) text = text.substring(0, text.length() - 2);
        return text + " km";
    }

    public static String time(double metres, double metresPerMinute) {
        double minutes = metres / Math.max(metresPerMinute, 1);
        return minutes < 1 ? "Under 1 min" : Math.round(minutes) + " min";
    }

    public static String clock(long at, TimeZone zone) {
        SimpleDateFormat format = new SimpleDateFormat("HH:mm", Locale.UK);
        format.setTimeZone(zone);
        return format.format(new Date(at));
    }

    static String coins(int coins) {
        return "+" + coins + (coins == 1 ? " coin" : " coins");
    }

    static String article(String name) {
        return !name.isEmpty() && "aeiouAEIOU".indexOf(name.charAt(0)) >= 0 ? "an" : "a";
    }
}
