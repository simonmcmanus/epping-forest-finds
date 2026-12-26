package uk.eppingforestfinds.core;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.TimeZone;

/**
 * Builds what the widget shows (EFFWidgets/Core/Builder.swift, arranged as the approved Android design): a picked
 * destination beats a walk under way, which beats what is nearby.
 */
public final class AroundYou {
    /** A visit is within 10 m (js/visit-log.js VISIT_RADIUS_METRES); also how near a tree must be to verify it. */
    static final double VISIT_RADIUS = 10;
    /** A check-in still holds until this far away. */
    static final double LEAVE_RADIUS = 30;
    /** A fix less accurate than this checks nothing in. */
    static final double MAX_ACCURACY = 25;
    /** A fix less accurate than this (approximate location) has its distances said as "about". */
    static final double APPROXIMATE_ACCURACY = 100;
    /**
     * A tree still to verify pays a coin. How many depends on who else has checked, which neither the widget nor the watch
     * knows, so no surface may make a number of it.
     */
    static final int TREE_COINS = 1;
    static final long CHECK_IN_LIFETIME = 6L * 3_600_000L;
    static final long VERIFY_FIX_AGE = 5L * 60_000L;
    static final long OLD_FIX_AGE = 30L * 60_000L;
    static final double NEAR_FOREST = 500;
    static final double FAR_AWAY = 50_000;
    static final double NOTHING_RADIUS = 500;
    static final double WALK_OFFER_RADIUS = 3_000;
    static final double ON_WALK_RADIUS = 2_000;
    static final double STATION_WALK_RADIUS = 1_250;
    static final double DIRECT_LINE_RADIUS = 1_500;
    /** How far the reader must move towards or away from their place to read "Warmer" or "Colder". */
    public static final double TREND_METRES = 10;

    private static final String TREE_ICON = "icons/tree.png";
    private static final String STORIES_ICON = "icons/stories.png";
    private static final String WALK_ICON = "icons/walk-start.png";
    private static final String FILTERS_PATH = "/nearby/filter";

    private static final String[][] NOUNS = {
            {"trees", "tree", "trees"}, {"ponds_streams", "pond or stream", "ponds and streams"}, {"pubs", "pub", "pubs"},
            {"restaurants", "restaurant", "restaurants"}, {"cafes", "café", "cafés"}, {"shops", "shop", "shops"},
            {"bus", "bus stop", "bus stops"}, {"parking", "car park", "car parks"},
            {"historic", "historic site", "historic sites"}, {"plaques", "plaque", "plaques"},
            {"monuments", "monument", "monuments"}, {"ww2", "WWII site", "WWII sites"},
            {"churches", "church", "churches"}, {"campsites", "campsite", "campsites"}};
    /** Filters for live data the widget does not have: it can never say there are none of these. */
    private static final List<String> LIVE_FILTERS = Arrays.asList("cows", "events");

    /** Everything the content depends on. */
    public static final class Input {
        public GuideState state;
        /** The last position, or null. */
        public LocationFix fix;
        /** The position the reader was at before moving to {@code fix}, or null: warmer or colder. */
        public LocationFix before;
        public boolean locationAllowed = true;
        public long now;
        public TimeZone timeZone = TimeZone.getDefault();
        /** How many nearby rows fit, and how many "Also near" rows when heading somewhere. */
        public int nearbyRows = 6;
        public int alsoRows = 4;
    }

    private final Input in;
    private final WidgetData data;
    private final WidgetModel model = new WidgetModel();

    private AroundYou(WidgetData data, Input in) {
        this.data = data;
        this.in = in;
    }

    public static WidgetModel model(WidgetData.Source source, Input in) throws IOException {
        return model(WidgetData.load(source, in.locationAllowed ? in.fix : null), in);
    }

    /** As {@link #model(WidgetData.Source, Input)}, with data already loaded round {@code in.fix}. */
    public static WidgetModel model(WidgetData data, Input in) {
        return new AroundYou(data, in).build(in.locationAllowed ? in.fix : null);
    }

