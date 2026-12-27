package uk.eppingforestfinds.core;

import java.util.List;
import java.util.TimeZone;

/**
 * The words and buttons of each lock-screen card (spec/spec-native.md "Lock screen on Android"). Which card is shown is
 * GuideMode's rule: a picked destination beats a walk, which beats nearby.
 */
public final class LockCards {
    private static final String LOOKING = "Looking for your location";
    private static final String LOCATION_OFF = "Location is off";
    private static final String TURN_ON = "Turn it on in your phone's Settings.";
    /** Once at a picked place, this far off before it is left, so GPS wobble does not flip the card. */
    private static final double LEAVE_METRES = 15;
    /** The same for the walk card at a checked-in tree (ForestGuide.atCheckedTree). */
    private static final double LEFT_TREE_METRES = 25;

    private LockCards() {}

    /**
     * On the way to the picked place. {@code nearby} is the last list the app sent, or null. {@code fix} may be null.
     */
    public static LockCard destination(GuideState.Destination to, Fix fix, NearbyList nearby, List<String> verifiedTrees,
            double metresPerMinute, Trend trend, long now) {
        return destination(to, null, false, fix, nearby, verifiedTrees, metresPerMinute, trend, now);
    }

    /** As above, for a place with its own tree ({@link Picked#tree}) and whether the reader was already at it. */
    public static LockCard destination(GuideState.Destination to, NearbyList.Find pickedTree, boolean wasArrived, Fix fix,
            NearbyList nearby, List<String> verifiedTrees, double metresPerMinute, Trend trend, long now) {
        LockCard card = new LockCard();
        card.subText = "Heading to";
        card.title = to.name;
        card.promoted = true;
        card.icon = to.icon;
        // The app names no picture for a tree (register or town).
        if (card.icon == null && to.path != null && to.path.contains("tree=")) card.icon = "tree";
        String treeKey = treeKey(to.path);
        card.link = "eppingforestfinds://open" + (to.path != null && to.path.startsWith("/") ? to.path : "/nearby");
        Fix here = fix != null && fix.usable(now) ? fix : null;
        NearbyList.Find tree = pickedTree != null ? pickedTree : nearby == null ? null : nearby.tree(treeKey);
        boolean arrived = false;
        if (here == null) {
            trend.reset();
            card.lines.add(LOOKING);
        } else {
            double metres = here.metresTo(to.lat, to.lon);
            Trend.Word word = trend.feed(to.name + " " + to.lat + " " + to.lon, metres, here.speed);
            arrived = metres <= (wasArrived ? LEAVE_METRES : Fix.AT_METRES);
            if (!arrived) {
                card.shortText = LockText.distance(metres);
                card.lines.add(card.shortText + " \u00b7 " + LockText.time(metres, metresPerMinute)
                        + (word == null ? "" : word == Trend.Word.WARMER ? " \u00b7 Warmer" : " \u00b7 Colder"));
                String also = alsoNear(nearby, here, to.lat, to.lon, now);
                if (also != null) card.lines.add(also);
            }
        }
        if (!arrived) {
            card.actions.add(new LockCard.Action("Open map", LockCard.Press.OPEN, card.link));
            card.actions.add(new LockCard.Action("Stop", LockCard.Press.LEAVE_DESTINATION, null));
            return card;
        }
        card.arrived = true;
        card.title = "You're at " + to.name;
        card.shortText = "Here";
        // The app's state names a verified tree as "tree:<key>".
        boolean verified = (treeKey != null && verifiedTrees.contains("tree:" + treeKey))
                || (tree != null && verifiedTrees.contains(tree.target));
        if (tree != null && tree.tag != null) {
            card.lines.add("Look for tag " + tree.tag
                    + (!verified && (nearby == null || nearby.earnsCoins()) && tree.coins > 0 ? " \u00b7 " + (tree.unsure ? "a coin" : LockText.coins(tree.coins)) : ""));
        }
        if (treeKey != null && !verified && (nearby == null || nearby.earnsCoins())) {
            card.link = "eppingforestfinds://tree/" + treeKey;
            card.actions.add(new LockCard.Action("Verify tree", LockCard.Press.OPEN, card.link));
        }
        card.actions.add(new LockCard.Action("Done", LockCard.Press.LEAVE_DESTINATION, null));
        return card;
    }

    /**
     * A card built with no fix, for a phone whose location has been turned off: it says so, in the words of the iPhone's
     * cards, instead of looking for a position that cannot come. A finished walk's card is left as it is.
     */
    public static LockCard locationOff(LockCard card) {
        if (card.title.equals(LOOKING)) {
            card.title = LOCATION_OFF;
            card.lines.clear();
            card.lines.add(TURN_ON);
        } else {
            int looking = card.lines.indexOf(LOOKING);
            if (looking >= 0) {
                card.lines.set(looking, LOCATION_OFF);
                card.lines.add(looking + 1, TURN_ON);
            }
        }
        return card;
    }

