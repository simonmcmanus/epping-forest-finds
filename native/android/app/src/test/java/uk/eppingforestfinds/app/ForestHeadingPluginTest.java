package uk.eppingforestfinds.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorManager;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.SensorEventBuilder;
import org.robolectric.shadows.ShadowSensor;
import org.robolectric.shadows.ShadowSensorManager;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class ForestHeadingPluginTest {
    /** The plugin with the app's context, keeping what it would send over the bridge. */
    private static final class Heading extends ForestHeadingPlugin {
        private final Context context;
        final List<JSObject> readings = new ArrayList<>();

        Heading(Context context) {
            this.context = context;
        }

        @Override
        public Context getContext() {
            return context;
        }

        @Override
        protected void notifyListeners(String event, JSObject data) {
            readings.add(data);
        }

        void pause() {
            handleOnPause();
        }

        void resume() {
            handleOnResume();
        }
    }

    private ShadowSensorManager sensors;
    private Sensor rotation;
    private Heading plugin;

    @Before
    public void setUp() {
        Context app = RuntimeEnvironment.getApplication();
        sensors = Shadows.shadowOf((SensorManager) app.getSystemService(Context.SENSOR_SERVICE));
        rotation = ShadowSensor.newInstance(Sensor.TYPE_ROTATION_VECTOR);
        sensors.addSensor(rotation);
        plugin = new Heading(app);
        plugin.load();
    }

    private static PluginCall call(String method) {
        return new PluginCall(null, "ForestHeading", "1", method, new JSObject()) {
            @Override
            public void resolve(JSObject data) {}

            @Override
            public void resolve() {}
        };
    }

    /** The phone reports the same attitude, a moment after its last reading. */
    private void holdStill() {
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100));
        sensors.sendSensorEventToListeners(SensorEventBuilder.newBuilder()
                .setSensor(rotation)
                .setValues(new float[] {0f, 0f, 0f, 1f, 0.1f})
                .build());
    }

    @Test
    public void theCompassKeepsReadingAfterTheAppIsPausedAndResumed() {
        plugin.start(call("start"));
        holdStill();
        plugin.pause();
        plugin.resume();
        holdStill();

        assertTrue(sensors.hasListener(plugin));
        assertEquals("a still phone reports again after resuming", 2, plugin.readings.size());
    }

    @Test
    public void theSensorIsNotHeldWhileTheAppIsPaused() {
        plugin.start(call("start"));
        plugin.pause();

        assertFalse(sensors.hasListener(plugin));
    }

    @Test
    public void resumingDoesNotRestartACompassTheAppStopped() {
        plugin.start(call("start"));
        plugin.stop(call("stop"));
        plugin.pause();
        plugin.resume();

        assertFalse(sensors.hasListener(plugin));
    }

    @Test
    public void aStopWhileInTheBackgroundIsHonouredOnResume() {
        plugin.start(call("start"));
        plugin.pause();
        plugin.stop(call("stop"));
        plugin.resume();

        assertFalse(sensors.hasListener(plugin));
    }

    @Test
    public void resumingDoesNotStartACompassNobodyAskedFor() {
        plugin.pause();
        plugin.resume();

        assertFalse(sensors.hasListener(plugin));
    }

    @Test
    public void startingAgainSendsAStillPhonesHeadingOnceMore() {
        plugin.start(call("start"));
        holdStill();
        holdStill();
        assertEquals("an unmoved phone is not repeated", 1, plugin.readings.size());

        plugin.start(call("start"));
        holdStill();
        assertEquals(2, plugin.readings.size());
    }

    /** The phone reports the same attitude while its sensor says it cannot be trusted. */
    private void holdStillUnreliable() {
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100));
        sendUnreliable();
    }

    private void sendUnreliable() {
        sensors.sendSensorEventToListeners(SensorEventBuilder.newBuilder()
                .setSensor(rotation)
                .setValues(new float[] {0f, 0f, 0f, 1f, -1f})
                .build());
    }

    private double accuracyOfReading(int index) {
        return plugin.readings.get(index).optDouble("accuracy");
    }

    @Test
    public void aStillPhoneSendsItsHeadingOnceTheSensorImproves() {
        plugin.start(call("start"));
        holdStillUnreliable();
        holdStill();

        assertEquals(2, plugin.readings.size());
        assertTrue(accuracyOfReading(1) > 0);
    }

    @Test
    public void aStillUnreliablePhoneKeepsReportingThatItIsUnreliable() {
        plugin.start(call("start"));
        holdStill();
        holdStillUnreliable();
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500));
        sendUnreliable();

        assertEquals(3, plugin.readings.size());
        assertTrue(accuracyOfReading(2) < 0);
    }

    @Test
    public void unreliableReadingsAreSentAtMostTwiceASecond() {
        plugin.start(call("start"));
        for (int i = 0; i < 10; i++) holdStillUnreliable();

        assertEquals(2, plugin.readings.size());
    }
}