    private WidgetModel build(LocationFix fix) {
        GuideMode mode = GuideMode.of(in.state, in.now);
        List<Nearby.Near> near = fix == null ? Collections.<Nearby.Near>emptyList() : Nearby.sorted(data.items, fix.lat, fix.lon);
        // An old position guides nowhere: it is where the reader was, whatever they were doing (Builder.located).
        if (fix != null && in.now - fix.at > OLD_FIX_AGE) {
            lastSeen(fix, near);
        } else if (mode == GuideMode.DESTINATION) {
            destination(fix, near);
        } else if (fix == null) {
            noLocation();
        } else {
            WidgetData.Walk walk = mode == GuideMode.WALK ? walkUnderWay(fix) : null;
            if (walk != null) onWalk(fix, walk, near);
            else located(fix, near);
        }
        return model;
    }

    private boolean member() {
        return in.state != null && in.state.walksMember;
    }

    private GuideState.Visit visit(String key) {
        return in.state == null ? null : in.state.visits.get(key);
    }

    /** "live", "as of 10:42", or with the day when it was not today. */
    private String asOf(LocationFix fix) {
        if (fix.isLive(in.now)) return "live";
        String day = Format.day(fix.at, in.now, in.timeZone);
        String clock = Format.clock(fix.at, in.timeZone);
        return "as of " + (day.equals("today") ? clock : day + ", " + clock);
    }

    /** What a verify of this find pays this reader: coins are for walks members, once a tree. */
    static int coins(WidgetData.Item item, GuideState state) {
        return item.isTree() ? treeCoins(item.key, state) : 0;
    }

    /** As {@link #coins}, for a tree known by its key alone. */
    static int treeCoins(String key, GuideState state) {
        return state != null && state.walksMember && !state.verifiedTrees.contains(key) ? TREE_COINS : 0;
    }

    private static WidgetModel.Row linkRow(String icon, String title, String detail, String path) {
        WidgetModel.Row row = new WidgetModel.Row();
        row.icon = icon;
        row.title = title;
        row.shortTitle = title;
        row.detail = detail;
        row.path = path;
        return row;
    }

    /** Only a fresh, accurate fix can say "Here" or offer Verify. */
    private boolean precise(LocationFix fix) {
        return fix.accuracy >= 0 && fix.accuracy <= MAX_ACCURACY && in.now - fix.at <= VERIFY_FIX_AGE;
    }

    private static boolean approximate(LocationFix fix) {
        return fix.accuracy > APPROXIMATE_ACCURACY;
    }

    private static String distance(double metres, LocationFix fix) {
        if (!approximate(fix)) return Format.distance(metres);
        return metres <= VISIT_RADIUS ? "Close by" : "about " + Format.distance(metres);
    }

    /** How far the walk's next stop or the picked place is. */
    private String travel(double metres, LocationFix fix) {
        if (approximate(fix)) return metres <= VISIT_RADIUS ? "Close by" : "about " + Format.travel(metres);
        return metres <= VISIT_RADIUS && !precise(fix) ? "< 10 m" : Format.travel(metres);
    }

    private WidgetModel.Row row(Nearby.Near near, LocationFix fix) {
        boolean precise = precise(fix);
        String detail = near.metres > VISIT_RADIUS || approximate(fix) ? distance(near.metres, fix) : precise ? "Here" : "< 10 m";
        WidgetModel.Row row = linkRow(near.item.icon, Format.name(near.item), detail, near.item.path);
        row.shortTitle = Format.shortName(near.item);
        row.coins = coins(near.item, in.state);
        row.verify = row.coins > 0 && near.metres <= VISIT_RADIUS && precise;
        return row;
    }

    private static WidgetModel.Banner banner(String icon, String title, String text, String button, String path) {
        WidgetModel.Banner banner = new WidgetModel.Banner();
        banner.icon = icon;
        banner.title = title;
        banner.text = text;
        banner.button = button == null ? null : new WidgetModel.Action(button, path);
        banner.path = path;
        return banner;
    }

    private WidgetModel.Banner signInBanner() {
        return member() ? null : banner(null, "Walks and coins", "Sign in to the beta to see walks and earn coins.",
                "Sign in", "/community");
    }

    private void small(String caption, String icon, String title, String detail) {
        model.small.caption = caption;
        model.small.icon = icon;
        model.small.title = title;
        model.small.detail = detail;
        model.small.path = model.path;
    }

