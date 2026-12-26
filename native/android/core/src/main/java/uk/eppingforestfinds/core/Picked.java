package uk.eppingforestfinds.core;

import java.util.Collections;
import java.util.Map;

/**
 * A place picked in the app, as js/nearby-lockscreen.js hands it over (ForestDestination in ForestNearbyCard.swift): the
 * place, and the tree where it is a tagged one, so it can be verified even when the list does not hold it.
 */
public final class Picked {
    public static final long MAX_MS = 3 * 3_600_000L;

    /** {@code to.at} is when it was picked. */
    public final GuideState.Destination to;
    /** Null for anything but a tagged register tree. */
    public final NearbyList.Find tree;

    private Picked(GuideState.Destination to, NearbyList.Find tree) {
        this.to = to;
        this.tree = tree;
    }

    /** Throws IllegalArgumentException for anything that is not a picked place. */
    public static Picked parse(String json) {
        Map<?, ?> from = Values.object(json);
        if (from == null) throw new IllegalArgumentException("Bad place");
        String name = Values.text(from.get("name"));
        Double lat = Values.number(from.get("lat"));
        Double lon = Values.number(from.get("lon"));
        Long since = Values.whole(from.get("since"));
        if (name == null || lat == null || lon == null || since == null || !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) {
            throw new IllegalArgumentException("Bad place");
        }
        GuideState.Destination to = new GuideState.Destination(name, lat, lon, Values.text(from.get("icon")),
                Values.text(from.get("path")), since);
        return new Picked(to, NearbyList.tree(Collections.singletonList(from.get("tree"))));
    }
}
