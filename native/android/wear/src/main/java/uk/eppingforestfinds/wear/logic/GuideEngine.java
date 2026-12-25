package uk.eppingforestfinds.wear.logic;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import uk.eppingforestfinds.core.GuideMode;

/**
 * Joins the walk, the picked place and the nearby finds to the watch's position (WalkModel.refresh, WalkModel.swift).
 * Which of a picked place, a walk and nearby has the screen is {@link GuideMode}'s rule. Main thread only.
 */
public final class GuideEngine {
    public enum Access {
        GRANTED, NOT_ASKED, APPROXIMATE, DENIED,
        /** Location is switched off for the whole watch. */
        OFF
    }

    /** What the watch knows right now. */
    public static final class Inputs {
        public Fix fix;
        /** The way the wearer faces, degrees from true north: the compass, else the direction of travel. */
        public Double facing;
        public Access access = Access.NOT_ASKED;
        /** The app is on screen. */
        public boolean active;
        public long nowMs;
    }

    public static final class Buzz {
        public enum Kind { CHECKED_IN, ARRIVED, CLOSER, COLDER }

        public final Kind kind;
        public final long delayMs;

        Buzz(Kind kind, long delayMs) {
            this.kind = kind;
            this.delayMs = delayMs;
        }
    }

    public WalkState walk;
    public Destination destination;
    /** What the phone sent of the reader's state, for the ranking; null before it has. */
    public String widgetState;
    private final NearbySource source;
    private final NearbyGuide finds = new NearbyGuide();
    private final DestinationGuide journey = new DestinationGuide();
    private final ApproachTaps taps = new ApproachTaps();
    private final Trend trend = new Trend();
    private Trend.Word trendWord;
    private final List<Buzz> buzzes = new ArrayList<>();
    private final Set<String> buzzed = new HashSet<>();
    private String target;
    private boolean inRange;
    private double arrowAngle;
    private Screen screen = new Screen(Screen.Kind.NEARBY_LOCATING);

    public GuideEngine(NearbySource source, WalkState walk) {
        this.source = source;
        this.walk = walk;
    }

    public Screen screen() {
        return screen;
    }

    /** The buzzes since the last call. */
    public List<Buzz> takeBuzzes() {
        List<Buzz> out = new ArrayList<>(buzzes);
        buzzes.clear();
        return out;
    }

    public void receiveWalk(WalkSnapshot snapshot) {
        if (snapshot == null) return;
        if (walk.snapshot == null || !walk.snapshot.walkId.equals(snapshot.walkId)) taps.reset();
        if (walk.receive(snapshot)) {
            taps.reset();
            buzzed.removeIf(key -> key.startsWith(snapshot.walkId + "#"));
            target = null;
        }
    }

    /** "I'm here". */
    public void checkIn(Inputs in) {
        Integer next = walk.nextStop();
        if (screen.kind != Screen.Kind.ARRIVED_STOP || next == null) return;
        if (walk.checkIn(next, in.fix, in.nowMs)) buzz(Buzz.Kind.CHECKED_IN, in.nowMs);
    }

    /** "Next stop". */
    public void showNextStop() {
        walk.justCheckedIn = null;
    }

    /** "End walk", and "Done" on a finished one. */
    public void endWalk() {
        walk.end();
        taps.reset();
    }

    /** Whether the watch should keep following with the screen off: a walk or a picked place still to get to. */
    public boolean wantsService(Inputs in) {
        if (in.access != Access.GRANTED) return false;
        boolean place = destination != null && destination.isCurrent(in.nowMs) && !journey.hasArrived(destination);
        return place || walk.isFollowing(in.nowMs);
    }

    /** When {@link #wantsService} will turn false by time alone, however long no fix arrives; null when it is false. */
    public Long serviceExpiresAt(Inputs in) {
        if (!wantsService(in)) return null;
        long end = 0;
        if (hasDestination(in.nowMs) && !journey.hasArrived(destination)) end = destination.at + Destination.LIFETIME_MS;
        if (walk.isFollowing(in.nowMs)) end = Math.max(end, walk.staleAt() + 1);
        return end;
    }

    /** One warmer or colder tap, if due. Call about once a second while the service runs. */
    public void tapOnApproach(Inputs in) {
        if (screen.kind != Screen.Kind.FOLLOWING && screen.kind != Screen.Kind.ARRIVED_STOP) return;
        Integer next = walk.nextStop();
        if (next == null || in.fix == null) return;
        WalkSnapshot.Item stop = walk.stops().get(next);
        ApproachTaps.Tap tap = taps.tap(walk.snapshot.walkId + "#" + stop.stopIndex, in.fix.metresTo(stop.lat, stop.lon), in.fix, in.nowMs);
        if (tap != null) buzzes.add(new Buzz(tap == ApproachTaps.Tap.CLOSER ? Buzz.Kind.CLOSER : Buzz.Kind.COLDER, 0));
    }