    private void heading(String title, String caption, String end) {
        model.title = title;
        model.caption = caption;
        model.captionEnd = end;
        model.shortCaption = caption;
        model.shortCaptionEnd = end;
    }

    // Heading somewhere.

    private void alsoNear(LocationFix fix, List<Nearby.Near> near, double lat, double lon, String key) {
        Set<String> excluding = new HashSet<>();
        if (key != null) excluding.add(key);
        // The place being walked to is not also near.
        for (Nearby.Near entry : near) {
            if (Geo.metres(lat, lon, entry.item.lat, entry.item.lon) <= VISIT_RADIUS && !entry.item.isTree()) {
                excluding.add(entry.item.key);
            }
        }
        for (Nearby.Near pick : Nearby.listed(near, Nearby.filters(in.state), excluding, in.alsoRows)) {
            model.rows.add(row(pick, fix));
        }
    }

    private void destination(LocationFix fix, List<Nearby.Near> near) {
        GuideState.Destination place = in.state.destination;
        model.kind = WidgetModel.Kind.DESTINATION;
        model.path = place.path != null && place.path.startsWith("/") ? place.path : "/nearby";
        WidgetModel.Target target = new WidgetModel.Target();
        target.name = place.name;
        target.path = model.path;
        target.icon = place.icon != null ? "icons/" + place.icon + ".png" : TREE_ICON;
        // The app's own item for the place, known by its link: its picture, and never listed as also near.
        String key = null;
        for (WidgetData.Item item : data.items) {
            if (item.path == null || !item.path.equals(place.path)) continue;
            key = item.key;
            target.icon = item.icon;
        }
        model.target = target;
        model.action = new WidgetModel.Action("Open the map", model.path);
        heading(null, "Heading to", "");
        if (fix == null) {
            target.meta = in.locationAllowed ? "Waiting for your location" : "Location is off";
            target.longMeta = target.meta;
        } else {
            double metres = Geo.metres(fix.lat, fix.lon, place.lat, place.lon);
            target.meta = travel(metres, fix);
            target.longMeta = target.meta;
            if (fix.isLive(in.now) && in.before != null && !approximate(fix) && !approximate(in.before)) {
                double gained = Geo.metres(in.before.lat, in.before.lon, place.lat, place.lon) - metres;
                if (gained >= TREND_METRES) target.longMeta += " · Warmer";
                else if (gained <= -TREND_METRES) target.longMeta += " · Colder";
            }
            model.captionEnd = " · " + asOf(fix);
            model.shortCaptionEnd = model.captionEnd;
            alsoNear(fix, near, place.lat, place.lon, key);
        }
        small("Heading to", target.icon, target.name, target.meta);
    }

    /** The walk under way, while within 2 km of one of its stops and with a stop left to reach. */
    private WidgetData.Walk walkUnderWay(LocationFix fix) {
        GuideState.ActiveWalk active = in.state.activeWalk;
        for (WidgetData.Walk walk : data.walks) {
            if (!walk.id.equals(active.id) || nextStop(walk) < 0) continue;
            for (WidgetData.Point stop : walk.stops) {
                if (Geo.metres(fix.lat, fix.lon, stop.lat, stop.lon) <= ON_WALK_RADIUS) return walk;
            }
        }
        return null;
    }

    private int nextStop(WidgetData.Walk walk) {
        for (int i = 0; i < walk.stops.size(); i++) {
            if (!in.state.activeWalk.reached.contains(i)) return i;
        }
        return -1;
    }

    private void onWalk(LocationFix fix, WidgetData.Walk walk, List<Nearby.Near> near) {
        int next = nextStop(walk);
        WidgetData.Point stop = walk.stops.get(next);
        double metres = Geo.metres(fix.lat, fix.lon, stop.lat, stop.lon);
        String of = "stop " + (next + 1) + " of " + walk.stops.size();
        model.kind = WidgetModel.Kind.WALK;
        model.path = walk.path;
        WidgetModel.Target target = new WidgetModel.Target();
        target.icon = walk.badge;
        target.name = Format.stopName(stop.name);
        target.meta = travel(metres, fix);
        target.longMeta = target.meta + " · Stop " + (next + 1) + " of " + walk.stops.size();
        target.path = walk.path;
        model.target = target;
        heading(null, Format.walkTitle(walk.title), " · " + asOf(fix));
        model.shortCaptionEnd = " · " + of + model.captionEnd;
        for (int i = 0; i < walk.stops.size(); i++) {
            model.steps.add(in.state.activeWalk.reached.contains(i) ? WidgetModel.Step.DONE
                    : i == next ? WidgetModel.Step.CURRENT : WidgetModel.Step.TODO);
        }
        model.action = new WidgetModel.Action("Continue the walk", walk.path);
        alsoNear(fix, near, stop.lat, stop.lon, null);
        small("Stop " + (next + 1) + " of " + walk.stops.size(), target.icon, target.name, target.meta);
    }

