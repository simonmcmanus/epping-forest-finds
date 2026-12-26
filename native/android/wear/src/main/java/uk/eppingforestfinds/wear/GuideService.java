package uk.eppingforestfinds.wear;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.wear.ongoing.OngoingActivity;
import androidx.wear.ongoing.Status;

/**
 * Keeps the watch following a walk or a picked place with the screen off, and puts the tree on the watch face. Runs only
 * while there is somewhere still to get to; the controller starts and stops it.
 */
public class GuideService extends Service {
    private static final String CHANNEL = "guide";
    private static final int NOTIFICATION = 1;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            startForeground(NOTIFICATION, notification(this, WearApp.controller(this).guidingName()),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } catch (SecurityException e) {
            // Location was taken away between the ask and the start.
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        WearApp.controller(this).onServiceDestroyed();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    static void update(Context context, String name) {
        if (Build.VERSION.SDK_INT >= 33
                && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        context.getSystemService(NotificationManager.class).notify(NOTIFICATION, notification(context, name));
    }

    private static Notification notification(Context context, String name) {
        context.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(
                CHANNEL, context.getString(R.string.guide_channel), NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_status_tree)
                .setContentTitle("Heading to")
                .setContentText(name)
                .setContentIntent(open)
                .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
                .setOnlyAlertOnce(true)
                .setOngoing(true);
        new OngoingActivity.Builder(context, NOTIFICATION, builder)
                .setStaticIcon(R.drawable.ic_status_tree)
                .setTouchIntent(open)
                .setStatus(new Status.Builder()
                        .addTemplate("Heading to #name#")
                        .addPart("name", new Status.TextPart(name))
                        .build())
                .build()
                .apply(context);
        return builder.build();
    }
}
