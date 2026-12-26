package uk.eppingforestfinds.core;

import java.util.ArrayList;
import java.util.List;

/** What one lock-screen card says, for Android's notification templates to lay out. */
public final class LockCard {
    public enum Segment { DONE, CURRENT, TODO }

    public enum Press {
        /** Opens the app at {@code url}. */
        OPEN,
        CHECK_IN,
        /** Turns the nearby card off. */
        STOP,
        /** Stops guiding to the picked place. */
        LEAVE_DESTINATION
    }

    public static final class Action {
        public final String label;
        public final Press press;
        public final String url;

        Action(String label, Press press, String url) {
            this.label = label;
            this.press = press;
            this.url = url;
        }
    }

    public String subText = "";
    public String title = "";
    public final List<String> lines = new ArrayList<>();
    /** The status bar's few characters, or null. */
    public String shortText;
    /** Whether to ask Android to promote it (a Live Update). */
    public boolean promoted;
    /** The walk is over: the card stays a while, with nothing running behind it. */
    public boolean finished;
    /** A picked place the reader is at. */
    public boolean arrived;
    public final List<Segment> segments = new ArrayList<>();
    public final List<Action> actions = new ArrayList<>();
    /** Where a tap on the card goes. */
    public String link = "eppingforestfinds://open/nearby";
    /** A picture's name in the widget data (icons/<icon>.png), or null. */
    public String icon;

    public String body() {
        StringBuilder out = new StringBuilder();
        for (String line : lines) {
            if (out.length() > 0) out.append('\n');
            out.append(line);
        }
        return out.toString();
    }

    /** Equal for two cards that look and act the same, so an unchanged one is not posted again. */
    public String signature() {
        StringBuilder out = new StringBuilder();
        out.append(subText).append('|').append(title).append('|').append(body()).append('|').append(shortText).append('|')
                .append(promoted).append(finished).append(segments).append(link).append(icon);
        for (Action action : actions) out.append('|').append(action.label).append(action.url);
        return out.toString();
    }
}
