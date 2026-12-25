package uk.eppingforestfinds.app;

import android.content.Context;
import android.content.SharedPreferences;

/** Where the state the app last sent is kept on the device, for whatever draws outside the app. */
public final class StateStore {
    public static final String PREFS_NAME = "uk.eppingforestfinds.guide";
    /** The key the iPhone app uses in its App Group. */
    public static final String KEY_STATE = "aroundYouState";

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
}
