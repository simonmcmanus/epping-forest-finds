package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static uk.eppingforestfinds.core.WalkSessionTest.START;
import static uk.eppingforestfinds.core.WalkSessionTest.at;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.TimeZone;
import org.junit.Test;

public class LockCardsTest {
    private static final double PACE = 5000.0 / 60;
    private static final String LIST = "{\"v\":2,\"coins\":true,\"withinMetres\":1000,"
            + "\"trees\":[{\"key\":\"r1\",\"target\":\"tree:r1\",\"name\":\"Oak\",\"tag\":\"4021\",\"lat\":51.60036,\"lon\":0,\"coins\":2,\"story\":\"Old.\"}],"
            + "\"places\":[{\"kind\":\"pubs\",\"name\":\"The Tavern\",\"lat\":51.6027,\"lon\":0,\"icon\":\"beer\",\"path\":\"/nearby#place=a\"},"
            + "{\"kind\":\"underground\",\"name\":\"Loughton station\",\"lat\":51.6063,\"lon\":0,\"icon\":\"underground\",\"path\":\"/nearby#place=b\",\"station\":true}],"
            + "\"walks\":[]}";

    private static NearbyList list() {
        return NearbyList.parse(LIST);
    }

    private static List<String> labels(LockCard card) {
        List<String> out = new ArrayList<>();
        for (LockCard.Action action : card.actions) out.add(action.label);
        return out;
    }

    @Test
    public void distancesAndTimesReadAsInTheDesign() {
        assertEquals("420 m", LockText.distance(420.4));
        assertEquals("1 km", LockText.distance(999.6));
        assertEquals("1.4 km", LockText.distance(1420));
        assertEquals("12 km", LockText.distance(12_300));
        assertEquals("Under 1 min", LockText.time(50, PACE));
        assertEquals("5 min", LockText.time(420, PACE));
    }

    @Test
    public void nearbyShowsTheClosestThenTwoMore() {
        LockCard card = LockCards.nearby(list(), START, at(51.600, START), "Loughton", TimeZone.getTimeZone("UTC"), START);
        // START is 11:20 UTC; the card stops three hours later.
        assertEquals("Loughton \u00b7 nearby \u00b7 stops at " + LockText.clock(START + 3 * 3_600_000L, TimeZone.getTimeZone("UTC")), card.subText);
        assertEquals("Oak, tag 4021 \u00b7 40 m", card.title);
        assertEquals(Arrays.asList("The Tavern \u00b7 300 m", "Loughton station \u00b7 701 m"), card.lines);
        assertEquals(Arrays.asList("Open map", "Stop"), labels(card));
        assertEquals("eppingforestfinds://tree/r1", card.link);
        assertEquals(false, card.promoted);
    }

    @Test
    public void nearbyAsksForAVerifyAtATree() {
        LockCard card = LockCards.nearby(list(), START, at(51.60036, START), null, TimeZone.getTimeZone("UTC"), START);
        assertEquals("You're at an Oak", card.title);
        assertEquals("Look for tag 4021 \u00b7 +2 coins", card.lines.get(0));
        assertEquals("Old.", card.lines.get(1));
        assertEquals(Arrays.asList("Verify tree", "Stop"), labels(card));
    }

    @Test
    public void nearbySaysItIsLookingWithNoFix() {
        LockCard card = LockCards.nearby(list(), START, null, null, TimeZone.getTimeZone("UTC"), START);
        assertEquals("Looking for your location", card.title);
        assertEquals("Nearby", card.subText.split(" \u00b7 ")[0]);
    }

    /** One event 40 m from 51.600, over a minute after START, and a pub beyond it. */
    private static NearbyList listWithEvent() {
        return NearbyList.parse("{\"v\":2,\"coins\":false,\"withinMetres\":1000,\"trees\":[],\"places\":["
                + "{\"kind\":\"events\",\"name\":\"Fair\",\"lat\":51.60036,\"lon\":0,\"icon\":\"event\",\"path\":\"/nearby#place=e\",\"ends\":" + (START + 60_000) + "},"
                + "{\"kind\":\"pubs\",\"name\":\"The Tavern\",\"lat\":51.6027,\"lon\":0,\"icon\":\"beer\",\"path\":\"/nearby#place=a\"}],\"walks\":[]}");
    }

    @Test
    public void anEndedEventLeavesTheCards() {
        NearbyList events = listWithEvent();
        TimeZone utc = TimeZone.getTimeZone("UTC");
        long over = START + 61_000;
        assertEquals("Fair \u00b7 40 m", LockCards.nearby(events, START, at(51.600, START), null, utc, START).title);
        LockCard card = LockCards.nearby(events, START, at(51.600, over), null, utc, over);
        assertEquals("The Tavern \u00b7 300 m", card.title);
        assertEquals(Collections.<String>emptyList(), card.lines);
        GuideState.Destination to = new GuideState.Destination("Loughton Camp", 51.60378, 0, "historic", "/nearby#place=id%3A9", 1L);
        LockCard heading = LockCards.destination(to, at(51.600, over), events, Collections.<String>emptyList(), PACE, new Trend(), over);
        assertEquals("Also near: The Tavern \u00b7 300 m", heading.lines.get(1));
    }

