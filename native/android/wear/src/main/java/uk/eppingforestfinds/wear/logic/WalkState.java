package uk.eppingforestfinds.wear.logic;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Everything the watch remembers about a walk between launches. */
public final class WalkState {
    /** A walk untouched for this long is no longer followed. */
    public static final long STALE_AFTER_MS = 12L * 60 * 60 * 1000;
    /** How long after a check-in reaches the phone a snapshot with nothing reached is taken to be "Start again". */
    public static final long APPLY_GRACE_MS = 10 * 1000;

    public WalkSnapshot snapshot;
    public final List<PendingCheckIn> pending = new ArrayList<>();
    /** The stop most recently reached: the next stop is looked for after it. */
    public Integer lastReached;
    /**
     * The stop (by its position in {@link #stops()}) checked in on the watch whose "checked in" screen is still up.
     * Nothing checks in by itself until "Next stop" clears it, or a good fix puts the walker more than
     * Reach.AUTO_LEAVE_METRES further from it than checkedInMetres.
     */
    public Integer justCheckedIn;
    /** How far from that stop the walker was at the check-in; until a fix good enough to say, null. */
    public Double checkedInMetres;
    /** Stop indexes that do not check in by themselves until the walker has been beyond Reach.AUTO_LEAVE_METRES. */
    public final Set<Integer> held = new HashSet<>();
    /** Set by "End walk": the snapshot's openedAt at that moment. */
    public Long endedOpenedAt;

    private List<WalkSnapshot.Item> stops;

    public boolean isEnded() {
        return endedOpenedAt != null;
    }

    public List<WalkSnapshot.Item> stops() {
        if (stops == null) stops = snapshot == null ? new ArrayList<>() : snapshot.stops();
        return stops;
    }

    public boolean isReached(int position) {
        if (snapshot == null || position < 0 || position >= stops().size()) return false;
        WalkSnapshot.Item stop = stops().get(position);
        return stop.reached || isPending(snapshot.walkId, stop.stopIndex);
    }

    private boolean isPending(String walkId, int stopIndex) {
        for (PendingCheckIn entry : pending) if (entry.walkId.equals(walkId) && entry.stopIndex == stopIndex) return true;
        return false;
    }

    public int reachedCount() {
        int count = 0;
        for (int i = 0; i < stops().size(); i++) if (isReached(i)) count++;
        return count;
    }

    public boolean isFinished() {
        return !stops().isEmpty() && ((snapshot != null && snapshot.completedAt != null) || reachedCount() == stops().size());
    }

    private int positionOf(int stopIndex) {
        for (int i = 0; i < stops().size(); i++) if (stops().get(i).stopIndex == stopIndex) return i;
        return -1;
    }

    /** The first stop not yet reached after the last one reached, wrapping round (walkNextStopIndex, js/walks.js). */
    public Integer nextStop() {
        int total = stops().size();
        if (total == 0 || isFinished()) return null;
        int from = lastReached == null ? -1 : positionOf(lastReached);
        for (int step = 1; step <= total; step++) {
            int position = (from + step) % total;
            if (!isReached(position)) return position;
        }
        return null;
    }

    public boolean isStale(long nowMs) {
        return snapshot != null && nowMs > staleAt();
    }

    /** The last moment the walk is still followed; only for a walk with a snapshot. */
    public long staleAt() {
        long checked = 0;
        for (PendingCheckIn entry : pending) if (entry.walkId.equals(snapshot.walkId)) checked = Math.max(checked, entry.checkedAt);
        long active = snapshot.activeAt != null ? snapshot.activeAt : snapshot.updatedAt;
        return Math.max(active, checked) + STALE_AFTER_MS;
    }

    /** A walk the watch can show: one with stops, not ended and not stale. It may be finished. */
    public boolean isHeld(long nowMs) {
        return snapshot != null && !stops().isEmpty() && !isEnded() && !isStale(nowMs);
    }

