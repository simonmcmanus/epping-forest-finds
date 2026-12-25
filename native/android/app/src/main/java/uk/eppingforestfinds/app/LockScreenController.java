package uk.eppingforestfinds.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationListenerCompat;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;
import uk.eppingforestfinds.core.Fix;
import uk.eppingforestfinds.core.GuideMode;
import uk.eppingforestfinds.core.GuideState;
import uk.eppingforestfinds.core.LockCard;
import uk.eppingforestfinds.core.LockCards;
import uk.eppingforestfinds.core.NearbyList;
import uk.eppingforestfinds.core.Towns;
import uk.eppingforestfinds.core.Trend;
import uk.eppingforestfinds.core.WalkSession;

/**
 * Follows a walk, or what is near, on the lock screen (spec/spec-native.md "Lock screen on Android"): the Android half of
 * ForestWalkController.swift and ForestNearbyController.swift, with one notification between them. Location runs only while a
 * card is up. No position is sent; only the last one is kept, on the phone, for the widget. Use on the main thread.
 */
final class LockScreenController {
    /** How a start ended. */
    interface Started {
        void done();

        void failed();
    }

    private static final String PREFS = "uk.eppingforestfinds.lockscreen";
    private static final String KEY_WALK = "walk";
    private static final String KEY_NEARBY_SESSION = "nearbySession";
    private static final String KEY_NEARBY_ENDED = "nearbyEnded";
    private static final String KEY_LEFT_DESTINATION = "leftDestination";
    private static final long TICK_MS = 10_000;
    private static final long FIX_INTERVAL_MS = 1_000;
    /** js/normalize.js walkingDistanceToMetres(1), for a destination with no walk to say the pace. */
    private static final double METRES_PER_MINUTE = 5000.0 / 60;

    private static LockScreenController instance;

    static LockScreenController get(Context context) {
        if (instance == null) instance = new LockScreenController(context.getApplicationContext());
        return instance;
    }

    private final Context app;
    private final SharedPreferences prefs;
    private final LockNotifications notifications;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Trend trend = new Trend();

    private WalkSession walk;
    private long nearbySession;
    private boolean nearbyEnded;
    /** The last list the app sent. Kept after the nearby card goes, for a walk's "Also near". */
    private NearbyList list;
    private long listSession;
    private boolean walkRunning;
    private boolean nearbyRunning;
    private Fix fix;
    private Towns towns;

    private LockScreenService service;
    private boolean starting;
    private final List<Started> waiting = new ArrayList<>();
    private String shown;
    /** A finished walk's card is up with nothing behind it. */
    private boolean lingering;
    private boolean listening;
    private boolean appVisible = true;
    private Runnable onCheckIn;

