package uk.eppingforestfinds.wear;

import android.app.Application;
import android.content.Context;

import uk.eppingforestfinds.wear.logic.NearbySource;

public class WearApp extends Application {
    /**
     * Where nearby finds come from. Replace EMPTY with the shared module's source (before the first {@link #controller})
     * to light up "Near you" and the "also near" rows.
     */
    static NearbySource nearbySource = NearbySource.EMPTY;

    private GuideController controller;

    /** Main thread only. */
    static GuideController controller(Context context) {
        WearApp app = (WearApp) context.getApplicationContext();
        if (app.controller == null) app.controller = new GuideController(app, nearbySource);
        return app.controller;
    }
}
