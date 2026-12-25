package uk.eppingforestfinds.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * One followed walk (ForestWalkController.swift): the snapshot js/walk-snapshot.js builds and what was checked in here.
 * Kept until the app stops it, so check-ins made while locked are not lost. Holds no position of the walker.
 */
public final class WalkSession {
    public static final long MAX_MS = 4 * 3_600_000L;
    public static final long LINGER_MS = 15 * 60_000L;
    public static final long JUST_CHECKED_IN_MS = 60_000L;
    /** "I'm here" is offered within this, and then kept out to the second (js/walks.js walkStopInRange). */
    public static final double IM_HERE_METRES = 75;
    public static final double IM_HERE_LEAVE_METRES = 90;

    public static final class Item {
        public final String kind;
        public final String name;
        public final double lat;
        public final double lon;
        public boolean reached;
        /** The stop index, or a tree checkpoint's order. */
        public final int index;
        public final boolean coin;
        public final boolean verified;
        public final String story;

        Item(Map<?, ?> json) {
            kind = Values.text(json.get("kind"));
            name = Values.text(json.get("name"));
            Double latitude = Values.number(json.get("lat"));
            Double longitude = Values.number(json.get("lon"));
            if (kind == null || name == null || latitude == null || longitude == null) throw new IllegalArgumentException("Bad stop");
            lat = latitude;
            lon = longitude;
            reached = Values.yes(json.get("reached"));
            index = Values.count(json.get("stop".equals(kind) ? "stopIndex" : "order"), -1);
            coin = Values.yes(json.get("coin"));
            verified = Values.yes(json.get("verified"));
            story = Values.text(json.get("story"));
        }

        public boolean isStop() {
            return "stop".equals(kind);
        }

        String key() {
            return kind + ":" + index;
        }

