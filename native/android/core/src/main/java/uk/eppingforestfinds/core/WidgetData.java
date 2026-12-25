package uk.eppingforestfinds.core;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * widget-data.json and its tree tiles (scripts/build-widget-data.js), as WidgetInputs.swift and Tiles.swift read them.
 * Trees are cut into files of 0.01 degree cells, so only those round the reader are read.
 */
public final class WidgetData {
    /** Reads a file of the data folder, "widget-data.json" or "trees/5164_5.json". Null when it is not there. */
    public interface Source {
        String read(String path) throws IOException;
    }

    public static final class Town {
        public final String slug;
        public final String name;
        public final double[][][] polygons;

        Town(Map<?, ?> json) {
            slug = text(json.get("slug"));
            name = text(json.get("name"));
            polygons = rings(json.get("polygons"));
        }
    }

    public static final class Item {
        /** The visit-history key. */
        public final String key;
        /** "tree" or "place". */
        public final String kind;
        public final String name;
        public final double lat;
        public final double lon;
        public final String filter;
        /** Other filters the place is also listed under; usually none. */
        public final List<String> also = new ArrayList<>();
        public final String icon;
        public final String path;
        public final String story;
        /** A veteran tree's tag number; 0 without one. */
        public final int tag;
        public final boolean station;
        public final String line;

        Item(Map<?, ?> json) {
            key = text(json.get("key"));
            kind = text(json.get("kind"));
            name = text(json.get("name"));
            lat = number(json.get("lat"));
            lon = number(json.get("lon"));
            filter = text(json.get("filter"));
            for (Object other : list(json.get("also"))) also.add((String) other);
            icon = text(json.get("icon"));
            path = text(json.get("path"));
            story = text(json.get("story"));
            tag = (int) number(json.get("tag"));
            station = Boolean.TRUE.equals(json.get("station"));
            line = text(json.get("line"));
        }

        /** The filter it is listed under for a reader with these on, its own before its others; null when none is. */
        public String on(Set<String> filters) {
            if (filters.contains(filter)) return filter;
            for (String other : also) {
                if (filters.contains(other)) return other;
            }
            return null;
        }

        public boolean isTree() {
            return "tree".equals(kind);
        }
    }

    public static final class Point {
        public final String name;
        public final double lat;
        public final double lon;
        public final String key;

        Point(Map<?, ?> json) {
            name = text(json.get("name"));
            lat = number(json.get("lat"));
            lon = number(json.get("lon"));
            key = text(json.get("key"));
        }
    }

    public static final class Walk {
        public final String id;
        public final String title;
        public final double km;
        public final int minutes;
        public final int coins;
        public final String badge;
        public final String path;
        public final List<Point> stops = new ArrayList<>();
        public final List<Point> checkpoints = new ArrayList<>();

        Walk(Map<?, ?> json) {
            id = text(json.get("id"));
            title = text(json.get("title"));
            km = number(json.get("km"));
            minutes = (int) number(json.get("minutes"));
            coins = (int) number(json.get("coins"));
            badge = text(json.get("badge"));
            path = text(json.get("path"));
            for (Object stop : list(json.get("stops"))) stops.add(new Point((Map<?, ?>) stop));
            for (Object point : list(json.get("checkpoints"))) checkpoints.add(new Point((Map<?, ?>) point));
        }
    }

    /** How far out to look for trees before giving up: past the listed radius, for "the nearest beyond". */
    static final double TREE_SEARCH_RADIUS = 5_000;

    public final List<Town> towns = new ArrayList<>();
    public final double[][][] forest;
    public final List<Item> items = new ArrayList<>();
    public final List<Walk> walks = new ArrayList<>();
    private final Set<String> treeCells = new HashSet<>();

    private WidgetData(Map<?, ?> json) {
        for (Object town : list(json.get("towns"))) towns.add(new Town((Map<?, ?>) town));
        Object area = json.get("forest");
        forest = area instanceof Map ? rings(((Map<?, ?>) area).get("polygons")) : new double[0][][];
        for (Object item : list(json.get("items"))) items.add(new Item((Map<?, ?>) item));
        for (Object walk : list(json.get("walks"))) walks.add(new Walk((Map<?, ?>) walk));
        for (Object cell : list(json.get("treeCells"))) treeCells.add((String) cell);
    }