    /** A walk with a stop still to get to. */
    public boolean isFollowing(long nowMs) {
        return isHeld(nowMs) && !isFinished();
    }

    /** Records a check-in at a stop (by its position in stops); false when it was already reached. */
    public boolean checkIn(int position, Fix fix, long nowMs) {
        if (snapshot == null || position < 0 || position >= stops().size() || isReached(position)) return false;
        WalkSnapshot.Item stop = stops().get(position);
        pending.add(new PendingCheckIn(snapshot.walkId, stop.stopIndex, nowMs));
        lastReached = stop.stopIndex;
        justCheckedIn = position;
        // A weaker fix (as "I'm here" allows) would be a poor mark to measure walking on from.
        checkedInMetres = Reach.supportsAutoCheckIn(fix, nowMs) ? fix.metresTo(stop.lat, stop.lon) : null;
        return true;
    }

    public void end() {
        if (snapshot == null) return;
        endedOpenedAt = snapshot.openedAt;
        justCheckedIn = null;
    }

    /** Checks in at the next stop when a good enough fix puts the walker on it; true when it did. */
    public boolean autoCheckIn(Fix fix, long nowMs) {
        if (isEnded() || !Reach.supportsAutoCheckIn(fix, nowMs)) return false;
        for (WalkSnapshot.Item stop : stops()) {
            if (fix.metresTo(stop.lat, stop.lon) > Reach.AUTO_LEAVE_METRES) held.remove(stop.stopIndex);
        }
        if (justCheckedIn != null && justCheckedIn < stops().size()) {
            WalkSnapshot.Item done = stops().get(justCheckedIn);
            double away = fix.metresTo(done.lat, done.lon);
            double from = checkedInMetres != null ? checkedInMetres : away;
            checkedInMetres = from;
            if (away - from > Reach.AUTO_LEAVE_METRES) {
                // Walked on without tapping "Next stop". A next stop already within range must not follow on the spot.
                justCheckedIn = null;
                Integer next = nextStop();
                if (next != null && metres(fix, next) <= Reach.AUTO_METRES) held.add(stops().get(next).stopIndex);
            }
        }
        Integer next = nextStop();
        if (justCheckedIn != null || next == null || metres(fix, next) > Reach.AUTO_METRES
                || held.contains(stops().get(next).stopIndex)) {
            return false;
        }
        return checkIn(next, fix, nowMs);
    }

    private double metres(Fix fix, int position) {
        WalkSnapshot.Item stop = stops().get(position);
        return fix.metresTo(stop.lat, stop.lon);
    }

    private static Set<Integer> reachedIn(WalkSnapshot walk) {
        Set<Integer> reached = new HashSet<>();
        for (WalkSnapshot.Item stop : walk.stops()) if (stop.reached) reached.add(stop.stopIndex);
        return reached;
    }

