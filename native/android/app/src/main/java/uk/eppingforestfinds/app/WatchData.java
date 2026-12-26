package uk.eppingforestfinds.app;

import android.content.Context;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.wearable.DataItem;
import com.google.android.gms.wearable.PutDataMapRequest;
import com.google.android.gms.wearable.Wearable;

/** Puts one string where the watch app reads it. On a phone without Google Play services the task just fails. */
final class WatchData {
    private WatchData() {}

    static Task<DataItem> put(Context context, String path, String key, String value) {
        PutDataMapRequest request = PutDataMapRequest.create(path);
        request.getDataMap().putString(key, value);
        return Wearable.getDataClient(context).putDataItem(request.asPutDataRequest().setUrgent());
    }
}
