package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.TimeZone;
import org.junit.Test;

/** The cases of test/widget-core.test.js that apply to Android, on the same fixtures. */
public class AroundYouTest {
    private static final double METRE = 1.0 / 111195;
    private static final long MINUTE = 60_000;
    private static final long HOUR = 60 * MINUTE;
    /** Thursday 24 December 2026, 10:42 in London. */
    private static final long NOW = 1_798_108_920_000L;
    private static final long TUESDAY = NOW - 2 * 24 * HOUR;
    private static final double[] HALL = {51.645594, 0.053484};
    private static final double[] CAMP = {51.6592, 0.0495};
    private static final double[] EMPTY = {51.668, 0.03};

    private static final WidgetData.Source FIXTURES = path -> {
        File file = new File(System.getProperty("widget.fixtures"), path);
        return file.exists() ? new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8) : null;
    };

    private static double[] north(double[] point, double metres) {
        return new double[] {point[0] + metres * METRE, point[1]};
    }

    private static String state(String filters, boolean member, String extra) {
        return "{\"schema\":1,\"filters\":[" + filters + "],\"walksMember\":" + member + extra + "}";
    }

    private static final String DEFAULT = "\"trees\",\"pubs\",\"ponds_streams\",\"cafes\"";

    private static String member() {
        return state(DEFAULT, true, "");
    }

    private static String visits(String... entries) {
        return ",\"visits\":{" + String.join(",", entries) + "}";
    }

    private static String visit(String key, int count, long lastAt) {
        return "\"" + key + "\":{\"count\":" + count + ",\"lastAt\":" + lastAt + "}";
    }

    private static String walking(long startedAt) {
        return ",\"activeWalk\":{\"id\":\"save-the-forest\",\"reached\":[0],\"startedAt\":" + startedAt + "}";
    }

    private static AroundYou.Input input(String state, double[] point) {
        AroundYou.Input in = new AroundYou.Input();
        in.state = GuideState.parse(state);
        in.now = NOW;
        in.timeZone = TimeZone.getTimeZone("Europe/London");
        if (point != null) in.fix = new LocationFix(point[0], point[1], 5, NOW, false);
        return in;
    }

    private static WidgetModel model(String state, double[] point) throws IOException {
        return AroundYou.model(FIXTURES, input(state, point));
    }

    private static List<String> titles(WidgetModel model) {
        List<String> out = new ArrayList<>();
        for (WidgetModel.Row row : model.rows) out.add(row.title);
        return out;
    }

    private static WidgetModel.Row row(WidgetModel model, String title) {
        for (WidgetModel.Row row : model.rows) {
            if (row.title.equals(title)) return row;
        }
        throw new AssertionError("No row " + title + " in " + titles(model));
    }

    @Test
    public void inTownCheckedInTitleRowsAndWalk() throws IOException {
        AroundYou.Input three = input(state(DEFAULT, true, visits(visit("id:hall", 3, NOW - MINUTE))), HALL);
        three.nearbyRows = 3;
        WidgetModel m = AroundYou.model(FIXTURES, three);
        assertEquals(WidgetModel.Kind.NEARBY, m.kind);
        assertEquals("Loughton", m.title);
        assertEquals("✓ Checked in at Lopping Hall", m.caption);
        assertEquals(" · as of 10:42", m.captionEnd);
        assertEquals(Arrays.asList("The Hobo Club", "English Oak, tag 15606", "Loughton station"), titles(m));
        assertEquals("15 m", m.rows.get(0).detail);
        assertEquals("470 m", m.rows.get(1).detail);
        assertEquals(2, m.rows.get(1).coins);
        assertEquals("/nearby#place=id:hobo", m.rows.get(0).path);
        assertEquals("Save the forest walk", m.banner.title);
        assertEquals("3.1 km · 37 min", m.banner.text);
        assertEquals("Start", m.banner.button.title);
        assertEquals("/walks/save-the-forest", m.banner.path);
        // The small size leads with what earns coins.
        assertEquals("English Oak, tag 15606", m.small.title);
        assertEquals("Loughton · 10:42", m.small.caption);
        assertEquals(2, m.small.coins);
    }

    @Test
    public void thereIsRoomForSixRowsOneForEachFilter() throws IOException {
        assertEquals(Arrays.asList("The Hobo Club", "English Oak, tag 15606", "Lost Pond", "Kings Oak Cafe", "Loughton station"),
                titles(model(state(DEFAULT, true, visits(visit("id:hall", 3, NOW - MINUTE))), HALL)));
    }

    @Test
    public void inTownNotAtAPlaceReadsAroundYou() throws IOException {
        WidgetModel m = model(member(), north(HALL, 90));
        assertEquals("Loughton", m.title);
        assertEquals("Nearby", m.caption);
        assertEquals("as of 10:42", m.shortCaptionEnd);
    }

    @Test
    public void aLiveFixSaysLiveForTwoMinutes() throws IOException {
        AroundYou.Input in = input(member(), HALL);
        in.fix = new LocationFix(HALL[0], HALL[1], 5, NOW - MINUTE, true);
        assertEquals(" · live", AroundYou.model(FIXTURES, in).captionEnd);
        in.fix = new LocationFix(HALL[0], HALL[1], 5, NOW - 2 * MINUTE, true);
        assertEquals(" · as of 10:40", AroundYou.model(FIXTURES, in).captionEnd);
    }

    @Test
    public void atATreeItCanBeVerified() throws IOException {
        WidgetModel m = model(state(DEFAULT, true, visits(visit("id:camp", 1, NOW - MINUTE))), CAMP);
        assertEquals("✓ Checked in at Loughton Camp", m.caption);
        WidgetModel.Row tree = row(m, "Beech, tag 9931");
        assertEquals("Here", tree.detail);
        assertEquals(2, tree.coins);
        assertTrue(tree.verify);
    }

    @Test
    public void verifyNeedsTenMetresAFreshAccurateFixAndAnUnverifiedTree() throws IOException {
        assertTrue(row(model(member(), north(CAMP, -9.5)), "Beech, tag 9931").verify);
        assertTrue(!row(model(member(), north(CAMP, -10.8)), "Beech, tag 9931").verify);
        AroundYou.Input in = input(member(), CAMP);
        in.fix = new LocationFix(CAMP[0], CAMP[1], 5, NOW - 6 * MINUTE, false);
        assertTrue(!row(AroundYou.model(FIXTURES, in), "Beech, tag 9931").verify);
        in.fix = new LocationFix(CAMP[0], CAMP[1], 26, NOW, false);
        WidgetModel.Row vague = row(AroundYou.model(FIXTURES, in), "Beech, tag 9931");
        assertTrue(!vague.verify);
        assertNotEquals("Here", vague.detail);
        WidgetModel verified = model(state(DEFAULT, true, ",\"verifiedTrees\":[\"tree:r2\"]"), CAMP);
        assertEquals(0, row(verified, "Beech, tag 9931").coins);
    }

    @Test
    public void aCheckInNeedsAnAccurateFixARecordedVisitAndThirtyMetres() throws IOException {
        String atHall = state(DEFAULT, true, visits(visit("id:hall", 3, NOW - MINUTE)));
        assertTrue(model(atHall, north(HALL, -29)).caption.startsWith("✓"));
        assertEquals("Nearby", model(atHall, north(HALL, -31)).caption);
        assertEquals("Nearby", model(member(), HALL).caption);
        assertEquals("Nearby", model(state(DEFAULT, true, visits(visit("id:hall", 3, NOW - 7 * HOUR))), HALL).caption);
    }

    @Test
    public void onAWalkTheNextStopIsTheTarget() throws IOException {
        WidgetModel m = model(state(DEFAULT, true, walking(NOW - HOUR)), HALL);
        assertEquals(WidgetModel.Kind.WALK, m.kind);
        assertEquals("Save the forest walk", m.caption);
        assertEquals(" · stop 2 of 3 · as of 10:42", m.shortCaptionEnd);
        assertEquals("Willingale plaque", m.target.name);
        assertTrue(m.target.longMeta.endsWith(" · Stop 2 of 3"));
        assertEquals(Arrays.asList(WidgetModel.Step.DONE, WidgetModel.Step.CURRENT, WidgetModel.Step.TODO), m.steps);
        assertEquals("Continue the walk", m.action.title);
        assertEquals("/walks/save-the-forest", m.path);
        assertTrue(titles(m).contains("The Hobo Club"));
        assertEquals("Stop 2 of 3", m.small.caption);
    }

    @Test
    public void aWalkEndsAfterADayOrAwayFromItsStops() throws IOException {
        assertEquals(WidgetModel.Kind.WALK, model(state(DEFAULT, true, walking(NOW - 23 * HOUR)), HALL).kind);
        assertNotEquals(WidgetModel.Kind.WALK, model(state(DEFAULT, true, walking(NOW - 25 * HOUR)), HALL).kind);
        assertEquals(WidgetModel.Kind.AWAY,
                model(state(DEFAULT, true, walking(NOW)), new double[] {51.655 - 8000 * METRE, 0.05}).kind);
        assertNotEquals(WidgetModel.Kind.WALK, model(state(DEFAULT, false, walking(NOW)), HALL).kind);
    }

    @Test
    public void aPickedPlaceTheWidgetDoesNotListIsDrawnWithThePictureTheAppNames() throws IOException {
        // As js/widget-state.js sends it: `icon` names forest/icons/<icon>.png.
        String stop = ",\"destination\":{\"name\":\"Willingale plaque\",\"lat\":51.6592,\"lon\":0.0495,"
                + "\"icon\":\"walk-start\",\"path\":\"/walks/save-the-forest\",\"at\":" + NOW + "}";
        WidgetModel m = model(state(DEFAULT, true, stop), HALL);
        assertEquals("icons/walk-start.png", m.target.icon);
        assertEquals("icons/walk-start.png", m.small.icon);
        assertEquals("/walks/save-the-forest", m.target.path);
    }

    @Test
    public void aPickedDestinationBeatsAWalkAndSaysWarmer() throws IOException {
        String picked = state(DEFAULT, true, walking(NOW) + ",\"destination\":{\"name\":\"Loughton Camp\","
                + "\"lat\":51.6592,\"lon\":0.0495,\"path\":\"/nearby#place=id:camp\",\"at\":" + NOW + "}");
        AroundYou.Input in = input(picked, HALL);
        in.fix = new LocationFix(HALL[0], HALL[1], 5, NOW, true);
        in.before = new LocationFix(HALL[0] - 100 * METRE, HALL[1], 5, NOW - MINUTE, true);
        WidgetModel m = AroundYou.model(FIXTURES, in);
        assertEquals(WidgetModel.Kind.DESTINATION, m.kind);
        assertEquals("Heading to", m.caption);
        assertEquals("Loughton Camp", m.target.name);
        assertEquals("icons/historic.png", m.target.icon);
        assertTrue(m.target.longMeta.endsWith(" · Warmer"));
        assertEquals("Open the map", m.action.title);
        assertEquals("/nearby#place=id:camp", m.action.path);
        assertTrue(!titles(m).contains("Loughton Camp"));
        assertTrue(!m.rows.isEmpty());

        WidgetModel waiting = model(picked, null);
        assertEquals("Waiting for your location", waiting.target.meta);
        assertEquals("Loughton Camp", waiting.small.title);
    }

    @Test
    public void nothingMatchingNamesTheNearestAndLinksToTheFilters() throws IOException {
        WidgetModel m = model(state("\"pubs\",\"cafes\"", true, ""), EMPTY);
        assertEquals(WidgetModel.Kind.NOTHING_MATCHES, m.kind);
        assertEquals("No pubs or cafés within 500 m", m.caption);
        assertEquals(Arrays.asList("Nearest café: Kings Oak Cafe"), titles(m));
        assertEquals("Nothing else matches", m.banner.title);
        assertEquals("Listing pubs and cafés.", m.banner.text);
        assertEquals("/nearby/filter", m.banner.button.path);
        assertEquals("Choose your filters in the app.", model(state("", true, ""), north(HALL, 90)).banner.text);
    }

    @Test
    public void nothingIsNeverClaimedOfAStationBesideYouOrOfCowsAndEvents() throws IOException {
        double[] station = {51.6412266, 0.0553234};
        assertNotEquals(WidgetModel.Kind.NOTHING_MATCHES, model(state("\"underground\"", true, ""), station).kind);
        assertNotEquals(WidgetModel.Kind.NOTHING_MATCHES, model(state("\"cows\",\"events\"", true, ""), EMPTY).kind);
        assertEquals("No pubs within 500 m", model(state("\"cows\",\"pubs\"", true, ""), EMPTY).caption);
        assertEquals("No places in your filters within 500 m",
                model(state("\"cows\",\"events\",\"pubs\",\"cafes\",\"shops\",\"bus\"", true, ""), EMPTY).caption);
    }

    @Test
    public void withOnlyTrainsOnTheStationIsListedOnce() throws IOException {
        WidgetModel m = model(state("\"underground\"", true, ""), north(HALL, 700));
        assertEquals(Arrays.asList("Loughton station"), titles(m));
        assertEquals(WidgetModel.Kind.NOTHING_MATCHES,
                model(state("\"underground\"", true, ""), new double[] {51.69, 0.03}).kind);
    }

    @Test
    public void theTreeKeepsItsRowAndTheStationTakesTheLast() throws IOException {
        AroundYou.Input in = input(state("\"trees\",\"pubs\",\"historic\"", true, ""), HALL);
        in.nearbyRows = 3;
        assertEquals(Arrays.asList("The Hobo Club", "English Oak, tag 15606", "Loughton station"),
                titles(AroundYou.model(FIXTURES, in)));
    }

    @Test
    public void notAMemberNoWalksNoCoinsASignInCard() throws IOException {
        for (String state : new String[] {null, state(DEFAULT, false, "")}) {
            WidgetModel m = model(state, HALL);
            assertEquals("Walks and coins", m.banner.title);
            assertEquals("/community", m.banner.button.path);
            for (WidgetModel.Row row : m.rows) assertEquals(0, row.coins);
        }
    }

    @Test
    public void locationNotAllowedAndAllowedWithNoFixYet() throws IOException {
        AroundYou.Input in = input(member(), HALL);
        in.locationAllowed = false;
        WidgetModel off = AroundYou.model(FIXTURES, in);
        assertEquals(WidgetModel.Kind.LOCATION_OFF, off.kind);
        assertEquals("Location is off for this widget", off.caption);
        assertEquals("Allow location to get places, coins and walks around you.", off.banner.text);
        assertEquals("Turn on", off.banner.button.title);
        assertEquals(Arrays.asList("Walks", "Stories"), titles(off));
        assertEquals("Tap to turn on location", off.small.detail);
        WidgetModel waiting = model(member(), null);
        assertEquals(WidgetModel.Kind.NO_FIX, waiting.kind);
        assertNull(waiting.banner);
        assertEquals("Waiting for your location", waiting.caption);
    }

    @Test
    public void afterThirtyMinutesItIsWhereYouWereLastSeenWithNoWalkOffer() throws IOException {
        AroundYou.Input in = input(member(), HALL);
        in.fix = new LocationFix(HALL[0], HALL[1], 5, NOW - 30 * MINUTE, false);
        assertEquals(WidgetModel.Kind.NEARBY, AroundYou.model(FIXTURES, in).kind);
        in.fix = new LocationFix(HALL[0], HALL[1], 5, NOW - 125 * MINUTE, false);
        WidgetModel old = AroundYou.model(FIXTURES, in);
        assertEquals(WidgetModel.Kind.LAST_SEEN, old.kind);
        assertEquals("Last seen in Loughton", old.title);
        assertEquals("as of 8:37", old.caption);
        assertNull(old.banner.button);
        assertEquals("Distances may be out", old.banner.title);
        in.fix = new LocationFix(HALL[0], HALL[1], 5, NOW - 24 * HOUR, false);
        assertEquals("as of yesterday, 10:42", AroundYou.model(FIXTURES, in).caption);
    }

    private static String picked() {
        return ",\"destination\":{\"name\":\"Loughton Camp\",\"lat\":51.6592,"
                + "\"lon\":0.0495,\"path\":\"/nearby#place=id:camp\",\"at\":" + NOW + "}";
    }

    @Test
    public void anOldPositionIsLastSeenEvenWithAWalkOrAPickedPlace() throws IOException {
        for (String extra : new String[] {walking(NOW - HOUR), picked()}) {
            AroundYou.Input in = input(state(DEFAULT, true, extra), HALL);
            in.fix = new LocationFix(HALL[0], HALL[1], 5, NOW - 31 * MINUTE, false);
            WidgetModel m = AroundYou.model(FIXTURES, in);
            assertEquals(WidgetModel.Kind.LAST_SEEN, m.kind);
            assertNull(m.target);
            assertEquals("Last seen · 10:11", m.small.caption);
        }
    }

    @Test
    public void anOldPositionAwayFromTheForestIsLastSeenWithNoWalkOffer() throws IOException {
        AroundYou.Input in = input(member(), HALL);
        in.fix = new LocationFix(51.655 - 8000 * METRE, 0.05, 5, NOW - 31 * MINUTE, false);
        WidgetModel m = AroundYou.model(FIXTURES, in);
        assertEquals(WidgetModel.Kind.LAST_SEEN, m.kind);
        assertEquals("Last seen away from the Forest", m.title);
        assertNull(m.banner.button);
        assertEquals("Last seen · 10:11", m.small.caption);
    }

    @Test
    public void theTargetSaysHereOnlyWithAFreshAccurateFix() throws IOException {
        double[] stop = stopTwo();
        for (String extra : new String[] {picked(), walking(NOW - HOUR)}) {
            double[] at = extra.contains("destination") ? CAMP : stop;
            AroundYou.Input in = input(state(DEFAULT, true, extra), at);
            assertEquals("Here", AroundYou.model(FIXTURES, in).target.meta);
            in.fix = new LocationFix(at[0], at[1], 26, NOW, false);
            assertEquals("< 10 m", AroundYou.model(FIXTURES, in).target.meta);
            in.fix = new LocationFix(at[0], at[1], 5, NOW - 6 * MINUTE, false);
            WidgetModel stale = AroundYou.model(FIXTURES, in);
            assertEquals("< 10 m", stale.target.meta);
            assertTrue(stale.target.longMeta.startsWith("< 10 m"));
            assertEquals("< 10 m", stale.small.detail);
        }
    }

    private static double[] stopTwo() throws IOException {
        WidgetData.Point stop = WidgetData.load(FIXTURES, new LocationFix(HALL[0], HALL[1], 5, NOW, false))
                .walks.stream().filter(w -> w.id.equals("save-the-forest")).findFirst().get().stops.get(1);
        return new double[] {stop.lat, stop.lon};
    }

    @Test
    public void awayTheForestsDistanceStationLastVisitAndAWalk() throws IOException {
        WidgetModel m = model(state(DEFAULT, true, visits(visit("id:hall", 1, TUESDAY), visit("tree:r1", 1, TUESDAY - MINUTE))),
                new double[] {51.655 - 8000 * METRE, 0.05});
        assertEquals(WidgetModel.Kind.AWAY, m.kind);
        assertEquals("Forest is 8 km away", m.title);
        assertEquals("", m.caption);
        assertEquals(Arrays.asList("Loughton station", "Lopping Hall"), titles(m));
        assertEquals("A walk starts 6 min from here", m.rows.get(0).detail);
        assertEquals("Your last visit · Tuesday", m.rows.get(1).detail);
        assertEquals("View", m.banner.button.title);
        assertEquals("Forest 8 km", m.small.title);
        // Never call an older place the last visit when a tree was visited since.
        WidgetModel since = model(state(DEFAULT, true, visits(visit("id:hall", 1, TUESDAY), visit("tree:r999", 1, TUESDAY + MINUTE))),
                new double[] {51.655 - 8000 * METRE, 0.05});
        assertEquals(Arrays.asList("Loughton station"), titles(since));
    }

    @Test
    public void farAwayAStoryAndAPlanToVisit() throws IOException {
        WidgetModel m = model(state(DEFAULT + ",\"plaques\"", true, visits(visit("id:hall", 1, TUESDAY), visit("id:camp", 2, TUESDAY + MINUTE),
                visit("id:hobo", 1, TUESDAY - MINUTE))), new double[] {52.95, -1.15});
        assertEquals(WidgetModel.Kind.FAR_AWAY, m.kind);
        assertEquals("Over 50 km away", m.caption);
        assertEquals(Arrays.asList("A story from the Forest", "Plan a visit"), titles(m));
        assertEquals("Loughton Camp, Lopping Hall and 1 other place.", m.banner.text);
    }

    @Test
    public void farAwayTheStoryIsFromTheFiltersAndToldWhole() throws IOException {
        WidgetModel none = model(state("\"bus\"", true, ""), new double[] {52.95, -1.15});
        assertEquals(Arrays.asList("Plan a visit"), titles(none));
        WidgetModel m = model(state("\"plaques\"", true, ""), new double[] {52.95, -1.15});
        assertTrue(m.rows.get(0).whole);
        assertTrue(!m.rows.get(1).whole);
    }

    @Test
    public void treeTilesAreReadOnlyRoundTheReader() throws IOException {
        List<String> none = treeKeys(WidgetData.load(FIXTURES, null));
        assertTrue(none.isEmpty());
        assertEquals(Arrays.asList("tree:r2", "tree:r3"), treeKeys(WidgetData.load(FIXTURES, new LocationFix(CAMP[0], CAMP[1], 5, NOW, false))));
        assertTrue(treeKeys(WidgetData.load(FIXTURES, new LocationFix(51.6773, 0.0495, 5, NOW, false))).contains("tree:r3"));
        assertNotNull(WidgetData.load(FIXTURES, new LocationFix(52.95, -1.15, 5, NOW, false)));
    }

    private static List<String> treeKeys(WidgetData data) {
        List<String> keys = new ArrayList<>();
        for (WidgetData.Item item : data.items) {
            if (item.isTree()) keys.add(item.key);
        }
        java.util.Collections.sort(keys);
        return keys;
    }

    @Test
    public void nothingMatchingSaysWhenWhereThereIsLessRoomToo() throws IOException {
        assertEquals(" · as of 10:42", model(state("\"pubs\",\"cafes\"", true, ""), EMPTY).shortCaptionEnd);
    }

    @Test
    public void anApproximatePositionSaysAboutAndNeverWarmer() throws IOException {
        AroundYou.Input in = input(member(), HALL);
        in.fix = new LocationFix(HALL[0], HALL[1], 2000, NOW, false);
        assertEquals("about 470 m", row(AroundYou.model(FIXTURES, in), "English Oak, tag 15606").detail);
        in.fix = new LocationFix(HALL[0], HALL[1], 100, NOW, false);
        assertEquals("470 m", row(AroundYou.model(FIXTURES, in), "English Oak, tag 15606").detail);
        in.fix = new LocationFix(CAMP[0], CAMP[1], 2000, NOW, false);
        assertEquals("Close by", row(AroundYou.model(FIXTURES, in), "Beech, tag 9931").detail);

        in = input(state(DEFAULT, true, picked()), HALL);
        in.fix = new LocationFix(HALL[0], HALL[1], 2000, NOW, true);
        in.before = new LocationFix(HALL[0] - 100 * METRE, HALL[1], 2000, NOW - MINUTE, true);
        WidgetModel m = AroundYou.model(FIXTURES, in);
        assertTrue(m.target.meta, m.target.meta.startsWith("about "));
        assertEquals(m.target.meta, m.target.longMeta);
        in.fix = new LocationFix(CAMP[0], CAMP[1], 2000, NOW, false);
        assertEquals("Close by", AroundYou.model(FIXTURES, in).target.meta);
    }

    @Test
    public void checkedInATapOpensThatPlace() throws IOException {
        WidgetModel m = model(state(DEFAULT, true, visits(visit("id:hall", 3, NOW - MINUTE))), HALL);
        assertEquals("/nearby#place=id:hall", m.path);
    }

    @Test
    public void theSmallSizeOpensTheTreeToVerify() throws IOException {
        WidgetModel m = model(member(), CAMP);
        assertEquals("Beech, tag 9931", m.small.title);
        assertEquals(row(m, "Beech, tag 9931").path, m.small.path);
        assertNotEquals("/nearby", m.small.path);
    }

    @Test
    public void theNearestMatchIsNamedByTheFilterThatIsOn() throws IOException {
        double[] inn = north(EMPTY, 900);
        String data = "{\"forest\":{\"polygons\":[[[0,51.6],[0.1,51.6],[0.1,51.7],[0,51.7]]]},\"items\":[{\"key\":\"place:inn\",\"kind\":\"place\",\"name\":\"The Inn\",\"filter\":\"pubs\","
                + "\"also\":[\"historic\"],\"lat\":" + inn[0] + ",\"lon\":" + inn[1] + "}]}";
        WidgetModel m = AroundYou.model(path -> path.equals("widget-data.json") ? data : null,
                input(state("\"historic\"", false, ""), EMPTY));
        assertEquals("Nearest historic site: The Inn", m.rows.get(0).title);
    }
}
