package uk.eppingforestfinds.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import androidx.core.app.NotificationChannelCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import uk.eppingforestfinds.core.LockCard;
import uk.eppingforestfinds.core.WalkSession;

/**
 * Turns a LockCard into Android's own notification templates. No RemoteViews, so Android 16 can promote it to a Live Update.
 */
final class LockNotifications {
    static final int ID = 4021;
    private static final String CHANNEL = "lockscreen";
    /** A walk check-in made with the app off screen: the one time the card makes a sound. */
    private static final String CHECK_IN_CHANNEL = "checkin";

    private final Context context;
    private final NotificationManagerCompat manager;
    private final Map<String, Bitmap> pictures = new HashMap<>();

    LockNotifications(Context context) {
        this.context = context;
        manager = NotificationManagerCompat.from(context);
        manager.createNotificationChannel(new NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName("Lock screen guidance")
                .setShowBadge(false)
                .build());
        manager.createNotificationChannel(new NotificationChannelCompat.Builder(CHECK_IN_CHANNEL, NotificationManagerCompat.IMPORTANCE_DEFAULT)
                .setName("Walk check-ins")
                .setShowBadge(false)
                .build());
    }

    /** False when the person has turned the card's channel off. A channel not made yet is allowed. */
    static boolean channelAllowed(Context context) {
        return allowed(NotificationManagerCompat.from(context), CHANNEL);
    }

    private static boolean allowed(NotificationManagerCompat manager, String id) {
        NotificationChannelCompat channel = manager.getNotificationChannelCompat(id);
        return channel == null || channel.getImportance() != NotificationManagerCompat.IMPORTANCE_NONE;
    }

    static LockCard placeholder() {
        LockCard card = new LockCard();
        card.title = "Looking for your location";
        return card;
    }

    void cancel() {
        manager.cancel(ID);
    }

    // The permission is checked before a card is started; without it Android drops the post.
    @SuppressLint("MissingPermission")
    void post(LockCard card, boolean alert) {
        manager.notify(ID, build(card, alert));
    }

    Notification build(LockCard card, boolean alert) {
        // Android drops a post on a blocked channel, which would leave the old card up.
        String channel = alert && allowed(manager, CHECK_IN_CHANNEL) ? CHECK_IN_CHANNEL : CHANNEL;
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_forest)
                .setColor(ContextCompat.getColor(context, R.color.lockscreen_done))
                .setContentTitle(card.title)
                .setContentText(card.body())
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOnlyAlertOnce(!alert)
                .setOngoing(!card.finished)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setContentIntent(open(card.link));
        if (!card.subText.isEmpty()) builder.setSubText(card.subText);
        Bitmap picture = picture(card.icon);
        if (picture != null) builder.setLargeIcon(picture);
        if (card.finished) builder.setTimeoutAfter(WalkSession.LINGER_MS);
        else builder.setDeleteIntent(toService(LockScreenService.ACTION_DISMISS));

        if (card.segments.isEmpty()) {
            builder.setStyle(new NotificationCompat.BigTextStyle().bigText(card.body()));
        } else {
            NotificationCompat.ProgressStyle progress = new NotificationCompat.ProgressStyle().setStyledByProgress(false);
            int done = 0;
            for (LockCard.Segment segment : card.segments) {
                int colour = segment == LockCard.Segment.DONE ? R.color.lockscreen_done
                        : segment == LockCard.Segment.CURRENT ? R.color.lockscreen_current : R.color.lockscreen_todo;
                progress.addProgressSegment(new NotificationCompat.ProgressStyle.Segment(1)
                        .setColor(ContextCompat.getColor(context, colour)));
                if (segment == LockCard.Segment.DONE) done++;
            }
            builder.setStyle(progress.setProgress(done));
        }

        if (card.promoted) {
            builder.setRequestPromotedOngoing(true);
            if (card.shortText != null) builder.setShortCriticalText(card.shortText);
        }

        for (LockCard.Action action : card.actions) {
            builder.addAction(0, action.label, intentFor(action));
        }
        return builder.build();
    }

    private PendingIntent intentFor(LockCard.Action action) {
        switch (action.press) {
            case CHECK_IN:
                return toService(LockScreenService.ACTION_CHECK_IN);
            case STOP:
                return toService(LockScreenService.ACTION_DISMISS);
            case LEAVE_DESTINATION:
                return toService(LockScreenService.ACTION_LEAVE_DESTINATION);
            default:
                return open(action.url);
        }
    }

    // The same link an iPhone card tap opens; js/native.js reads it.
    private PendingIntent open(String url) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url), context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent toService(String action) {
        Intent intent = new Intent(context, LockScreenService.class).setAction(action);
        return PendingIntent.getService(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** A category picture from the widget data packaged with the app (forest/icons/). */
    private Bitmap picture(String icon) {
        if (icon == null) return null;
        String name = icon.startsWith("icons/") ? icon.substring(6) : icon;
        if (name.endsWith(".png")) name = name.substring(0, name.length() - 4);
        if (pictures.containsKey(name)) return pictures.get(name);
        Bitmap bitmap = null;
        try (InputStream in = context.getAssets().open("forest/icons/" + name + ".png")) {
            bitmap = BitmapFactory.decodeStream(in);
        } catch (IOException missing) {
            // The card goes without a picture.
        }
        pictures.put(name, bitmap);
        return bitmap;
    }
}
