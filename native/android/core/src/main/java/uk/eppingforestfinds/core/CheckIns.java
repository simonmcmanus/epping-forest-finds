package uk.eppingforestfinds.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * The stops checked in on a watch that the app has not yet acknowledged (spec/spec-native.md "Wear OS"), as the JSON
 * list the Android app keeps between launches. What ForestWatchPlugin.swift keeps in UserDefaults on iPhone.
 */
public final class CheckIns {
    public static final int MAX = 50;

    public static final class Entry {
        public final String walkId;
        /** Zero-based. */
        public final int stopIndex;
        /** Milliseconds since 1970; null when the watch did not say. */
        public final Long checkedAt;

        public Entry(String walkId, int stopIndex, Long checkedAt) {
            this.walkId = walkId;
            this.stopIndex = stopIndex;
            this.checkedAt = checkedAt;
        }

        private boolean matches(String walk, int stop, Long at) {
            return walkId.equals(walk) && stopIndex == stop && (checkedAt == null ? at == null : checkedAt.equals(at));
        }
    }

    private CheckIns() {}

    /** Oldest first. Nothing stored, or damaged, is an empty list. */
    public static List<Entry> parse(String stored) {
        List<Entry> entries = new ArrayList<>();
        if (stored == null) return entries;
        Object list;
        try {
            list = Json.parse(stored);
        } catch (IllegalArgumentException e) {
            return entries;
        }
        if (!(list instanceof List)) return entries;
        for (Object item : (List<?>) list) {
            if (!(item instanceof Map)) continue;
            Map<?, ?> map = (Map<?, ?>) item;
            Object walkId = map.get("walkId");
            Object stopIndex = map.get("stopIndex");
            Object checkedAt = map.get("checkedAt");
            if (!(walkId instanceof String) || ((String) walkId).isEmpty() || !(stopIndex instanceof Double)) continue;
            entries.add(new Entry((String) walkId, ((Double) stopIndex).intValue(),
                    checkedAt instanceof Double ? Long.valueOf(((Double) checkedAt).longValue()) : null));
        }
        return entries;
    }

    /** The list with this check-in as its newest. */
    public static String add(String stored, Entry entry) {
        List<Entry> entries = without(stored, entry.walkId, entry.stopIndex, entry.checkedAt);
        entries.add(entry);
        return write(entries.subList(Math.max(0, entries.size() - MAX), entries.size()));
    }

    /** The list once this check-in has been acknowledged. */
    public static String remove(String stored, String walkId, int stopIndex, Long checkedAt) {
        return write(without(stored, walkId, stopIndex, checkedAt));
    }

    private static List<Entry> without(String stored, String walkId, int stopIndex, Long checkedAt) {
        List<Entry> entries = new ArrayList<>();
        for (Entry entry : parse(stored)) if (!entry.matches(walkId, stopIndex, checkedAt)) entries.add(entry);
        return entries;
    }

    private static String write(List<Entry> entries) {
        StringBuilder out = new StringBuilder("[");
        for (Entry entry : entries) {
            if (out.length() > 1) out.append(',');
            out.append("{\"walkId\":");
            quote(out, entry.walkId);
            out.append(",\"stopIndex\":").append(entry.stopIndex);
            if (entry.checkedAt != null) out.append(",\"checkedAt\":").append(entry.checkedAt.longValue());
            out.append('}');
        }
        return out.append(']').toString();
    }

    private static void quote(StringBuilder out, String text) {
        out.append('"');
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 0x20) out.append(String.format("\\u%04x", (int) c));
            else out.append(c);
        }
        out.append('"');
    }
}
