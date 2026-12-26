package uk.eppingforestfinds.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.app.Activity;
import android.app.Application;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowAppWidgetManager;
import uk.eppingforestfinds.core.LocationFix;
import uk.eppingforestfinds.core.WidgetData;

/**
 * Applies the widget's real RemoteViews for each state and size, light and dark, writes each as a picture under
 * build/widget-screens and checks what it says. Places are the iPhone widget's fixtures; pictures are the app's own.
 */
@RunWith(RobolectricTestRunner.class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = 34, qualifiers = "xhdpi")
public class ForestWidgetTest {
    private static final double METRE = 1.0 / 111195;
    private static final long MINUTE = 60_000;
    /** Thursday 24 December 2026, 10:42 in London. */
    private static final long NOW = 1_798_108_920_000L;
    private static final double LAT = 51.645594;
    private static final double LON = 0.053484;
    private static final int[][] SIZES = {{170, 170}, {352, 180}, {352, 390}};
    private static final String[] NAMES = {"small", "medium", "large"};

    private static final String WALK = ",\"activeWalk\":{\"id\":\"save-the-forest\",\"reached\":[0],\"startedAt\":" + (NOW - 60 * MINUTE) + "}";
    private static final String PICKED = ",\"destination\":{\"name\":\"Loughton Camp\",\"lat\":51.6592,"
            + "\"lon\":0.0495,\"path\":\"/nearby#place=id:camp\",\"at\":" + NOW + "}";

    private Application app;

