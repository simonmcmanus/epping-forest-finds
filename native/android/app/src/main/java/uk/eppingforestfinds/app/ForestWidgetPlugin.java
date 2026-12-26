package uk.eppingforestfinds.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import uk.eppingforestfinds.core.WatchPaths;
import uk.eppingforestfinds.core.WatchState;

/**
 * Takes the reader's state from js/native.js (spec/spec-native.md "Widget state"), the Android half of
 * ForestWidgetPlugin.swift. The JSON string is stored as sent (uk.eppingforestfinds.core.GuideState reads it) and the
 * widget redrawn. A paired watch is sent the part its nearby list reads (uk.eppingforestfinds.core.WatchState).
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
        ForestWidgetProvider.updateAll(getContext());
        // Not waited for: a watch that cannot be told is not the widget's failure.
        String forWatch = WatchState.trim(json);
        if (forWatch != null) WatchData.put(getContext(), WatchPaths.STATE, WatchPaths.STATE_KEY, forWatch);
        call.resolve();
    }
}
