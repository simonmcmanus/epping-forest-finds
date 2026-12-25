package uk.eppingforestfinds.core;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * What is near the reader, ranked as the iPhone widget ranks it (Builder.swift {@code listed}). Every surface that lists
 * what is nearby (widget, lock screen, watch) goes through here.
 */
public final class Nearby {
    /** Rows never list things further than this (stations excepted). */
    public static final double LIST_RADIUS = 3_000;
    /** A station in the reader's filters is listed, and counts as something nearby, this far off. */
    public static final double STATION_RADIUS = 5_000;
    /** The app's default filters (js/filter-state.js), used before it has written any. */
    public static final List<String> DEFAULT_FILTERS = Collections.unmodifiableList(Arrays.asList(
            "trees", "cows", "events", "pubs", "churches", "campsites", "plaques", "parking"));

    /** A place or tree and how far off it is. */
    public static final class Near {
        public final WidgetData.Item item;
        public final double metres;

        Near(WidgetData.Item item, double metres) {
            this.item = item;
            this.metres = metres;
        }
    }

    private Nearby() {}

    public static Set<String> filters(GuideState state) {
        return new LinkedHashSet<>(state == null || state.filters == null ? DEFAULT_FILTERS : state.filters);
    }

    /** Everything, nearest first. */
    public static List<Near> sorted(List<WidgetData.Item> items, double lat, double lon) {
        List<Near> near = new ArrayList<>(items.size());
        for (WidgetData.Item item : items) near.add(new Near(item, Geo.metres(lat, lon, item.lat, item.lon)));
        Collections.sort(near, ORDER);
        return near;
    }

    /**
     * {@code listed(sorted(items, lat, lon), ...)} without sorting everything, for a caller that asks on every fix:
     * only the nearest of each filter can be listed.
     */
    static List<Near> listedOf(List<WidgetData.Item> items, double lat, double lon, Set<String> filters,
            Set<String> excluding, int limit) {
        Map<String, Near> firsts = new HashMap<>();
        for (WidgetData.Item item : items) {
            if (item.on(filters) == null || excluding.contains(item.key)) continue;
            double metres = Geo.metres(lat, lon, item.lat, item.lon);
            if (metres > STATION_RADIUS || !(item.station || metres <= LIST_RADIUS)) continue;
            Near near = new Near(item, metres);
            keepNearest(firsts, item.filter, near, filters);
            for (String other : item.also) keepNearest(firsts, other, near, filters);
        }
        // A place can be the nearest of several filters, and is listed once.
        List<Near> near = new ArrayList<>(new LinkedHashSet<>(firsts.values()));
        Collections.sort(near, ORDER);
        return listed(near, filters, excluding, limit);
    }

    private static void keepNearest(Map<String, Near> firsts, String filter, Near near, Set<String> filters) {
        if (!filters.contains(filter)) return;
        Near held = firsts.get(filter);
        if (held == null || ORDER.compare(near, held) < 0) firsts.put(filter, near);
    }

    /** Whether it is the first of any of its filters that are on; all of them then count as listed. */
    private static boolean firstOfAFilter(WidgetData.Item item, Set<String> filters, Set<String> seen) {
        boolean first = filters.contains(item.filter) && seen.add(item.filter);
        for (String other : item.also) first |= filters.contains(other) && seen.add(other);
        return first;
    }

    private static final Comparator<Near> ORDER =
            Comparator.<Near>comparingDouble(n -> n.metres).thenComparing(n -> n.item.key);

    /**
     * The nearest tree and then the nearest of each other filter the reader has, nearest first. A tree keeps its place
     * however many shops are nearer. Stations are looked for further than anything else.
     */
    public static List<Near> listed(List<Near> near, Set<String> filters, Set<String> excluding, int limit) {
        Set<String> seen = new HashSet<>();
        List<Near> picks = new ArrayList<>();
        Near tree = null;
        for (Near entry : near) {
            if (entry.metres > STATION_RADIUS || (tree != null && picks.size() >= limit)) break;
            if (!(entry.item.station || entry.metres <= LIST_RADIUS) || excluding.contains(entry.item.key)
                    || !firstOfAFilter(entry.item, filters, seen)) continue;
            if (entry.item.isTree()) tree = entry;
            else picks.add(entry);
            if (!filters.contains("trees") && picks.size() >= limit) break;
        }
        int room = Math.max(0, limit - (tree == null ? 0 : 1));
        List<Near> out = new ArrayList<>(picks.subList(0, Math.min(room, picks.size())));
        if (tree != null && limit > 0) out.add(tree);
        Collections.sort(out, ORDER);
        return out;
    }

    /**
     * The nearby rows: {@link #listed}, with the nearest station ("getting home") taking the last row when the list
     * does not already hold it.
     */
    public static List<Near> withStation(List<Near> near, Set<String> filters, Set<String> excluding, int limit) {
        List<Near> picks = listed(near, filters, excluding, limit);
        Near station = null;
        for (Near entry : near) {
            if (entry.item.station) {
                station = entry;
                break;
            }
        }
        if (station == null || limit < 2 || picks.contains(station)) return picks;
        picks = listed(near, filters, excluding, limit - 1);
        if (!picks.contains(station)) picks.add(station);
        return picks;
    }
}
