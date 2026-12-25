package uk.eppingforestfinds.wear.logic;

import java.util.Locale;

/** Which picture goes with an icon key from the phone (js/watch-destination.js). */
public final class Icons {
    private Icons() {}

    /** The drawable's name, or null for no key. Android drawable names are lower case; some keys are not ("wwII"). */
    public static String drawableName(String icon) {
        if (icon == null) return null;
        if ("walking".equals(icon)) return icon;
        return "place_" + icon.toLowerCase(Locale.ROOT).replace('-', '_');
    }
}