    // Held here: SharedPreferences keeps only a weak reference to its listeners.
    private final SharedPreferences.OnSharedPreferenceChangeListener stateChanged = (preferences, key) -> refresh(false);
    private final LocationListenerCompat locationListener = this::onLocation;
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            expire();
            refresh(false);
            if (active()) handler.postDelayed(this, TICK_MS);
        }
    };

    private LockScreenController(Context context) {
        app = context;
        prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        notifications = new LockNotifications(app);
        walk = WalkSession.fromJson(prefs.getString(KEY_WALK, null));
        nearbySession = prefs.getLong(KEY_NEARBY_SESSION, 0);
        nearbyEnded = prefs.getBoolean(KEY_NEARBY_ENDED, true);
        long now = System.currentTimeMillis();
        if (walk != null && !walk.ended() && walk.expired(now)) {
            walk.end();
            saveWalk();
        }
        // A card left from before has no location behind it: only a finished walk's last words may stay.
        lingering = walk != null && walk.completedAt() != null && now - walk.completedAt() < WalkSession.LINGER_MS;
        if (!lingering) notifications.cancel();
    }

    void setOnCheckIn(Runnable listener) {
        onCheckIn = listener;
    }

    void setAppVisible(boolean visible) {
        appVisible = visible;
    }

    // What the app asks

    void startWalk(String snapshot, long session, double metresPerMinute, Started result) {
        long now = System.currentTimeMillis();
        // One card at a time: the walk replaces the nearby card.
        stopNearby();
        String before = walk == null ? null : walk.toJson();
        WalkSession next;
        try {
            next = WalkSession.start(walk, snapshot, session, metresPerMinute, now);
        } catch (IllegalArgumentException unreadable) {
            result.failed();
            return;
        }
        // A finished walk keeps its last card.
        if (next == walk && next.ended()) {
            result.done();
            return;
        }
        walk = next;
        walkRunning = true;
        if (walk.expired(now) || walk.completedAt() != null) {
            finishWalk(false);
            result.done();
            return;
        }
        saveWalk();
        ensureService(new Started() {
            @Override
            public void done() {
                result.done();
            }

            @Override
            public void failed() {
                // No card, so no location either. What the walk before this checked in stays for the app.
                walkRunning = false;
                walk = WalkSession.fromJson(before);
                if (walk != null) walk.end();
                saveWalk();
                refresh(false);
                result.failed();
            }
        });
    }

    void updateWalk(String snapshot, String walkId, long session) {
        if (walk == null || walk.ended() || walk.session() != session || !walk.walkId().equals(walkId)) return;
        long now = System.currentTimeMillis();
        try {
            walk.apply(snapshot, now);
        } catch (IllegalArgumentException unreadable) {
            return;
        }
        saveWalk();
        if (walk.completedAt() != null || walk.expired(now)) finishWalk(false);
        else refresh(false);
    }

    void stopWalk() {
        walkRunning = false;
        walk = null;
        lingering = false;
        saveWalk();
        refresh(false);
    }

    void startNearby(String json, long session, Started result) {
        NearbyList next;
        try {
            next = NearbyList.parse(json);
        } catch (IllegalArgumentException unreadable) {
            result.failed();
            return;
        }
        if (session != listSession) list = null;
        list = next.after(list);
        listSession = session;
        nearbySession = session;
        nearbyEnded = false;
        // One card at a time.
        if (walk != null && !walk.ended()) {
            walk.end();
            saveWalk();
        }
        walkRunning = false;
        lingering = false;
        if (System.currentTimeMillis() - session >= NearbyList.MAX_MS) {
            finishNearby();
            result.done();
            return;
        }
        nearbyRunning = true;
        saveNearby();
        ensureService(new Started() {
            @Override
            public void done() {
                result.done();
            }

            @Override
            public void failed() {
                stopNearby();
                result.failed();
            }
        });
    }

    void updateNearby(String json, long session) {
        if (nearbyEnded || nearbySession != session) return;
        try {
            list = NearbyList.parse(json).after(list);
        } catch (IllegalArgumentException unreadable) {
            return;
        }
        listSession = session;
        expire();
        refresh(false);
    }

    void stopNearby() {
        nearbyRunning = false;
        nearbySession = 0;
        nearbyEnded = true;
        saveNearby();
        refresh(false);
    }

    WalkSession walk() {
        return walk;
    }

    boolean walkActive() {
        return walk != null && !walk.ended() && !walk.expired(System.currentTimeMillis());
    }

    boolean walkRunning() {
        return walkRunning;
    }

    /** 0 when the nearby card was never started or has been stopped. */
    long nearbySession() {
        return nearbySession;
    }

    boolean nearbyActive() {
        return nearbySession != 0 && !nearbyEnded && System.currentTimeMillis() - nearbySession < NearbyList.MAX_MS;
    }

    boolean nearbyRunning() {
        return nearbyRunning;
    }

    // What the card's buttons do

    void checkInFromCard() {
        if (!following()) return;
        if (!walk.checkInNext(fix, System.currentTimeMillis())) {
            // Out of date or out of range by now: redraw without the button.
            refresh(false);
            return;
        }
        saveWalk();
        if (onCheckIn != null) onCheckIn.run();
        if (walk.completedAt() != null) finishWalk(false);
        else refresh(false);
    }

    /** The card's Stop button, or the card swiped away: location stops with it. */
    void dismissed() {
        if (following()) {
            walk.end();
            saveWalk();
        }
        walkRunning = false;
        if (nearbyRunning) {
            nearbyRunning = false;
            nearbyEnded = true;
            saveNearby();
        }
        refresh(false);
    }

    /** "Stop" or "Done" on the way to a picked place: that place is left, and the card goes back to what it was. */
    void leaveDestination() {
        GuideState state = GuideState.parse(StateStore.load(app));
        if (state == null || state.destination == null) return;
        prefs.edit().putString(KEY_LEFT_DESTINATION, identity(state.destination)).apply();
        refresh(false);
    }

    /** The app was closed: location goes with it. Reopening it in time resumes. */
    void suspend() {
        walkRunning = false;
        nearbyRunning = false;
        refresh(false);
    }

    // The service

    private void ensureService(Started result) {
        if (service != null) {
            refresh(false);
            result.done();
            return;
        }
        waiting.add(result);
        if (starting) return;
        starting = true;
        try {
            ContextCompat.startForegroundService(app, new Intent(app, LockScreenService.class));
        } catch (RuntimeException refused) {
            starting = false;
            settle(false);
        }
    }

    void serviceStarted(LockScreenService started) {
        // Stopped before the service was up: it must still go to the foreground once before it may stop.
        LockCard card = active() ? card() : LockNotifications.placeholder();
        try {
            ServiceCompat.startForeground(started, LockNotifications.ID, notifications.build(card, false),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } catch (RuntimeException refused) {
            starting = false;
            started.stopSelf();
            settle(false);
            return;
        }
        starting = false;
        service = started;
        shown = card.signature();
        lingering = false;
        if (!listening) {
            listening = true;
            StateStore.preferences(app).registerOnSharedPreferenceChangeListener(stateChanged);
            requestFixes();
            handler.postDelayed(tick, TICK_MS);
        }
        settle(true);
        refresh(false);
    }

    void serviceDestroyed(LockScreenService destroyed) {
        if (service != destroyed) return;
        service = null;
        suspend();
    }

    private void settle(boolean started) {
        List<Started> results = new ArrayList<>(waiting);
        waiting.clear();
        for (Started result : results) {
            if (started) result.done();
            else result.failed();
        }
    }

    // Location

    private void requestFixes() {
        LocationManager manager = ContextCompat.getSystemService(app, LocationManager.class);
        if (manager == null || ContextCompat.checkSelfPermission(app, Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) return;
        // The platform's own providers, so no Google Play services.
        String provider = manager.getAllProviders().contains(LocationManager.GPS_PROVIDER)
                ? LocationManager.GPS_PROVIDER : LocationManager.PASSIVE_PROVIDER;
        manager.requestLocationUpdates(provider, FIX_INTERVAL_MS, 0f, locationListener, Looper.getMainLooper());
    }

    private void onLocation(Location location) {
        long now = System.currentTimeMillis();
        long age = (SystemClock.elapsedRealtimeNanos() - location.getElapsedRealtimeNanos()) / 1_000_000;
        Fix next = new Fix(location.getLatitude(), location.getLongitude(), location.hasAccuracy() ? location.getAccuracy() : -1,
                now - age, location.hasSpeed() ? location.getSpeed() : -1);
        expire();
        if (!active() || !next.usable(now)) return;
        fix = next;
        // The home screen widget moves with the card (spec/spec-native.md "Android widget").
        StateStore.saveFix(app, next.lat, next.lon, location.hasAccuracy() ? location.getAccuracy() : -1, now - age, true);
        ForestWidgetProvider.updateAll(app);
        boolean alert = false;
        if (following() && walk.onFix(next, now)) {
            saveWalk();
            if (onCheckIn != null) onCheckIn.run();
            // Only this moment makes a sound, and not while the app is already on screen.
            alert = !appVisible;
            if (walk.completedAt() != null) {
                finishWalk(alert);
                return;
            }
        }
        refresh(alert);
    }

    // The card

    private boolean following() {
        return walkRunning && walk != null && !walk.ended();
    }

    private boolean active() {
        return following() || (nearbyRunning && !nearbyEnded);
    }

    private void expire() {
        long now = System.currentTimeMillis();
        if (following() && walk.expired(now)) finishWalk(false);
        if (nearbyRunning && now - nearbySession >= NearbyList.MAX_MS) finishNearby();
    }

    private static String identity(GuideState.Destination to) {
        return to.name + "|" + to.lat + "|" + to.lon + "|" + to.at;
    }

    private LockCard card() {
        long now = System.currentTimeMillis();
        NearbyList recent = list != null && now - listSession < NearbyList.MAX_MS ? list : null;
        GuideState state = GuideState.parse(StateStore.load(app));
        if (GuideMode.of(state, now) == GuideMode.DESTINATION
                && !identity(state.destination).equals(prefs.getString(KEY_LEFT_DESTINATION, null))) {
            return LockCards.destination(state.destination, fix, recent, state.verifiedTrees,
                    following() ? walk.metresPerMinute() : METRES_PER_MINUTE, trend, now);
        }
        // A walk followed here is under way from the start, before the app's state says a stop was reached.
        if (following()) return LockCards.walk(walk, fix, recent, now);
        String town = fix == null ? null : towns().nameAt(fix.lat, fix.lon);
        return LockCards.nearby(list, nearbySession, fix, town, TimeZone.getDefault(), now);
    }

    private Towns towns() {
        if (towns != null) return towns;
        String data = null;
        try (InputStream in = app.getAssets().open("forest/widget-data.json")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16 * 1024];
            for (int read = in.read(buffer); read >= 0; read = in.read(buffer)) out.write(buffer, 0, read);
            data = out.toString("UTF-8");
        } catch (IOException missing) {
            // A build without the data names no town.
        }
        towns = Towns.parse(data);
        return towns;
    }

    /** Brings the notification and location into line with what is being followed. */
    private void refresh(boolean alert) {
        if (!active()) {
            stopFixes();
            // While a start is still on its way the service stops itself on arriving.
            if (service != null) {
                ServiceCompat.stopForeground(service, ServiceCompat.STOP_FOREGROUND_REMOVE);
                service.stopSelf();
                service = null;
            }
            if (!lingering) notifications.cancel();
            shown = null;
            return;
        }
        if (service == null) return;
        LockCard card = card();
        String signature = card.signature();
        if (!alert && signature.equals(shown)) return;
        shown = signature;
        notifications.post(card, alert);
    }

    /** The walk finished (its card stays 15 minutes) or ran past four hours (it goes now). Check-ins stay for the app. */
    private void finishWalk(boolean alert) {
        boolean finished = walk.completedAt() != null;
        LockCard card = finished ? LockCards.walk(walk, null, null, System.currentTimeMillis()) : null;
        walk.end();
        walkRunning = false;
        saveWalk();
        if (finished && service != null && !active()) {
            // Left on screen without the service, so nothing runs behind it.
            ServiceCompat.stopForeground(service, ServiceCompat.STOP_FOREGROUND_DETACH);
            service.stopSelf();
            service = null;
            lingering = true;
            notifications.post(card, alert);
        }
        refresh(false);
    }

    /** Three hours are up. */
    private void finishNearby() {
        nearbyRunning = false;
        nearbyEnded = true;
        saveNearby();
        refresh(false);
    }

    private void stopFixes() {
        if (!listening) return;
        listening = false;
        LocationManager manager = ContextCompat.getSystemService(app, LocationManager.class);
        if (manager != null) manager.removeUpdates(locationListener);
        StateStore.preferences(app).unregisterOnSharedPreferenceChangeListener(stateChanged);
        handler.removeCallbacks(tick);
        fix = null;
        trend.reset();
    }

    static boolean notificationsAllowed(Context context) {
        return NotificationManagerCompat.from(context).areNotificationsEnabled() && LockNotifications.channelAllowed(context);
    }

    private void saveWalk() {
        if (walk == null) prefs.edit().remove(KEY_WALK).apply();
        else prefs.edit().putString(KEY_WALK, walk.toJson()).apply();
    }

    private void saveNearby() {
        prefs.edit().putLong(KEY_NEARBY_SESSION, nearbySession).putBoolean(KEY_NEARBY_ENDED, nearbyEnded).apply();
    }
}
