package uk.eppingforestfinds.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import android.widget.Toast;

/**
 * The widget's ↻: one fresh position, read while this see-through screen is up, so that the ordinary "while using the
 * app" permission covers it. With no permission it opens the app, which asks in its own words.
 */
public class RefreshActivity extends Activity {
    private static final long TIMEOUT_MS = 10_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable giveUp = () -> found(null);
    private CancellationSignal cancel;
    private LocationListener listener;
    private boolean done;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (!WidgetLocation.allowed(this)) {
            done = true;
            startActivity(ForestWidgetRenderer.openIntent(this, "/nearby"));
            finish();
            return;
        }
        Toast.makeText(this, "Finding you…", Toast.LENGTH_SHORT).show();
        handler.postDelayed(giveUp, TIMEOUT_MS);
        request();
    }

    private void request() {
        LocationManager manager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        String provider = provider(manager);
        if (provider == null) {
            found(null);
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                cancel = new CancellationSignal();
                manager.getCurrentLocation(provider, cancel, getMainExecutor(), this::found);
            } else {
                listener = new LocationListener() {
                    @Override
                    public void onLocationChanged(Location location) {
                        found(location);
                    }

                    @Override
                    public void onStatusChanged(String name, int status, Bundle extras) {}

                    @Override
                    public void onProviderEnabled(String name) {}

                    @Override
                    public void onProviderDisabled(String name) {}
                };
                manager.requestSingleUpdate(provider, listener, Looper.getMainLooper());
            }
        } catch (SecurityException | IllegalArgumentException refused) {
            found(null);
        }
    }

    private String provider(LocationManager manager) {
        if (manager == null) return null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && manager.getProviders(true).contains(LocationManager.FUSED_PROVIDER)) {
            return LocationManager.FUSED_PROVIDER;
        }
        if (WidgetLocation.granted(this, Manifest.permission.ACCESS_FINE_LOCATION)
                && manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            return LocationManager.GPS_PROVIDER;
        }
        return manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER) ? LocationManager.NETWORK_PROVIDER : null;
    }

    private void found(Location location) {
        if (done) return;
        if (location != null) {
            WidgetLocation.save(this, location);
        } else {
            Toast.makeText(this, "Couldn’t find you just now", Toast.LENGTH_SHORT).show();
            WidgetLocation.saveLastKnown(this);
        }
        ForestWidgetProvider.updateAll(this);
        finish();
    }

    /** A tap gives the screen straight back. */
    @Override
    public boolean onTouchEvent(MotionEvent event) {
        finish();
        return true;
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (!isFinishing()) finish();
    }

    @Override
    protected void onDestroy() {
        done = true;
        handler.removeCallbacks(giveUp);
        if (cancel != null) cancel.cancel();
        if (listener != null) ((LocationManager) getSystemService(Context.LOCATION_SERVICE)).removeUpdates(listener);
        super.onDestroy();
    }
}
