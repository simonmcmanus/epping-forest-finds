package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class GuideModeTest {
    private static final long STARTED = 1_798_000_000_000L;
    private static final long DAY = 24L * 3_600_000L;
    private static final String WALK = "\"activeWalk\":{\"id\":\"oak-trail\",\"reached\":[0],\"startedAt\":" + STARTED + "}";
    private static final String DESTINATION = "\"destination\":{\"name\":\"Pond\",\"lat\":51.66,\"lon\":0.04}";

    private static GuideMode mode(String json, long now) {
        return GuideMode.of(GuideState.parse(json), now);
    }

    @Test
    public void nearbyBeforeTheAppHasSaidAnything() {
        assertEquals(GuideMode.NEARBY, GuideMode.of(null, STARTED));
        assertEquals(GuideMode.NEARBY, mode("{}", STARTED));
    }

    @Test
    public void aPickedDestinationBeatsAWalk() {
        assertEquals(GuideMode.DESTINATION, mode("{\"walksMember\":true," + WALK + "," + DESTINATION + "}", STARTED));
        assertEquals(GuideMode.DESTINATION, mode("{" + DESTINATION + "}", STARTED));
    }

    @Test
    public void aWalkIsUnderWayForADay() {
        String walking = "{\"walksMember\":true," + WALK + "}";
        assertEquals(GuideMode.WALK, mode(walking, STARTED + DAY));
        assertEquals(GuideMode.NEARBY, mode(walking, STARTED + DAY + 1));
    }

    @Test
    public void onlySomeoneWithWalksFollowsOne() {
        assertEquals(GuideMode.NEARBY, mode("{\"walksMember\":false," + WALK + "}", STARTED));
    }

    @Test
    public void thePriorityFromWhatASurfaceAlreadyKnows() {
        assertEquals(GuideMode.DESTINATION, GuideMode.of(true, true));
        assertEquals(GuideMode.DESTINATION, GuideMode.of(true, false));
        assertEquals(GuideMode.WALK, GuideMode.of(false, true));
        assertEquals(GuideMode.NEARBY, GuideMode.of(false, false));
    }
}
