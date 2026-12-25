package uk.eppingforestfinds.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import uk.eppingforestfinds.core.WatchPaths;

/**
 * Takes the reader's state from js/native.js (spec/spec-native.md "Widget state"), the Android half of
 * ForestWidgetPlugin.swift. The JSON string is stored as sent (uk.eppingforestfinds.core.GuideState reads it) and passed
 * on to the watch.
 */
@CapacitorPlugin(name = "ForestWidget")
public class ForestWidgetPlugin extends Plugin {

    @PluginMethod
    public void setState(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("The widget state was not saved");
            return;
        }
        StateStore.save(getContext(), json);
        // Not waited for: a watch that cannot be told is not the widget's failure.
        WatchData.put(getContext(), WatchPaths.STATE, WatchPaths.STATE_KEY, json);
        call.resolve();
    }
}
