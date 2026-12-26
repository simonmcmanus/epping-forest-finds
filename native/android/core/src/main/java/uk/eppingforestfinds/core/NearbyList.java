package uk.eppingforestfinds.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

/**
 * The trees, places and walks js/nearby-lockscreen.js hands over to choose from (ForestNearbyList in
 * ForestNearbyController.swift), never the person's position.
 */
public final class NearbyList {
    public static final long MAX_MS = 3 * 3_600_000L;
    /** Stations and walks are shown this far off, past the walking radius. */
    public static final double FAR_METRES = 5_000;

    /** A tree or place that could be shown, with how far off it is. */
    public static final class Find {
        /** "trees", or the filter a place is listed under. */
        public final String kind;
        public final String name;
        public final double lat;
        public final double lon;
        public final String icon;
        /** The link that opens it in the app. */
        public final String url;
        /** A tree's `#tree=` key, tag, coins a verify pays (0 for none) and story. */
        public final String key;
        public final String tag;
        public final int coins;
        /** The app could not yet tell what a verify pays, so no number is said. */
        public final boolean unsure;
        public final String story;
        /** A tree's report target ("tree:..."). */
        public final String target;
        private final boolean station;
        /** When an event ends, in milliseconds since 1970; null for anything that does not. */
        private final Long ends;
        private final double metres;

        private Find(String kind, String name, double lat, double lon, String icon, String url, String key, String tag,
                int coins, boolean unsure, String story, String target, boolean station, Long ends, double metres) {
            this.kind = kind;
            this.name = name;
            this.lat = lat;
            this.lon = lon;
            this.icon = icon;
            this.url = url;
            this.key = key;
            this.tag = tag;
            this.coins = coins;
            this.unsure = unsure;
            this.story = story;
            this.target = target;
            this.station = station;
            this.ends = ends;
            this.metres = metres;
        }

        private Find at(double away) {
            return new Find(kind, name, lat, lon, icon, url, key, tag, coins, unsure, story, target, station, ends, away);
        }

        public double metres() {
            return metres;
        }

        public boolean isTree() {
            return "trees".equals(kind);
        }
    }

    private boolean coins;
    private double withinMetres;
    /** Null while the app does not know yet; empty when there is nothing to show. */
    private List<Find> trees;
    private List<Find> places;
    private List<Find> walks;
    /** The app's words and first picture for nothing within reach; null when the list says neither. */
    private String emptyText;
    private String emptyIcon;

    private NearbyList() {}

    /** Throws IllegalArgumentException for anything that is not a list. */
    public static NearbyList parse(String json) {
        Map<?, ?> from = Values.object(json);
        if (from == null || Values.number(from.get("withinMetres")) == null) throw new IllegalArgumentException("Bad list");
        NearbyList list = new NearbyList();
        list.coins = Values.yes(from.get("coins"));
        list.withinMetres = Values.number(from.get("withinMetres"));
        list.trees = finds(from.get("trees"), "trees");
        list.places = finds(from.get("places"), null);
        list.walks = finds(from.get("walks"), "walk");
        // Never carried over from the list before (after()): the app leaves it out once something is in reach.
        if (from.get("empty") instanceof Map) {
            Map<?, ?> empty = (Map<?, ?>) from.get("empty");
            list.emptyText = Values.text(empty.get("text"));
            List<?> icons = Values.list(empty.get("icons"));
            if (icons != null && !icons.isEmpty()) list.emptyIcon = Values.text(icons.get(0));
        }
        return list;
    }

    private static List<Find> finds(Object value, String only) {
        List<?> entries = Values.list(value);
        if (entries == null) return null;
        List<Find> out = new ArrayList<>();
        for (Object each : entries) {
            if (!(each instanceof Map)) continue;
            Map<?, ?> entry = (Map<?, ?>) each;
            String kind = only != null ? only : Values.text(entry.get("kind"));
            String name = Values.text(entry.get("name"));
            Double lat = Values.number(entry.get("lat"));
            Double lon = Values.number(entry.get("lon"));
            if (kind == null || name == null || lat == null || lon == null) continue;
            boolean tree = "trees".equals(kind);
            String key = Values.text(entry.get("key"));
            if (tree && key == null) continue;
            String path = Values.text(entry.get("path"));
            String url = tree ? "eppingforestfinds://tree/" + key
                    : "eppingforestfinds://open" + (path != null && path.startsWith("/") ? path : "/nearby");
            String icon = tree ? "tree" : "walk".equals(kind) ? "walk-start" : Values.text(entry.get("icon"));
            out.add(new Find(kind, name, lat, lon, icon, url, key, Values.text(entry.get("tag")),
                    Values.count(entry.get("coins"), 0), Values.yes(entry.get("unsure")),
                    Values.text(entry.get("story")), Values.text(entry.get("target")),
                    Values.yes(entry.get("station")), Values.whole(entry.get("ends")), 0));
        }
        return out;
    }

    /** The one tree of a picked place, or null. */
    static Find tree(List<?> entry) {
        List<Find> found = finds(entry, "trees");
        return found == null || found.isEmpty() ? null : found.get(0);
    }

    /** A half the app does not know yet keeps what was there. */
    public NearbyList after(NearbyList previous) {
        if (previous != null) {
            if (trees == null) trees = previous.trees;
            if (places == null) places = previous.places;
            if (walks == null) walks = previous.walks;
        }
        return this;
    }

    public boolean earnsCoins() {
        return coins;
    }

    public String emptyText() {
        return emptyText;
    }

    public String emptyIcon() {
        return emptyIcon;
    }

    /** One half not loaded and nothing in the other: not known yet, rather than nothing there. */
    public boolean unknown() {
        return (trees == null && (places == null || places.isEmpty())) || (places == null && (trees == null || trees.isEmpty()));
    }

    /** The trees and places within reach, nearest first, without events that have ended by {@code now}. */
    public List<Find> finds(Fix from, long now) {
        List<Find> out = new ArrayList<>();
        addWithinReach(trees, from, now, out);
        addWithinReach(places, from, now, out);
        sort(out);
        return out;
    }

    private void addWithinReach(List<Find> half, Fix from, long now, List<Find> out) {
        if (half == null) return;
        for (Find find : half) {
            if (find.ends != null && find.ends < now) continue;
            double metres = from.metresTo(find.lat, find.lon);
            if (metres <= (find.station ? Math.max(FAR_METRES, withinMetres) : withinMetres)) out.add(find.at(metres));
        }
    }

    /** The walk that starts closest, or null. */
    public Find nearestWalk(Fix from) {
        List<Find> out = new ArrayList<>();
        if (walks != null) {
            for (Find walk : walks) {
                double metres = from.metresTo(walk.lat, walk.lon);
                if (metres <= FAR_METRES) out.add(walk.at(metres));
            }
        }
        sort(out);
        return out.isEmpty() ? null : out.get(0);
    }

    /** The tree with this `#tree=` key or report target, or null. */
    public Find tree(String keyOrTarget) {
        if (trees == null || keyOrTarget == null) return null;
        for (Find tree : trees) {
            if (keyOrTarget.equals(tree.key) || keyOrTarget.equals(tree.target)) return tree;
        }
        return null;
    }

    private static void sort(List<Find> finds) {
        Collections.sort(finds, new Comparator<Find>() {
            @Override
            public int compare(Find a, Find b) {
                return Double.compare(a.metres, b.metres);
            }
        });
    }
}
