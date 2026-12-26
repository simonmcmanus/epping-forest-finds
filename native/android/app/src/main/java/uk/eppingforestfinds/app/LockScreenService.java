package uk.eppingforestfinds.app;

import android.app.Service;
import android.content.Intent;
import android.os.IBinder;

/**
 * Keeps location running while a lock-screen card is up, and takes the card's buttons. LockScreenController decides
 * everything; this is only what Android requires to be a service.
 */
public class LockScreenService extends Service {
    static final String ACTION_CHECK_IN = "uk.eppingforestfinds.app.CHECK_IN";
    static final String ACTION_DISMISS = "uk.eppingforestfinds.app.DISMISS";
    static final String ACTION_STOP = "uk.eppingforestfinds.app.STOP";
    /** The alarm for the three or four hours a card lasts. */
    static final String ACTION_EXPIRE = "uk.eppingforestfinds.app.EXPIRE";
    static final String ACTION_LEAVE_DESTINATION = "uk.eppingforestfinds.app.LEAVE_DESTINATION";

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        LockScreenController controller = LockScreenController.get(this);
        String action = intent == null ? null : intent.getAction();
        if (action == null) controller.serviceStarted(this);
        else if (ACTION_CHECK_IN.equals(action)) controller.checkInFromCard();
        else if (ACTION_DISMISS.equals(action)) controller.dismissed();
        else if (ACTION_STOP.equals(action)) controller.stopPressed();
        else if (ACTION_LEAVE_DESTINATION.equals(action)) controller.leaveDestination();
        else if (ACTION_EXPIRE.equals(action)) controller.expiryDue();
        // A button or alarm for a card with nothing behind it any more.
        if (action != null && !controller.active()) stopSelf(startId);
        return START_NOT_STICKY;
    }

    /** The app was swiped away from Recents. */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        LockScreenController.get(this).suspend();
    }

    @Override
    public void onDestroy() {
        LockScreenController.get(this).serviceDestroyed(this);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
