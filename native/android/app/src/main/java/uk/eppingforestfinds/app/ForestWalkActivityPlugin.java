package uk.eppingforestfinds.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import uk.eppingforestfinds.core.WalkSession;

/**
 * The client's handle on the lock-screen cards (js/native.js `walkActivity`): the same methods, arguments, event and error
 * codes as ForestWalkActivityPlugin.swift. The card's Verify button only opens the app, so there is never a check to hand over.
 */
@CapacitorPlugin(
    name = "ForestWalkActivity",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class ForestWalkActivityPlugin extends Plugin {
    private static final String STOPS_AT_ASKING = "_stops";

    private final Handler main = new Handler(Looper.getMainLooper());
    // Count stops, so a start still waiting for a permission answer does not outlive one.
    private final AtomicInteger stops = new AtomicInteger();
    private final AtomicInteger nearbyStops = new AtomicInteger();
    private final AtomicInteger destinationStops = new AtomicInteger();
    /** The pick permission was last asked for: the app sends a refused one again every few seconds. */
    private Object askedFor;

    @Override
    public void load() {
        main.post(() -> {
            controller().setOnCheckIn(() -> notifyListeners("checkIn", new JSObject()));
            controller().setOnNearbyStopped(() -> notifyListeners("nearbyStopped", new JSObject()));
        });
    }

    @Override
    protected void handleOnResume() {
        main.post(() -> controller().setAppVisible(true));
    }

    @Override
    protected void handleOnPause() {
        main.post(() -> controller().setAppVisible(false));
    }

    @Override
    protected void handleOnDestroy() {
        main.post(() -> {
            controller().setOnCheckIn(null);
            controller().setOnNearbyStopped(null);
        });
    }

    @PluginMethod
    public void isSupported(PluginCall call) {
        JSObject result = new JSObject();
        result.put("supported", true);
        call.resolve(result);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (call.getObject("snapshot") == null || session(call) == null || !(call.getData().opt("metresPerMinute") instanceof Number)) {
            call.reject("Invalid walk", "invalid");
            return;
        }
        ask(call, stops.get());
    }

    @PluginMethod
    public void startNearby(PluginCall call) {
        if (call.getObject("list") == null || session(call) == null) {
            call.reject("Invalid list", "invalid");
            return;
        }
        main.post(() -> controller().forgetNearbyStop());
        ask(call, nearbyStops.get());
    }

    @PluginMethod
    public void shareNearby(PluginCall call) {
        JSObject list = call.getObject("list");
        Long session = session(call);
        if (list == null || session == null) {
            call.reject("Invalid list", "invalid");
            return;
        }
        main.post(() -> {
            controller().shareNearby(list.toString());
            call.resolve();
        });
    }

    @PluginMethod
    public void setDestination(PluginCall call) {
        JSObject destination = call.getObject("destination");
        if (destination == null || call.getObject("list") == null) {
            call.reject("Invalid place", "invalid");
            return;
        }
        Object since = destination.opt("since");
        boolean again = since != null && since.equals(askedFor);
        askedFor = since;
        if (again) {
            call.getData().put(STOPS_AT_ASKING, destinationStops.get());
            begin(call);
        } else {
            ask(call, destinationStops.get());
        }
    }

    @PluginMethod
    public void clearDestination(PluginCall call) {
        destinationStops.incrementAndGet();
        main.post(() -> {
            controller().clearDestination();
            call.resolve();
        });
    }

    // Location and, from Android 13, notifications: asked here, as the card is turned on.
    private void ask(PluginCall call, int asked) {
        call.getData().put(STOPS_AT_ASKING, asked);
        List<String> aliases = new ArrayList<>();
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) aliases.add("location");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !granted(Manifest.permission.POST_NOTIFICATIONS)) {
            aliases.add("notifications");
        }
        if (aliases.isEmpty()) begin(call);
        else requestPermissionForAliases(aliases.toArray(new String[0]), call, "permissionsAnswered");
    }

    @PermissionCallback
    private void permissionsAnswered(PluginCall call) {
        begin(call);
    }

    private void begin(PluginCall call) {
        main.post(() -> {
            boolean walk = "start".equals(call.getMethodName());
            boolean place = "setDestination".equals(call.getMethodName());
            LocationManager manager = ContextCompat.getSystemService(getContext(), LocationManager.class);
            // Approximate location is kilometres wide: nothing could be checked in or measured with it.
            if (!granted(Manifest.permission.ACCESS_FINE_LOCATION) || manager == null || !LocationManagerCompat.isLocationEnabled(manager)) {
                // As the iPhone: every card says when only approximate location was given.
                if (manager != null && LocationManagerCompat.isLocationEnabled(manager)
                        && granted(Manifest.permission.ACCESS_COARSE_LOCATION)) {
                    call.reject("Precise Location is off", "precise");
                } else {
                    call.reject("Location is off", "denied");
                }
                return;
            }
            if (!LockScreenController.notificationsAllowed(getContext())) {
                call.reject("Notifications are off", "disabled");
                return;
            }
            if (call.getData().optInt(STOPS_AT_ASKING) != (walk ? stops : place ? destinationStops : nearbyStops).get()) {
                resolveStarted(call, false);
                return;
            }
            LockScreenController.Started result = new LockScreenController.Started() {
                @Override
                public void done() {
                    resolveStarted(call, true);
                }

                @Override
                public void failed() {
                    String what = walk ? "walk" : place ? "place" : "trees";
                    call.reject("The " + what + " could not be shown", "failed");
                }
            };
            if (walk) {
                nearbyStops.incrementAndGet();
                Number pace = (Number) call.getData().opt("metresPerMinute");
                controller().startWalk(call.getObject("snapshot").toString(), session(call), pace.doubleValue(), result);
            } else if (place) {
                controller().setDestination(call.getObject("destination").toString(), call.getObject("list").toString(), result);
            } else {
                controller().startNearby(call.getObject("list").toString(), session(call), result);
            }
        });
    }

    @PluginMethod
    public void update(PluginCall call) {
        JSObject snapshot = call.getObject("snapshot");
        Long session = session(call);
        if (snapshot == null || session == null) {
            call.reject("Invalid walk", "invalid");
            return;
        }
        main.post(() -> {
            controller().updateWalk(snapshot.toString(), snapshot.optString("walkId"), session);
            call.resolve();
        });
    }

    @PluginMethod
    public void updateNearby(PluginCall call) {
        JSObject list = call.getObject("list");
        Long session = session(call);
        if (list == null || session == null) {
            call.reject("Invalid list", "invalid");
            return;
        }
        main.post(() -> {
            controller().updateNearby(list.toString(), session);
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stops.incrementAndGet();
        main.post(() -> {
            controller().stopWalk();
            call.resolve();
        });
    }

    @PluginMethod
    public void stopNearby(PluginCall call) {
        nearbyStops.incrementAndGet();
        main.post(() -> {
            controller().stopNearby();
            call.resolve();
        });
    }

    @PluginMethod
    public void getState(PluginCall call) {
        main.post(() -> {
            LockScreenController controller = controller();
            WalkSession walk = controller.walk();
            JSObject result = new JSObject();
            JSArray checkIns = new JSArray();
            result.put("active", controller.walkActive());
            result.put("running", controller.walkRunning());
            if (walk != null) {
                result.put("session", walk.session());
                result.put("walkId", walk.walkId());
                for (WalkSession.CheckIn checkIn : walk.checkIns()) {
                    JSObject entry = new JSObject();
                    entry.put("kind", checkIn.kind);
                    entry.put("index", checkIn.index);
                    entry.put("at", checkIn.at);
                    checkIns.put(entry);
                }
            }
            result.put("checkIns", checkIns);
            call.resolve(result);
        });
    }

    @PluginMethod
    public void getNearbyState(PluginCall call) {
        main.post(() -> {
            LockScreenController controller = controller();
            JSObject result = new JSObject();
            result.put("active", controller.nearbyActive());
            result.put("running", controller.nearbyRunning());
            if (controller.nearbySession() != 0) result.put("session", controller.nearbySession());
            if (controller.nearbyStopped()) result.put("stopped", true);
            call.resolve(result);
        });
    }

    /** The app's page in the phone's Settings, where location and notifications are put right. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        getContext().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getContext().getPackageName(), null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        call.resolve();
    }

    @PluginMethod
    public void getNearbyVerified(PluginCall call) {
        JSObject result = new JSObject();
        result.put("records", new JSArray());
        call.resolve(result);
    }

    @PluginMethod
    public void ackNearbyVerified(PluginCall call) {
        call.resolve();
    }

    private LockScreenController controller() {
        Context context = getContext();
        return LockScreenController.get(context);
    }

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    // PluginCall.getDouble refuses a Long, and a session (Date.now()) arrives as a Long.
    private static Long session(PluginCall call) {
        Object value = call.getData().opt("session");
        return value instanceof Number ? ((Number) value).longValue() : null;
    }

    private static void resolveStarted(PluginCall call, boolean started) {
        JSObject result = new JSObject();
        result.put("started", started);
        call.resolve(result);
    }
}
