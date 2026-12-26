package uk.eppingforestfinds.wear.logic;

import java.util.ArrayList;
import java.util.List;

/** What is on screen (WalkScreen, NearbyScreen and DestinationScreen, WalkModel.swift). */
public final class Screen {
    public enum Kind {
        LOCATION_OFF, PRECISE_OFF,
        FINISHED, CHECKED_IN, WEAK_SIGNAL, ARRIVED_STOP, FOLLOWING,
        NEARBY_NOTHING, NEARBY_LOCATING, NEARBY_FIND, NEARBY_ARRIVED,
        DEST_LOCATING, DEST_AWAY, DEST_ARRIVED
    }

    /** A find with its distance. */
    public static final class Row {
        public final NearbyItem item;
        public final double metres;

        public Row(NearbyItem item, double metres) {
            this.item = item;
            this.metres = metres;
        }
    }

    public final Kind kind;
    /** The stop, place or find the screen is about. */
    public String name;
    /** The walk's title on "Walk finished". */
    public String title;
    /** A reached stop's arrival story; null when there is none. */
    public String story;
    /** The next stop's name on "checked in". */
    public String next;
    /** The stop's number, from 1. */
    public int number;
    public int total;
    public double metres;
    /** Degrees from straight ahead; null when there is no heading to point from. */
    public Double arrow;
    /** The picture beside the name. */
    public String icon;
    /** The nearby find, or the tree standing at the picked place. */
    public NearbyItem item;
    /** Rows under the target: one "also near" when guiding, the next two finds off a walk. */
    public final List<Row> rows = new ArrayList<>();

    public Screen(Kind kind) {
        this.kind = kind;
    }

    public boolean isWalk() {
        return kind == Kind.FINISHED || kind == Kind.CHECKED_IN || kind == Kind.WEAK_SIGNAL || kind == Kind.ARRIVED_STOP
                || kind == Kind.FOLLOWING;
    }

    public boolean isDestination() {
        return kind == Kind.DEST_LOCATING || kind == Kind.DEST_AWAY || kind == Kind.DEST_ARRIVED;
    }

    public boolean isNearby() {
        return kind == Kind.NEARBY_NOTHING || kind == Kind.NEARBY_LOCATING || kind == Kind.NEARBY_FIND
                || kind == Kind.NEARBY_ARRIVED;
    }
}
