package uk.eppingforestfinds.core;

import java.util.ArrayList;
import java.util.List;

/** Everything a surface draws. Strings are final; views add no logic beyond "draw it if it is there". */
public final class WidgetModel {
    public enum Kind { NEARBY, NOTHING_MATCHES, DESTINATION, WALK, AWAY, FAR_AWAY, LAST_SEEN, LOCATION_OFF, NO_FIX }

    /** A stop on the walk's progress bar. */
    public enum Step { DONE, CURRENT, TODO }

    public static final class Row {
        /** A picture's path in the data folder. */
        public String icon;
        public String title;
        /** For "Also near: …" on one line. */
        public String shortTitle;
        public String detail;
        /** Draw {@code detail} under the title rather than opposite it. */
        public boolean twoLines;
        /** The detail is a story, shown whole or not at all: cut, it could lose the words that say it is a legend. */
        public boolean whole;
        /** The "+N" coin chip; 0 for none. */
        public int coins;
        /** The reader is at a tree that can be verified. */
        public boolean verify;
        /** An app path. */
        public String path;
    }

    public static final class Action {
        public final String title;
        public final String path;

        Action(String title, String path) {
            this.title = title;
            this.path = path;
        }
    }

    /** The strip at the bottom: a walk on offer (with a picture) or a card. */
    public static final class Banner {
        public String icon;
        public String title;
        public String text;
        public Action button;
        public String path;
    }

    /** The place being walked to: a picked destination or the walk's next stop. */
    public static final class Target {
        public String icon;
        public String name;
        /** "420 m · 5 min". */
        public String meta;
        /** With "Warmer" or the stop number, where there is room. */
        public String longMeta;
        public String path;
    }

    public static final class Small {
        public String caption;
        public String icon;
        public String title;
        public String detail;
        public int coins;
        public String path;
    }

    public Kind kind;
    /** Where a tap outside any link goes. */
    public String path = "/nearby";
    /** The town, or what stands in for one; null when heading somewhere. */
    public String title;
    /** The line under or instead of the title, as two parts: the first may be cut short, the second never. */
    public String caption;
    public String captionEnd = "";
    /** The caption where there is less room. */
    public String shortCaption;
    public String shortCaptionEnd = "";
    public Target target;
    /** The walk's progress; empty otherwise. */
    public final List<Step> steps = new ArrayList<>();
    public Action action;
    public final List<Row> rows = new ArrayList<>();
    public Banner banner;
    public final Small small = new Small();
}