    @Test
    public void nearbyWithNothingInReachNamesTheFiltersThatAreOn() {
        NearbyList none = NearbyList.parse("{\"v\":2,\"coins\":false,\"withinMetres\":1000,\"trees\":[],\"places\":[],"
                + "\"walks\":[{\"name\":\"Oak walk\",\"lat\":51.6027,\"lon\":0,\"path\":\"/walks/oak\"}],"
                + "\"empty\":{\"icons\":[\"bus\",\"beer\"],\"text\":\"No bus stops or pubs within 12 min\"}}");
        LockCard card = LockCards.nearby(none, START, at(51.600, START), null, TimeZone.getTimeZone("UTC"), START);
        assertEquals("No bus stops or pubs within 12 min", card.title);
        assertEquals("bus", card.icon);
        assertEquals(Collections.singletonList("Oak walk \u00b7 300 m"), card.lines);
        assertEquals(Arrays.asList("Open map", "Stop"), labels(card));
    }

    @Test
    public void nearbyOutOfReachOfEverythingSaysNothingIsClose() {
        LockCard card = LockCards.nearby(list(), START, at(51.700, START), null, TimeZone.getTimeZone("UTC"), START);
        assertEquals("Nothing close by", card.title);
        assertEquals(Collections.singletonList("We'll show something when you get near"), card.lines);
    }

    @Test
    public void aDestinationShowsDistanceTimeAndWhatElseIsNear() {
        GuideState.Destination to = new GuideState.Destination("Loughton Camp", 51.60378, 0, "historic", "/nearby#place=id%3A9", 1L);
        Trend trend = new Trend();
        LockCards.destination(to, at(51.599, START), list(), Collections.<String>emptyList(), PACE, trend, START);
        LockCard card = LockCards.destination(to, at(51.600, START), list(), Collections.<String>emptyList(), PACE, trend, START);
        assertEquals("Heading to", card.subText);
        assertEquals("Loughton Camp", card.title);
        assertEquals("420 m \u00b7 5 min \u00b7 Warmer", card.lines.get(0));
        assertEquals("Also near: Oak 4021 \u00b7 40 m \u00b7 +2", card.lines.get(1));
        assertEquals("420 m", card.shortText);
        assertEquals(true, card.promoted);
        assertEquals(Arrays.asList("Open map", "Stop"), labels(card));
        assertEquals("eppingforestfinds://open/nearby#place=id%3A9", card.link);
    }

    @Test
    public void arrivingAtATreeOffersVerify() {
        GuideState.Destination to = new GuideState.Destination("the oak", 51.60036, 0, null, "/nearby#tree=r1", 1L);
        LockCard card = LockCards.destination(to, at(51.60036, START), list(), Collections.<String>emptyList(), PACE, new Trend(), START);
        assertEquals("You're at the oak", card.title);
        assertEquals(Collections.singletonList("Look for tag 4021 \u00b7 +2 coins"), card.lines);
        assertEquals("Here", card.shortText);
        assertEquals(Arrays.asList("Verify tree", "Done"), labels(card));
        assertEquals("eppingforestfinds://tree/r1", card.actions.get(0).url);
        LockCard verified = LockCards.destination(to, at(51.60036, START), list(), Collections.singletonList("tree:r1"), PACE, new Trend(), START);
        assertEquals(Collections.singletonList("Done"), labels(verified));
    }

    @Test
    public void aWalkShowsTheNextStopAndOneSegmentPerStop() {
        WalkSession walk = WalkSessionTest.walk();
        walk.onFix(at(51.600, START - 120_000), START - 120_000);
        LockCard card = LockCards.walk(walk, at(51.599, START), null, START);
        assertEquals("Oak walk \u00b7 0 of 1 coins", card.subText);
        assertEquals("Oak", card.title);
        assertEquals("222 m \u00b7 3 min \u00b7 Stop 2 of 3", card.lines.get(0));
        assertEquals(Arrays.asList(LockCard.Segment.DONE, LockCard.Segment.CURRENT, LockCard.Segment.TODO), card.segments);
        assertEquals(Collections.singletonList("End walk"), labels(card));
        assertEquals("eppingforestfinds://end-walk/w", card.actions.get(0).url);
        assertEquals("eppingforestfinds://walk/w?checkpoint=1", card.link);
        assertEquals("222 m", card.shortText);
    }

