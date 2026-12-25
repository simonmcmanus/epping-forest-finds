package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static uk.eppingforestfinds.wear.logic.Samples.NOW;
import static uk.eppingforestfinds.wear.logic.Samples.at;
import static uk.eppingforestfinds.wear.logic.Samples.place;
import static uk.eppingforestfinds.wear.logic.Samples.tree;
import static uk.eppingforestfinds.wear.logic.Samples.walk;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class GuideEngineTest {
    private final List<NearbyItem> items = new ArrayList<>();
    private final GuideEngine engine = new GuideEngine((lat, lon, state, now) -> items, new WalkState());

    private static GuideEngine.Inputs inputs(Fix fix) {
        GuideEngine.Inputs in = new GuideEngine.Inputs();
        in.fix = fix;
        in.facing = 0.0;
        in.access = GuideEngine.Access.GRANTED;
        in.active = true;
        in.nowMs = NOW;
        return in;
    }

    @Test
    public void offAWalkTheClosestFindHasTheScreenWithTheNextTwoUnderIt() {
        items.add(tree("a", 40, 1));
        items.add(place("Tavern", 300));
        items.add(place("Lodge", 400));
        items.add(place("Camp", 500));
        Screen screen = engine.refresh(inputs(at(0)));
        assertEquals(Screen.Kind.NEARBY_FIND, screen.kind);
        assertEquals("Oak, tag 4021", screen.name);
        assertEquals(2, screen.rows.size());
        assertEquals("Lodge", screen.rows.get(1).item.name);
        assertFalse(engine.wantsService(inputs(at(0))));
    }

    @Test
    public void aPickedPlaceBeatsAWalkWhichBeatsNearby() {
        items.add(place("Tavern", 50));
        engine.receiveWalk(walk());
        assertEquals(Screen.Kind.FOLLOWING, engine.refresh(inputs(at(-200))).kind);
        engine.destination = Samples.destination(420, NOW);
        Screen screen = engine.refresh(inputs(at(-200)));
        assertEquals(Screen.Kind.DEST_AWAY, screen.kind);
        assertEquals(1, screen.rows.size());
        assertEquals("Tavern", screen.rows.get(0).item.name);
        engine.destination = null;
        assertEquals("Stop 1", engine.refresh(inputs(at(-200))).name);
    }

    @Test
    public void alsoNearIsNeverTheTargetItself() {
        items.add(place("The Owl", 420));
        engine.destination = Samples.destination(420, NOW);
        assertTrue(engine.refresh(inputs(at(0))).rows.isEmpty());
    }

    @Test
    public void offScreenNothingAlsoNearIsWorkedOutAndItIsBackOnReturning() {
        int[] asked = {0};
        items.add(place("Tavern", 50));
        GuideEngine counted = new GuideEngine((lat, lon, state, now) -> {
            asked[0]++;
            return items;
        }, new WalkState());
        counted.destination = Samples.destination(420, NOW);
        GuideEngine.Inputs away = inputs(at(0));
        away.active = false;
        assertTrue(counted.refresh(away).rows.isEmpty());
        counted.receiveWalk(walk());
        counted.destination = null;
        GuideEngine.Inputs walking = inputs(at(-200));
        walking.active = false;
        assertTrue(counted.refresh(walking).rows.isEmpty());
        assertEquals(0, asked[0]);
        assertEquals("Tavern", counted.refresh(inputs(at(-200))).rows.get(0).item.name);
    }

    @Test
    public void arrivingAtAPickedTreeCarriesItsTagAndStopsFollowing() {
        items.add(tree("a", 0, 1));
        engine.destination = new Destination("Oak", Samples.lat(0), Samples.LON, "tree-english-oak", NOW);
        assertTrue(engine.wantsService(inputs(at(100))));
        Screen screen = engine.refresh(inputs(at(2)));
        assertEquals(Screen.Kind.DEST_ARRIVED, screen.kind);
        assertEquals("4021", screen.item.tag);
        assertFalse(engine.wantsService(inputs(at(2))));
        assertEquals(1, engine.takeBuzzes().size());
    }

    @Test
    public void aStopIsArrivedAtThenCheckedInByHandOnAWeakerFix() {
        engine.receiveWalk(walk());
        assertEquals(Screen.Kind.ARRIVED_STOP, engine.refresh(inputs(at(30))).kind);
        engine.checkIn(inputs(at(30)));
        Screen screen = engine.refresh(inputs(at(30)));
        assertEquals(Screen.Kind.CHECKED_IN, screen.kind);
        assertEquals("Stop 2", screen.next);
        assertEquals("Story 1", screen.story);
        engine.showNextStop();
        assertEquals(Screen.Kind.FOLLOWING, engine.refresh(inputs(at(100))).kind);
    }

    @Test
    public void theLastStopFinishesTheWalkAndDoneReturnsToNearby() {
        engine.receiveWalk(walk(0, 1));
        Screen screen = engine.refresh(inputs(at(600)));
        assertEquals(Screen.Kind.FINISHED, screen.kind);
        assertEquals("Story 3", screen.story);
        assertFalse(engine.wantsService(inputs(at(600))));
        engine.endWalk();
        assertEquals(Screen.Kind.NEARBY_NOTHING, engine.refresh(inputs(at(600))).kind);
    }

    @Test
    public void refusedOrApproximateLocationSaysSo() {
        GuideEngine.Inputs in = inputs(null);
        in.access = GuideEngine.Access.DENIED;
        assertEquals(Screen.Kind.LOCATION_OFF, engine.refresh(in).kind);
        in.access = GuideEngine.Access.APPROXIMATE;
        assertEquals(Screen.Kind.PRECISE_OFF, engine.refresh(in).kind);
        engine.receiveWalk(walk());
        assertEquals(Screen.Kind.PRECISE_OFF, engine.refresh(in).kind);
    }

    @Test
    public void followingEndsByItselfWhenThePickedPlaceAndTheWalkExpire() {
        assertNull(engine.serviceExpiresAt(inputs(null)));
        engine.destination = Samples.destination(420, NOW);
        Long place = engine.serviceExpiresAt(inputs(null));
        assertEquals(Long.valueOf(NOW + Destination.LIFETIME_MS), place);
        engine.receiveWalk(walk());
        long end = engine.serviceExpiresAt(inputs(null));
        assertEquals(NOW + WalkState.STALE_AFTER_MS + 1, end);
        GuideEngine.Inputs later = inputs(null);
        later.nowMs = end - 1;
        assertTrue(engine.wantsService(later));
        later.nowMs = end;
        assertFalse(engine.wantsService(later));
        assertNull(engine.serviceExpiresAt(later));
    }

    @Test
    public void theTileStopsNamingATargetThatHasExpired() {
        engine.destination = Samples.destination(420, NOW);
        engine.refresh(inputs(at(0)));
        TileInfo tile = TileInfo.parse(engine.tile(inputs(at(0))).toJson());
        assertEquals("The Owl", tile.name(NOW + Destination.LIFETIME_MS - 1));
        assertNull(tile.name(NOW + Destination.LIFETIME_MS));
        engine.destination = null;
        engine.receiveWalk(walk());
        engine.refresh(inputs(at(-200)));
        tile = TileInfo.parse(engine.tile(inputs(at(-200))).toJson());
        assertEquals("Stop 1", tile.name(NOW + WalkState.STALE_AFTER_MS));
        assertNull(tile.name(NOW + WalkState.STALE_AFTER_MS + 1));
    }

    @Test
    public void theTileSaysWarmerAndColder() {
        engine.destination = Samples.destination(420, NOW);
        engine.refresh(inputs(at(0)));
        assertNull(engine.tile(inputs(at(0))).trend);
        engine.refresh(inputs(at(20)));
        TileInfo warmer = engine.tile(inputs(at(20)));
        assertEquals(Trend.Word.WARMER, warmer.trend);
        assertEquals("Heading to", warmer.heading);
        engine.refresh(inputs(at(0)));
        assertEquals(Trend.Word.COLDER, engine.tile(inputs(at(0))).trend);
        assertEquals(warmer.name, TileInfo.parse(warmer.toJson()).name);
    }

    @Test
    public void whileTheFindsAreStillLoadingTheWatchDoesNotSayNothingIsClose() {
        GuideEngine loading = new GuideEngine(new NearbySource() {
            @Override
            public List<NearbyItem> near(double lat, double lon, String state, long now) {
                return new ArrayList<>();
            }

            @Override
            public boolean isReady() {
                return false;
            }
        }, new WalkState());
        assertEquals(Screen.Kind.NEARBY_LOCATING, loading.refresh(inputs(at(0))).kind);
    }

    @Test
    public void theReadersStateFromThePhoneReachesTheRanking() {
        String[] seen = new String[1];
        GuideEngine told = new GuideEngine((lat, lon, state, now) -> {
            seen[0] = state;
            return items;
        }, new WalkState());
        told.widgetState = "{\"filters\":[]}";
        told.refresh(inputs(at(0)));
        assertEquals("{\"filters\":[]}", seen[0]);
    }
}
