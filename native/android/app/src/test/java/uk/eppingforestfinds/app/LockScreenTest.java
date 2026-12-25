package uk.eppingforestfinds.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.location.LocationManager;
import android.os.Looper;
import android.os.SystemClock;
import java.util.concurrent.TimeUnit;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.android.controller.ServiceController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlarmManager;
import org.robolectric.shadows.ShadowLocationManager;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class LockScreenTest {
    private static final long HOUR = 3_600_000L;
    private static final String LIST = "{\"v\":2,\"coins\":true,\"withinMetres\":1000,\"trees\":[],\"places\":[],\"walks\":[]}";
    private static final String WALK = "{\"walkId\":\"w\",\"title\":\"Oak walk\",\"items\":["
            + "{\"kind\":\"stop\",\"name\":\"First\",\"lat\":51.66,\"lon\":0.05,\"stopIndex\":0},"
            + "{\"kind\":\"stop\",\"name\":\"Second\",\"lat\":51.67,\"lon\":0.05,\"stopIndex\":1}]}";

    private static final LockScreenController.Started IGNORED = new LockScreenController.Started() {
        @Override
        public void done() {}

        @Override
        public void failed() {}
    };

    private Application app;
    private LockScreenController controller;
    private ShadowLocationManager location;
    private ServiceController<LockScreenService> service;
    /** How far the controller's wall clock is ahead of the real one. */
    private long later;

    @Before
    public void setUp() {
        app = RuntimeEnvironment.getApplication();
        Shadows.shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.POST_NOTIFICATIONS);
        location = Shadows.shadowOf((LocationManager) app.getSystemService(Context.LOCATION_SERVICE));
        location.setProviderEnabled(LocationManager.GPS_PROVIDER, true);
        LockScreenController.forget();
        controller = LockScreenController.get(app);
        controller.clock = () -> System.currentTimeMillis() + later;
    }

    private static String title(Notification card) {
        return String.valueOf(card.extras.getCharSequence(Notification.EXTRA_TITLE));
    }

    private Notification card() {
        NotificationManager manager = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        return Shadows.shadowOf(manager).getNotification(LockNotifications.ID);
    }

    /** What Android does after startForegroundService. */
    private void runService() {
        service = Robolectric.buildService(LockScreenService.class).create().startCommand(0, 1);
    }

    private void startNearby() {
        controller.startNearby(LIST, controller.clock.getAsLong(), IGNORED);
        runService();
    }

    private void startWalk() {
        controller.startWalk(WALK, controller.clock.getAsLong(), 80, IGNORED);
        runService();
    }

    private boolean followingLocation() {
        return !location.getLocationUpdateListeners().isEmpty();
    }

    private void assertNothingLeft() {
        assertTrue("location still followed", !followingLocation());
        assertTrue("service still up", Shadows.shadowOf(service.get()).isStoppedBySelf());
        assertNull("card still up", card());
        assertNull("alarm still set", alarm());
    }

    private ShadowAlarmManager.ScheduledAlarm alarm() {
        return Shadows.shadowOf((AlarmManager) app.getSystemService(Context.ALARM_SERVICE)).peekNextScheduledAlarm();
    }

    private void fix(double lat) {
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(2, TimeUnit.SECONDS);
        Location next = new Location(LocationManager.GPS_PROVIDER);
        next.setLatitude(lat);
        next.setLongitude(0.05);
        next.setAccuracy(5);
        next.setTime(System.currentTimeMillis());
        next.setElapsedRealtimeNanos(SystemClock.elapsedRealtimeNanos());
        location.simulateLocation(next);
        Shadows.shadowOf(Looper.getMainLooper()).idle();
    }

    @Test
    public void thePickedPlaceLeavesTheCardThreeHoursAfterItWasPicked() {
        long pickedAt = System.currentTimeMillis() - 3 * HOUR + 60_000;
        StateStore.save(app, "{\"schema\":1,\"destination\":{\"name\":\"Loughton Camp\",\"lat\":51.66,\"lon\":0.05,"
                + "\"path\":\"/nearby#place=a\",\"at\":" + pickedAt + "}}");
        startNearby();
        assertEquals("Loughton Camp", title(Shadows.shadowOf(service.get()).getLastForegroundNotification()));

        later = 120_000;
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(11, TimeUnit.SECONDS);
        assertEquals("Looking for your location", title(card()));
    }

    @Test
    public void theHomeScreenWidgetMovesOnlyAfterTenMetresOrAMinute() {
        Shadows.shadowOf(AppWidgetManager.getInstance(app)).createWidget(ForestWidgetProvider.class, R.layout.widget_loading);
        startNearby();
        fix(51.66);
        assertEquals(51.66, StateStore.fix(app).lat, 1e-7);
        fix(51.66004); // about 4 m
        assertEquals(51.66, StateStore.fix(app).lat, 1e-7);
        fix(51.6601); // about 11 m
        assertEquals(51.6601, StateStore.fix(app).lat, 1e-7);
        long before = StateStore.fix(app).at;
        later = 61_000;
        fix(51.6601);
        assertTrue("an unmoved phone is still live", StateStore.fix(app).at - before >= 60_000);
    }

    @Test
    public void withNoHomeScreenWidgetTheLockScreenKeepsNoPosition() {
        startNearby();
        fix(51.66);
        later = 61_000;
        fix(51.6601);
        assertNull(StateStore.fix(app));
    }

    @Test
    public void aFixBuildsTheCardOnce() {
        startWalk();
        int built = controller.cardsBuilt;
        fix(51.6602);
        assertEquals(built + 1, controller.cardsBuilt);
        built = controller.cardsBuilt;
        controller.setAppVisible(false);
        fix(51.66); // checks in the first stop
        assertEquals(built + 1, controller.cardsBuilt);
        assertEquals("Next: Second", title(card()));
    }

    @Test
    public void anEventThatEndsLeavesTheCardWithNoNewList() {
        long ends = System.currentTimeMillis() + 5_000;
        controller.startNearby("{\"v\":2,\"coins\":false,\"withinMetres\":1000,\"trees\":[],\"places\":[{\"kind\":\"events\","
                + "\"name\":\"Fair\",\"lat\":51.66,\"lon\":0.05,\"icon\":\"event\",\"path\":\"/nearby#place=e\",\"ends\":" + ends
                + "}],\"walks\":[]}", controller.clock.getAsLong(), IGNORED);
        runService();
        fix(51.66);
        assertEquals("Fair \u00b7 0 m", title(card()));
        // The fix is still usable at the next tick; only the event's time has passed.
        later = 10_000;
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(11, TimeUnit.SECONDS);
        assertEquals("Nothing close by", title(card()));
    }

    @Test
    public void stoppingTheNearbyCardStopsLocationAndRemovesIt() {
        startNearby();
        assertTrue(followingLocation());
        controller.stopNearby();
        assertNothingLeft();
    }

    @Test
    public void endingTheWalkStopsLocationAndRemovesItsCard() {
        startWalk();
        assertTrue(followingLocation());
        controller.stopWalk();
        assertNothingLeft();
    }

    @Test
    public void swipingTheCardAwayStopsLocation() {
        startWalk();
        Intent swipe = Shadows.shadowOf(card().deleteIntent).getSavedIntent();
        service.withIntent(swipe).startCommand(0, 2);
        assertNothingLeft();
    }

    @Test
    public void theNearbyCardGoesAfterThreeHoursOnASleepingPhone() {
        startNearby();
        assertGoneByAlarm(3);
    }

    @Test
    public void theWalkCardGoesAfterFourHoursOnASleepingPhone() {
        startWalk();
        assertGoneByAlarm(4);
    }

    /** No ticks and no fixes: only the alarm, which wakes a sleeping phone. */
    private void assertGoneByAlarm(int hours) {
        ShadowAlarmManager.ScheduledAlarm alarm = alarm();
        assertEquals(AlarmManager.ELAPSED_REALTIME_WAKEUP, alarm.type);
        assertTrue(alarm.isAllowWhileIdle());
        assertEquals(hours * HOUR, alarm.triggerAtTime - SystemClock.elapsedRealtime(), 5_000);
        long asked = location.getLocationRequests(LocationManager.GPS_PROVIDER).get(0).getDurationMillis();
        assertEquals("location is asked for no longer", hours * HOUR, asked, 5_000);

        later = hours * HOUR + 1_000;
        service.withIntent(Shadows.shadowOf(alarm.operation).getSavedIntent()).startCommand(0, 2);
        assertNothingLeft();
    }

    @Test
    public void aWalkReplacesTheNearbyCard() {
        startNearby();
        startWalk();
        assertEquals(1, location.getLocationUpdateListeners().size());
        assertEquals("Looking for your location", title(card()));
        assertEquals("Oak walk", String.valueOf(card().extras.getCharSequence(Notification.EXTRA_SUB_TEXT)));
        assertTrue(!controller.nearbyRunning());
        assertEquals(4 * HOUR, alarm().triggerAtTime - SystemClock.elapsedRealtime(), 5_000);
        controller.stopWalk();
        assertNothingLeft();
    }

    @Test
    public void withWalkCheckInsBlockedTheFinishedWalkStillReplacesItsCard() {
        NotificationManager manager = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        manager.getNotificationChannel("checkin").setImportance(NotificationManager.IMPORTANCE_NONE);
        controller.setAppVisible(false);
        startWalk();
        for (double lat : new double[] {51.66, 51.67}) {
            for (int i = 0; i < 4; i++) fix(lat);
        }
        assertEquals("Walk complete", title(card()));
        assertEquals("lockscreen", card().getChannelId());
    }
}
