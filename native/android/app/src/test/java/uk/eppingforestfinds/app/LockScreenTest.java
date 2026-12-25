package uk.eppingforestfinds.app;

import static org.junit.Assert.assertEquals;

import android.Manifest;
import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Looper;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class LockScreenTest {
    private static final long HOUR = 3_600_000L;

    private static final LockScreenController.Started IGNORED = new LockScreenController.Started() {
        @Override
        public void done() {}

        @Override
        public void failed() {}
    };

    private static String title(Notification card) {
        return String.valueOf(card.extras.getCharSequence(Notification.EXTRA_TITLE));
    }

    @Test
    public void thePickedPlaceLeavesTheCardThreeHoursAfterItWasPicked() throws InterruptedException {
        Application app = RuntimeEnvironment.getApplication();
        Shadows.shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.POST_NOTIFICATIONS);
        long pickedAt = System.currentTimeMillis() - 3 * HOUR + 2_000;
        StateStore.save(app, "{\"schema\":1,\"destination\":{\"name\":\"Loughton Camp\",\"lat\":51.66,\"lon\":0.05,"
                + "\"path\":\"/nearby#place=a\",\"at\":" + pickedAt + "}}");

        LockScreenController.get(app).startNearby("{\"v\":2,\"coins\":true,\"withinMetres\":1000,\"trees\":[],\"places\":[],\"walks\":[]}",
                System.currentTimeMillis(), IGNORED);
        LockScreenService service = Robolectric.buildService(LockScreenService.class).create().startCommand(0, 1).get();
        assertEquals("Loughton Camp", title(Shadows.shadowOf(service).getLastForegroundNotification()));

        // The expiry is wall clock time; the card's ten second tick is the looper's.
        Thread.sleep(2_500);
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(11, TimeUnit.SECONDS);
        NotificationManager manager = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        assertEquals("Looking for your location",
                title(Shadows.shadowOf(manager).getNotification(LockNotifications.ID)));
    }
}
