package uk.eppingforestfinds.wear;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.GeomagneticField;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.wear.tiles.TileService;

import com.google.android.gms.wearable.DataItem;
import com.google.android.gms.wearable.DataItemBuffer;
import com.google.android.gms.wearable.DataMap;
import com.google.android.gms.wearable.DataMapItem;
import com.google.android.gms.wearable.PutDataMapRequest;
import com.google.android.gms.wearable.PutDataRequest;
import com.google.android.gms.wearable.Wearable;

import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

import uk.eppingforestfinds.core.WatchPaths;
import uk.eppingforestfinds.wear.logic.Destination;
import uk.eppingforestfinds.wear.logic.Fix;
import uk.eppingforestfinds.wear.logic.GuideEngine;
import uk.eppingforestfinds.wear.logic.NearbySource;
import uk.eppingforestfinds.wear.logic.PendingCheckIn;
import uk.eppingforestfinds.wear.logic.TileInfo;
import uk.eppingforestfinds.wear.logic.WalkSnapshot;
import uk.eppingforestfinds.wear.logic.WalkState;

/** Joins the engine to the watch's location, compass, storage, the foreground service and the phone. Main thread only. */
final class GuideController implements LocationListener, SensorEventListener {
    static final String PREFS = "guide";
    static final String KEY_TILE = "tile";
    static final String KEY_ASKED_LOCATION = "askedLocation";
    private static final String KEY_WALK = "walk";
    private static final String KEY_DESTINATION = "destination";
    private static final String KEY_STATE = "state";

    static final String PATH_WALK = WatchPaths.WALK;
    static final String PATH_DESTINATION = WatchPaths.DESTINATION;
    static final String PATH_STATE = WatchPaths.STATE;

    private static final long STALE_TICK_MS = 10_000;
    private static final long TAP_TICK_MS = 1000;
    private static final long TILE_EVERY_MS = 5000;
    /** The shortest window the system gives an inexact alarm. */
    private static final long EXPIRY_WINDOW_MS = 10 * 60 * 1000;
    private static final double HEADING_STEP = 3;

    private final Context context;
    private final SharedPreferences prefs;
    private final GuideEngine engine;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final LocationManager locations;
    private final SensorManager sensors;
    private final AlarmManager alarms;

    private Runnable onChange;
    private boolean active;
    private boolean serviceWanted;
    private boolean updating;
    private boolean compassOn;
    private Fix fix;
    private Double heading;
    private Double course;
    private Set<String> checkIns = new HashSet<>();
    private String savedWalk;
    private long tileRequestedAt;
    private boolean tileUnsent;
    private String tileKey = "";
    private String notifiedName;
    private Long expiryAt;

    /** Wakes a sleeping watch when what it follows expires, so the service and GPS do not run on with no fix arriving. */
    private final AlarmManager.OnAlarmListener expiry = () -> {
        expiryAt = null;
        refresh();
    };

    private final Runnable staleTick = new Runnable() {
        @Override
        public void run() {
            // A fix goes stale, and a walk or picked place expires, with no new fix arriving.
            refresh();
            keepTicking();
        }
    };

    private final Runnable tapTick = new Runnable() {
        @Override
        public void run() {
            engine.tapOnApproach(inputs());
            playBuzzes();
            handler.postDelayed(this, TAP_TICK_MS);
        }
    };

    GuideController(Context context, NearbySource source) {
        this.context = context;
        prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        locations = context.getSystemService(LocationManager.class);
        sensors = context.getSystemService(SensorManager.class);
        alarms = context.getSystemService(AlarmManager.class);
        savedWalk = prefs.getString(KEY_WALK, null);
        engine = new GuideEngine(source, WalkState.fromJson(savedWalk));
        engine.destination = Destination.parse(prefs.getString(KEY_DESTINATION, null));
        engine.widgetState = prefs.getString(KEY_STATE, null);
        for (PendingCheckIn entry : engine.walk.pending) {
            checkIns.add(entry.path());
            // Anything not known to have been stored is put again; a data item put twice is one item.
            if (entry.deliveredAt == null) entry.sent = false;
        }
    }

