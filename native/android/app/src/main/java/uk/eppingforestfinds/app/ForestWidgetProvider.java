package uk.eppingforestfinds.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.util.SizeF;
import android.widget.RemoteViews;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import uk.eppingforestfinds.core.LocationFix;

/** The home screen widget (spec/spec-native.md "Android widget"). */
public class ForestWidgetProvider extends AppWidgetProvider {
    private static final String ACTION_LIVE_ENDED = "uk.eppingforestfinds.app.WIDGET_LIVE_ENDED";
    /** Reading the data file takes a moment, so drawing stays off the main thread. */
    private static final ExecutorService DRAWING = Executors.newSingleThreadExecutor();
    /** Before the launcher has said: a 4 by 2 widget. */
    private static final int DEFAULT_WIDTH_DP = 330;
    private static final int DEFAULT_HEIGHT_DP = 180;

    /** Redraws every widget on the home screen. Safe to call often and from any thread; does nothing without one. */
    public static void updateAll(Context context) {
        Context app = context.getApplicationContext();
        // Before looking for widgets: a refused position is forgotten with or without one.
        if (!WidgetLocation.allowed(app)) StateStore.clearFix(app);
        int[] ids = widgets(app);
        if (ids.length == 0) return;
        DRAWING.execute(() -> draw(app, AppWidgetManager.getInstance(app), ids));
    }

    /** The widgets on the home screen. */
    static int[] widgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        return manager == null ? new int[0]
                : manager.getAppWidgetIds(new ComponentName(context, ForestWidgetProvider.class));
    }

    /** The last widget was removed: nothing is left to show the position. */
    @Override
    public void onDisabled(Context context) {
        StateStore.clearFix(context);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (ACTION_LIVE_ENDED.equals(intent.getAction())) updateAll(context);
        else super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        redraw(context, manager, ids);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        redraw(context, manager, new int[] {id});
    }

    private void redraw(Context context, AppWidgetManager manager, int[] ids) {
        Context app = context.getApplicationContext();
        PendingResult pending = goAsync();
        DRAWING.execute(() -> {
            try {
                draw(app, manager, ids);
            } finally {
                if (pending != null) pending.finish();
            }
        });
    }

    private static void draw(Context context, AppWidgetManager manager, int[] ids) {
        long now = System.currentTimeMillis();
        try {
            ForestWidgetRenderer renderer = new ForestWidgetRenderer(context, now);
            for (int id : ids) manager.updateAppWidget(id, views(renderer, manager.getAppWidgetOptions(id)));
        } catch (IOException | RuntimeException failed) {
            // The widget keeps what it was showing.
            Log.w("ForestWidget", "The widget was not redrawn", failed);
            return;
        }
        redrawWhenLiveEnds(context, now);
    }

    /** A layout for each size the launcher may show the widget at. */
    @SuppressWarnings("deprecation")
    private static RemoteViews views(ForestWidgetRenderer renderer, Bundle options) throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ArrayList<SizeF> sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty()) {
                Map<SizeF, RemoteViews> views = new LinkedHashMap<>();
                for (SizeF size : sizes) views.put(size, renderer.render((int) size.getWidth(), (int) size.getHeight()));
                return new RemoteViews(views);
            }
        }
        int minWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        int maxWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH);
        int minHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT);
        int maxHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        if (minWidth <= 0 || maxHeight <= 0) return renderer.render(DEFAULT_WIDTH_DP, DEFAULT_HEIGHT_DP);
        // Upright a widget is its narrowest and tallest; on its side its widest and shortest.
        return new RemoteViews(renderer.render(maxWidth, minHeight), renderer.render(minWidth, maxHeight));
    }

    /** "live" has to stop being said when nothing follows the reader any more. */
    private static void redrawWhenLiveEnds(Context context, long now) {
        LocationFix fix = StateStore.fix(context);
        if (fix == null || !fix.isLive(now)) return;
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        Intent intent = new Intent(context, ForestWidgetProvider.class).setAction(ACTION_LIVE_ENDED);
        alarms.set(AlarmManager.RTC, fix.at + LocationFix.LIVE_MS + 1000,
                PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }
}
