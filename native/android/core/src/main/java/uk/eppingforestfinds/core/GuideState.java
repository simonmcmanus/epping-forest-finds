package uk.eppingforestfinds.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * What the app last sent (js/widget-state.js; spec/spec-native.md "Widget state"), as AppState in
 * EFFWidgets/Core/WidgetInputs.swift, plus the destination picked in the app. Times are milliseconds since 1970.
 */
public final class GuideState {
    public static final class Visit {
        public final int count;
        /** Null when not recorded. */
        public final Long lastAt;

        Visit(int count, Long lastAt) {
            this.count = count;
            this.lastAt = lastAt;
        }
    }

    public static final class ActiveWalk {
        public final String id;
        /** Zero-based stop indexes. */
        public final List<Integer> reached;
        /** When the first stop was reached; null when not recorded. */
        public final Long startedAt;

        ActiveWalk(String id, List<Integer> reached, Long startedAt) {
            this.id = id;
            this.reached = Collections.unmodifiableList(reached);
            this.startedAt = startedAt;
        }
    }

    /** The place the reader picked to be taken to. */
    public static final class Destination {
        /** The item's key, name, picture and app path; all but the name may be null. */
        public final String key;
        public final String name;
        public final double lat;
        public final double lon;
        public final String icon;
        public final String path;
        public final Long pickedAt;

        Destination(String key, String name, double lat, double lon, String icon, String path, Long pickedAt) {
            this.key = key;
            this.name = name;
            this.lat = lat;
            this.lon = lon;
            this.icon = icon;
            this.path = path;
            this.pickedAt = pickedAt;
        }
    }

    public final int schema;
    public final Long updatedAt;
    /** Null when not sent (the reader's surface then uses the app's default filters); empty is a choice of none. */
    public final List<String> filters;
    public final boolean walksMember;
    public final Map<String, Visit> visits;
    public final ActiveWalk activeWalk;
    public final List<String> verifiedTrees;
    public final Destination destination;

    private GuideState(Map<?, ?> json) {
        Long version = whole(json.get("schema"));
        schema = version == null ? 0 : version.intValue();
        updatedAt = whole(json.get("updatedAt"));
        filters = json.get("filters") instanceof List ? strings(json.get("filters")) : null;
        walksMember = Boolean.TRUE.equals(json.get("walksMember"));
        visits = visits(json.get("visits"));
        activeWalk = activeWalk(json.get("activeWalk"));
        verifiedTrees = strings(json.get("verifiedTrees"));
        destination = destination(json.get("destination"));
    }

    /** Null for no state or anything that is not a JSON object. A field of the wrong shape reads as absent. */
    public static GuideState parse(String json) {
        if (json == null) return null;
        try {
            Object value = Json.parse(json);
            return value instanceof Map ? new GuideState((Map<?, ?>) value) : null;
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }

    private static Long whole(Object value) {
        return value instanceof Double ? ((Double) value).longValue() : null;
    }

    private static String text(Object value) {
        return value instanceof String ? (String) value : null;
    }

    private static List<String> strings(Object value) {
        List<String> out = new ArrayList<>();
        if (value instanceof List) {
            for (Object entry : (List<?>) value) {
                if (entry instanceof String) out.add((String) entry);
            }
        }
        return Collections.unmodifiableList(out);
    }

    private static Map<String, Visit> visits(Object value) {
        Map<String, Visit> out = new LinkedHashMap<>();
        if (value instanceof Map) {
            for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                if (!(entry.getValue() instanceof Map)) continue;
                Map<?, ?> visit = (Map<?, ?>) entry.getValue();
                Long count = whole(visit.get("count"));
                if (count != null) out.put((String) entry.getKey(), new Visit(count.intValue(), whole(visit.get("lastAt"))));
            }
        }
        return Collections.unmodifiableMap(out);
    }

    private static ActiveWalk activeWalk(Object value) {
        if (!(value instanceof Map)) return null;
        Map<?, ?> walk = (Map<?, ?>) value;
        String id = text(walk.get("id"));
        if (id == null) return null;
        List<Integer> reached = new ArrayList<>();
        if (walk.get("reached") instanceof List) {
            for (Object stop : (List<?>) walk.get("reached")) {
                Long index = whole(stop);
                if (index != null) reached.add(index.intValue());
            }
        }
        return new ActiveWalk(id, reached, whole(walk.get("startedAt")));
    }

    private static Destination destination(Object value) {
        if (!(value instanceof Map)) return null;
        Map<?, ?> place = (Map<?, ?>) value;
        String name = text(place.get("name"));
        Object lat = place.get("lat");
        Object lon = place.get("lon");
        // Nowhere to point without a position on the globe.
        if (name == null || !(lat instanceof Double) || !(lon instanceof Double)) return null;
        double latitude = (Double) lat;
        double longitude = (Double) lon;
        if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) return null;
        return new Destination(text(place.get("key")), name, latitude, longitude, text(place.get("icon")),
                text(place.get("path")), whole(place.get("pickedAt")));
    }
}
