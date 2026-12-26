package uk.eppingforestfinds.app;

import android.provider.Settings;
import android.content.Intent;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import android.Manifest;
import android.app.Application;
import android.app.NotificationManager;
import android.content.Context;
import android.location.LocationManager;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class ForestWalkActivityPluginTest {
    private Application app;
    private ForestWalkActivityPlugin plugin;
    /** The calls permission was asked for, in place of the system's dialog. */
    private final List<PluginCall> prompts = new ArrayList<>();

    /** A call from the app that keeps its answer. */
    private static final class Call extends PluginCall {
        String code;
        JSObject resolved;

        Call(String method, JSObject data) {
            super(null, "ForestWalkActivity", "1", method, data);
        }

        @Override
        public void resolve(JSObject data) {
            resolved = data;
        }

        @Override
        public void resolve() {
            resolved = new JSObject();
        }

        @Override
        public void reject(String message, String code) {
            this.code = code;
        }
    }

    @Before
    public void setUp() {
        app = RuntimeEnvironment.getApplication();
        Shadows.shadowOf((LocationManager) app.getSystemService(Context.LOCATION_SERVICE))
                .setProviderEnabled(LocationManager.GPS_PROVIDER, true);
        LockScreenController.forget();
        plugin = new ForestWalkActivityPlugin() {
            @Override
            public Context getContext() {
                return app;
            }

            @Override
            protected void requestPermissionForAliases(String[] aliases, PluginCall call, String callbackName) {
                prompts.add(call);
            }
        };
    }

    private static Call pick(long since) throws Exception {
        return new Call("setDestination", new JSObject("{\"destination\":{\"name\":\"Oak\",\"lat\":51.66,\"lon\":0.05,"
                + "\"path\":\"/nearby#place=a\",\"since\":" + since + "},\"list\":{\"v\":2,\"coins\":true,"
                + "\"withinMetres\":1000,\"trees\":[],\"places\":[],\"walks\":[]}}"));
    }

    private static void idle() {
        Shadows.shadowOf(Looper.getMainLooper()).idle();
    }

    private Call send(long since) throws Exception {
        Call call = pick(since);
        plugin.setDestination(call);
        idle();
        return call;
    }

    /** What Capacitor does once the person has answered the dialog. */
    private void answer(PluginCall call) throws Exception {
        Method callback = ForestWalkActivityPlugin.class.getDeclaredMethod("permissionsAnswered", PluginCall.class);
        callback.setAccessible(true);
        callback.invoke(plugin, call);
        idle();
    }

    @Test
    public void aRefusedPickSentAgainDoesNotAskForPermissionAgain() throws Exception {
        send(1000);
        answer(prompts.get(0));
        Call again = send(1000);
        assertEquals(1, prompts.size());
        assertEquals("denied", again.code);
        send(2000);
        assertEquals(2, prompts.size());
    }

    @Test
    public void onlyApproximateLocationSaysPreciseForEveryCardAndNoLocationSaysDenied() throws Exception {
        Call none = send(1000);
        answer(none);
        assertEquals("denied", none.code);
        Shadows.shadowOf(app).grantPermissions(Manifest.permission.ACCESS_COARSE_LOCATION);
        assertEquals("precise", send(1000).code);
        Call walk = new Call("start", new JSObject("{\"snapshot\":{},\"session\":1,\"metresPerMinute\":80}"));
        plugin.start(walk);
        answer(walk);
        assertEquals("precise", walk.code);
        Call nearby = new Call("startNearby", new JSObject("{\"list\":{},\"session\":1}"));
        plugin.startNearby(nearby);
        answer(nearby);
        assertEquals("precise", nearby.code);
    }

    @Test
    public void clearingThePickWhilePermissionIsBeingAskedShowsNoCard() throws Exception {
        Call waiting = send(1000);
        plugin.clearDestination(new Call("clearDestination", new JSObject()));
        idle();
        Shadows.shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.POST_NOTIFICATIONS);
        answer(waiting);
        assertEquals(false, waiting.resolved.getBoolean("started"));
        assertNull(Shadows.shadowOf(app).getNextStartedService());
        NotificationManager manager = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        assertNull(Shadows.shadowOf(manager).getNotification(LockNotifications.ID));
    }

    @Test
    public void openSettingsShowsTheAppsPageInPhoneSettings() {
        Call call = new Call("openSettings", new JSObject());
        plugin.openSettings(call);
        Intent opened = Shadows.shadowOf(app).getNextStartedActivity();
        assertEquals(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, opened.getAction());
        assertEquals("package:" + app.getPackageName(), opened.getData().toString());
    }

    @Test
    public void theAppIsToldOfTheStopButtonUntilItTurnsTheCardOnAgain() throws Exception {
        LockScreenController controller = LockScreenController.get(app);
        controller.startNearby("{\"v\":2,\"coins\":true,\"withinMetres\":1000,\"trees\":[],\"places\":[],\"walks\":[]}",
                System.currentTimeMillis(), new LockScreenController.Started() {
                    @Override
                    public void done() {}

                    @Override
                    public void failed() {}
                });
        controller.stopPressed();
        assertEquals(true, nearbyState().opt("stopped"));
        // Refused or not, asking for the card again is newer than the press.
        plugin.startNearby(new Call("startNearby", new JSObject("{\"session\":5,\"list\":{}}")));
        idle();
        assertNull(nearbyState().opt("stopped"));
    }

    private JSObject nearbyState() {
        Call call = new Call("getNearbyState", new JSObject());
        plugin.getNearbyState(call);
        idle();
        return call.resolved;
    }
}
