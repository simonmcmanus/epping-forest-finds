package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/** What of the reader's state leaves the phone for the watch. */
public class WatchStateTest {
    private static final String EVERYTHING = "{\"schema\":1,\"updatedAt\":1798108920000,\"filters\":[\"trees\",\"pubs\"],"
            + "\"walksMember\":true,\"visits\":{\"id:hall\":{\"count\":3,\"lastAt\":1798108920000}},"
            + "\"activeWalk\":{\"id\":\"oak-trail\",\"reached\":[0],\"startedAt\":1798108920000},"
            + "\"verifiedTrees\":[\"tree:r2\"],\"destination\":{\"name\":\"Pond\",\"lat\":51.66,\"lon\":0.04}}";

    @Test
    public void onlyFiltersMembershipAndVerifiedTreesGoToTheWatch() {
        assertEquals("{\"filters\":[\"trees\",\"pubs\"],\"walksMember\":true,\"verifiedTrees\":[\"tree:r2\"]}",
                WatchState.trim(EVERYTHING));
    }

    @Test
    public void verifiedTreesStayBehindForSomeoneWhoCannotEarnCoins() {
        assertEquals("{\"filters\":[],\"walksMember\":false}",
                WatchState.trim("{\"filters\":[],\"walksMember\":false,\"verifiedTrees\":[\"tree:r2\"]}"));
    }

    @Test
    public void filtersNeverChosenAreNotSentAsAChoiceOfNone() {
        assertEquals("{\"walksMember\":false}", WatchState.trim("{}"));
    }

    @Test
    public void textThatNeedsEscapingArrivesAsItLeft() {
        String sent = WatchState.trim("{\"filters\":[\"a\\\"b\\\\c\\nd\"]}");
        assertEquals("a\"b\\c\nd", GuideState.parse(sent).filters.get(0));
    }

    @Test
    public void damagedStateSendsNothing() {
        assertNull(WatchState.trim("not json"));
        assertNull(WatchState.trim(null));
    }
}
