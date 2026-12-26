package uk.eppingforestfinds.app;

import com.google.android.gms.wearable.DataEvent;
import com.google.android.gms.wearable.DataEventBuffer;
import com.google.android.gms.wearable.DataMap;
import com.google.android.gms.wearable.DataMapItem;
import com.google.android.gms.wearable.WearableListenerService;
import uk.eppingforestfinds.core.CheckIns;
import uk.eppingforestfinds.core.WatchPaths;

/** Stores the watch's check-ins, whether or not the app is running. */
public class ForestWatchListenerService extends WearableListenerService {
    @Override
    public void onDataChanged(DataEventBuffer events) {
        for (DataEvent event : events) {
            if (event.getType() != DataEvent.TYPE_CHANGED) continue;
            String path = event.getDataItem().getUri().getPath();
            if (path == null || !path.startsWith(WatchPaths.CHECK_IN)) continue;
            DataMap map = DataMapItem.fromDataItem(event.getDataItem()).getDataMap();
            String walkId = map.getString("walkId");
            if (walkId == null || !map.containsKey("stopIndex")) continue;
            Long checkedAt = map.containsKey("checkedAt") ? Long.valueOf(map.getLong("checkedAt")) : null;
            CheckIns.Entry entry = new CheckIns.Entry(walkId, map.getInt("stopIndex"), checkedAt);
            // Stored first: the watch is not asked again.
            CheckInStore.add(this, entry);
            ForestWatchPlugin.checkedIn(entry);
        }
    }
}
