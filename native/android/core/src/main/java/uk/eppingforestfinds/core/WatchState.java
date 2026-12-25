package uk.eppingforestfinds.core;

import java.util.List;

/**
 * The part of the reader's state the watch is sent: only what {@link WatchNearby} reads. Visits, the walk (sent on its
 * own) and the picked place (likewise) stay on the phone.
 */
public final class WatchState {
    private WatchState() {}

    /** The state JSON cut down, or null for none or anything unreadable. */
    public static String trim(String json) {
        GuideState state = GuideState.parse(json);
        if (state == null) return null;
        StringBuilder out = new StringBuilder("{");
        if (state.filters != null) strings(out.append("\"filters\":"), state.filters).append(',');
        out.append("\"walksMember\":").append(state.walksMember);
        // Verified trees only take a coin off the list: nothing to someone who cannot earn one.
        if (state.walksMember) strings(out.append(",\"verifiedTrees\":"), state.verifiedTrees);
        return out.append('}').toString();
    }

    private static StringBuilder strings(StringBuilder out, List<String> values) {
        out.append('[');
        for (int i = 0; i < values.size(); i++) {
            if (i > 0) out.append(',');
            out.append('"');
            for (char c : values.get(i).toCharArray()) {
                if (c == '"' || c == '\\') out.append('\\').append(c);
                else if (c < ' ') out.append(String.format("\\u%04x", (int) c));
                else out.append(c);
            }
            out.append('"');
        }
        return out.append(']');
    }
}
