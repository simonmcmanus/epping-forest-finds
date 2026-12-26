package uk.eppingforestfinds.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerWebSettings;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;
import org.robolectric.shadows.ShadowWebView;

@RunWith(RobolectricTestRunner.class)
@Config(shadows = MainActivityTest.NoServiceWorkers.class)
public class MainActivityTest {
    /** Robolectric has no WebView provider, and the bridge asks for the service worker controller as it starts. */
    @Implements(ServiceWorkerController.class)
    public static class NoServiceWorkers {
        @Implementation
        protected static ServiceWorkerController getInstance() {
            return new ServiceWorkerController() {
                @Override
                public ServiceWorkerWebSettings getServiceWorkerWebSettings() {
                    return null;
                }

                @Override
                public void setServiceWorkerClient(ServiceWorkerClient client) {}
            };
        }
    }

    private static final Uri LINK = Uri.parse("eppingforestfinds://open/walks");

    @Before
    public void aCurrentWebView() {
        PackageInfo webView = new PackageInfo();
        webView.packageName = "com.google.android.webview";
        webView.versionName = "140.0.0.0";
        ShadowWebView.setCurrentWebViewPackage(webView);
    }

    private static Uri linkAfterCreate(Bundle saved) {
        Intent intent = new Intent(Intent.ACTION_VIEW, LINK);
        return Robolectric.buildActivity(MainActivity.class, intent).create(saved).get().getIntent().getData();
    }

    @Test
    public void aLinkThatOpensTheAppIsActedOn() {
        assertEquals(LINK, linkAfterCreate(null));
    }

    @Test
    public void anAppRestoredAfterItsProcessEndedDoesNotReplayItsOldLink() {
        assertNull(linkAfterCreate(new Bundle()));
    }
}
