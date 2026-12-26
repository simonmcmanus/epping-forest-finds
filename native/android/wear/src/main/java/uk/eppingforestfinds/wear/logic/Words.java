package uk.eppingforestfinds.wear.logic;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** The watch's wording that depends on the data. */
public final class Words {
    private Words() {}

    /** Words in a species name that keep their capital. */
    private static final Set<String> PROPER = new HashSet<>(Arrays.asList(
            "English", "London", "Himalayan", "Swedish", "Italian", "Turkish", "Norway", "Indian", "India", "Heaven"));

    /** "You're at the oak"; "You're at the tree" where the tree has only its number for a name. */
    public static String atTree(String name) {
        int comma = name.indexOf(',');
        String species = (comma < 0 ? name : name.substring(0, comma)).trim();
        if (species.isEmpty() || species.matches(".*\\d.*") || species.equalsIgnoreCase("Veteran tree")) return "You're at the tree";
        // A tree with a name of its own keeps it as written.
        if (species.startsWith("The ") || species.contains("'") || species.contains("’")) return "You're at " + species;
        StringBuilder out = new StringBuilder();
        for (String word : species.split(" ")) {
            out.append(' ').append(PROPER.contains(word) ? word : word.toLowerCase(Locale.UK));
        }
        return "You're at the" + out;
    }

    /** A find's name as a row shows it: a tree with its tag, "Oak, tag 4021". */
    public static String findName(NearbyItem item) {
        if (!item.isTree || item.tag == null || item.name.contains(item.tag)) return item.name;
        return item.name + ", tag " + item.tag;
    }

    public static String coinsText(int coins) {
        return coins == 1 ? "a coin" : coins + " coins";
    }

    private static final String[] DIRECTIONS = {
            "Ahead", "Ahead and right", "Right", "Behind and right", "Behind", "Behind and left", "Left", "Ahead and left"};

    /** What the arrow says, for a screen reader. */
    public static String direction(double degrees) {
        double turn = (degrees % 360 + 360) % 360;
        return DIRECTIONS[(int) ((turn + 22.5) / 45) % 8];
    }
}
