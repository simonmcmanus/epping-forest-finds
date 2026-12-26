package uk.eppingforestfinds.core;

import java.util.Arrays;
import java.util.Calendar;
import java.util.GregorianCalendar;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/** How distances, times and names are written, as EFFWidgets/Core/Format.swift. */
public final class Format {
    /** 5 km/h, the app's walking pace. */
    static final double METRES_PER_MINUTE = 5000.0 / 60;

    private Format() {}

    public static String distance(double metres) {
        if (Math.round(metres) < 1000) return Math.round(metres) + " m";
        double km = metres / 1000;
        String text = String.format(Locale.UK, km < 10 ? "%.1f" : "%.0f", km);
        if (text.endsWith(".0")) text = text.substring(0, text.length() - 2);
        return text + " km";
    }

    /** Whole kilometres, for "how far is the Forest". */
    public static String roughDistance(double metres) {
        return Math.round(metres) < 1000 ? distance(metres) : Math.round(metres / 1000) + " km";
    }

    public static String duration(double minutes) {
        if (minutes < 1) return "< 1 min";
        long whole = Math.round(minutes);
        return whole < 60 ? whole + " min" : (whole / 60) + "h " + (whole % 60) + "min";
    }

    public static String walkingTime(double metres) {
        return duration(metres / METRES_PER_MINUTE);
    }

    /** "Here" within the visit radius, else "470 m · 6 min". */
    public static String travel(double metres) {
        return metres <= AroundYou.VISIT_RADIUS ? "Here" : distance(metres) + " · " + walkingTime(metres);
    }

    /** "10:42", "3:08": a 12-hour clock without am/pm, as designed. */
    public static String clock(long ms, TimeZone zone) {
        Calendar calendar = calendar(ms, zone);
        int hour = calendar.get(Calendar.HOUR);
        return String.format(Locale.UK, "%d:%02d", hour == 0 ? 12 : hour, calendar.get(Calendar.MINUTE));
    }

    /** "today", "yesterday", "Tuesday" within the week, else "3 November". */
    public static String day(long ms, long now, TimeZone zone) {
        Calendar then = calendar(ms, zone);
        long days = dayNumber(calendar(now, zone)) - dayNumber(then);
        if (days <= 0) return "today";
        if (days == 1) return "yesterday";
        if (days < 7) {
            String[] names = {"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"};
            return names[then.get(Calendar.DAY_OF_WEEK) - 1];
        }
        String[] months = {"January", "February", "March", "April", "May", "June", "July", "August", "September",
                "October", "November", "December"};
        return then.get(Calendar.DAY_OF_MONTH) + " " + months[then.get(Calendar.MONTH)];
    }

    private static Calendar calendar(long ms, TimeZone zone) {
        Calendar calendar = new GregorianCalendar(zone, Locale.UK);
        calendar.setTimeInMillis(ms);
        return calendar;
    }

    private static long dayNumber(Calendar local) {
        Calendar utc = new GregorianCalendar(TimeZone.getTimeZone("UTC"), Locale.UK);
        utc.clear();
        utc.set(local.get(Calendar.YEAR), local.get(Calendar.MONTH), local.get(Calendar.DAY_OF_MONTH));
        return utc.getTimeInMillis() / 86_400_000L;
    }

    public static String joined(List<String> words, String last) {
        if (words.size() < 2) return words.isEmpty() ? "" : words.get(0);
        StringBuilder text = new StringBuilder(words.get(0));
        for (String word : words.subList(1, words.size() - 1)) text.append(", ").append(word);
        return text + " " + last + " " + words.get(words.size() - 1);
    }

    /** The name as the design writes it: no "Blue Plaque: " prefix, and a tagged tree as "Beech, tag 9931". */
    public static String name(WidgetData.Item item) {
        if (item.isTree()) return item.tag > 0 ? treeName(item.name) + ", tag " + item.tag : treeName(item.name);
        if (item.station && !item.name.toLowerCase(Locale.UK).endsWith("station")) return item.name + " station";
        return item.name.startsWith("Blue Plaque: ") ? item.name.substring("Blue Plaque: ".length()) : item.name;
    }

    /** For one tight line: a tagged tree as "Beech 9931". */
    public static String shortName(WidgetData.Item item) {
        if (!item.isTree() || item.tag <= 0) return name(item);
        String tree = treeName(item.name);
        return (tree.startsWith("English ") ? tree.substring("English ".length()) : tree) + " " + item.tag;
    }

    private static String treeName(String name) {
        return name.startsWith("Common ") ? name.substring("Common ".length()) : name;
    }

    /** "St John's churchyard: Willingale plaque" reads "Willingale plaque". */
    public static String stopName(String name) {
        List<String> parts = Arrays.asList(name.split(": "));
        return parts.isEmpty() ? name : parts.get(parts.size() - 1);
    }

    public static String walkTitle(String title) {
        String lower = title.toLowerCase(Locale.UK);
        for (String word : new String[] {"walk", "trail", "stroll", "crawl"}) {
            if (lower.contains(word)) return title;
        }
        return title + " walk";
    }
}
