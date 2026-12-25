package uk.eppingforestfinds.wear;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.widget.Toast;

import androidx.wear.remote.interactions.RemoteActivityHelper;
import androidx.wear.widget.ConfirmationOverlay;

import com.google.common.util.concurrent.ListenableFuture;

import uk.eppingforestfinds.wear.logic.GuideEngine;
import uk.eppingforestfinds.wear.logic.NearbyItem;
import uk.eppingforestfinds.wear.logic.OpenLinks;

public class MainActivity extends Activity implements GuideView.Actions {
    private static final int ASK_LOCATION = 1;
    private static final int ASK_NOTIFICATIONS = 2;

    private GuideController controller;
    private GuideView view;
    private boolean asking;
    private boolean askedNotifications;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        controller = WearApp.controller(this);
        view = new GuideView(this, this);
        setContentView(view);
    }

    @Override
    protected void onStart() {
        super.onStart();
        controller.setOnChange(this::render);
        controller.setActive(true);
        if (controller.access() == GuideEngine.Access.NOT_ASKED) allowLocation();
    }

    @Override
    protected void onStop() {
        controller.setOnChange(null);
        controller.setActive(false);
        super.onStop();
    }

    private void render() {
        view.show(controller.engine().screen(), controller.engine().walk);
        // The watch face icon needs notifications; asked for only once there is somewhere to guide to.
        if (Build.VERSION.SDK_INT >= 33 && !asking && !askedNotifications && controller.wantsService()
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            asking = true;
            askedNotifications = true;
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, ASK_NOTIFICATIONS);
        }
    }

    @Override
    public void allowLocation() {
        if (asking) return;
        asking = true;
        requestPermissions(new String[] {
                Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, ASK_LOCATION);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        asking = false;
        // Empty results mean the ask was interrupted, not answered.
        if (request == ASK_LOCATION && results.length > 0) {
            getSharedPreferences(GuideController.PREFS, MODE_PRIVATE).edit()
                    .putBoolean(GuideController.KEY_ASKED_LOCATION, true).apply();
        }
        if (request == ASK_NOTIFICATIONS && results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            controller.onNotificationsAllowed();
        }
        controller.refresh();
    }

    @Override
    public void checkIn() {
        controller.checkIn();
    }

    @Override
    public void nextStop() {
        controller.showNextStop();
    }

    @Override
    public void endWalk() {
        controller.endWalk();
    }

    @Override
    public void verify(NearbyItem tree) {
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(OpenLinks.tree(tree.id))).addCategory(Intent.CATEGORY_BROWSABLE);
        ListenableFuture<Void> sent = new RemoteActivityHelper(this).startRemoteActivity(open);
        sent.addListener(() -> {
            try {
                sent.get();
                new ConfirmationOverlay().setType(ConfirmationOverlay.OPEN_ON_PHONE_ANIMATION).showOn(this);
            } catch (Exception e) {
                Toast.makeText(this, "Couldn’t reach your phone", Toast.LENGTH_LONG).show();
            }
        }, getMainExecutor());
    }
}