    // No location.

    private void noLocation() {
        boolean off = !in.locationAllowed;
        model.kind = off ? WidgetModel.Kind.LOCATION_OFF : WidgetModel.Kind.NO_FIX;
        String subtitle = off ? "Location is off for this widget" : "Waiting for your location";
        heading("Nearby", subtitle, "");
        if (member()) model.rows.add(linkRow(WALK_ICON, "Walks", "Browse all walks", "/walks"));
        model.rows.add(linkRow(STORIES_ICON, "Stories", "Browse the Forest's stories", "/nearby"));
        for (WidgetModel.Row row : model.rows) row.twoLines = true;
        if (off) {
            String around = member() ? "places, coins and walks" : "places";
            model.banner = banner(null, "See what's near you", "Allow location to get " + around + " around you.",
                    "Turn on", "/nearby");
        }
        small("Nearby", TREE_ICON, off ? "Location is off" : "Nearby",
                off ? "Tap to turn on location" : subtitle);
    }

    // With a position.

    private WidgetData.Town town(double lat, double lon) {
        for (WidgetData.Town town : data.towns) {
            if (Geo.contains(town.polygons, lat, lon)) return town;
        }
        return null;
    }

    private void located(LocationFix fix, List<Nearby.Near> near) {
        WidgetData.Town town = town(fix.lat, fix.lon);
        double toForest = Geo.metresTo(data.forest, fix.lat, fix.lon);
        boolean away = town == null && toForest > NEAR_FOREST;
        if (away && toForest > FAR_AWAY) far(fix, near);
        else if (away) away(fix, toForest, near);
        else around(fix, town, toForest, near);
    }

    /** The recorded check-in the reader is still at: a place before a tree, then the nearest. */
    private Nearby.Near checkedIn(LocationFix fix, List<Nearby.Near> near) {
        if (fix.accuracy < 0 || fix.accuracy > MAX_ACCURACY) return null;
        Nearby.Near found = null;
        for (Nearby.Near entry : near) {
            if (entry.metres > LEAVE_RADIUS) break;
            GuideState.Visit visit = visit(entry.item.key);
            if (entry.item.station || visit == null || visit.count <= 0 || visit.lastAt == null
                    || in.now - visit.lastAt > CHECK_IN_LIFETIME) continue;
            if (!entry.item.isTree()) return entry;
            if (found == null) found = entry;
        }
        return found;
    }

    private void addSmallNearby(String place, LocationFix fix, String fallback) {
        WidgetModel.Row pick = null;
        for (WidgetModel.Row row : model.rows) {
            if (pick == null || (pick.coins == 0 && row.coins > 0)) pick = row;
        }
        String caption = place + " · " + (fix.isLive(in.now) ? "live" : Format.clock(fix.at, in.timeZone));
        if (pick == null) {
            small(caption, TREE_ICON, "Nothing close by", fallback);
        } else {
            small(caption, pick.icon, pick.title, pick.detail);
            model.small.coins = pick.coins;
            model.small.path = pick.path;
        }
    }

