package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class WalkSessionTest {
    static final long START = 1_798_200_000_000L;
    /** About 111 m of latitude per 0.001 degrees. */
    static final String SNAPSHOT = "{\"v\":1,\"walkId\":\"w\",\"title\":\"Oak walk\",\"coins\":{\"earned\":0,\"total\":1},"
            + "\"items\":[{\"kind\":\"stop\",\"name\":\"Gate\",\"lat\":51.600,\"lon\":0,\"reached\":false,\"stopIndex\":0},"
            + "{\"kind\":\"checkpoint\",\"name\":\"Oak\",\"lat\":51.601,\"lon\":0,\"reached\":false,\"order\":1,\"coin\":true,\"verified\":false},"
            + "{\"kind\":\"stop\",\"name\":\"Pond\",\"lat\":51.602,\"lon\":0,\"reached\":false,\"stopIndex\":1,\"story\":\"Deep.\"}],"
            + "\"completedAt\":null,\"updatedAt\":1}";

    static WalkSession walk() {
        return WalkSession.start(null, SNAPSHOT, START, 5000.0 / 60, START);
    }

    static Fix at(double lat, long now) {
        return new Fix(lat, 0, 5, now, 1.2);
    }

    @Test
    public void checksInWithinTenMetresAndRemembersItForTheApp() {
        WalkSession walk = walk();
        assertFalse(walk.onFix(at(51.60012, START), START));
        assertTrue(walk.onFix(at(51.60008, START), START));
        assertFalse(walk.onFix(at(51.60000, START), START));
        assertEquals(1, walk.checkIns().size());
        assertEquals("stop", walk.checkIns().get(0).kind);
        assertEquals(0, walk.checkIns().get(0).index);
        assertEquals(1, walk.next());
    }

    @Test
    public void ignoresAFixThatIsTooRoughOrTooOld() {
        WalkSession walk = walk();
        assertFalse(walk.onFix(new Fix(51.600, 0, 21, START, 1), START));
        assertFalse(walk.onFix(new Fix(51.600, 0, 5, START - 21_000, 1), START));
        assertTrue(walk.onFix(new Fix(51.600, 0, 20, START - 20_000, 1), START));
    }

    @Test
    public void imHereChecksInTheNextStop() {
        WalkSession walk = walk();
        assertTrue(walk.checkInNext(START));
        assertTrue(walk.items().get(0).reached);
        assertEquals("stop", walk.checkIns().get(0).kind);
        assertTrue(walk.checkInNext(START));
        assertEquals("checkpoint", walk.checkIns().get(1).kind);
        assertNull(walk.completedAt());
        assertTrue(walk.checkInNext(START + 5));
        assertEquals(Long.valueOf(START + 5), walk.completedAt());
        assertFalse(walk.checkInNext(START + 6));
    }

    @Test
    public void theAppsNewPictureKeepsWhatWasCheckedInHere() {
        WalkSession walk = walk();
        walk.onFix(at(51.600, START), START);
        walk.apply(SNAPSHOT, START + 1);
        assertTrue(walk.items().get(0).reached);
    }

    @Test
    public void survivesBeingSavedAndReadAgain() {
        WalkSession walk = walk();
        walk.onFix(at(51.600, START), START);
        WalkSession read = WalkSession.fromJson(walk.toJson());
        assertEquals(START, read.session());
        assertEquals("w", read.walkId());
        assertEquals(1, read.checkIns().size());
        assertTrue(read.items().get(0).reached);
        assertEquals("Deep.", read.items().get(2).story);
        assertEquals(walk.toJson(), read.toJson());
        assertNull(WalkSession.fromJson("nonsense"));
    }

    @Test
    public void startingAgainAfterASwipeResumesTheSameAttempt() {
        WalkSession walk = walk();
        walk.onFix(at(51.600, START), START);
        walk.end();
        WalkSession again = WalkSession.start(walk, SNAPSHOT, START, 80, START + 1);
        assertFalse(again.ended());
        assertEquals(1, again.checkIns().size());
        assertEquals(0, WalkSession.start(walk, SNAPSHOT, START + 9, 80, START + 9).checkIns().size());
    }

    @Test
    public void runsForFourHours() {
        assertFalse(walk().expired(START + 4 * 3_600_000L - 1));
        assertTrue(walk().expired(START + 4 * 3_600_000L));
    }

    @Test(expected = IllegalArgumentException.class)
    public void refusesAWalkItCannotRead() {
        WalkSession.start(null, "{\"walkId\":\"w\"}", START, 80, START);
    }
}