    private void buzz(Buzz.Kind kind, long nowMs) {
        buzzes.add(new Buzz(kind, taps.alert(nowMs)));
    }

    private void autoCheckIn(Inputs in) {
        if (walk.snapshot == null || walk.isStale(in.nowMs) || walk.isFinished() || in.access != Access.GRANTED) return;
        if (walk.autoCheckIn(in.fix, in.nowMs)) buzz(Buzz.Kind.CHECKED_IN, in.nowMs);
    }

    /** Works out the screen. */
    public Screen refresh(Inputs in) {
        // First, so that finishing the walk here shows at once.
        autoCheckIn(in);
        // A finished walk keeps the screen until "Done", so a held walk counts here.
        switch (GuideMode.of(hasDestination(in.nowMs), walk.isHeld(in.nowMs))) {
            case DESTINATION: screen = destinationScreen(in); break;
            case WALK: screen = walkScreen(in); break;
            default: screen = nearbyScreen(in);
        }
        return screen;
    }

    private boolean hasDestination(long nowMs) {
        return destination != null && destination.isCurrent(nowMs);
    }

    /** What is being walked to: a finished walk has nowhere left to go. */
    private GuideMode heading(long nowMs) {
        return GuideMode.of(hasDestination(nowMs), walk.isFollowing(nowMs));
    }

    private static Screen.Kind refused(Access access) {
        if (access == Access.DENIED || access == Access.OFF) return Screen.Kind.LOCATION_OFF;
        if (access == Access.APPROXIMATE) return Screen.Kind.PRECISE_OFF;
        return null;
    }

    private List<NearbyItem> nearby(Inputs in) {
        return source.near(in.fix.latitude, in.fix.longitude, widgetState, in.nowMs);
    }

    private Double arrow(Inputs in, double lat, double lon) {
        if (in.facing == null || in.fix == null) return null;
        double bearing = Geo.bearing(in.fix.latitude, in.fix.longitude, lat, lon);
        arrowAngle = Geo.unwrapped(bearing - in.facing, arrowAngle);
        return arrowAngle;
    }

    private void addAlsoNear(Screen out, Inputs in, double lat, double lon) {
        // Nobody sees it off screen, where the service still wakes on every fix.
        if (!in.active) return;
        NearbyItem also = AlsoNear.pick(nearby(in), out.name, lat, lon);
        if (also != null) out.rows.add(new Screen.Row(also, in.fix.metresTo(also.lat, also.lon)));
    }

    private Screen destinationScreen(Inputs in) {
        Screen.Kind refusal = refused(in.access);
        if (refusal != null) return new Screen(refusal);
        DestinationGuide.Sight sight = journey.look(destination, in.fix, in.nowMs);
        if (sight.tap) buzz(Buzz.Kind.ARRIVED, in.nowMs);
        Screen out = new Screen(sight.kind == DestinationGuide.Kind.LOCATING ? Screen.Kind.DEST_LOCATING
                : sight.kind == DestinationGuide.Kind.ARRIVED ? Screen.Kind.DEST_ARRIVED : Screen.Kind.DEST_AWAY);
        out.name = destination.name;
        out.icon = destination.icon;
        out.metres = sight.metres;
        if (sight.kind == DestinationGuide.Kind.AWAY) {
            out.arrow = arrow(in, destination.latitude, destination.longitude);
            addAlsoNear(out, in, destination.latitude, destination.longitude);
        } else if (sight.kind == DestinationGuide.Kind.ARRIVED && destination.isTree()) {
            out.item = source.treeAt(destination.latitude, destination.longitude, widgetState, in.nowMs);
        }
        return out;
    }

