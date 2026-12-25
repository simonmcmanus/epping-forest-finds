package uk.eppingforestfinds.wear.logic;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.ToIntFunction;

/** Which nearby find has the screen, and arriving at it (NearbyLogic.swift). */
public final class NearbyGuide {
    public static final double AT_TREE_METRES = Reach.AUTO_METRES;
    public static final double LEAVE_METRES = Reach.AUTO_LEAVE_METRES;

    public enum Kind { NOTHING, LOCATING, AWAY, AT }

    public static final class Sight {
        public final Kind kind;
        public final NearbyItem item;
        public final double metres;
        /** Buzz the wrist: once per find, on arriving. */
        public final boolean tap;

        Sight(Kind kind, NearbyItem item, double metres, boolean tap) {
            this.kind = kind;
            this.item = item;
            this.metres = metres;
            this.tap = tap;
        }
    }

    /** The find arrived at and not yet left. */
    private NearbyItem at;
    private final Set<String> tapped = new HashSet<>();

    /**
     * {@code items} are the source's, best first: a tree at hand comes first, else the best ranked. {@code coins} says
     * what a tree pays now.
     */
    public Sight look(List<NearbyItem> items, Fix fix, long nowMs, ToIntFunction<NearbyItem> coins) {
        if (!Reach.isTrusted(fix, nowMs)) return new Sight(Kind.LOCATING, null, 0, false);
        if (items.isEmpty()) return new Sight(Kind.NOTHING, null, 0, false);
        // Only a good fix says the walker is there.
        boolean good = Reach.supportsAutoCheckIn(fix, nowMs);
        NearbyItem tree = null;
        double treeMetres = AT_TREE_METRES;
        NearbyItem held = null;
        for (NearbyItem item : items) {
            double metres = fix.metresTo(item.lat, item.lon);
            if (good && item.isTree && metres <= treeMetres) {
                tree = item;
                treeMetres = metres;
            }
            if (at != null && item.id.equals(at.id)) held = item;
        }
        // The list holds only the nearest tree: a neighbour taking its place does not mean the walker has left this one.
        if (held == null && at != null && at.isTree && items.stream().anyMatch(item -> item.isTree)) {
            // It may have been verified on the phone since it was last listed.
            held = at.withCoins(coins.applyAsInt(at));
        }
        if (held != null) {
            double metres = fix.metresTo(held.lat, held.lon);
            if (metres <= LEAVE_METRES && (held.isTree || tree == null)) {
                // The newest copy seen: it outlives the list, and may since have been verified on the phone.
                at = held;
                return new Sight(Kind.AT, held, metres, false);
            }
        }
        at = null;
        NearbyItem first = tree != null ? tree : items.get(0);
        double metres = fix.metresTo(first.lat, first.lon);
        if (!good || metres > AT_TREE_METRES) return new Sight(Kind.AWAY, first, metres, false);
        at = first;
        return new Sight(Kind.AT, first, metres, tapped.add(first.id));
    }
}
