package uk.eppingforestfinds.wear.logic;

/** Arriving at the place picked on the phone (DestinationLogic.swift). */
public final class DestinationGuide {
    public enum Kind { LOCATING, AWAY, ARRIVED }

    public static final class Sight {
        public final Kind kind;
        public final double metres;
        /** Buzz the wrist: once for each time the place is picked. */
        public final boolean tap;

        Sight(Kind kind, double metres, boolean tap) {
            this.kind = kind;
            this.metres = metres;
            this.tap = tap;
        }
    }

    /** The pick arrived at and not yet left, and the one last tapped for. */
    private Long arrivedAt;
    private Long tappedAt;

    public Sight look(Destination destination, Fix fix, long nowMs) {
        if (!Reach.isTrusted(fix, nowMs)) return new Sight(Kind.LOCATING, 0, false);
        double metres = fix.metresTo(destination.latitude, destination.longitude);
        if (arrivedAt != null && arrivedAt == destination.at && metres <= NearbyGuide.LEAVE_METRES) {
            return new Sight(Kind.ARRIVED, metres, false);
        }
        arrivedAt = null;
        if (!Reach.supportsAutoCheckIn(fix, nowMs) || metres > NearbyGuide.AT_TREE_METRES) {
            return new Sight(Kind.AWAY, metres, false);
        }
        arrivedAt = destination.at;
        boolean tap = tappedAt == null || tappedAt != destination.at;
        tappedAt = destination.at;
        return new Sight(Kind.ARRIVED, metres, tap);
    }

    /** True once arrived at this pick and not yet left, as of the last look. */
    public boolean hasArrived(Destination destination) {
        return arrivedAt != null && arrivedAt == destination.at;
    }
}