    GuideEngine engine() {
        return engine;
    }

    void setOnChange(Runnable listener) {
        onChange = listener;
    }

    void setActive(boolean value) {
        active = value;
        if (active) loadData();
        refresh();
        keepTicking();
    }

    /** While on screen, and while the service is wanted. */
    private void keepTicking() {
        handler.removeCallbacks(staleTick);
        if (active || serviceWanted) handler.postDelayed(staleTick, STALE_TICK_MS);
    }

    void checkIn() {
        engine.checkIn(inputs());
        refresh();
    }

    void showNextStop() {
        engine.showNextStop();
        refresh();
    }

    void endWalk() {
        engine.endWalk();
        refresh();
    }

    GuideEngine.Access access() {
        boolean fine = granted(Manifest.permission.ACCESS_FINE_LOCATION);
        if (!fine) {
            if (granted(Manifest.permission.ACCESS_COARSE_LOCATION)) return GuideEngine.Access.APPROXIMATE;
            return prefs.getBoolean(KEY_ASKED_LOCATION, false) ? GuideEngine.Access.DENIED : GuideEngine.Access.NOT_ASKED;
        }
        return locations.isLocationEnabled() ? GuideEngine.Access.GRANTED : GuideEngine.Access.OFF;
    }

    boolean wantsService() {
        return engine.wantsService(inputs());
    }

