package uk.eppingforestfinds.core;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.Executor;

/**
 * What is near, for a surface that asks on every location and compass update: the watch. The ranking is the widget's
 * ({@link Nearby}), with the coins {@link AroundYou} puts on a row. Files are read and parsed on {@code background}
 * only, once, and again for new trees as the reader moves; asking never waits. Ask from one thread.
 */
public final class WatchNearby {
    /** As many finds as the medium widget lists: the one the screen is on and two under it. */
    static final int LIMIT = 3;
    /** How far the reader moves before the items round them are chosen again. */
    static final double RELOAD_METRES = 100;
    /** Items chosen this far from the reader are not listed at all: another place's trees. */
    static final double USABLE_METRES = 500;
    /** Every tree tile this close is loaded, so that moving on cannot leave a nearer tree unread. */
    static final double TREE_MARGIN_METRES = RELOAD_METRES + 200;

    private static final class Loaded {
        final double lat;
        final double lon;
        final List<WidgetData.Item> items;

        Loaded(double lat, double lon, List<WidgetData.Item> items) {
            this.lat = lat;
            this.lon = lon;
            this.items = items;
        }
    }

    private final WidgetData.Source source;
    private final Executor background;
    private final Runnable ready;
    private volatile Loaded loaded;
    private volatile boolean loading;

    // Only the background thread's.
    private WidgetData data;
    private Map<String, List<WidgetData.Item>> tiles = new HashMap<>();

    // Only the asking thread's.
    private double[] asked;
    private boolean usable;
    private String stateJson;
    private GuideState state;
    private Loaded rankedFrom;
    private double rankedLat;
    private double rankedLon;
    private String rankedState;
    private List<Nearby.Near> ranked = Collections.emptyList();

    /** {@code ready} is run on the background thread each time new items are in. */
    public WatchNearby(WidgetData.Source source, Executor background, Runnable ready) {
        this.source = source;
        this.background = background;
        this.ready = ready;
    }

    /** Whether the last {@link #near} had items to choose from: false means "not yet", not "nothing close". */
    public boolean isReady() {
        return usable;
    }

    /** The finds round the position under the reader's filters, nearest first. The same list until something changes. */
    public List<Nearby.Near> near(double lat, double lon, String widgetState) {
        Loaded from = items(lat, lon);
        if (from == null) return Collections.emptyList();
        if (from != rankedFrom || lat != rankedLat || lon != rankedLon || !Objects.equals(widgetState, rankedState)) {
            rankedFrom = from;
            rankedLat = lat;
            rankedLon = lon;
            rankedState = widgetState;
            ranked = Nearby.listedOf(from.items, lat, lon, Nearby.filters(state(widgetState)),
                    Collections.<String>emptySet(), LIMIT);
        }
        return ranked;
    }

    /** The nearest tree within {@code metres}, listed or not; null where there is none or nothing is loaded. */
    public Nearby.Near treeAt(double lat, double lon, double metres) {
        Loaded from = items(lat, lon);
        if (from == null) return null;
        Nearby.Near best = null;
        for (WidgetData.Item item : from.items) {
            if (!item.isTree()) continue;
            double away = Geo.metres(lat, lon, item.lat, item.lon);
            if (away <= (best == null ? metres : best.metres)) best = new Nearby.Near(item, away);
        }
        return best;
    }

    /** What a verify of this find pays this reader, as the widget's coin chip. */
    public int coins(WidgetData.Item item, String widgetState) {
        return AroundYou.coins(item, state(widgetState));
    }

    /** As {@link #coins}, for a tree no longer listed. */
    public int treeCoins(String key, String widgetState) {
        return AroundYou.treeCoins(key, state(widgetState));
    }

    private GuideState state(String json) {
        if (!Objects.equals(json, stateJson)) {
            stateJson = json;
            state = GuideState.parse(json);
        }
        return state;
    }

    private Loaded items(final double lat, final double lon) {
        if (!loading && (asked == null || Geo.metres(asked[0], asked[1], lat, lon) > RELOAD_METRES)) {
            asked = new double[] {lat, lon};
            loading = true;
            background.execute(() -> load(lat, lon));
        }
        Loaded now = loaded;
        usable = now != null && Geo.metres(now.lat, now.lon, lat, lon) <= USABLE_METRES;
        return usable ? now : null;
    }

    private void load(double lat, double lon) {
        List<WidgetData.Item> items = new ArrayList<>();
        try {
            if (data == null) data = WidgetData.load(source, null);
            // Nothing further than a station is ever listed.
            for (WidgetData.Item place : data.items) {
                if (Geo.metres(lat, lon, place.lat, place.lon) <= Nearby.STATION_RADIUS + USABLE_METRES) items.add(place);
            }
            tiles = data.treeTiles(source, lat, lon, TREE_MARGIN_METRES, tiles);
            for (List<WidgetData.Item> tile : tiles.values()) items.addAll(tile);
        } catch (IOException | RuntimeException unreadable) {
            // Damaged or missing data: nothing is listed, and it is tried again further on.
            items.clear();
        }
        loaded = new Loaded(lat, lon, items);
        loading = false;
        ready.run();
    }
}