    @Test
    public void imHereIsOfferedOnlyInTheAppsCheckInRange() {
        WalkSession walk = WalkSessionTest.walk();
        List<String> without = Collections.singletonList("End walk");
        List<String> with = Arrays.asList("I'm here", "End walk");
        // The next stop is at 51.600: 75 m to get in, 90 m before it goes again, as in the app.
        assertEquals(without, labels(LockCards.walk(walk, at(51.60072, START), null, START)));
        assertEquals(with, labels(LockCards.walk(walk, at(51.60066, START), null, START)));
        assertEquals(with, labels(LockCards.walk(walk, at(51.60079, START), null, START)));
        assertEquals(without, labels(LockCards.walk(walk, at(51.60083, START), null, START)));
        assertEquals(without, labels(LockCards.walk(walk, at(51.60072, START), null, START)));
        assertEquals(without, labels(LockCards.walk(walk, null, null, START)));
        assertEquals(without, labels(LockCards.walk(walk, at(51.600, START - 21_000), null, START)));
    }

    @Test
    public void aTreeOnAWalkHasNoImHere() {
        WalkSession walk = WalkSessionTest.walk();
        walk.onFix(at(51.600, START), START);
        LockCard card = LockCards.walk(walk, at(51.6008, START + 120_000), null, START + 120_000);
        assertEquals("Oak", card.title);
        assertEquals(Collections.singletonList("End walk"), labels(card));
    }

    @Test
    public void aWalkAtACoinTreeAsksForAVerify() {
        WalkSession walk = WalkSessionTest.walk();
        walk.onFix(at(51.600, START), START);
        walk.onFix(at(51.601, START), START);
        LockCard card = LockCards.walk(walk, at(51.601, START), null, START);
        assertEquals("You're at a veteran tree", card.title);
        assertEquals(Arrays.asList("Verify tree", "End walk"), labels(card));
    }

    @Test
    public void aWalkAtAStopThatIsACoinTreeAsksForAVerify() {
        WalkSession walk = WalkSession.start(null, WalkSessionTest.SNAPSHOT.replace("\"stopIndex\":1,", "\"stopIndex\":1,\"coin\":true,\"verified\":false,"),
                START, PACE, START);
        walk.onFix(at(51.602, START), START);
        LockCard card = LockCards.walk(walk, at(51.602, START), null, START);
        assertEquals("You're at a veteran tree", card.title);
        assertEquals(Arrays.asList("Verify tree", "End walk"), labels(card));
        assertEquals("eppingforestfinds://walk/w?stop=1", card.link);
    }

    @Test
    public void aGuessAtWhatAVerifyPaysNamesNoNumber() {
        NearbyList guess = NearbyList.parse(LIST.replace("\"coins\":2,", "\"coins\":2,\"unsure\":true,"));
        TimeZone utc = TimeZone.getTimeZone("UTC");
        assertEquals("Look for tag 4021 \u00b7 a coin",
                LockCards.nearby(guess, START, at(51.60036, START), null, utc, START).lines.get(0));
        GuideState.Destination to = new GuideState.Destination("Loughton Camp", 51.60378, 0, "historic", "/nearby#place=id%3A9", 1L);
        assertEquals("Also near: Oak 4021 \u00b7 40 m \u00b7 a coin",
                LockCards.destination(to, at(51.600, START), guess, Collections.<String>emptyList(), PACE, new Trend(), START).lines.get(1));
    }

    @Test
    public void atACheckedInCoinTreeGpsWobbleDoesNotFlipTheCard() {
        WalkSession walk = WalkSessionTest.walk();
        walk.onFix(at(51.600, START), START);
        walk.onFix(at(51.601, START), START);
        // 20 m from the tree: not enough to arrive, but not yet gone.
        assertEquals(false, LockCards.walk(walk, at(51.60118, START), null, false, START).arrived);
        LockCard held = LockCards.walk(walk, at(51.60118, START), null, true, START);
        assertEquals("You're at a veteran tree", held.title);
        assertEquals(true, held.arrived);
        assertEquals(false, LockCards.walk(walk, at(51.60128, START), null, true, START).arrived);
    }

    @Test
    public void aFinishedWalkSaysSo() {
        WalkSession walk = WalkSessionTest.walk();
        for (double lat : new double[] {51.600, 51.601, 51.602}) walk.onFix(at(lat, START), START);
        LockCard card = LockCards.walk(walk, null, null, START);
        assertEquals("Walk complete", card.title);
        assertEquals(Arrays.asList("All stops reached", "Checked in at Pond", "Deep."), card.lines);
        assertEquals(false, card.promoted);
        assertNull(card.shortText);
    }

    @Test
    public void aPickedTreeHandedOverWithNoPictureShowsTheTree() {
        for (String path : new String[] {"/nearby#tree=r9", "/nearby#town-tree=7"}) {
            Picked picked = Picked.parse("{\"name\":\"Lime\",\"lat\":51.6,\"lon\":0,\"since\":1,\"path\":\"" + path + "\"}");
            LockCard card = LockCards.destination(picked.to, null, null, Collections.<String>emptyList(), PACE, new Trend(), START);
            assertEquals("tree", card.icon);
        }
    }
}