    private boolean granted(String permission) {
        return context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private GuideEngine.Inputs inputs() {
        GuideEngine.Inputs in = new GuideEngine.Inputs();
        in.fix = fix;
        in.facing = heading != null ? heading : course;
        in.access = access();
        in.active = active;
        in.nowMs = System.currentTimeMillis();
        return in;
    }

    void refresh() {
        engine.refresh(inputs());
        // Before the service may stop: a background buzz is only felt while it runs.
        playBuzzes();
        updateService();
        updateExpiry();
        updateSensors();
        save();
        syncCheckIns();
        updateTile();
        if (onChange != null) onChange.run();
    }

    // Foreground service

    private void updateService() {
        boolean wanted = engine.wantsService(inputs());
        // Only started from the screen: a location service cannot be started from the background.
        if (wanted && !serviceWanted && active) {
            serviceWanted = true;
            notifiedName = guidingName();
            context.startService(new Intent(context, GuideService.class));
            handler.postDelayed(tapTick, TAP_TICK_MS);
        } else if (!wanted && serviceWanted) {
            serviceStopped();
            context.stopService(new Intent(context, GuideService.class));
        } else if (serviceWanted && !guidingName().equals(notifiedName)) {
            notifiedName = guidingName();
            GuideService.update(context, notifiedName);
        }
    }

    private void updateExpiry() {
        Long at = serviceWanted ? engine.serviceExpiresAt(inputs()) : null;
        if (Objects.equals(at, expiryAt)) return;
        alarms.cancel(expiry);
        expiryAt = at;
        if (at != null) alarms.setWindow(AlarmManager.RTC_WAKEUP, at, EXPIRY_WINDOW_MS, "expiry", expiry, handler);
    }

    /** The name of the place or stop being walked to, for the watch face. */
    String guidingName() {
        String name = engine.targetName(System.currentTimeMillis());
        return name == null ? "your next stop" : name;
    }

    private void serviceStopped() {
        serviceWanted = false;
        handler.removeCallbacks(tapTick);
    }

    /** By us, or by the system. */
    void onServiceDestroyed() {
        serviceStopped();
        updateExpiry();
        updateSensors();
    }

    /** Shows the watch face icon once notifications are allowed. */
    void onNotificationsAllowed() {
        if (serviceWanted) GuideService.update(context, guidingName());
    }

    // Sensors

    @SuppressLint("MissingPermission")
    private void updateSensors() {
        boolean allowed = access() == GuideEngine.Access.GRANTED;
        boolean wanted = allowed && (active || serviceWanted);
        if (wanted != updating) {
            updating = wanted;
            if (wanted) {
                String provider = provider();
                Location last = locations.getLastKnownLocation(provider);
                if (last != null && fix == null) fix = toFix(last);
                locations.requestLocationUpdates(provider, 1000, 0, this, Looper.getMainLooper());
            } else {
                locations.removeUpdates(this);
                course = null;
            }
        }
        boolean compass = allowed && active;
        if (compass != compassOn) {
            compassOn = compass;
            Sensor rotation = sensors.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
            if (compass && rotation != null) sensors.registerListener(this, rotation, SensorManager.SENSOR_DELAY_UI);
            if (!compass) {
                sensors.unregisterListener(this);
                heading = null;
            }
        }
    }

    /** The watch's own GPS where it has one. */
    private String provider() {
        List<String> all = locations.getAllProviders();
        if (all.contains(LocationManager.GPS_PROVIDER)) return LocationManager.GPS_PROVIDER;
        if (Build.VERSION.SDK_INT >= 31 && all.contains(LocationManager.FUSED_PROVIDER)) return LocationManager.FUSED_PROVIDER;
        return LocationManager.NETWORK_PROVIDER;
    }

    private static Fix toFix(Location location) {
        long age = (SystemClock.elapsedRealtimeNanos() - location.getElapsedRealtimeNanos()) / 1_000_000;
        return new Fix(location.getLatitude(), location.getLongitude(),
                location.hasAccuracy() ? location.getAccuracy() : -1, System.currentTimeMillis() - age,
                location.hasSpeed() ? (double) location.getSpeed() : null);
    }

    @Override
    public void onLocationChanged(Location location) {
        fix = toFix(location);
        course = location.hasBearing() && location.hasSpeed() && location.getSpeed() > 0.5 ? (double) location.getBearing() : null;
        refresh();
        // The timer stalls while the CPU sleeps; each fix wakes it. The engine spaces the taps.
        if (serviceWanted) {
            engine.tapOnApproach(inputs());
            playBuzzes();
        }
    }

    @Override
    public void onProviderEnabled(String provider) {
        refresh();
    }

    @Override
    public void onProviderDisabled(String provider) {
        refresh();
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public void onSensorChanged(SensorEvent event) {
        float[] matrix = new float[9];
        float[] orientation = new float[3];
        SensorManager.getRotationMatrixFromVector(matrix, event.values);
        SensorManager.getOrientation(matrix, orientation);
        double degrees = Math.toDegrees(orientation[0]);
        if (fix != null) {
            degrees += new GeomagneticField((float) fix.latitude, (float) fix.longitude, 0, fix.time).getDeclination();
        }
        double next = (degrees + 360) % 360;
        if (heading != null && Math.abs((next - heading + 540) % 360 - 180) < HEADING_STEP) return;
        heading = next;
        refresh();
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    // Phone

    /** A value from the phone, by its data item path. */
    void apply(String path, String value) {
        if (PATH_WALK.equals(path)) {
            engine.receiveWalk(WalkSnapshot.parse(value));
        } else if (PATH_DESTINATION.equals(path)) {
            engine.destination = Destination.parse(value);
            prefs.edit().putString(KEY_DESTINATION, value == null ? "" : value).apply();
        } else if (PATH_STATE.equals(path)) {
            engine.widgetState = value;
            prefs.edit().putString(KEY_STATE, value).apply();
        } else {
            return;
        }
        refresh();
    }

    /** The key each path's string travels under in its data map. */
    static String valueKey(String path) {
        if (PATH_WALK.equals(path)) return WatchPaths.WALK_KEY;
        if (PATH_DESTINATION.equals(path)) return WatchPaths.DESTINATION_KEY;
        if (PATH_STATE.equals(path)) return WatchPaths.STATE_KEY;
        return null;
    }

    static String read(DataItem item) {
        String key = valueKey(item.getUri().getPath());
        if (key == null) return null;
        DataMap map = DataMapItem.fromDataItem(item).getDataMap();
        return map.getString(key);
    }

    /** What the phone had already sent before this process started. */
    private void loadData() {
        Wearable.getDataClient(context).getDataItems().addOnSuccessListener(items -> {
            try {
                for (DataItem item : items) {
                    String value = read(item);
                    if (value != null) apply(item.getUri().getPath(), value);
                }
            } finally {
                items.release();
            }
        });
    }

    /** Puts new check-ins for the phone and removes those its snapshot has shown reached (or cleared). */
    private void syncCheckIns() {
        Set<String> now = new HashSet<>();
        for (PendingCheckIn entry : engine.walk.pending) {
            now.add(entry.path());
            if (!entry.sent) send(entry);
        }
        for (String path : checkIns) {
            if (now.contains(path)) continue;
            Uri uri = new Uri.Builder().scheme(PutDataRequest.WEAR_URI_SCHEME).path(path).build();
            Wearable.getDataClient(context).deleteDataItems(uri);
        }
        checkIns = now;
    }

    private void send(PendingCheckIn entry) {
        entry.sent = true;
        PutDataMapRequest request = PutDataMapRequest.create(entry.path());
        request.getDataMap().putString("walkId", entry.walkId);
        request.getDataMap().putInt("stopIndex", entry.stopIndex);
        request.getDataMap().putLong("checkedAt", entry.checkedAt);
        Wearable.getDataClient(context).putDataItem(request.asPutDataRequest().setUrgent())
                .addOnSuccessListener(item -> Wearable.getNodeClient(context).getConnectedNodes().addOnSuccessListener(nodes -> {
                    // With the phone connected it arrives at once; otherwise when it is not known.
                    if (nodes.isEmpty()) return;
                    entry.deliveredAt = System.currentTimeMillis();
                    save();
                }))
                .addOnFailureListener(error -> entry.sent = false);
    }

    private void save() {
        String json = engine.walk.toJson();
        if (json.equals(savedWalk)) return;
        savedWalk = json;
        prefs.edit().putString(KEY_WALK, json).apply();
    }

    // Buzzes and the tile

    private void playBuzzes() {
        for (GuideEngine.Buzz buzz : engine.takeBuzzes()) {
            if (buzz.delayMs <= 0) vibrate(buzz.kind);
            else handler.postDelayed(() -> vibrate(buzz.kind), buzz.delayMs);
        }
    }

    @SuppressWarnings("deprecation")
    private void vibrate(GuideEngine.Buzz.Kind kind) {
        Vibrator vibrator = context.getSystemService(Vibrator.class);
        if (vibrator == null) return;
        VibrationEffect effect;
        switch (kind) {
            case CHECKED_IN:
                effect = VibrationEffect.createWaveform(new long[] {0, 60, 80, 120}, -1);
                break;
            case ARRIVED:
                effect = VibrationEffect.createWaveform(new long[] {0, 200, 100, 200}, -1);
                break;
            case COLDER:
                effect = VibrationEffect.createWaveform(new long[] {0, 150, 80, 60}, -1);
                break;
            default:
                effect = VibrationEffect.createOneShot(30, VibrationEffect.DEFAULT_AMPLITUDE);
        }
        // As a notification, so that it is still felt with the screen off.
        vibrator.vibrate(effect, new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
    }

    private void updateTile() {
        TileInfo next = engine.tile(inputs());
        TileInfo last = TileInfo.parse(prefs.getString(KEY_TILE, null));
        // A screen with no distance yet does not wipe a recent one for the same place.
        if (next.metres == null && next.name != null && last != null && next.name.equals(last.name)
                && Objects.equals(next.until, last.until) && last.isFresh(next.at)) return;
        if (next.differsFrom(last)) {
            prefs.edit().putString(KEY_TILE, next.toJson()).apply();
            tileUnsent = true;
        }
        // A change held back by the spacing below is asked for on a later call.
        if (!tileUnsent) return;
        String key = next.heading + "|" + next.name + "|" + next.trend;
        long now = SystemClock.elapsedRealtime();
        if (key.equals(tileKey) && now - tileRequestedAt < TILE_EVERY_MS) return;
        tileUnsent = false;
        tileKey = key;
        tileRequestedAt = now;
        TileService.getUpdater(context).requestUpdate(GuideTileService.class);
    }
}