        Map<String, Object> json() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("kind", kind);
            out.put("name", name);
            out.put("lat", lat);
            out.put("lon", lon);
            out.put("reached", reached);
            out.put(isStop() ? "stopIndex" : "order", index);
            out.put("coin", coin);
            out.put("verified", verified);
            if (story != null) out.put("story", story);
            return out;
        }
    }

    public static final class CheckIn {
        public final String kind;
        public final int index;
        /** Milliseconds since 1970. */
        public final long at;

        CheckIn(String kind, int index, long at) {
            this.kind = kind;
            this.index = index;
            this.at = at;
        }
    }

    private final long session;
    private final double metresPerMinute;
    private String walkId;
    private String title;
    private int earned;
    private int total;
    private List<Item> items = new ArrayList<>();
    private Long completedAt;
    private final List<CheckIn> checkIns = new ArrayList<>();
    private String lastKey;
    private Long lastAt;
    /** The last item's tree was verified while it was the last one. */
    private boolean lastVerified;
    private boolean ended;
    /** The stop "I'm here" is offered for, so GPS noise at the line does not flip the button. Not saved. */
    private String offeredKey;

    private WalkSession(long session, double metresPerMinute) {
        this.session = session;
        this.metresPerMinute = metresPerMinute;
    }

    /** Throws IllegalArgumentException for a snapshot that cannot be followed. */
    private void read(Map<?, ?> snapshot) {
        if (snapshot == null) throw new IllegalArgumentException("Bad walk");
        String id = Values.text(snapshot.get("walkId"));
        String name = Values.text(snapshot.get("title"));
        List<?> list = Values.list(snapshot.get("items"));
        if (id == null || name == null || list == null) throw new IllegalArgumentException("Bad walk");
        List<Item> next = new ArrayList<>();
        for (Object entry : list) {
            if (!(entry instanceof Map)) throw new IllegalArgumentException("Bad stop");
            next.add(new Item((Map<?, ?>) entry));
        }
        walkId = id;
        title = name;
        items = next;
        Object coins = snapshot.get("coins");
        earned = coins instanceof Map ? Values.count(((Map<?, ?>) coins).get("earned"), 0) : 0;
        total = coins instanceof Map ? Values.count(((Map<?, ?>) coins).get("total"), 0) : 0;
        completedAt = Values.whole(snapshot.get("completedAt"));
    }

    /**
     * The walk to follow after the app says start: the same attempt carries on (one swiped away or closed comes back), any
     * other replaces it. A finished attempt is left as it is.
     */
    public static WalkSession start(WalkSession previous, String snapshot, long session, double metresPerMinute, long now) {
        WalkSession fresh = new WalkSession(session, metresPerMinute);
        fresh.read(Values.object(snapshot));
        if (previous == null || previous.session != session || !previous.walkId.equals(fresh.walkId)) return fresh;
        if (previous.ended && previous.completedAt != null) return previous;
        previous.ended = false;
        previous.apply(snapshot, now);
        return previous;
    }

    /** The app's picture replaces this one, keeping what was checked in here and not merged there yet. */
    public void apply(String snapshot, long now) {
        Map<String, Item> before = new HashMap<>();
        for (Item item : items) before.put(item.key(), item);
        Set<String> here = new HashSet<>();
        for (CheckIn checkIn : checkIns) here.add(checkIn.kind + ":" + checkIn.index);
        read(Values.object(snapshot));
        for (Item item : items) {
            if (here.contains(item.key())) item.reached = true;
            Item old = before.get(item.key());
            if (old == null) continue;
            // Reached in the app (by tap, or by its own tree tick).
            if (item.reached && !old.reached) {
                lastKey = item.key();
                lastAt = now;
                lastVerified = false;
            }
            if (item.verified && !old.verified && item.key().equals(lastKey)) lastVerified = true;
        }
    }

    /** Checks in everything within 10 m of a good fix. True when something was. */
    public boolean onFix(Fix fix, long now) {
        if (ended || !fix.usable(now)) return false;
        boolean any = false;
        for (Item item : items) {
            if (item.reached || fix.metresTo(item.lat, item.lon) > Fix.AT_METRES) continue;
            reach(item, now);
            any = true;
        }
        return any;
    }

    /**
     * Whether the card may offer "I'm here": the next one is a stop (as in the app, a tree has no button and only checks in by
     * itself) and a usable fix is in range of it. {@code fix} may be null.
     */
    public boolean offersCheckIn(Fix fix, long now) {
        int next = next();
        if (ended || completedAt != null || next < 0 || fix == null || !fix.usable(now)) return false;
        Item item = items.get(next);
        if (!item.isStop()) return false;
        double range = item.key().equals(offeredKey) ? IM_HERE_LEAVE_METRES : IM_HERE_METRES;
        offeredKey = fix.metresTo(item.lat, item.lon) <= range ? item.key() : null;
        return offeredKey != null;
    }

    /** "I'm here" on the card: the next stop is reached, if it would still be offered at the press. */
    public boolean checkInNext(Fix fix, long now) {
        if (!offersCheckIn(fix, now)) return false;
        reach(items.get(next()), now);
        return true;
    }

    private void reach(Item item, long now) {
        item.reached = true;
        checkIns.add(new CheckIn(item.kind, item.index, now));
        lastKey = item.key();
        lastAt = now;
        lastVerified = false;
        boolean stops = false;
        for (Item other : items) {
            if (!other.isStop()) continue;
            if (!other.reached) return;
            stops = true;
        }
        if (stops && completedAt == null) completedAt = now;
    }

    /** The position of the last check-in, or -1. */
    public int last() {
        for (int i = 0; i < items.size(); i++) {
            if (items.get(i).key().equals(lastKey)) return i;
        }
        return -1;
    }

    /** The next one still to reach after the last check-in, wrapping round; -1 for none. */
    public int next() {
        int last = last();
        for (int step = 1; step <= items.size(); step++) {
            int i = (last + step) % items.size();
            if (!items.get(i).reached) return i;
        }
        return -1;
    }

    public boolean justCheckedIn(long now) {
        return lastAt != null && now - lastAt <= JUST_CHECKED_IN_MS;
    }

    public boolean lastVerified() {
        return lastVerified;
    }

    public boolean expired(long now) {
        return now - session >= MAX_MS;
    }

    /** No longer followed: swiped away, finished or out of time. The check-ins stay. */
    public void end() {
        ended = true;
    }

    public boolean ended() {
        return ended;
    }

    public long session() {
        return session;
    }

    public double metresPerMinute() {
        return metresPerMinute;
    }

    public String walkId() {
        return walkId;
    }

    public String title() {
        return title;
    }

    public int coinsEarned() {
        return earned;
    }

    public int coinsTotal() {
        return total;
    }

    public Long completedAt() {
        return completedAt;
    }

    public List<Item> items() {
        return Collections.unmodifiableList(items);
    }

    public List<CheckIn> checkIns() {
        return Collections.unmodifiableList(checkIns);
    }

    public String toJson() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("session", session);
        out.put("metresPerMinute", metresPerMinute);
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("walkId", walkId);
        snapshot.put("title", title);
        Map<String, Object> coins = new LinkedHashMap<>();
        coins.put("earned", earned);
        coins.put("total", total);
        snapshot.put("coins", coins);
        List<Object> list = new ArrayList<>();
        for (Item item : items) list.add(item.json());
        snapshot.put("items", list);
        snapshot.put("completedAt", completedAt);
        out.put("snapshot", snapshot);
        List<Object> made = new ArrayList<>();
        for (CheckIn checkIn : checkIns) {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("kind", checkIn.kind);
            entry.put("index", checkIn.index);
            entry.put("at", checkIn.at);
            made.add(entry);
        }
        out.put("checkIns", made);
        out.put("lastKey", lastKey);
        out.put("lastAt", lastAt);
        out.put("lastVerified", lastVerified);
        out.put("ended", ended);
        return Json.write(out);
    }

    /** Null for nothing saved or something unreadable. */
    public static WalkSession fromJson(String json) {
        Map<?, ?> saved = Values.object(json);
        if (saved == null) return null;
        Long session = Values.whole(saved.get("session"));
        Double pace = Values.number(saved.get("metresPerMinute"));
        Object snapshot = saved.get("snapshot");
        if (session == null || pace == null || !(snapshot instanceof Map)) return null;
        WalkSession walk = new WalkSession(session, pace);
        try {
            walk.read((Map<?, ?>) snapshot);
        } catch (IllegalArgumentException damaged) {
            return null;
        }
        List<?> made = Values.list(saved.get("checkIns"));
        if (made != null) {
            for (Object entry : made) {
                if (!(entry instanceof Map)) continue;
                Map<?, ?> checkIn = (Map<?, ?>) entry;
                String kind = Values.text(checkIn.get("kind"));
                Long at = Values.whole(checkIn.get("at"));
                if (kind != null && at != null) walk.checkIns.add(new CheckIn(kind, Values.count(checkIn.get("index"), -1), at));
            }
        }
        walk.lastKey = Values.text(saved.get("lastKey"));
        walk.lastAt = Values.whole(saved.get("lastAt"));
        walk.lastVerified = Values.yes(saved.get("lastVerified"));
        walk.ended = Values.yes(saved.get("ended"));
        return walk;
    }
}
