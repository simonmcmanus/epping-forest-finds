package uk.eppingforestfinds.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.PendingIntent;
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
import androidx.core.location.LocationManagerCompat;
import androidx.core.location.LocationRequestCompat;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.TimeZone;
import java.util.function.LongSupplier;
import uk.eppingforestfinds.core.Fix;
import uk.eppingforestfinds.core.GuideMode;
import uk.eppingforestfinds.core.GuideState;
import uk.eppingforestfinds.core.LockCard;
import uk.eppingforestfinds.core.LockCards;
import uk.eppingforestfinds.core.NearbyList;
import uk.eppingforestfinds.core.Picked;
import uk.eppingforestfinds.core.Towns;
import uk.eppingforestfinds.core.Trend;
import uk.eppingforestfinds.core.WalkSession;

/**
 * Follows a picked place, a walk or what is near on the lock screen (spec/spec-native.md "Lock screen on Android"): the Android half of
 * ForestWalkController.swift and ForestNearbyController.swift, with one notification between them. Location runs only while a
 * card is up. No position is sent; with a home screen widget placed, the last one is kept on the phone for it, and
 * otherwise none is. Use on the main thread.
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
    /** Set by the card's Stop button, for the app to take, until it turns the card on again. */
    private static final String KEY_NEARBY_STOPPED = "nearbyStopped";
    private static final String KEY_LEFT_DESTINATION = "leftDestination";
    /** Set once the app hands picked places over itself: the one in its state is then only the widget's. */
    private static final String KEY_APP_PICKS = "appPicks";
    private static final long TICK_MS = 10_000;
    private static final long FIX_INTERVAL_MS = 1_000;
    /** The widget redraws after this much movement, or this long, which keeps it saying "live". */
    private static final double WIDGET_MOVE_METRES = 10;
    private static final long WIDGET_REFRESH_MS = 60_000;
    /** js/normalize.js walkingDistanceToMetres(1), for a destination with no walk to say the pace. */
    private static final double METRES_PER_MINUTE = 5000.0 / 60;

    private static LockScreenController instance;

    static LockScreenController get(Context context) {
        if (instance == null) instance = new LockScreenController(context.getApplicationContext());
        return instance;
    }

    /** A test's app is new each time, and this must be too. */
    static void forget() {
        instance = null;
    }

    /** The wall clock; tests move it. */
    LongSupplier clock = System::currentTimeMillis;
    /** How many cards have been built, so a test can see one is built once per change. */
    int cardsBuilt;

    private final Context app;
    private final SharedPreferences prefs;
    private final LockNotifications notifications;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Trend trend = new Trend();

    private WalkSession walk;
    private long nearbySession;
    private boolean nearbyEnded;
    /** The last list the app sent. Kept after the nearby card goes, for a walk's "Also near", for up to 3 hours. */
    private NearbyList list;
    /** The nearby card's session, or when the list was handed over for a walk or a picked place. */
    private long listSince;
    /** The place the app handed over, or null. Not kept: closing the app ends it. */
    private Picked picked;
    /** Which pick has been arrived at, or null: arriving at one says nothing about the next. */
    private String arrivedAt;
    /** The checked-in tree the walk card says the reader is at, or null. */
    private String atTree;
    private boolean walkRunning;
    private boolean nearbyRunning;
    private Fix fix;
    private Towns towns;
    /** The fix the widget was last given while this has been listening. */
    private Fix widgetFix;
    /** When the card being followed runs out, as the location request and the alarm were last told. */
    private long armedUntil;
    private long armedAlarm;

    private LockScreenService service;
    private boolean starting;
    private final List<Started> waiting = new ArrayList<>();
    private String shown;
    /** A finished walk's card is up with nothing behind it. */
    private boolean lingering;
    private boolean listening;
    private boolean appVisible = true;
    private Runnable onCheckIn;
    private Runnable onNearbyStopped;

    // Held here: SharedPreferences keeps only a weak reference to its listeners.
    // Only the app's state: the fixes saved here go to the same file, and are drawn by whoever saves them.
    private final SharedPreferences.OnSharedPreferenceChangeListener stateChanged = (preferences, key) -> {
        if (StateStore.KEY_STATE.equals(key)) refresh(false);
    };
    private final LocationListenerCompat locationListener = new LocationListenerCompat() {
        @Override
        public void onLocationChanged(Location location) {
            onLocation(location);
        }

        // The phone's location turned off or on again, said at once rather than at the next tick.
        @Override
        public void onProviderDisabled(String provider) {
            refresh(false);
        }

        @Override
        public void onProviderEnabled(String provider) {
            refresh(false);
        }
    };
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
        long now = clock.getAsLong();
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

    void setOnNearbyStopped(Runnable listener) {
        onNearbyStopped = listener;
    }

    void setAppVisible(boolean visible) {
        appVisible = visible;
    }

    // What the app asks

    void startWalk(String snapshot, long session, double metresPerMinute, Started result) {
        long now = clock.getAsLong();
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
        long now = clock.getAsLong();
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
        boolean was = walk != null && !walk.ended();
        walkRunning = false;
        walk = null;
        lingering = false;
        saveWalk();
        if (was) dropList();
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
        if (session != listSince) list = null;
        list = next.after(list);
        listSince = session;
        nearbySession = session;
        nearbyEnded = false;
        forgetNearbyStop();
        // One card at a time.
        if (walk != null && !walk.ended()) {
            walk.end();
            saveWalk();
        }
        walkRunning = false;
        lingering = false;
        if (clock.getAsLong() - session >= NearbyList.MAX_MS) {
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
        listSince = session;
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

    /** The list without a card, for a followed walk's "Also near". */
    void shareNearby(String json) {
        try {
            list = NearbyList.parse(json).after(list);
        } catch (IllegalArgumentException unreadable) {
            return;
        }
        listSince = clock.getAsLong();
        refresh(false);
    }

    /** A place picked in the app: it takes the card over, or gets one of its own. */
    void setDestination(String destination, String json, Started result) {
        Picked next;
        NearbyList handed;
        try {
            next = Picked.parse(destination);
            handed = NearbyList.parse(json);
        } catch (IllegalArgumentException unreadable) {
            result.failed();
            return;
        }
        prefs.edit().putBoolean(KEY_APP_PICKS, true).apply();
        // Left with Stop, Done or a swipe: the app may still have it selected.
        if (identity(next.to).equals(prefs.getString(KEY_LEFT_DESTINATION, null))) {
            result.done();
            return;
        }
        picked = next;
        list = handed.after(list);
        listSince = clock.getAsLong();
        expire();
        if (!active()) {
            refresh(false);
            result.done();
            return;
        }
        ensureService(new Started() {
            @Override
            public void done() {
                result.done();
            }

            @Override
            public void failed() {
                clearDestination();
                result.failed();
            }
        });
    }

    void clearDestination() {
        prefs.edit().putBoolean(KEY_APP_PICKS, true).apply();
        boolean was = picked != null;
        picked = null;
        arrivedAt = null;
        if (was) dropList();
        refresh(false);
    }

    /** A walk or picked place has ended: with nothing left to show it under, its list goes. */
    private void dropList() {
        if (!active()) list = null;
    }

    WalkSession walk() {
        return walk;
    }

    boolean walkActive() {
        return walk != null && !walk.ended() && !walk.expired(clock.getAsLong());
    }

    boolean walkRunning() {
        return walkRunning;
    }

    /** 0 when the nearby card was never started or has been stopped. */
    long nearbySession() {
        return nearbySession;
    }

    boolean nearbyActive() {
        return nearbySession != 0 && !nearbyEnded && clock.getAsLong() - nearbySession < NearbyList.MAX_MS;
    }

    boolean nearbyRunning() {
        return nearbyRunning;
    }

    // What the card's buttons do

    void checkInFromCard() {
        if (!following()) return;
        if (!walk.checkInNext(fix, clock.getAsLong())) {
            // Out of date or out of range by now: redraw without the button.
            refresh(false);
            return;
        }
        saveWalk();
        if (onCheckIn != null) onCheckIn.run();
        if (walk.completedAt() != null) finishWalk(false);
        else refresh(false);
    }

    /**
     * The nearby card's Stop button: the card goes, and the app is to switch it off, as the iPhone's Stop does. Kept, as the
     * press may be all that is running of the app.
     */
    void stopPressed() {
        if (nearbySession != 0 && !nearbyEnded) {
            prefs.edit().putBoolean(KEY_NEARBY_STOPPED, true).apply();
            nearbyRunning = false;
            nearbyEnded = true;
            saveNearby();
            if (onNearbyStopped != null) onNearbyStopped.run();
        }
        dismissed();
    }

    boolean nearbyStopped() {
        return prefs.getBoolean(KEY_NEARBY_STOPPED, false);
    }

    void forgetNearbyStop() {
        prefs.edit().remove(KEY_NEARBY_STOPPED).apply();
    }

    /** The card swiped away, or (by way of {@link #stopPressed}) stopped: location stops with it. */
    void dismissed() {
        leavePick();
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
        dropList();
        refresh(false);
    }

    /** "Stop" or "Done" on the way to a picked place: that place is left, and the card goes back to what it was. */
    void leaveDestination() {
        leavePick();
        dropList();
        refresh(false);
    }

    private void leavePick() {
        GuideState.Destination to = picked != null ? picked.to : statePick(GuideState.parse(StateStore.load(app)));
        if (to == null) return;
        prefs.edit().putString(KEY_LEFT_DESTINATION, identity(to)).apply();
        picked = null;
        arrivedAt = null;
    }

    /** The place in the app's state, for an app that does not hand picks over, or null. */
    private GuideState.Destination statePick(GuideState state) {
        if (prefs.getBoolean(KEY_APP_PICKS, false) || GuideMode.of(state, clock.getAsLong()) != GuideMode.DESTINATION
                || identity(state.destination).equals(prefs.getString(KEY_LEFT_DESTINATION, null))) return null;
        return state.destination;
    }

    /** The app was closed: location goes with it. Reopening it in time resumes. */
    void suspend() {
        walkRunning = false;
        nearbyRunning = false;
        picked = null;
        arrivedAt = null;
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

    // The permission is checked first.
    @SuppressLint("MissingPermission")
    private void requestFixes(long forMillis) {
        LocationManager manager = ContextCompat.getSystemService(app, LocationManager.class);
        if (manager == null || ContextCompat.checkSelfPermission(app, Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) return;
        // The platform's own providers, so no Google Play services.
        String provider = manager.getAllProviders().contains(LocationManager.GPS_PROVIDER)
                ? LocationManager.GPS_PROVIDER : LocationManager.PASSIVE_PROVIDER;
        // The system ends the request itself when the time is up, however soundly the phone sleeps.
        LocationRequestCompat request = new LocationRequestCompat.Builder(FIX_INTERVAL_MS)
                .setQuality(LocationRequestCompat.QUALITY_HIGH_ACCURACY)
                .setDurationMillis(forMillis)
                .build();
        LocationManagerCompat.requestLocationUpdates(manager, provider, request, locationListener, Looper.getMainLooper());
    }

    /**
     * Gives location no longer than the card has left, and wakes a sleeping phone to take the card down: the ten second
     * tick does not run in deep sleep. An inexact alarm, so no permission for exact ones.
     */
    private void arm(long until, long next) {
        armedUntil = until;
        armedAlarm = next;
        long now = clock.getAsLong();
        requestFixes(Math.max(1, until - now));
        long left = Math.max(1, next - now);
        AlarmManager alarms = ContextCompat.getSystemService(app, AlarmManager.class);
        if (alarms != null) {
            alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + left, expiryAlarm());
        }
    }

    private PendingIntent expiryAlarm() {
        return PendingIntent.getService(app, 0,
                new Intent(app, LockScreenService.class).setAction(LockScreenService.ACTION_EXPIRE),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** The alarm went off. Should it be early by the wall clock, it is set again. */
    void expiryDue() {
        armedUntil = 0;
        expire();
        refresh(false);
    }

    private void onLocation(Location location) {
        long now = clock.getAsLong();
        long age = (SystemClock.elapsedRealtimeNanos() - location.getElapsedRealtimeNanos()) / 1_000_000;
        Fix next = new Fix(location.getLatitude(), location.getLongitude(), location.hasAccuracy() ? location.getAccuracy() : -1,
                now - age, location.hasSpeed() ? location.getSpeed() : -1);
        expire();
        if (!active() || !next.usable(now)) return;
        fix = next;
        // The home screen widget moves with the card (spec/spec-native.md "Android widget"), but not on every fix: drawing
        // it reads all its data.
        if (widgetFix == null || next.metresTo(widgetFix.lat, widgetFix.lon) >= WIDGET_MOVE_METRES
                || next.at - widgetFix.at >= WIDGET_REFRESH_MS) {
            widgetFix = next;
            // With no widget there is nothing to keep it for.
            if (ForestWidgetProvider.widgets(app).length > 0) {
                StateStore.saveFix(app, next.lat, next.lon, next.accuracy, next.at, true);
                ForestWidgetProvider.updateAll(app);
            }
        }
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

    /** Whether anything wants a card, and location with it. */
    boolean active() {
        return following() || (nearbyRunning && !nearbyEnded) || picked != null;
    }

    private void expire() {
        long now = clock.getAsLong();
        if (following() && walk.expired(now)) finishWalk(false);
        if (nearbyRunning && now - nearbySession >= NearbyList.MAX_MS) finishNearby();
        if (picked != null && now - picked.to.at >= Picked.MAX_MS) {
            picked = null;
            arrivedAt = null;
            dropList();
            refresh(false);
        }
    }

    // Only when it was picked, as on iPhone: a picked cow moves, and the state and the hand-over can word one place differently.
    private static String identity(GuideState.Destination to) {
        return String.valueOf(to.at);
    }

    private LockCard card() {
        LocationManager manager = ContextCompat.getSystemService(app, LocationManager.class);
        boolean off = manager != null && !LocationManagerCompat.isLocationEnabled(manager);
        // What was measured before location went is not where the reader is now.
        if (off) fix = null;
        LockCard card = shownCard();
        return off ? LockCards.locationOff(card) : card;
    }

    private LockCard shownCard() {
        cardsBuilt++;
        long now = clock.getAsLong();
        NearbyList recent = list != null && now - listSince < NearbyList.MAX_MS ? list : null;
        GuideState state = GuideState.parse(StateStore.load(app));
        GuideState.Destination to = picked != null ? picked.to : statePick(state);
        if (to != null) return destinationCard(to, state, recent, now);
        // A walk followed here is under way from the start, before the app's state says a stop was reached.
        if (following()) return walkCard(recent, now);
        String town = fix == null ? null : towns().nameAt(fix.lat, fix.lon);
        return LockCards.nearby(list, nearbySession, fix, town, TimeZone.getDefault(), now);
    }

    private LockCard walkCard(NearbyList recent, long now) {
        String tree = walk.session() + " " + walk.last();
        LockCard card = LockCards.walk(walk, fix, recent, tree.equals(atTree), now);
        atTree = card.arrived ? tree : null;
        return card;
    }

    private LockCard destinationCard(GuideState.Destination to, GuideState state, NearbyList recent, long now) {
        LockCard card = LockCards.destination(to, picked == null ? null : picked.tree, identity(to).equals(arrivedAt), fix, recent,
                state == null ? Collections.emptyList() : state.verifiedTrees,
                following() ? walk.metresPerMinute() : METRES_PER_MINUTE, trend, now);
        // With no fix, what was last known stands.
        if (fix != null && fix.usable(now)) arrivedAt = card.arrived ? identity(to) : null;
        // The walk goes on underneath: for a minute after a check-in the card says which stop, as its alert.
        if (walk != null && walk.justCheckedIn(now) && (following() || walk.completedAt() != null)) {
            int last = walk.last();
            WalkSession.Item reached = walk.items().get(last);
            if (!card.arrived && card.lines.size() > 1) card.lines.remove(card.lines.size() - 1);
            card.lines.add("Checked in at " + reached.name + " \u00b7 "
                    + (walk.completedAt() != null ? "All stops reached" : "Stop " + (last + 1) + " of " + walk.items().size()));
            if (reached.story != null) card.lines.add(reached.story);
        }
        return card;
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
        // Location lasts as long as the longest of them; the alarm is for whichever runs out first.
        long until = 0;
        long next = Long.MAX_VALUE;
        for (long end : new long[] {
                following() ? walk.session() + WalkSession.MAX_MS : 0,
                nearbyRunning && !nearbyEnded ? nearbySession + NearbyList.MAX_MS : 0,
                picked != null ? picked.to.at + Picked.MAX_MS : 0}) {
            if (end == 0) continue;
            until = Math.max(until, end);
            next = Math.min(next, end);
        }
        if (until != armedUntil || next != armedAlarm) arm(until, next);
        LockCard card = card();
        String signature = card.signature();
        if (!alert && signature.equals(shown)) return;
        shown = signature;
        notifications.post(card, alert);
    }

    /** The walk finished (its card stays 15 minutes) or ran past four hours (it goes now). Check-ins stay for the app. */
    private void finishWalk(boolean alert) {
        boolean finished = walk.completedAt() != null;
        LockCard card = finished ? LockCards.walk(walk, null, null, clock.getAsLong()) : null;
        walk.end();
        walkRunning = false;
        saveWalk();
        dropList();
        // A picked place stays on screen, on this service, and the finish still alerts.
        if (finished && service != null && !active()) {
            // Left on screen without the service, so nothing runs behind it.
            ServiceCompat.stopForeground(service, ServiceCompat.STOP_FOREGROUND_DETACH);
            service.stopSelf();
            service = null;
            lingering = true;
            notifications.post(card, alert);
        }
        refresh(alert);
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
        try {
            if (manager != null) LocationManagerCompat.removeUpdates(manager, locationListener);
        } catch (SecurityException revoked) {
            // Location has been taken away, so nothing is being delivered anyway.
        }
        AlarmManager alarms = ContextCompat.getSystemService(app, AlarmManager.class);
        if (alarms != null) alarms.cancel(expiryAlarm());
        armedUntil = 0;
        widgetFix = null;
        StateStore.preferences(app).unregisterOnSharedPreferenceChangeListener(stateChanged);
        handler.removeCallbacks(tick);
        fix = null;
        atTree = null;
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