    /** The data, with the trees any state can need round {@code fix} added to {@link #items}. No fix, no trees. */
    public static WidgetData load(Source source, LocationFix fix) throws IOException {
        String text = source.read("widget-data.json");
        if (text == null) throw new IOException("No widget-data.json");
        WidgetData data = new WidgetData((Map<?, ?>) Json.parse(text));
        if (fix != null) {
            Map<String, List<Item>> tiles = data.treeTiles(source, fix.lat, fix.lon, 0, new HashMap<String, List<Item>>());
            for (List<Item> tile : tiles.values()) data.items.addAll(tile);
        }
        return data;
    }

    private static final class Cell {
        final String name;
        final double metres;

        Cell(String name, double metres) {
            this.name = name;
            this.metres = metres;
        }
    }

    /**
     * The tree tiles round a position, by cell name: every one within {@code atLeast} metres, and as far as it takes to
     * find two trees. A tile already in {@code held} is not read again.
     */
    Map<String, List<Item>> treeTiles(Source source, double lat, double lon, double atLeast, Map<String, List<Item>> held)
            throws IOException {
        Map<String, List<Item>> out = new LinkedHashMap<>();
        Set<String> unread = new HashSet<>(treeCells);
        // Nearest cell first, until no unread one can hold a tree nearer than the second nearest read (the list leaves
        // out a tree checked in at, so it needs two).
        List<Cell> cells = new ArrayList<>();
        for (String name : unread) {
            String[] parts = name.split("_");
            if (parts.length != 2) continue;
            double south = Integer.parseInt(parts[0]) / 100.0;
            double west = Integer.parseInt(parts[1]) / 100.0;
            double nearLat = Math.min(Math.max(lat, south), south + 0.01);
            double nearLon = Math.min(Math.max(lon, west), west + 0.01);
            cells.add(new Cell(name, Geo.metres(lat, lon, nearLat, nearLon)));
        }
        Collections.sort(cells, Comparator.<Cell>comparingDouble(c -> c.metres).thenComparing(c -> c.name));
        double[] nearest = {Double.POSITIVE_INFINITY, Double.POSITIVE_INFINITY};
        for (Cell cell : cells) {
            double enough = Double.isInfinite(nearest[1]) ? TREE_SEARCH_RADIUS : Math.max(nearest[1], AroundYou.LEAVE_RADIUS);
            if (cell.metres > Math.min(Math.max(enough, atLeast), TREE_SEARCH_RADIUS)) break;
            List<Item> tile = held.get(cell.name);
            if (tile == null) tile = read(source, unread, cell.name);
            out.put(cell.name, tile);
            for (Item tree : tile) {
                double metres = Geo.metres(lat, lon, tree.lat, tree.lon);
                if (metres < nearest[1]) {
                    nearest[1] = metres;
                    Arrays.sort(nearest);
                }
            }
        }
        return out;
    }

    private static List<Item> read(Source source, Set<String> unread, String name) throws IOException {
        List<Item> out = new ArrayList<>();
        // A tile that is not there just has no trees.
        if (!unread.remove(name)) return out;
        String text = source.read("trees/" + name + ".json");
        if (text == null) return out;
        for (Object item : list(((Map<?, ?>) Json.parse(text)).get("items"))) out.add(new Item((Map<?, ?>) item));
        return out;
    }

    private static String text(Object value) {
        return value instanceof String ? (String) value : null;
    }

    private static double number(Object value) {
        return value instanceof Double ? (Double) value : 0;
    }

    private static List<?> list(Object value) {
        return value instanceof List ? (List<?>) value : Collections.emptyList();
    }

    private static double[][][] rings(Object value) {
        List<?> rings = list(value);
        double[][][] out = new double[rings.size()][][];
        for (int i = 0; i < out.length; i++) {
            List<?> ring = list(rings.get(i));
            out[i] = new double[ring.size()][];
            for (int j = 0; j < ring.size(); j++) {
                List<?> point = list(ring.get(j));
                out[i][j] = new double[] {number(point.get(0)), number(point.get(1))};
            }
        }
        return out;
    }
}
