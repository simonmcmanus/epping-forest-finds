package uk.eppingforestfinds.wear;

import android.os.Handler;
import android.os.Looper;

import com.google.android.gms.wearable.DataEvent;
import com.google.android.gms.wearable.DataEventBuffer;
import com.google.android.gms.wearable.WearableListenerService;

/** Takes what the phone sends: the walk, the picked place and the reader's filters. */
public class DataListenerService extends WearableListenerService {
    @Override
    public void onDataChanged(DataEventBuffer events) {
        Handler main = new Handler(Looper.getMainLooper());
        for (DataEvent event : events) {
            String path = event.getDataItem().getUri().getPath();
            if (GuideController.valueKey(path) == null) continue;
            // Read now: the buffer closes when this returns. A removed destination is no destination.
            String value = event.getType() == DataEvent.TYPE_CHANGED ? GuideController.read(event.getDataItem())
                    : GuideController.PATH_DESTINATION.equals(path) ? "" : null;
            if (value != null) main.post(() -> WearApp.controller(this).apply(path, value));
        }
    }
}