    /**
     * Takes the phone's latest snapshot. Check-ins it confirms are forgotten; "Start again" on the phone clears them
     * too. Returns true for a "Start again".
     */
    public boolean receive(WalkSnapshot next) {
        if (next == null) return false;
        boolean restarted = false;
        boolean reachedElsewhere = false;
        Set<Integer> reachedNow = reachedIn(next);
        WalkSnapshot old = snapshot;
        if (old != null && old.walkId.equals(next.walkId)) {
            Set<Integer> reachedBefore = reachedIn(old);
            if (!reachedNow.containsAll(reachedBefore)) {
                restarted = true;
                pending.removeIf(entry -> entry.walkId.equals(next.walkId));
                lastReached = null;
            }
            Set<Integer> newly = new HashSet<>(reachedNow);
            newly.removeAll(reachedBefore);
            for (int index : newly) if (!isPending(next.walkId, index)) reachedElsewhere = true;
            Integer newest = max(newly);
            if (newest != null) lastReached = newest;
        } else {
            lastReached = max(reachedNow);
            justCheckedIn = null;
            held.clear();
            endedOpenedAt = null;
        }
        if (endedOpenedAt != null && next.openedAt > endedOpenedAt) endedOpenedAt = null;
        // "Start again" whose earlier snapshots never arrived: the phone had the check-in, yet now has nothing reached.
        if (reachedNow.isEmpty() && next.completedAt == null
                && pending.removeIf(entry -> entry.walkId.equals(next.walkId) && entry.deliveredAt != null
                        && next.updatedAt > entry.deliveredAt + APPLY_GRACE_MS)) {
            restarted = true;
            lastReached = null;
        }
        pending.removeIf(entry -> entry.walkId.equals(next.walkId) && reachedNow.contains(entry.stopIndex));
        snapshot = next;
        stops = null;
        if (restarted) {
            // The walker may still be standing on a stop that was just cleared.
            justCheckedIn = null;
            held.clear();
            for (WalkSnapshot.Item stop : stops()) held.add(stop.stopIndex);
        } else if (reachedElsewhere && nextStop() != null) {
            // Reached on the phone: the stop after it must not follow on the spot.
            held.add(stops().get(nextStop()).stopIndex);
        } else if (reachedElsewhere && isFinished()) {
            // Finished on the phone: an earlier stop's story does not belong on "Walk finished".
            justCheckedIn = null;
        }
        return restarted;
    }

    private static Integer max(Set<Integer> values) {
        Integer max = null;
        for (int value : values) if (max == null || value > max) max = value;
        return max;
    }

    public String toJson() {
        try {
            JSONObject out = new JSONObject();
            if (snapshot != null) out.put("snapshot", snapshot.toJson());
            JSONArray list = new JSONArray();
            for (PendingCheckIn entry : pending) {
                JSONObject item = new JSONObject().put("walkId", entry.walkId).put("stopIndex", entry.stopIndex)
                        .put("checkedAt", entry.checkedAt).put("sent", entry.sent);
                if (entry.deliveredAt != null) item.put("deliveredAt", entry.deliveredAt.longValue());
                list.put(item);
            }
            out.put("pending", list);
            if (lastReached != null) out.put("lastReached", lastReached.intValue());
            if (justCheckedIn != null) out.put("justCheckedIn", justCheckedIn.intValue());
            if (checkedInMetres != null) out.put("checkedInMetres", checkedInMetres.doubleValue());
            JSONArray heldList = new JSONArray();
            for (int index : held) heldList.put(index);
            out.put("held", heldList);
            if (endedOpenedAt != null) out.put("endedOpenedAt", endedOpenedAt.longValue());
            return out.toString();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** An empty state for nothing or anything unreadable. */
    public static WalkState fromJson(String json) {
        WalkState state = new WalkState();
        if (json == null) return state;
        try {
            JSONObject from = new JSONObject(json);
            state.snapshot = WalkSnapshot.parse(from.optString("snapshot", null));
            JSONArray list = from.getJSONArray("pending");
            for (int i = 0; i < list.length(); i++) {
                JSONObject item = list.getJSONObject(i);
                PendingCheckIn entry = new PendingCheckIn(item.getString("walkId"), item.getInt("stopIndex"), item.getLong("checkedAt"));
                entry.sent = item.getBoolean("sent");
                entry.deliveredAt = item.has("deliveredAt") ? item.getLong("deliveredAt") : null;
                state.pending.add(entry);
            }
            state.lastReached = from.has("lastReached") ? from.getInt("lastReached") : null;
            state.justCheckedIn = from.has("justCheckedIn") ? from.getInt("justCheckedIn") : null;
            state.checkedInMetres = from.has("checkedInMetres") ? from.getDouble("checkedInMetres") : null;
            JSONArray heldList = from.getJSONArray("held");
            for (int i = 0; i < heldList.length(); i++) state.held.add(heldList.getInt(i));
            state.endedOpenedAt = from.has("endedOpenedAt") ? from.getLong("endedOpenedAt") : null;
            return state;
        } catch (JSONException e) {
            return new WalkState();
        }
    }
}