    private final WidgetData.Source fixtures = path -> {
        File file = new File(System.getProperty("widget.fixtures"), path);
        return file.exists() ? new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8) : null;
    };

    @Before
    public void setUp() {
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/London"));
        app = RuntimeEnvironment.getApplication();
        Shadows.shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION);
    }

    private void state(String filters, boolean member, String extra) {
        StateStore.save(app, "{\"schema\":1,\"filters\":[" + filters + "],\"walksMember\":" + member + extra + "}");
    }

    private void member(String extra) {
        state("\"trees\",\"pubs\",\"ponds_streams\",\"cafes\",\"plaques\",\"historic\"", true, extra);
    }

    private void at(double lat, double lon, long at, boolean live) {
        StateStore.saveFix(app, lat, lon, 5, at, live);
    }

    @Test
    public void aMediumWidgetLeavesOutAStoryTooLongForTwoLines() throws IOException {
        String longStory = "Built in 1883, and said for years afterwards to be where the whole village met on market days.";
        assertTrue(longStory.length() > 70);
        WidgetData.Source told = path -> {
            String data = fixtures.read(path);
            return data == null ? null : data.replace("Built in 1883.", longStory)
                    .replace("Legend: Turpin hid at Loughton Camp", longStory);
        };
        member("");
        at(52.95, -1.15, NOW, false);
        View[] views = new View[2];
        for (int i = 0; i < views.length; i++) {
            Activity activity = Robolectric.buildActivity(Activity.class).create().get();
            views[i] = new ForestWidgetRenderer(app, NOW, told).render(SIZES[i + 1][0], SIZES[i + 1][1])
                    .apply(activity, new FrameLayout(activity));
        }
        doesNotSay(views[0], longStory);
        doesNotSay(views[0], "A story from the Forest");
        says(views[0], "Plan a visit");
        says(views[1], "A story from the Forest", longStory);
    }

    private View view(int width, int height) throws IOException {
        Activity activity = Robolectric.buildActivity(Activity.class).create().get();
        FrameLayout parent = new FrameLayout(activity);
        View view = new ForestWidgetRenderer(app, NOW, fixtures).render(width, height).apply(activity, parent);
        float density = activity.getResources().getDisplayMetrics().density;
        int w = Math.round(width * density);
        int h = Math.round(height * density);
        view.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
        view.layout(0, 0, w, h);
        return view;
    }

    /** Draws the state at every size, light and dark, and returns the light views: small, medium, large. */
    private View[] draw(String name) throws IOException {
        View[] light = new View[SIZES.length];
        for (String theme : new String[] {"notnight", "night"}) {
            RuntimeEnvironment.setQualifiers("+" + theme);
            for (int i = 0; i < SIZES.length; i++) {
                View view = view(SIZES[i][0], SIZES[i][1]);
                save(view, name + "-" + NAMES[i] + (theme.equals("night") ? "-dark" : "-light"));
                if (theme.equals("notnight")) light[i] = view;
                assertFits(name + " " + NAMES[i], view);
            }
        }
        RuntimeEnvironment.setQualifiers("+notnight");
        return light;
    }

    private static void save(View view, String name) throws IOException {
        Bitmap bitmap = Bitmap.createBitmap(view.getWidth(), view.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawColor(Color.TRANSPARENT);
        view.draw(canvas);
        File folder = new File("build/widget-screens");
        folder.mkdirs();
        try (FileOutputStream out = new FileOutputStream(new File(folder, name + ".png"))) {
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
        }
    }

    /** Nothing shown is cut off by the bottom of what holds it. */
    private static void assertFits(String what, View view) {
        if (!(view instanceof ViewGroup)) return;
        ViewGroup group = (ViewGroup) view;
        for (int i = 0; i < group.getChildCount(); i++) {
            View child = group.getChildAt(i);
            if (child.getVisibility() != View.VISIBLE) continue;
            String text = child instanceof TextView ? " \"" + ((TextView) child).getText() + "\"" : "";
            assertTrue(what + ": cut off" + text + " " + child, child.getBottom() <= group.getHeight());
            if (child instanceof TextView) {
                TextView shown = (TextView) child;
                assertTrue(what + ": squashed" + text, shown.getHeight() >= shown.getLineHeight() - 4);
                // Every line it lays out is drawn, not only the first.
                int lines = Math.min(shown.getLayout() == null ? 0 : shown.getLayout().getLineCount(), shown.getMaxLines());
                if (lines > 1) assertTrue(what + ": lost a line" + text, shown.getHeight() >= shown.getLayout().getLineBottom(lines - 1));
            }
            assertFits(what, child);
        }
    }

    private static List<String> texts(View view) {
        List<String> out = new ArrayList<>();
        collect(view, out);
        return out;
    }

    private static void collect(View view, List<String> out) {
        if (view.getVisibility() != View.VISIBLE) return;
        if (view instanceof TextView) out.add(((TextView) view).getText().toString());
        if (view instanceof ViewGroup) {
            for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++) collect(((ViewGroup) view).getChildAt(i), out);
        }
    }

    private static void says(View view, String... wanted) {
        List<String> texts = texts(view);
        for (String text : wanted) assertTrue("No \"" + text + "\" in " + texts, texts.contains(text));
    }

    private static void doesNotSay(View view, String unwanted) {
        assertFalse(texts(view).toString(), texts(view).contains(unwanted));
    }

    private static View described(View view, String start) {
        if (view.getVisibility() != View.VISIBLE) return null;
        CharSequence description = view.getContentDescription();
        if (description != null && description.toString().startsWith(start)) return view;
        if (view instanceof ViewGroup) {
            for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++) {
                View found = described(((ViewGroup) view).getChildAt(i), start);
                if (found != null) return found;
            }
        }
        return null;
    }

    /** What a tap opens. */
    private String tap(View view) {
        assertNotNull(view);
        assertTrue(view.performClick());
        Intent intent = Shadows.shadowOf(app).getNextStartedActivity();
        return intent.getData() == null ? intent.getComponent().getClassName() : intent.getData().toString();
    }

    private static View textView(View view, String text) {
        if (view instanceof TextView && ((TextView) view).getText().toString().equals(text)) return view;
        if (view instanceof ViewGroup) {
            for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++) {
                View found = textView(((ViewGroup) view).getChildAt(i), text);
                if (found != null) return found;
            }
        }
        return null;
    }

    @Test
    public void nearby() throws IOException {
        member("");
        at(LAT, LON, NOW, false);
        View[] views = draw("nearby");
        says(views[0], "Loughton · 10:42", "English Oak, tag 15606", "470 m");
        // How many coins depends on who else has checked, so the chip is the coin alone.
        for (View view : views) doesNotSay(view, "+2");
        says(views[1], "Loughton", "as of 10:42", "English Oak, tag 15606", "Loughton station");
        says(views[2], "Loughton", "Nearby", " · as of 10:42", "The Hobo Club", "Save the forest walk", "3.1 km · 37 min", "Start");
        assertEquals("eppingforestfinds://open/nearby#place=id:hobo", tap(described(views[2], "The Hobo Club")));
        assertEquals("eppingforestfinds://open/walks/save-the-forest", tap(textView(views[2], "Start")));
        assertTrue(tap(described(views[1], "English Oak")).startsWith("eppingforestfinds://open/nearby#"));
        View refresh = described(views[2], "Update my location");
        assertTrue(refresh.getWidth() >= 96 && refresh.getHeight() >= 96);
        assertTrue(textView(views[2], "Start").getHeight() >= 96);
        assertEquals(RefreshActivity.class.getName(), tap(refresh));
        assertNotNull(described(views[2], "English Oak, tag 15606, earns a coin, 470 m"));
    }

    @Test
    public void pickedPlace() throws IOException {
        member(PICKED);
        at(LAT - 100 * METRE, LON, NOW - MINUTE, true);
        at(LAT, LON, NOW, true);
        View[] views = draw("destination");
        says(views[0], "Heading to", "Loughton Camp");
        says(views[1], "Heading to", " · live", "Loughton Camp");
        says(views[2], "Heading to", "Open the map", "ALSO NEAR");
        assertTrue(texts(views[2]).toString().contains("Warmer"));
        assertTrue(texts(views[1]).toString().contains("Also near: "));
        assertEquals("eppingforestfinds://open/nearby#place=id:camp", tap(textView(views[2], "Open the map")));
    }

    @Test
    public void onAWalk() throws IOException {
        member(WALK);
        at(LAT, LON, NOW, true);
        View[] views = draw("walk");
        says(views[0], "Stop 2 of 3", "Willingale plaque");
        says(views[1], "Save the forest walk", " · stop 2 of 3 · live", "Willingale plaque");
        says(views[2], "Save the forest walk", " · live", "Continue the walk", "ALSO NEAR");
        assertEquals("eppingforestfinds://open/walks/save-the-forest", tap(textView(views[2], "Continue the walk")));
        assertNotNull(described(views[2], "1 of 3 stops reached"));
    }

    @Test
    public void locationOff() throws IOException {
        member("");
        at(LAT, LON, NOW, false);
        Shadows.shadowOf(app).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION);
        View[] views = draw("location-off");
        says(views[0], "Location is off", "Tap to turn on location");
        says(views[1], "Nearby", "Location is off for this widget", "Turn on");
        says(views[2], "See what's near you", "Turn on", "Walks", "Stories");
        assertNull("A position is not kept once location is refused", StateStore.fix(app));
    }

    @Test
    public void noPositionYet() throws IOException {
        member("");
        View[] views = draw("no-fix");
        says(views[1], "Nearby", "Waiting for your location", "Walks");
        says(views[2], "Waiting for your location", "Stories");
    }

    @Test
    public void anOldPosition() throws IOException {
        member("");
        at(LAT, LON, NOW - 125 * MINUTE, false);
        View[] views = draw("last-seen");
        says(views[2], "Last seen in Loughton", "as of 8:37", "Distances may be out");
        doesNotSay(views[2], "Start");
    }

    @Test
    public void nothingMatches() throws IOException {
        state("\"pubs\",\"cafes\"", true, "");
        at(51.668, 0.03, NOW, false);
        View[] views = draw("nothing");
        says(views[0], "Nothing matches", "Nearest café 840 m");
        says(views[1], "No pubs or cafés within 500 m", " · as of 10:42", "Change filters");
        says(views[2], "Nearest café: Kings Oak Cafe", "Change filters", "Listing pubs and cafés.");
        assertEquals("eppingforestfinds://open/nearby/filter", tap(textView(views[2], "Change filters")));
        assertEquals("eppingforestfinds://open/nearby/filter", tap(textView(views[1], "Change filters")));
    }

    @Test
    public void notAWalksMember() throws IOException {
        state("\"trees\",\"pubs\"", false, "");
        at(LAT, LON, NOW, false);
        View[] views = draw("not-member");
        says(views[2], "Walks and coins", "Sign in");
        doesNotSay(views[2], "+2");
        doesNotSay(views[2], "Start");
    }

    @Test
    public void awayFromTheForest() throws IOException {
        member("");
        at(51.655 - 8000 * METRE, 0.05, NOW, false);
        View[] views = draw("away");
        says(views[0], "Forest 8 km");
        says(views[2], "Forest is 8 km away", "Loughton station", "View");
    }

    @Test
    public void farFromTheForest() throws IOException {
        member("");
        at(52.95, -1.15, NOW, false);
        View[] views = draw("far");
        says(views[2], "Epping Forest", "Over 50 km away", "A story from the Forest", "Plan a visit");
    }

    @Test
    public void everySizeSurvivesAShortWidget() throws IOException {
        member(WALK);
        at(LAT, LON, NOW, true);
        assertFits("short medium", view(250, 110));
        assertFits("short small", view(110, 110));
        assertFits("short large", view(300, 260));
        member("");
        assertFits("short medium", view(250, 110));
        assertFits("short large", view(300, 260));
    }

    @Test
    public void theShortestMediumWidgetsCutNothingOff() throws IOException {
        String[][] states = {{"walk", WALK}, {"destination", PICKED}, {"nearby", ""}};
        for (String[] each : states) {
            member(each[1]);
            at(LAT, LON, NOW, true);
            assertFitsShortMedium(each[0]);
        }
        member("");
        StateStore.clearFix(app);
        at(LAT, LON, NOW - 125 * MINUTE, false);
        assertFitsShortMedium("last seen");
        StateStore.clearFix(app);
        at(51.655 - 8000 * METRE, 0.05, NOW, false);
        assertFitsShortMedium("away");
        StateStore.clearFix(app);
        at(52.95, -1.15, NOW, false);
        assertFitsShortMedium("far");
        StateStore.clearFix(app);
        assertFitsShortMedium("no fix");
        state("\"pubs\",\"cafes\"", true, "");
        at(51.668, 0.03, NOW, false);
        assertFitsShortMedium("nothing");
        Shadows.shadowOf(app).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION);
        assertFitsShortMedium("location off");
    }

    private void assertFitsShortMedium(String what) throws IOException {
        for (int height : new int[] {140, 147, 153, 156, 158, 160, 161, 162, 163, 165, 180}) {
            View view = view(250, height);
            save(view, "short-" + what.replace(' ', '-') + "-" + height);
            assertFits(what + " at " + height, view);
        }
    }

    private void keepsLastKnown() {
        android.location.LocationManager manager = app.getSystemService(android.location.LocationManager.class);
        android.location.Location location = new android.location.Location("gps");
        location.setLatitude(LAT);
        location.setLongitude(LON);
        location.setAccuracy(5);
        location.setTime(System.currentTimeMillis());
        Shadows.shadowOf(manager).setProviderEnabled("gps", true);
        Shadows.shadowOf(manager).setLastKnownLocation("gps", location);
    }

    @Test
    public void withNoWidgetTheAppKeepsNoPosition() {
        keepsLastKnown();
        WidgetLocation.saveLastKnown(app);
        assertNull(StateStore.fix(app));
    }

    @Test
    public void onceLocationIsRefusedThePositionIsForgottenEvenWithNoWidget() {
        at(LAT, LON, NOW, false);
        Shadows.shadowOf(app).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION);
        ForestWidgetProvider.updateAll(app);
        assertNull("Forgotten on a redraw", StateStore.fix(app));
        at(LAT, LON, NOW, false);
        WidgetLocation.saveLastKnown(app);
        assertNull("Forgotten as the app is left", StateStore.fix(app));
    }

    @Test
    public void largerTextShowsFewerRowsAndCutsNothingOff() throws IOException {
        member("");
        at(LAT, LON, NOW, false);
        RuntimeEnvironment.setFontScale(1.3f);
        for (int[] size : SIZES) {
            View view = view(size[0], size[1]);
            save(view, "large-text-" + size[0] + "x" + size[1]);
            assertFits("large text " + size[0] + "x" + size[1], view);
        }
    }

    /** The provider end to end, on the data the app ships: the home screen gets a drawn widget. */
    @Test
    public void addedToTheHomeScreenItDrawsTheShippedData() throws Exception {
        member("");
        StateStore.saveFix(app, LAT, LON, 5, System.currentTimeMillis(), false);
        ShadowAppWidgetManager widgets = Shadows.shadowOf(AppWidgetManager.getInstance(app));
        int id = widgets.createWidget(ForestWidgetProvider.class, R.layout.widget_loading);
        for (int i = 0; i < 200 && textView(widgets.getViewFor(id), "Loughton") == null; i++) {
            Thread.sleep(100);
            Shadows.shadowOf(Looper.getMainLooper()).idle();
        }
        View view = widgets.getViewFor(id);
        assertNotNull(texts(view).toString(), textView(view, "Loughton"));
        assertTrue(texts(view).toString(), texts(view).toString().contains("Lopping Hall"));
    }

    @Test
    public void aFixOlderThanTheOneHeldIsIgnored() {
        at(LAT, LON, NOW, false);
        StateStore.saveFix(app, 1, 1, NOW - MINUTE, true);
        LocationFix held = StateStore.fix(app);
        assertEquals(LAT, held.lat, 0);
    }

    @Test
    public void leavingTheAppDoesNotReplaceTheLivePosition() {
        long now = System.currentTimeMillis();
        at(LAT, LON, now - MINUTE, true);
        at(1, 1, now, false);
        assertTrue(StateStore.fix(app).live);
        assertEquals(LAT, StateStore.fix(app).lat, 0);
    }

    @Test
    public void aNewerPositionReplacesALiveOneTwoMinutesOld() {
        long now = System.currentTimeMillis();
        at(LAT, LON, now - 2 * MINUTE, true);
        at(1, 1, now, false);
        assertEquals(1, StateStore.fix(app).lat, 0);
    }

    @Test
    public void theAppSavesWhereItWasOnlyWithPermission() {
        Shadows.shadowOf(AppWidgetManager.getInstance(app)).createWidget(ForestWidgetProvider.class, R.layout.widget_loading);
        keepsLastKnown();
        Shadows.shadowOf(app).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION);
        WidgetLocation.saveLastKnown(app);
        assertNull(StateStore.fix(app));
        Shadows.shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION);
        WidgetLocation.saveLastKnown(app);
        assertEquals(LAT, StateStore.fix(app).lat, 0);
    }

    @Test
    public void checkedInATapOpensThatPlace() throws IOException {
        member(",\"visits\":{\"id:hall\":{\"count\":1,\"lastAt\":" + (NOW - MINUTE) + "}}");
        at(LAT, LON, NOW, false);
        for (int i = 1; i < SIZES.length; i++) {
            View view = view(SIZES[i][0], SIZES[i][1]);
            assertTrue(view.performClick());
            assertEquals("eppingforestfinds://open/nearby#place=id:hall",
                    Shadows.shadowOf(app).getNextStartedActivity().getData().toString());
        }
    }

    @Test
    public void atTwiceTheTextSizeNoRowOrChipIsClipped() throws IOException {
        RuntimeEnvironment.setFontScale(2f);
        everyState("huge-text", new int[][] {{352, 180}, {250, 180}, {352, 260}, {352, 390}, {352, 500}});
    }

    @Test
    public void atLargerTextTagsAndWalkNamesAreNotCut() throws IOException {
        RuntimeEnvironment.setFontScale(1.3f);
        everyState("names", new int[][] {{170, 170}, {250, 180}, {352, 180}, {352, 390}});
    }

    @Test
    public void atHugeTextShortMediumWidgetsClipNothing() throws IOException {
        for (float scale : new float[] {1.6f, 2f}) {
            RuntimeEnvironment.setFontScale(scale);
            everyState("short-huge-" + scale, new int[][] {{250, 140}, {250, 160}, {352, 140}});
        }
    }

    @Test
    public void onANarrowMediumWidgetNothingMatchesSaysWhyInFull() throws IOException {
        state("\"pubs\",\"cafes\"", true, "");
        at(51.668, 0.03, NOW, false);
        View view = view(250, 180);
        save(view, "narrow-nothing");
        assertFits("narrow nothing", view);
        String why = "No pubs or cafés within 500 m";
        assertWhole("narrow nothing", textView(view, why));
        assertWhole("narrow nothing", textView(view, texts(view).contains("as of 10:42") ? "as of 10:42" : " · as of 10:42"));
    }

    @Test
    public void onANarrowMediumWidgetAnApproximateDistanceKeepsTheTag() throws IOException {
        member("");
        StateStore.saveFix(app, LAT, LON, 500, NOW, false);
        View view = view(250, 180);
        save(view, "narrow-approximate");
        assertFits("narrow approximate", view);
        says(view, "about 470 m");
        View tag = textView(view, "English Oak, tag 15606");
        assertWhole("narrow approximate", tag != null ? tag : textView(view, "Oak 15606"));
    }

    /** All of the text is drawn: no ellipsis and no line lost. */
    private static void assertWhole(String what, View view) {
        assertNotNull(what, view);
        TextView text = (TextView) view;
        String said = what + ": cut \"" + text.getText() + "\"";
        android.text.Layout layout = text.getLayout();
        int lines = Math.min(layout.getLineCount(), text.getMaxLines());
        for (int i = 0; i < lines; i++) assertEquals(said, 0, layout.getEllipsisCount(i));
        assertEquals(said, text.getText().length(), layout.getLineEnd(lines - 1));
        assertTrue(said, text.getHeight() >= layout.getLineBottom(lines - 1));
    }

    /** Draws each state at each size, asserting that nothing is clipped and no tag or walk name is cut short. */
    private void everyState(String name, int[][] sizes) throws IOException {
        String visited = ",\"visits\":{\"id:camp\":{\"count\":1,\"lastAt\":" + (NOW - MINUTE) + "}}";
        String[][] states = {{"nearby", ""}, {"walk", WALK}, {"destination", PICKED}, {"tree", visited}};
        for (String[] each : states) {
            member(each[1]);
            StateStore.clearFix(app);
            if (each[0].equals("tree")) at(51.6592, 0.0495, NOW, true);
            else at(LAT, LON, NOW, true);
            for (int[] size : sizes) {
                View view = view(size[0], size[1]);
                String what = name + "-" + each[0] + "-" + size[0] + "x" + size[1];
                save(view, what);
                assertFits(what, view);
                if (name.equals("names")) assertNamesWhole(what, view);
                // Where to go and how far are read whole, however large the text.
                if (name.startsWith("short-huge") && (each[0].equals("walk") || each[0].equals("destination"))) {
                    boolean walk = each[0].equals("walk");
                    assertWhole(what, textView(view, walk ? "Willingale plaque" : "Loughton Camp"));
                    String far = null;
                    for (String text : texts(view)) if (text.contains(" min")) far = text;
                    assertNotNull(what, far);
                    assertWhole(what, textView(view, far));
                }
            }
        }
    }

    private static void assertNamesWhole(String what, View view) {
        if (view.getVisibility() != View.VISIBLE) return;
        if (view instanceof TextView) {
            String text = ((TextView) view).getText().toString();
            if (text.matches(".*(tag \\d+|\\b(Oak|Beech) \\d+|Save the forest|Willingale).*")) {
                android.text.Layout layout = ((TextView) view).getLayout();
                int lines = Math.min(layout.getLineCount(), ((TextView) view).getMaxLines());
                for (int i = 0; i < lines; i++) assertEquals(what + ": cut \"" + text + "\"", 0, layout.getEllipsisCount(i));
                assertEquals(what + ": cut \"" + text + "\"", text.length(), layout.getLineEnd(lines - 1));
                assertTrue(what + ": squashed \"" + text + "\"", view.getHeight() >= layout.getLineBottom(lines - 1));
            }
        } else if (view instanceof ViewGroup) {
            for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++) {
                assertNamesWhole(what, ((ViewGroup) view).getChildAt(i));
            }
        }
    }
}