    private void around(LocationFix fix, WidgetData.Town town, double toForest, List<Nearby.Near> near) {
        Nearby.Near checked = checkedIn(fix, near);
        Set<String> filters = Nearby.filters(in.state);
        Set<String> excluding = new HashSet<>();
        if (checked != null) excluding.add(checked.item.key);
        boolean inTown = town != null && (checked != null || toForest > 0 || "high-beach".equals(town.slug));
        String title = inTown ? town.name : toForest == 0 ? "Epping Forest" : "Near the Forest";

        // With only live filters on there is nothing the widget could truthfully call missing.
        Set<String> known = new LinkedHashSet<>(filters);
        known.removeAll(LIVE_FILTERS);
        boolean nothing = checked == null && (filters.isEmpty() || !known.isEmpty());
        for (Nearby.Near entry : near) {
            if (!nothing || entry.metres > Nearby.STATION_RADIUS) break;
            if (entry.item.on(filters) != null && !excluding.contains(entry.item.key)
                    && (entry.item.station || entry.metres <= NOTHING_RADIUS)) nothing = false;
        }
        if (nothing) {
            nothingMatches(fix, title, near, filters, known);
            return;
        }

        model.kind = WidgetModel.Kind.NEARBY;
        String asOf = asOf(fix);
        if (checked != null) {
            heading(title, "✓ Checked in at " + Format.name(checked.item), " · " + asOf);
            // The header's tap, and the small size with nothing else to list, open the place checked in at.
            model.path = checked.item.path;
        } else {
            heading(title, "Nearby", " · " + asOf);
            model.shortCaption = "";
            model.shortCaptionEnd = asOf;
        }
        for (Nearby.Near pick : Nearby.withStation(near, filters, excluding, in.nearbyRows)) model.rows.add(row(pick, fix));
        model.banner = member() ? walkOffer(nearestWalk(fix.lat, fix.lon), "Start") : signInBanner();
        addSmallNearby(title, fix, "Open the app");
    }

    private void nothingMatches(LocationFix fix, String title, List<Nearby.Near> near, Set<String> filters, Set<String> known) {
        model.kind = WidgetModel.Kind.NOTHING_MATCHES;
        List<String> many = new ArrayList<>();
        for (String[] noun : NOUNS) {
            if (known.contains(noun[0])) many.add(noun[2]);
        }
        boolean brief = !many.isEmpty() && many.size() == known.size() && many.size() <= 3;
        String subtitle = filters.isEmpty() ? "No filters are on"
                : brief ? "No " + Format.joined(many, "or") + " within 500 m"
                : known.size() < filters.size() ? "No places in your filters within 500 m"
                : "Nothing in your filters within 500 m";
        heading(title, subtitle, "");
        model.captionEnd = " · " + asOf(fix);
        model.shortCaptionEnd = model.captionEnd;
        Nearby.Near nearest = null;
        for (Nearby.Near entry : near) {
            if (entry.item.on(filters) != null && entry.metres <= FAR_AWAY) {
                nearest = entry;
                break;
            }
        }
        String smallDetail = subtitle;
        if (nearest != null) {
            String noun = "match";
            if (nearest.item.station) noun = "station";
            else {
                for (String[] entry : NOUNS) {
                    if (entry[0].equals(nearest.item.on(filters))) noun = entry[1];
                }
            }
            WidgetModel.Row row = row(nearest, fix);
            row.title = "Nearest " + noun + ": " + row.title;
            row.shortTitle = row.title;
            model.rows.add(row);
            smallDetail = "Nearest " + noun + " " + row.detail;
        }
        String listing = brief ? "Listing " + Format.joined(many, "and") + "." : "Listing your chosen filters.";
        model.banner = banner(null, nearest == null ? "Nothing matches" : "Nothing else matches",
                filters.isEmpty() ? "Choose your filters in the app." : listing, "Change filters", FILTERS_PATH);
        small(title + " · " + (fix.isLive(in.now) ? "live" : Format.clock(fix.at, in.timeZone)), TREE_ICON,
                "Nothing matches", smallDetail);
        model.small.path = FILTERS_PATH;
    }

    // Walks on offer. A start-only trail has no stops to draw, so is not offered.

    private WidgetData.Walk nearestWalk(double lat, double lon) {
        WidgetData.Walk best = null;
        double bestMetres = WALK_OFFER_RADIUS;
        for (WidgetData.Walk walk : data.walks) {
            if (walk.stops.size() < 2) continue;
            double metres = Geo.metres(lat, lon, walk.stops.get(0).lat, walk.stops.get(0).lon);
            if (metres < bestMetres || (metres == bestMetres && (best == null || walk.id.compareTo(best.id) < 0))) {
                best = walk;
                bestMetres = metres;
            }
        }
        return best;
    }

