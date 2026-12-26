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

    private static final String TREE_LIST = "{\"v\":2,\"coins\":true,\"withinMetres\":1000,\"trees\":[],\"places\":["
            + "{\"kind\":\"cows\",\"name\":\"Cow\",\"lat\":51.6606,\"lon\":0.05,\"icon\":\"cow\",\"path\":\"/nearby#cow=1\"}],\"walks\":[]}";

    private static String picked(long since) {
        return "{\"name\":\"Loughton Camp\",\"lat\":51.66,\"lon\":0.05,\"path\":\"/nearby#place=a\",\"since\":" + since + "}";
    }

    private void pick(long since) {
        controller.setDestination(picked(since), LIST, IGNORED);
        runService();
    }

    private java.util.List<String> buttons() {
        java.util.List<String> out = new java.util.ArrayList<>();
        for (Notification.Action action : card().actions) out.add(String.valueOf(action.title));
        return out;
    }

    private String text() {
        return String.valueOf(card().extras.getCharSequence(Notification.EXTRA_TEXT));
    }

    private void press(String label, int startId) {
        for (Notification.Action action : card().actions) {
            if (label.contentEquals(action.title)) {
                service.withIntent(Shadows.shadowOf(action.actionIntent).getSavedIntent()).startCommand(0, startId);
                return;
            }
        }
        throw new AssertionError("No button " + label);
    }

    @Test
    public void pickingAPlaceStartsACardWithNoWalkOrNearbyCardOn() {
        pick(controller.clock.getAsLong());
        assertEquals("Loughton Camp", title(card()));
        assertTrue(followingLocation());
        fix(51.6638);
        assertEquals("Loughton Camp", title(card()));
        assertEquals(java.util.Arrays.asList("Open map", "Stop"), buttons());
    }

    @Test
    public void clearingThePickedPlaceTakesItsCardAndLocationAway() {
        pick(controller.clock.getAsLong());
        controller.clearDestination();
        assertNothingLeft();
    }

    @Test
    public void aClearedPlaceDropsBackToTheNearbyCardAndIgnoresTheStateDestination() {
        StateStore.save(app, "{\"schema\":1,\"destination\":{\"name\":\"Old pick\",\"lat\":51.66,\"lon\":0.05,"
                + "\"path\":\"/nearby#place=b\",\"at\":" + controller.clock.getAsLong() + "}}");
        startNearby();
        pick(controller.clock.getAsLong());
        assertEquals("Loughton Camp", title(card()));
        controller.clearDestination();
        assertEquals("Looking for your location", title(card()));
        assertTrue(followingLocation());
    }

    @Test
    public void stopLeavesThePickAndTheSamePickDoesNotComeBack() {
        long since = controller.clock.getAsLong();
        pick(since);
        press("Stop", 2);
        assertNothingLeft();
        controller.setDestination(picked(since), LIST, IGNORED);
        assertTrue(!followingLocation());
        assertNull(card());
        pick(since + 1);
        assertEquals("Loughton Camp", title(card()));
    }

    @Test
    public void aSwipedAwayPickStaysGone() {
        long since = controller.clock.getAsLong();
        pick(since);
        service.withIntent(Shadows.shadowOf(card().deleteIntent).getSavedIntent()).startCommand(0, 2);
        assertNothingLeft();
        controller.setDestination(picked(since), LIST, IGNORED);
        assertTrue(!followingLocation());
    }

    @Test
    public void aPickEndsThreeHoursAfterItWasMadeOnASleepingPhone() {
        pick(controller.clock.getAsLong());
        assertGoneByAlarm(3);
    }

    @Test
    public void thePickCoversAWalkAndTheWalkReturnsWhenItIsCleared() {
        startWalk();
        pick(controller.clock.getAsLong());
        assertEquals("Loughton Camp", title(card()));
        controller.clearDestination();
        assertEquals("Oak walk", String.valueOf(card().extras.getCharSequence(Notification.EXTRA_SUB_TEXT)));
    }

    @Test
    public void aCheckInUnderAPickSaysTheStopReached() {
        controller.setAppVisible(false);
        startWalk();
        controller.setDestination("{\"name\":\"Far pond\",\"lat\":51.7,\"lon\":0.05,\"since\":" + controller.clock.getAsLong() + "}",
                LIST, IGNORED);
        fix(51.66);
        assertEquals("Far pond", title(card()));
        assertEquals("checkin", card().getChannelId());
        assertTrue(text(), text().contains("Checked in at First \u00b7 Stop 1 of 2"));
    }

    @Test
    public void finishingTheWalkLeavesThePickOnScreen() {
        startWalk();
        controller.setDestination("{\"name\":\"Far pond\",\"lat\":51.7,\"lon\":0.05,\"since\":" + controller.clock.getAsLong() + "}",
                LIST, IGNORED);
        for (double lat : new double[] {51.66, 51.67}) {
            for (int i = 0; i < 4; i++) fix(lat);
        }
        assertEquals("Far pond", title(card()));
        assertTrue(followingLocation());
        controller.clearDestination();
        assertNothingLeft();
    }

    @Test
    public void aListHandedOverForAWalkFillsAlsoNear() {
        startWalk();
        controller.shareNearby(TREE_LIST);
        fix(51.6607);
        assertTrue(text(), text().contains("Also near: Cow"));
    }

    @Test
    public void aPickedTreeFilteredOffCanStillBeVerifiedAndStaysArrivedOverAStep() {
        controller.setDestination("{\"name\":\"Oak\",\"lat\":51.66,\"lon\":0.05,\"path\":\"/nearby#tree=r1\",\"since\":"
                + controller.clock.getAsLong() + ",\"tree\":{\"key\":\"r1\",\"target\":\"tree:r1\",\"name\":\"Oak\",\"tag\":\"4021\","
                + "\"lat\":51.66,\"lon\":0.05,\"coins\":2}}", LIST, IGNORED);
        runService();
        fix(51.66);
        assertEquals("You're at Oak", title(card()));
        assertEquals("Look for tag 4021 \u00b7 +2 coins", text());
        assertEquals(java.util.Arrays.asList("Verify tree", "Done"), buttons());
        fix(51.66012); // about 13 m
        assertEquals("You're at Oak", title(card()));
        fix(51.6602); // about 22 m
        assertEquals("Oak", title(card()));
    }

    private static String pickedCow(double lat, long since) {
        return "{\"name\":\"Cow\",\"lat\":" + lat + ",\"lon\":0.05,\"path\":\"/nearby#cow=1\",\"since\":" + since + "}";
    }

    @Test
    public void aStoppedCowStaysGoneAfterItMoves() {
        long since = controller.clock.getAsLong();
        controller.setDestination(pickedCow(51.66, since), LIST, IGNORED);
        runService();
        press("Stop", 2);
        controller.setDestination(pickedCow(51.661, since), LIST, IGNORED);
        assertTrue(!controller.active());
        assertNull(card());
    }

    @Test
    public void aCowThatStepsAwayIsStillArrivedAt() {
        long since = controller.clock.getAsLong();
        controller.setDestination(pickedCow(51.66, since), LIST, IGNORED);
        runService();
        fix(51.66);
        controller.setDestination(pickedCow(51.66012, since), LIST, IGNORED); // about 13 m
        assertEquals("You're at Cow", title(card()));
    }

    @Test
    public void aHandedOverListLeavesAlsoNearAfterThreeHours() {
        startWalk();
        long handed = controller.clock.getAsLong();
        controller.shareNearby(TREE_LIST);
        controller.clock = () -> handed + 3 * 3_600_000L + 60_000;
        fix(51.6607);
        assertTrue(text(), !text().contains("Also near"));
    }

    @Test
    public void aListHandedOverForAWalkEndsWithIt() {
        startWalk();
        controller.shareNearby(TREE_LIST);
        controller.stopWalk();
        startWalk();
        fix(51.6607);
        assertTrue(text(), !text().contains("Also near"));
    }

    @Test
    public void aListHandedOverForAPickEndsWithIt() {
        controller.setDestination(picked(controller.clock.getAsLong()), TREE_LIST, IGNORED);
        runService();
        controller.clearDestination();
        startWalk();
        fix(51.6607);
        assertTrue(text(), !text().contains("Also near"));
    }

    private void saveStatePick(String name, double lat, long at) {
        StateStore.save(app, "{\"schema\":1,\"destination\":{\"name\":\"" + name + "\",\"lat\":" + lat
                + ",\"lon\":0.05,\"path\":\"/nearby#place=" + name + "\",\"at\":" + at + "}}");
        Shadows.shadowOf(Looper.getMainLooper()).idle();
    }

    @Test
    public void aNewPickInTheAppsStateIsNotArrivedAtBecauseTheLastOneWas() {
        long at = controller.clock.getAsLong();
        saveStatePick("First", 51.66, at);
        startNearby();
        fix(51.66);
        assertEquals("You're at First", title(card()));
        saveStatePick("Second", 51.66012, at + 1); // about 13 m: near enough to stay arrived, not to arrive
        assertEquals("Second", title(card()));
    }

    @Test
    public void closingTheAppDropsThePick() {
        pick(controller.clock.getAsLong());
        controller.suspend();
        assertNothingLeft();
    }

    @Test
    public void theStopButtonIsRememberedForAnAppThatWasNotThereToHearIt() {
        int[] told = {0};
        controller.setOnNearbyStopped(() -> told[0]++);
        startNearby();
        press("Stop", 2);
        assertNothingLeft();
        assertEquals(1, told[0]);
        LockScreenController.forget();
        assertTrue(LockScreenController.get(app).nearbyStopped());
    }

    @Test
    public void theStopButtonWorksWhenItsPressIsWhatStartsTheAppsProcess() {
        startNearby();
        Intent stop = null;
        for (Notification.Action action : card().actions) {
            if ("Stop".contentEquals(action.title)) stop = Shadows.shadowOf(action.actionIntent).getSavedIntent();
        }
        LockScreenController.forget();
        Robolectric.buildService(LockScreenService.class, stop).create().startCommand(0, 1);
        LockScreenController fresh = LockScreenController.get(app);
        assertTrue(fresh.nearbyStopped());
        assertTrue(!fresh.nearbyActive());
    }

    @Test
    public void swipingTheNearbyCardAwayIsNotTheStopButton() {
        startNearby();
        service.withIntent(Shadows.shadowOf(card().deleteIntent).getSavedIntent()).startCommand(0, 2);
        assertNothingLeft();
        assertTrue(!controller.nearbyStopped());
    }

    @Test
    public void turningTheNearbyCardOnAgainForgetsTheStopButton() {
        startNearby();
        press("Stop", 2);
        startNearby();
        assertTrue(!controller.nearbyStopped());
    }

    private void phoneLocation(boolean on) {
        // As the phone's own switch does: location as a whole, and the provider listeners hear of it.
        location.setLocationEnabled(on);
        location.setProviderEnabled(LocationManager.GPS_PROVIDER, on);
        Shadows.shadowOf(Looper.getMainLooper()).idle();
    }

    @Test
    public void turningPhoneLocationOffUnderTheNearbyCardSaysSo() {
        startNearby();
        fix(51.66);
        phoneLocation(false);
        assertEquals("Location is off", title(card()));
        assertEquals("Turn it on in your phone's Settings.", text());
        assertEquals(java.util.Arrays.asList("Open map", "Stop"), buttons());
        phoneLocation(true);
        assertEquals("Looking for your location", title(card()));
    }

    @Test
    public void turningPhoneLocationOffUnderAWalkCardSaysSo() {
        startWalk();
        fix(51.6602);
        phoneLocation(false);
        assertEquals("Location is off", title(card()));
        assertEquals("Turn it on in your phone's Settings.", text());
        assertEquals(java.util.Collections.singletonList("End walk"), buttons());
    }

    @Test
    public void turningPhoneLocationOffOnTheWayToAPickedPlaceSaysSo() {
        pick(controller.clock.getAsLong());
        fix(51.6638);
        phoneLocation(false);
        assertEquals("Loughton Camp", title(card()));
        assertEquals("Location is off\nTurn it on in your phone's Settings.", text());
    }

    @Test
    public void theCardStaysAtACheckedInTreeBetweenFixesUntilWellAway() {
        controller.startWalk("{\"walkId\":\"w\",\"title\":\"Oak walk\",\"items\":["
                + "{\"kind\":\"checkpoint\",\"name\":\"Oak\",\"lat\":51.66,\"lon\":0.05,\"order\":0,\"coin\":true},"
                + "{\"kind\":\"stop\",\"name\":\"Second\",\"lat\":51.67,\"lon\":0.05,\"stopIndex\":0}]}",
                controller.clock.getAsLong(), 80, IGNORED);
        runService();
        fix(51.66);
        assertEquals("You're at a veteran tree", title(card()));
        fix(51.66018); // about 20 m: too far to arrive, near enough to stay
        assertEquals("You're at a veteran tree", title(card()));
        fix(51.66027); // about 30 m
        assertEquals("Next: Second", title(card()));
        fix(51.66018);
        assertEquals("Next: Second", title(card()));
    }
}
