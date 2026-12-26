package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static uk.eppingforestfinds.wear.logic.Samples.NOW;
import static uk.eppingforestfinds.wear.logic.Samples.at;
import static uk.eppingforestfinds.wear.logic.Samples.walk;

import org.junit.Test;

public class WalkStateTest {
    private static WalkState following(int... reached) {
        WalkState state = new WalkState();
        state.receive(walk(reached));
        return state;
    }

    @Test
    public void aStopChecksInByItselfWithinTenMetresOnAGoodFix() {
        WalkState state = following();
        assertFalse(state.autoCheckIn(at(12), NOW));
        assertFalse(state.autoCheckIn(at(2, 40, 1), NOW));
        assertTrue(state.autoCheckIn(at(2), NOW));
        assertEquals(1, state.reachedCount());
        assertEquals(Integer.valueOf(1), state.nextStop());
    }

    @Test
    public void walkingOnLeavesTheCheckedInScreenButANeighbourStopIsHeld() {
        WalkState state = new WalkState();
        state.receive(walk("w", NOW, 0, new double[] {0, 16}));
        assertTrue(state.autoCheckIn(at(0), NOW));
        assertFalse(state.autoCheckIn(at(17), NOW));
        assertNull(state.justCheckedIn);
        assertEquals(1, state.reachedCount());
    }

    @Test
    public void theNextStopIsLookedForAfterTheLastReached() {
        assertEquals(Integer.valueOf(2), following(1).nextStop());
        assertEquals(Integer.valueOf(0), following(2).nextStop());
        assertTrue(following(0, 1, 2).isFinished());
    }

    @Test
    public void aWatchCheckInIsKeptUntilThePhoneShowsIt() {
        WalkState state = following();
        state.checkIn(0, at(0), NOW);
        state.receive(walk());
        assertTrue(state.isReached(0));
        state.receive(walk(0));
        assertTrue(state.pending.isEmpty());
        assertTrue(state.isReached(0));
    }

    @Test
    public void startAgainOnThePhoneClearsTheWatch() {
        WalkState state = following(0);
        state.checkIn(1, null, NOW);
        assertTrue(state.receive(walk()));
        assertEquals(0, state.reachedCount());
        assertTrue(state.pending.isEmpty());
        // The walker may still be standing on a cleared stop.
        assertFalse(state.autoCheckIn(at(0), NOW));
    }

    @Test
    public void startAgainIsNoticedAfterADeliveredCheckIn() {
        WalkState state = following();
        state.checkIn(0, null, NOW);
        state.pending.get(0).deliveredAt = NOW;
        assertTrue(state.receive(walk("w", NOW + WalkState.APPLY_GRACE_MS + 1, 0, new double[] {0, 300, 600})));
        assertTrue(state.pending.isEmpty());
    }

    @Test
    public void anEndedWalkStaysEndedUntilOpenedAgain() {
        WalkState state = following();
        state.end();
        state.receive(walk(0));
        assertFalse(state.isFollowing(NOW));
        state.receive(walk("w", NOW, 5, new double[] {0, 300, 600}, 0));
        assertTrue(state.isFollowing(NOW));
    }

    @Test
    public void anUntouchedWalkGoesStaleAfterTwelveHours() {
        WalkState state = following();
        assertFalse(state.isStale(NOW + WalkState.STALE_AFTER_MS));
        assertTrue(state.isStale(NOW + WalkState.STALE_AFTER_MS + 1));
    }

    @Test
    public void theWalkIsRememberedAcrossLaunches() {
        WalkState state = following(0);
        state.checkIn(1, at(300), NOW);
        state.pending.get(0).sent = true;
        WalkState again = WalkState.fromJson(state.toJson());
        assertEquals(state.toJson(), again.toJson());
        assertEquals(2, again.reachedCount());
        assertEquals("/eff/checkin/w/1", again.pending.get(0).path());
    }
}