    private WidgetModel.Banner walkOffer(WidgetData.Walk walk, String button) {
        if (walk == null) return null;
        return banner(walk.badge, Format.walkTitle(walk.title),
                Format.distance(walk.km * 1000) + " · " + Format.duration(walk.minutes), button, walk.path);
    }

    // An old position.

    private void lastSeen(LocationFix fix, List<Nearby.Near> near) {
        model.kind = WidgetModel.Kind.LAST_SEEN;
        WidgetData.Town town = town(fix.lat, fix.lon);
        double toForest = Geo.metresTo(data.forest, fix.lat, fix.lon);
        String where = town != null ? "in " + town.name : toForest == 0 ? "in the Forest"
                : toForest <= NEAR_FOREST ? "near the Forest" : "away from the Forest";
        heading("Last seen " + where, asOf(fix), "");
        for (Nearby.Near pick : Nearby.withStation(near, Nearby.filters(in.state), Collections.<String>emptySet(), in.nearbyRows)) {
            model.rows.add(row(pick, fix));
        }
        model.banner = banner(null, "Distances may be out", "Tap the arrow to update.", null, "/nearby");
        addSmallNearby("Last seen", fix, "Distances may be out");
        // The small size has no other room to say the position is old.
        String day = Format.day(fix.at, in.now, in.timeZone);
        model.small.caption = "Last seen · " + (day.equals("today") ? Format.clock(fix.at, in.timeZone) : day);
    }

    // Away from the Forest.

    private static final class Visited {
        final WidgetData.Item item;
        final long lastAt;

        Visited(WidgetData.Item item, long lastAt) {
            this.item = item;
            this.lastAt = lastAt;
        }
    }

    private List<Visited> visited() {
        List<Visited> out = new ArrayList<>();
        for (WidgetData.Item item : data.items) {
            GuideState.Visit visit = visit(item.key);
            if (visit != null && visit.count > 0) out.add(new Visited(item, visit.lastAt == null ? 0 : visit.lastAt));
        }
        Collections.sort(out, Comparator.<Visited>comparingLong(v -> -v.lastAt).thenComparing(v -> v.item.key));
        return out;
    }

    /** Whether a tree that is not loaded, so cannot be named, was visited after {@code time}. */
    private boolean unnamedTreeVisit(long time) {
        if (in.state == null) return false;
        Set<String> loaded = new HashSet<>();
        for (WidgetData.Item item : data.items) loaded.add(item.key);
        for (java.util.Map.Entry<String, GuideState.Visit> entry : in.state.visits.entrySet()) {
            GuideState.Visit visit = entry.getValue();
            if (entry.getKey().startsWith("tree:") && visit.count > 0 && visit.lastAt != null && visit.lastAt > time
                    && !loaded.contains(entry.getKey())) return true;
        }
        return false;
    }

