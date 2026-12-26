package uk.eppingforestfinds.wear.logic;

/** Whether asking for location can still bring up the system's dialog. */
public final class LocationAsk {
    private LocationAsk() {}

    /** {@code rationale} is shouldShowRequestPermissionRationale: false once asked means refused for good. */
    public static boolean canAsk(boolean asked, boolean rationale) {
        return !asked || rationale;
    }
}
