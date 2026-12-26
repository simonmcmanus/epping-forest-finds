package uk.eppingforestfinds.app;

import android.content.Context;
import android.content.SharedPreferences;
import uk.eppingforestfinds.core.Geo;
import uk.eppingforestfinds.core.LocationFix;
import uk.eppingforestfinds.core.AroundYou;

/** Where the state the app last sent, and the last position, are kept for whatever draws outside the app. */
public final class StateStore {
    public static final String PREFS_NAME = "uk.eppingforestfinds.guide";
    /** The key the iPhone app uses in its App Group. */
    public static final String KEY_STATE = "aroundYouState";
    private static final String KEY_FIX = "aroundYouLastFix";
    private static final String KEY_BEFORE = "aroundYouFixBefore";
    private static final String KEY_ANCHOR = "aroundYouFixAnchor";

    private StateStore() {}

    public static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static void save(Context context, String json) {
        preferences(context).edit().putString(KEY_STATE, json).apply();
    }

    /** The JSON last saved, or null before the app has sent any. */
    public static String load(Context context) {
        return preferences(context).getString(KEY_STATE, null);
    }

    /**
     * Keeps a position for the widget. {@code live} is for something that is following the reader: the widget says
     * "live" instead of the time while the fix is under 2 minutes old. Follow it with
     * {@link ForestWidgetProvider#updateAll}. A position older than the one held is ignored, as is one that is not live
     * while the held one is live and under 2 minutes old.
     */
    public static void saveFix(Context context, double lat, double lon, long at, boolean live) {
        saveFix(context, lat, lon, -1, at, live);
    }

    /** As above, with the accuracy in metres; only an accurate fix says "Here" or offers Verify. */
    public static synchronized void saveFix(Context context, double lat, double lon, double accuracy, long at, boolean live) {
        LocationFix held = fix(context);
        if (held != null && (at < held.at || !live && held.isLive(System.currentTimeMillis()))) return;
        LocationFix next = new LocationFix(lat, lon, accuracy, at, live);
        SharedPreferences.Editor edit = preferences(context).edit().putString(KEY_FIX, write(next));
        // Warmer and colder compare with where the reader was before their last real move, not the last reading.
        LocationFix anchor = read(preferences(context).getString(KEY_ANCHOR, null));
        if (anchor == null) {
            edit.putString(KEY_ANCHOR, write(next));
        } else if (Geo.metres(anchor.lat, anchor.lon, lat, lon) >= AroundYou.TREND_METRES) {
            edit.putString(KEY_BEFORE, write(anchor)).putString(KEY_ANCHOR, write(next));
        }
        edit.apply();
    }

    /** The last position, or null. */
    public static LocationFix fix(Context context) {
        return read(preferences(context).getString(KEY_FIX, null));
    }

    /** Where the reader was before their last move, or null. */
    public static LocationFix fixBefore(Context context) {
        return read(preferences(context).getString(KEY_BEFORE, null));
    }

    /** Forgets every position, as when location is no longer allowed. */
    public static void clearFix(Context context) {
        preferences(context).edit().remove(KEY_FIX).remove(KEY_BEFORE).remove(KEY_ANCHOR).apply();
    }

    private static String write(LocationFix fix) {
        return fix.lat + "," + fix.lon + "," + fix.accuracy + "," + fix.at + "," + fix.live;
    }

    private static LocationFix read(String text) {
        if (text == null) return null;
        String[] parts = text.split(",");
        return new LocationFix(Double.parseDouble(parts[0]), Double.parseDouble(parts[1]), Double.parseDouble(parts[2]),
                Long.parseLong(parts[3]), Boolean.parseBoolean(parts[4]));
    }
}
