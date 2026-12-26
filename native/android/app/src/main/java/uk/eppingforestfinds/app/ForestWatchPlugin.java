package uk.eppingforestfinds.app;

import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import uk.eppingforestfinds.core.CheckIns;
import uk.eppingforestfinds.core.WatchPaths;

/**
 * The link to the Wear OS app (native/android/wear, spec/spec-native.md "Wear OS"), with the calls and checkIn event of
 * ForestWatchPlugin.swift. The client builds the walk snapshot and applies check-ins; this only carries them. Each check-in
 * is stored until the client acknowledges it, and the client asks for those still kept (pending) when it starts listening.
 */
@CapacitorPlugin(name = "ForestWatch")
public class ForestWatchPlugin extends Plugin {

    /** Main thread only. */
    private static WeakReference<ForestWatchPlugin> loaded = new WeakReference<>(null);

    @Override
    public void load() {
        loaded = new WeakReference<>(this);
    }

    @Override
    protected void handleOnDestroy() {
        if (loaded.get() == this) loaded.clear();
    }

    @PluginMethod
    public void send(PluginCall call) {
        put(call, WatchPaths.WALK, WatchPaths.WALK_KEY, "No snapshot");
    }

    /** "" is no destination. */
    @PluginMethod
    public void destination(PluginCall call) {
        put(call, WatchPaths.DESTINATION, WatchPaths.DESTINATION_KEY, "No destination");
    }

    @PluginMethod
    public void pending(PluginCall call) {
        JSArray checkIns = new JSArray();
        for (CheckIns.Entry entry : CheckInStore.all(getContext())) checkIns.put(toJs(entry));
        JSObject result = new JSObject();
        result.put("checkIns", checkIns);
        call.resolve(result);
    }

    @PluginMethod
    public void ack(PluginCall call) {
        String walkId = call.getString("walkId");
        Integer stopIndex = call.getInt("stopIndex");
        if (walkId == null || stopIndex == null) {
            call.reject("No check-in");
            return;
        }
        // Not call.getDouble: a time in milliseconds arrives as a Long, which it does not read.
        Long checkedAt = call.getData().has("checkedAt") ? Long.valueOf(call.getData().optLong("checkedAt")) : null;
        CheckInStore.remove(getContext(), walkId, stopIndex, checkedAt);
        call.resolve();
    }

    /** Tells a running app of a check-in already stored. From any thread. */
    static void checkedIn(CheckIns.Entry entry) {
        new Handler(Looper.getMainLooper()).post(() -> {
            ForestWatchPlugin plugin = loaded.get();
            if (plugin != null) plugin.notifyListeners("checkIn", toJs(entry));
        });
    }

    // Rejected when the item could not be stored, so that the client sends it again.
    private void put(PluginCall call, String path, String key, String missing) {
        String value = call.getString(key);
        if (value == null) {
            call.reject(missing);
            return;
        }
        WatchData.put(getContext(), path, key, value)
            .addOnSuccessListener(item -> call.resolve())
            .addOnFailureListener(error -> call.reject("The watch was not told", error));
    }

    private static JSObject toJs(CheckIns.Entry entry) {
        JSObject out = new JSObject();
        out.put("walkId", entry.walkId);
        out.put("stopIndex", entry.stopIndex);
        if (entry.checkedAt != null) out.put("checkedAt", entry.checkedAt.longValue());
        return out;
    }
}