    private Screen walkScreen(Inputs in) {
        List<WalkSnapshot.Item> stops = walk.stops();
        int total = stops.size();
        Integer done = walk.justCheckedIn != null && walk.justCheckedIn < total ? walk.justCheckedIn : null;
        if (walk.isFinished()) {
            Screen out = new Screen(Screen.Kind.FINISHED);
            out.title = walk.snapshot.title;
            out.total = total;
            // The last stop has no "checked in" screen, so its story is told here.
            out.story = done == null ? null : stops.get(done).story;
            return out;
        }
        Integer next = walk.nextStop();
        if (done != null && next != null) {
            Screen out = new Screen(Screen.Kind.CHECKED_IN);
            out.number = done + 1;
            out.total = total;
            out.next = stops.get(next).name;
            out.story = stops.get(done).story;
            return out;
        }
        Screen.Kind refusal = refused(in.access);
        if (refusal != null) return new Screen(refusal);

        WalkSnapshot.Item stop = stops.get(next);
        String key = walk.snapshot.walkId + "#" + stop.stopIndex;
        if (!key.equals(target)) {
            target = key;
            inRange = false;
        }
        // A poor fix neither gains nor loses the stop.
        if (!Reach.isTrusted(in.fix, in.nowMs)) {
            Screen out = new Screen(Screen.Kind.WEAK_SIGNAL);
            out.name = stop.name;
            return out;
        }
        double metres = in.fix.metresTo(stop.lat, stop.lon);
        inRange = Reach.inRange(metres, inRange);
        Screen out = new Screen(inRange ? Screen.Kind.ARRIVED_STOP : Screen.Kind.FOLLOWING);
        out.name = stop.name;
        out.number = next + 1;
        out.total = total;
        out.metres = metres;
        if (inRange) {
            if (buzzed.add(key)) buzz(Buzz.Kind.ARRIVED, in.nowMs);
        } else {
            out.arrow = arrow(in, stop.lat, stop.lon);
            addAlsoNear(out, in, stop.lat, stop.lon);
        }
        return out;
    }

    private Screen nearbyScreen(Inputs in) {
        Screen.Kind refusal = refused(in.access);
        if (refusal != null) return new Screen(refusal);
        if (!Reach.isTrusted(in.fix, in.nowMs)) return new Screen(Screen.Kind.NEARBY_LOCATING);
        List<NearbyItem> items = nearby(in);
        if (items.isEmpty() && !source.isReady()) return new Screen(Screen.Kind.NEARBY_LOCATING);
        NearbyGuide.Sight sight = finds.look(items, in.fix, in.nowMs,
                tree -> source.treeCoins(tree, widgetState));
        if (sight.tap && in.active) buzz(Buzz.Kind.ARRIVED, in.nowMs);
        if (sight.kind == NearbyGuide.Kind.NOTHING) return new Screen(Screen.Kind.NEARBY_NOTHING);
        Screen out = new Screen(sight.kind == NearbyGuide.Kind.AT ? Screen.Kind.NEARBY_ARRIVED : Screen.Kind.NEARBY_FIND);
        out.item = sight.item;
        out.name = Words.findName(sight.item);
        out.icon = sight.item.icon;
        out.metres = sight.metres;
        if (sight.kind == NearbyGuide.Kind.AWAY) {
            out.arrow = arrow(in, sight.item.lat, sight.item.lon);
            for (NearbyItem item : items) {
                if (item.id.equals(sight.item.id)) continue;
                out.rows.add(new Screen.Row(item, in.fix.metresTo(item.lat, item.lon)));
                if (out.rows.size() == 2) break;
            }
        }
        return out;
    }

    /** The place or stop being walked to; null when there is none. */
    public String targetName(long nowMs) {
        GuideMode mode = heading(nowMs);
        if (mode == GuideMode.DESTINATION) return destination.name;
        if (mode != GuideMode.WALK) return null;
        Integer next = walk.nextStop();
        return next == null ? null : walk.stops().get(next).name;
    }

    /** What the tile should show for the screen as it stands. */
    public TileInfo tile(Inputs in) {
        String heading = screen.isNearby() ? "Near you" : "Heading to";
        String name = null;
        Double metres = null;
        Long until = null;
        GuideMode mode = heading(in.nowMs);
        if (mode == GuideMode.DESTINATION) {
            name = destination.name;
            until = destination.at + Destination.LIFETIME_MS;
            if (screen.kind == Screen.Kind.DEST_AWAY || screen.kind == Screen.Kind.DEST_ARRIVED) metres = screen.metres;
        } else if (mode == GuideMode.WALK) {
            Integer next = walk.nextStop();
            if (next != null) {
                WalkSnapshot.Item stop = walk.stops().get(next);
                name = stop.name;
                until = walk.staleAt() + 1;
                if (Reach.isTrusted(in.fix, in.nowMs)) metres = in.fix.metresTo(stop.lat, stop.lon);
            }
        } else if (screen.kind == Screen.Kind.NEARBY_FIND || screen.kind == Screen.Kind.NEARBY_ARRIVED) {
            name = screen.name;
            metres = screen.metres;
        }
        if (name == null || metres == null || !Reach.supportsAutoCheckIn(in.fix, in.nowMs)) {
            trend.reset();
            trendWord = null;
        } else {
            trendWord = trend.feed(name, metres, in.fix.speed);
        }
        return new TileInfo(heading, name, metres, trendWord, metres == null ? in.nowMs : in.fix.time, until);
    }
}
