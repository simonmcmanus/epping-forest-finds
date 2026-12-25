package uk.eppingforestfinds.app;

import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    /** A failed load must never hang the launch screen. */
    private static final long MAX_SPLASH_MS = 3000;

    private volatile boolean firstPageLoaded = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Hold the launch screen until the WebView has loaded its first page, so the gap
        // before the web app's own loading bar is not a blank green screen.
        final long start = SystemClock.uptimeMillis();
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        splash.setKeepOnScreenCondition(
            () -> !firstPageLoaded && SystemClock.uptimeMillis() - start < MAX_SPLASH_MS
        );

        // Plugins that live in this app module rather than in an npm package.
        registerPlugin(ForestHeadingPlugin.class);
        registerPlugin(ForestWidgetPlugin.class);
        registerPlugin(ForestWatchPlugin.class);
        registerPlugin(ForestWalkActivityPlugin.class);

        // Reopened or restored from Recents after the process ended, Android hands over the old link again: it was acted
        // on already. A new link for a restored app arrives through onNewIntent.
        if (savedInstanceState != null || (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
            setIntent(new Intent(getIntent()).setData(null));
        }
        super.onCreate(savedInstanceState);

        // If the bridge failed to initialise there is no page to wait for: the 3 s cap releases it.
        if (getBridge() != null) {
            getBridge().addWebViewListener(
                new WebViewListener() {
                    @Override
                    public void onPageLoaded(WebView webView) {
                        firstPageLoaded = true;
                    }
                }
            );
        }
    }

    /** The widget shows where the reader was when they left the app: read now, while this is still on screen. */
    @Override
    public void onPause() {
        super.onPause();
        WidgetLocation.saveLastKnown(this);
        ForestWidgetProvider.updateAll(this);
    }
}
