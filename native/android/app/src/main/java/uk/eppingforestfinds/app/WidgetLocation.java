package uk.eppingforestfinds.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import androidx.core.content.ContextCompat;

/**
 * The widget's positions (spec/spec-native.md "Android widget"). Foreground permission only: a position is read while
 * the app or {@link RefreshActivity} is on screen, and nothing here ever asks for permission.
 */
final class WidgetLocation {
    private WidgetLocation() {}

    static boolean allowed(Context context) {
        return granted(context, Manifest.permission.ACCESS_FINE_LOCATION)
                || granted(context, Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    static boolean granted(Context context, String permission) {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
    }

    static void save(Context context, Location location) {
        StateStore.saveFix(context, location.getLatitude(), location.getLongitude(),
                location.hasAccuracy() ? location.getAccuracy() : -1,
                Math.min(location.getTime(), System.currentTimeMillis()), false);
    }

    /**
     * Keeps the newest position the phone already has, for a widget on the home screen; with location refused, forgets
     * the one held. Call only while something of the app's is on screen.
     */
    static void saveLastKnown(Context context) {
        if (!allowed(context)) {
            StateStore.clearFix(context);
            return;
        }
        if (ForestWidgetProvider.widgets(context).length == 0) return;
        LocationManager manager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (manager == null) return;
        Location best = null;
        for (String provider : manager.getProviders(true)) {
            try {
                Location location = manager.getLastKnownLocation(provider);
                if (location != null && (best == null || location.getTime() > best.getTime())) best = location;
            } catch (SecurityException coarseOnly) {
                // With approximate location the precise providers are refused.
            }
        }
        if (best != null) save(context, best);
    }
}