    /** The `#tree=` key in an app path, or null when the place is not a tree. */
    private static String treeKey(String path) {
        int at = path == null ? -1 : path.indexOf("#tree=");
        return at < 0 || at + 6 == path.length() ? null : path.substring(at + 6);
    }

    /** The closest other find: "Also near: Beech 9931 · 60 m · +2". */
    private static String alsoNear(NearbyList nearby, Fix here, double targetLat, double targetLon, long now) {
        if (nearby == null) return null;
        for (NearbyList.Find find : nearby.finds(here, now)) {
            // The place being headed to is not "also".
            if (Geo.metres(find.lat, find.lon, targetLat, targetLon) <= Fix.AT_METRES) continue;
            return "Also near: " + find.name + (find.tag == null ? "" : " " + find.tag) + " \u00b7 "
                    + LockText.distance(find.metres())
                    + (nearby.earnsCoins() && find.coins > 0 ? " \u00b7 " + (find.unsure ? "a coin" : "+" + find.coins) : "");
        }
        return null;
    }

    public static LockCard walk(WalkSession walk, Fix fix, NearbyList nearby, long now) {
        return walk(walk, fix, nearby, false, now);
    }

    /**
     * As above, for whether the card already said the reader is at the checked-in tree ({@link LockCard#arrived}): it
     * then holds until {@link #LEFT_TREE_METRES}.
     */
    public static LockCard walk(WalkSession walk, Fix fix, NearbyList nearby, boolean wasAtTree, long now) {
        LockCard card = new LockCard();
        List<WalkSession.Item> items = walk.items();
        int total = items.size();
        int next = walk.next();
        int last = walk.last();
        card.subText = walk.title()
                + (walk.coinsTotal() > 0 ? " \u00b7 " + walk.coinsEarned() + " of " + walk.coinsTotal() + " coins" : "");
        card.link = walkLink(walk, next);
        WalkSession.Item reached = last >= 0 ? items.get(last) : null;
        boolean just = reached != null && walk.justCheckedIn(now);
        if (walk.completedAt() != null) {
            card.finished = true;
            card.title = "Walk complete";
            card.lines.add("All stops reached");
            card.icon = "walk-start";
            card.link = walkLink(walk, -1);
            if (just && reached.story != null) {
                card.lines.add("Checked in at " + reached.name);
                card.lines.add(reached.story);
            }
            return card;
        }
        card.promoted = true;
        for (int i = 0; i < total; i++) {
            card.segments.add(items.get(i).reached ? LockCard.Segment.DONE : i == next ? LockCard.Segment.CURRENT : LockCard.Segment.TODO);
        }
        Fix here = fix != null && fix.usable(now) ? fix : null;
        String position = next < 0 ? "" : "Stop " + (next + 1) + " of " + total;
        if (next >= 0) card.icon = items.get(next).isStop() ? "walk-start" : "tree";
        boolean atCoinTree = false;
        if (here == null) {
            card.title = LOOKING;
            if (next >= 0) card.lines.add(items.get(next).name + " \u00b7 " + position);
        } else if (next >= 0) {
            WalkSession.Item item = items.get(next);
            double metres = here.metresTo(item.lat, item.lon);
            card.title = item.name;
            card.shortText = LockText.distance(metres);
            card.lines.add(card.shortText + " \u00b7 " + LockText.time(metres, walk.metresPerMinute()) + " \u00b7 " + position);
        }
        if (here != null && reached != null) {
            // Standing at a tree that pays a coin: a tree checkpoint, or a stop that is a tree.
            atCoinTree = reached.coin && here.metresTo(reached.lat, reached.lon) <= (wasAtTree ? LEFT_TREE_METRES : Fix.AT_METRES)
                    && (!reached.verified || walk.lastVerified());
            card.arrived = atCoinTree;
            if (atCoinTree) {
                card.title = walk.lastVerified() ? "Tree verified. You earned a coin" : "You're at a veteran tree";
                card.lines.clear();
                card.lines.add("Checked in \u00b7 Stop " + (last + 1) + " of " + total);
                if (reached.story != null && just) card.lines.add(reached.story);
                card.shortText = "Here";
                card.icon = "tree";
                card.link = walkLink(walk, last);
                if (!walk.lastVerified()) card.actions.add(new LockCard.Action("Verify tree", LockCard.Press.OPEN, card.link));
            } else if (just) {
                if (next >= 0) card.title = "Next: " + items.get(next).name;
                card.lines.add("Checked in at " + reached.name);
                if (reached.story != null) card.lines.add(reached.story);
            }
        }
        // On the way to the next one, from the first stop on.
        if (here != null && next >= 0 && !atCoinTree && !just) {
            String also = alsoNear(nearby, here, items.get(next).lat, items.get(next).lon, now);
            if (also != null) card.lines.add(also);
        }
        if (!atCoinTree && walk.offersCheckIn(fix, now)) card.actions.add(new LockCard.Action("I'm here", LockCard.Press.CHECK_IN, null));
        card.actions.add(new LockCard.Action("End walk", LockCard.Press.OPEN, "eppingforestfinds://end-walk/" + walk.walkId()));
        return card;
    }

