package uk.eppingforestfinds.wear;

import android.app.Application;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;

import uk.eppingforestfinds.core.WatchNearby;
import uk.eppingforestfinds.core.WidgetData;
import uk.eppingforestfinds.wear.logic.CoreNearbySource;
import uk.eppingforestfinds.wear.logic.NearbySource;

public class WearApp extends Application {
    private GuideController controller;

    /** Main thread only. */
    static GuideController controller(Context context) {
        WearApp app = (WearApp) context.getApplicationContext();
        if (app.controller == null) app.controller = new GuideController(app, app.nearbySource());
        return app.controller;
    }

    /** The data is read off the main thread; the screen is worked out again when it is in. */
    private NearbySource nearbySource() {
        Handler main = new Handler(Looper.getMainLooper());
        return new CoreNearbySource(new WatchNearby(assets(), Executors.newSingleThreadExecutor(),
                () -> main.post(() -> controller(this).refresh())));
    }

    /** The data build's files, under forest/ in the APK. */
    private WidgetData.Source assets() {
        return path -> {
            try (InputStream in = getAssets().open("forest/" + path)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[16 * 1024];
                for (int read = in.read(buffer); read >= 0; read = in.read(buffer)) out.write(buffer, 0, read);
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            } catch (FileNotFoundException missing) {
                return null;
            }
        };
    }
}
