package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static uk.eppingforestfinds.wear.logic.Samples.NOW;
import static uk.eppingforestfinds.wear.logic.Samples.at;
import static uk.eppingforestfinds.wear.logic.Samples.place;
import static uk.eppingforestfinds.wear.logic.Samples.tree;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public class NearbyGuideTest {
    private final NearbyGuide guide = new NearbyGuide();

    private NearbyGuide.Sight look(List<NearbyItem> items, Fix fix) {
        return guide.look(items, fix, NOW, tree -> tree.coins);
    }

    @Test
    public void arrivingTapsOnceAndHoldsUntilWellAway() {
        List<NearbyItem> items = Collections.singletonList(tree("a", 0, 1));
        assertEquals(NearbyGuide.Kind.LOCATING, look(items, null).kind);
        assertEquals(NearbyGuide.Kind.AWAY, look(items, at(11)).kind);
        NearbyGuide.Sight arrived = look(items, at(9));
        assertEquals(NearbyGuide.Kind.AT, arrived.kind);
        assertTrue(arrived.tap);
        assertEquals(NearbyGuide.Kind.AT, look(items, at(14)).kind);
        assertEquals(NearbyGuide.Kind.AWAY, look(items, at(16)).kind);
        NearbyGuide.Sight again = look(items, at(8));
        assertEquals(NearbyGuide.Kind.AT, again.kind);
        assertFalse(again.tap);
    }

    @Test
    public void aTreeArrivedAtIsHeldWhenANearerOneTakesItsPlaceInTheList() {
        assertTrue(look(Collections.singletonList(tree("a", 0, 0)), at(0)).tap);
        // The short list holds only the nearest tree, so walking a little way swaps a neighbour in.
        List<NearbyItem> neighbour = Collections.singletonList(tree("b", 17, 0));
        NearbyGuide.Sight held = look(neighbour, at(12));
        assertEquals("tree:a", held.item.id);
        assertEquals(NearbyGuide.Kind.AT, held.kind);
        assertFalse(held.tap);
        assertEquals("tree:b", look(neighbour, at(16)).item.id);
    }

    @Test
    public void aTreeVerifiedOnThePhoneDoesNotGetItsCoinsBackWhenANeighbourTakesItsPlace() {
        look(Collections.singletonList(tree("a", 0, 2)), at(0));
        // The phone says it is verified: the same tree comes back paying nothing.
        assertEquals(0, look(Collections.singletonList(tree("a", 0, 0)), at(1)).item.coins);
        NearbyGuide.Sight held = look(Collections.singletonList(tree("b", 17, 2)), at(12));
        assertEquals("tree:a", held.item.id);
        assertEquals(0, held.item.coins);
    }

    @Test
    public void aTreeArrivedAtGoesWithTheTreesFilter() {
        look(Collections.singletonList(tree("a", 0, 0)), at(0));
        assertEquals("Tavern", look(Collections.singletonList(place("Tavern", 100)), at(1)).item.name);
    }

    @Test
    public void onlyAGoodFixArrives() {
        List<NearbyItem> items = Collections.singletonList(tree("a", 0, 0));
        assertEquals(NearbyGuide.Kind.AWAY, look(items, at(5, 40, 1)).kind);
        assertEquals(NearbyGuide.Kind.AWAY, look(items, at(5, 8, 20)).kind);
        assertEquals(NearbyGuide.Kind.LOCATING, look(items, at(5, 80, 1)).kind);
        assertEquals(NearbyGuide.Kind.LOCATING, look(items, at(5, 8, 130)).kind);
        assertEquals(NearbyGuide.Kind.AT, look(items, at(5)).kind);
    }

    @Test
    public void aTreeAtHandComesBeforeACloserPlace() {
        List<NearbyItem> items = Arrays.asList(place("Lodge", 2), tree("t", 8, 0));
        assertEquals("tree:t", look(items, at(0)).item.id);
    }

    @Test
    public void aTreeTakesOverFromAPlaceArrivedAt() {
        List<NearbyItem> items = Arrays.asList(place("Lodge", 0), tree("t", 14, 0));
        assertEquals("Lodge", look(items, at(0)).item.id);
        assertEquals("tree:t", look(items, at(6)).item.id);
    }

    @Test
    public void nothingListedIsNothingCloseBy() {
        assertEquals(NearbyGuide.Kind.NOTHING, look(Collections.emptyList(), at(0)).kind);
    }
}
