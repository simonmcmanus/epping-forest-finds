package uk.eppingforestfinds.app;

import android.content.Context;
import java.util.List;
import uk.eppingforestfinds.core.CheckIns;

/** The watch's check-ins the app has not acknowledged. Written by the listener service and the plugin, on different threads. */
final class CheckInStore {
    private static final String KEY = "ff-watch-checkins-v1";

    private CheckInStore() {}

    static synchronized List<CheckIns.Entry> all(Context context) {
        return CheckIns.parse(read(context));
    }

    static synchronized void add(Context context, CheckIns.Entry entry) {
        write(context, CheckIns.add(read(context), entry));
    }

    static synchronized void remove(Context context, String walkId, int stopIndex, Long checkedAt) {
        write(context, CheckIns.remove(read(context), walkId, stopIndex, checkedAt));
    }

    private static String read(Context context) {
        return StateStore.preferences(context).getString(KEY, null);
    }

    // commit, not apply: the service's process may end as soon as it returns.
    private static void write(Context context, String json) {
        StateStore.preferences(context).edit().putString(KEY, json).commit();
    }
}