    private static String walkLink(WalkSession walk, int i) {
        String link = "eppingforestfinds://walk/" + walk.walkId();
        if (i < 0) return link;
        WalkSession.Item item = walk.items().get(i);
        return link + "?" + item.kind + "=" + item.index;
    }

    /** What is near, when not on a walk. {@code town} and {@code fix} may be null. */
    public static LockCard nearby(NearbyList list, long session, Fix fix, String town, TimeZone zone, long now) {
        LockCard card = new LockCard();
        card.subText = (town == null ? "Nearby" : town + " \u00b7 nearby") + " \u00b7 stops at "
                + LockText.clock(session + NearbyList.MAX_MS, zone);
        card.icon = "tree";
        Fix here = fix != null && fix.usable(now) ? fix : null;
        if (here == null || list == null || list.unknown()) {
            card.title = LOOKING;
            card.lines.add("Shows once your phone knows where you are");
            return openAndStop(card);
        }
        List<NearbyList.Find> all = list.finds(here, now);
        NearbyList.Find walk = list.nearestWalk(here);
        NearbyList.Find first = null;
        // A tree to verify comes before anything that happens to be a step closer.
        for (NearbyList.Find find : all) {
            if (find.isTree() && find.metres() <= Fix.AT_METRES) {
                first = find;
                break;
            }
        }
        boolean atTree = first != null;
        if (first == null && !all.isEmpty()) first = all.get(0);
        if (first == null) {
            if (list.emptyText() != null) {
                card.title = list.emptyText();
                if (list.emptyIcon() != null) card.icon = list.emptyIcon();
            } else {
                card.title = "Nothing close by";
                card.lines.add("We'll show something when you get near");
            }
            if (walk != null) card.lines.add(line(walk));
            return openAndStop(card);
        }
        card.icon = first.icon;
        card.link = first.url;
        if (atTree) {
            String name = "Veteran tree".equals(first.name) ? "veteran tree" : first.name;
            card.title = "You're at " + LockText.article(name) + " " + name;
            boolean pays = list.earnsCoins() && first.coins > 0;
            if (first.tag != null) card.lines.add("Look for tag " + first.tag + (pays ? " \u00b7 " + (first.unsure ? "a coin" : LockText.coins(first.coins)) : ""));
            if (first.story != null) card.lines.add(first.story);
            if (pays) {
                card.actions.add(new LockCard.Action("Verify tree", LockCard.Press.OPEN, first.url));
                card.actions.add(new LockCard.Action("Stop", LockCard.Press.STOP, null));
                return card;
            }
            return openAndStop(card);
        }
        card.title = named(first) + " \u00b7 " + LockText.distance(first.metres());
        // One further find, of another kind where there is one, then the closest walk (or one more find).
        NearbyList.Find second = null;
        for (NearbyList.Find find : all) {
            if (find != first && !find.kind.equals(first.kind)) {
                second = find;
                break;
            }
        }
        if (second == null && all.size() > 1) second = all.get(1);
        if (second != null) card.lines.add(line(second));
        NearbyList.Find third = walk;
        for (int i = 0; third == null && i < all.size(); i++) {
            NearbyList.Find find = all.get(i);
            if (find != first && find != second) third = find;
        }
        if (third != null) card.lines.add(line(third));
        return openAndStop(card);
    }

    private static LockCard openAndStop(LockCard card) {
        card.actions.add(new LockCard.Action("Open map", LockCard.Press.OPEN, card.link));
        card.actions.add(new LockCard.Action("Stop", LockCard.Press.STOP, null));
        return card;
    }

    private static String named(NearbyList.Find find) {
        return find.tag == null ? find.name : find.name + ", tag " + find.tag;
    }

    private static String line(NearbyList.Find find) {
        return named(find) + " \u00b7 " + LockText.distance(find.metres());
    }
}
