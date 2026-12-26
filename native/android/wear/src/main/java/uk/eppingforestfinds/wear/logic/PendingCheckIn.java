package uk.eppingforestfinds.wear.logic;

import uk.eppingforestfinds.core.WatchPaths;

/** A stop reached on the watch that the phone has not yet shown as reached. */
public final class PendingCheckIn {
    public final String walkId;
    public final int stopIndex;
    public final long checkedAt;
    /** Handed to the system for delivery. */
    public boolean sent;
    /** When it was put with the phone connected; null when not known to have arrived. */
    public Long deliveredAt;

    public PendingCheckIn(String walkId, int stopIndex, long checkedAt) {
        this.walkId = walkId;
        this.stopIndex = stopIndex;
        this.checkedAt = checkedAt;
    }

    /** The data item this check-in travels as. */
    public String path() {
        return WatchPaths.CHECK_IN + walkId + "/" + stopIndex;
    }
}