    private void away(LocationFix fix, double metres, List<Nearby.Near> near) {
        model.kind = WidgetModel.Kind.AWAY;
        String distance = Format.roughDistance(metres);
        boolean central = false;
        List<Nearby.Near> stations = new ArrayList<>();
        for (Nearby.Near entry : near) {
            if (!entry.item.station) continue;
            stations.add(entry);
            if (entry.metres <= DIRECT_LINE_RADIUS && onCentral(entry.item)) central = true;
        }
        heading("Forest is " + distance + " away", central ? "Direct on the Central line" : "", "");
        model.captionEnd = (central ? " · " : "") + asOf(fix);
        model.shortCaptionEnd = model.captionEnd;

        // The station to arrive at: the nearest Central line one with a walk starting close by, else the nearest with
        // one, else the nearest by the Forest.
        Nearby.Near arrive = null;
        WidgetData.Walk walk = null;
        double toWalk = 0;
        if (member()) {
            List<Nearby.Near> order = new ArrayList<>();
            for (Nearby.Near station : stations) {
                if (onCentral(station.item)) order.add(station);
            }
            order.addAll(stations);
            for (Nearby.Near station : order) {
                WidgetData.Walk closest = null;
                double best = Double.POSITIVE_INFINITY;
                for (WidgetData.Walk candidate : data.walks) {
                    if (candidate.stops.size() < 2) continue;
                    WidgetData.Point start = candidate.stops.get(0);
                    double from = Geo.metres(station.item.lat, station.item.lon, start.lat, start.lon);
                    if (from < best || (from == best && candidate.id.compareTo(closest.id) < 0)) {
                        closest = candidate;
                        best = from;
                    }
                }
                if (closest != null && best <= STATION_WALK_RADIUS) {
                    arrive = station;
                    walk = closest;
                    toWalk = best;
                    break;
                }
            }
        }
        if (arrive == null) {
            for (Nearby.Near station : stations) {
                if (Geo.metresTo(data.forest, station.item.lat, station.item.lon) <= 1_000) {
                    arrive = station;
                    break;
                }
            }
            if (arrive == null && !stations.isEmpty()) arrive = stations.get(0);
        }
        if (arrive != null) {
            String detail = walk != null ? "A walk starts " + Format.walkingTime(toWalk) + " from here"
                    : distance(arrive.metres, fix) + " away";
            model.rows.add(linkRow(arrive.item.icon, Format.name(arrive.item), detail, arrive.item.path));
        }
        for (Visited last : visited()) {
            if (last.item.station) continue;
            // Never call an older place the last visit when a tree was visited since.
            if (!unnamedTreeVisit(last.lastAt)) {
                model.rows.add(linkRow(STORIES_ICON, Format.name(last.item),
                        "Your last visit · " + Format.day(last.lastAt, in.now, in.timeZone), last.item.path));
            }
            break;
        }
        for (WidgetModel.Row row : model.rows) row.twoLines = true;
        if (member()) {
            if (walk == null) {
                for (WidgetData.Walk candidate : data.walks) {
                    if (candidate.stops.size() > 1) {
                        walk = candidate;
                        break;
                    }
                }
            }
            model.banner = walkOffer(walk, "View");
        } else {
            model.banner = signInBanner();
        }
        small("Epping Forest", TREE_ICON, "Forest " + distance,
                central ? "Direct on the Central line" : arrive == null ? "" : Format.name(arrive.item));
    }

    private static boolean onCentral(WidgetData.Item item) {
        return item.line != null && item.line.contains("Central");
    }

    private void far(LocationFix fix, List<Nearby.Near> near) {
        model.kind = WidgetModel.Kind.FAR_AWAY;
        heading("Epping Forest", "Over 50 km away", "");
        model.captionEnd = " · " + asOf(fix);
        model.shortCaptionEnd = model.captionEnd;
        List<WidgetData.Item> stories = new ArrayList<>();
        for (WidgetData.Item item : data.items) {
            if (item.story != null && !item.story.isEmpty() && item.on(Nearby.filters(in.state)) != null) stories.add(item);
        }
        Collections.sort(stories, Comparator.comparing(item -> item.key));
        if (!stories.isEmpty()) {
            // A different story each day.
            WidgetData.Item story = stories.get((int) ((in.now / 86_400_000L) % stories.size()));
            WidgetModel.Row told = linkRow(STORIES_ICON, "A story from the Forest", story.story, story.path);
            told.whole = true;
            model.rows.add(told);
        }
        model.rows.add(member() ? linkRow(WALK_ICON, "Plan a visit", "Walks from Forest stations", "/walks")
                : linkRow(STORIES_ICON, "Plan a visit", "Places to see in the Forest", "/nearby"));
        for (WidgetModel.Row row : model.rows) row.twoLines = true;

        Set<String> seen = new LinkedHashSet<>();
        List<Visited> visits = visited();
        // Places before trees: a tree's name says little on its own.
        for (Visited visit : visits) {
            if (!visit.item.station && !visit.item.isTree()) seen.add(Format.name(visit.item));
        }
        for (Visited visit : visits) {
            if (!visit.item.station && visit.item.isTree()) seen.add(Format.name(visit.item));
        }
        List<String> names = new ArrayList<>(seen);
        if (names.isEmpty()) {
            model.banner = signInBanner();
        } else {
            int others = names.size() - 2;
            String text = others > 0 ? names.get(0) + ", " + names.get(1) + " and " + others + " other "
                    + (others == 1 ? "place" : "places") + "." : Format.joined(names, "and") + ".";
            model.banner = banner(null, "Your Forest so far", text, null, "/nearby");
        }
        small("Epping Forest", TREE_ICON, "Epping Forest", "Over 50 km away");
    }
}
