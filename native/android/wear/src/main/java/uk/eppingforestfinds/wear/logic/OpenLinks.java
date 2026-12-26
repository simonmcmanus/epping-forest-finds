package uk.eppingforestfinds.wear.logic;

import java.nio.charset.StandardCharsets;

/**
 * Links that open the phone app (eppingforestfinds://open/<website path>, openLinkPath in js/native.js). The one place
 * the watch builds them.
 */
public final class OpenLinks {
    private OpenLinks() {}

    /** A tree's page, from its find id ("tree:r123" or "r123"). */
    public static String tree(String id) {
        String key = id.startsWith("tree:") ? id.substring(5) : id;
        return "eppingforestfinds://open/nearby#tree=" + encode(key);
    }

    private static String encode(String text) {
        StringBuilder out = new StringBuilder();
        for (byte b : text.getBytes(StandardCharsets.UTF_8)) {
            char c = (char) (b & 0xff);
            if (c < 128 && (Character.isLetterOrDigit(c) || "-_.~".indexOf(c) >= 0)) out.append(c);
            else out.append('%').append(String.format("%02X", b & 0xff));
        }
        return out.toString();
    }
}
