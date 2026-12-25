package uk.eppingforestfinds.wear;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

import uk.eppingforestfinds.wear.logic.Geo;
import uk.eppingforestfinds.wear.logic.Icons;
import uk.eppingforestfinds.wear.logic.LocationAsk;
import uk.eppingforestfinds.wear.logic.NearbyItem;
import uk.eppingforestfinds.wear.logic.Screen;
import uk.eppingforestfinds.wear.logic.WalkState;
import uk.eppingforestfinds.wear.logic.Words;

/**
 * Draws a {@link Screen}: a scrolling page with a fixed footer. Rebuilt only when what it says changes; a new distance or
 * direction just updates it, so scroll position and screen-reader focus stay put.
 */
final class GuideView extends LinearLayout {
    interface Actions {
        void checkIn();
        void nextStop();
        void endWalk();
        void verify(NearbyItem tree);
        void allowLocation();
    }

    private final Activity activity;
    private final Actions actions;
    private final ScrollView scroll;
    private final LinearLayout page;
    private final FrameLayout footer;
    private final Typeface slab;
    private final int width;
    private final int height;

    private String signature = "";
    private String place = "";
    private ArrowView arrow;
    private TextView distance;
    private final List<TextView> rowDistances = new ArrayList<>();
    private final List<View> rowViews = new ArrayList<>();

    GuideView(Activity activity, Actions actions) {
        super(activity);
        this.activity = activity;
        this.actions = actions;
        DisplayMetrics metrics = getResources().getDisplayMetrics();
        width = metrics.widthPixels;
        height = metrics.heightPixels;
        slab = getResources().getFont(R.font.roboto_slab_bold);

        setOrientation(VERTICAL);
        setBackgroundColor(color(R.color.background));
        scroll = new ScrollView(activity);
        scroll.setVerticalScrollBarEnabled(true);
        page = column();
        scroll.addView(page, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        addView(scroll, new LayoutParams(LayoutParams.MATCH_PARENT, 0, 1));
        footer = new FrameLayout(activity);
        addView(footer, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));

        scroll.setFocusable(true);
        scroll.setFocusableInTouchMode(true);
        scroll.setOnGenericMotionListener((view, event) -> {
            if (event.getAction() != MotionEvent.ACTION_SCROLL || !event.isFromSource(InputDevice.SOURCE_ROTARY_ENCODER)) {
                return false;
            }
            float delta = -event.getAxisValue(MotionEvent.AXIS_SCROLL)
                    * ViewConfiguration.get(getContext()).getScaledVerticalScrollFactor();
            view.scrollBy(0, Math.round(delta));
            return true;
        });
        scroll.requestFocus();
    }

    void show(Screen screen, WalkState walk) {
        // The rationale is a call to the system, so only the screens that offer the ask make it.
        boolean refused = screen.kind == Screen.Kind.LOCATION_OFF || screen.kind == Screen.Kind.PRECISE_OFF;
        boolean canAsk = refused && LocationAsk.canAsk(
                activity.getSharedPreferences(GuideController.PREFS, Context.MODE_PRIVATE)
                        .getBoolean(GuideController.KEY_ASKED_LOCATION, false),
                activity.shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION));
        // The button goes once the watch can no longer ask.
        String next = signature(screen, walk) + '|' + canAsk;
        if (!next.equals(signature)) {
            signature = next;
            build(screen, walk, canAsk);
        }
        update(screen);
    }

    private static String signature(Screen screen, WalkState walk) {
        StringBuilder out = new StringBuilder().append(screen.kind).append('|').append(screen.name).append('|')
                .append(screen.title).append('|').append(screen.story).append('|').append(screen.next).append('|')
                .append(screen.number).append('|').append(screen.total).append('|').append(screen.icon).append('|')
                .append(screen.arrow != null);
        if (screen.item != null) out.append('|').append(screen.item.id).append(screen.item.coins);
        for (Screen.Row row : screen.rows) out.append('|').append(row.item.id).append(row.item.coins);
        if (screen.isWalk()) {
            out.append('|').append(walk.snapshot.title).append(walk.nextStop());
            for (int i = 0; i < walk.stops().size(); i++) out.append(walk.isReached(i) ? '1' : '0');
        }
        return out.toString();
    }

    private void update(Screen screen) {
        if (distance != null) distance.setText(Geo.format(screen.metres));
        if (arrow != null && screen.arrow != null) {
            arrow.animate().rotation(screen.arrow.floatValue()).setDuration(200);
            arrow.setContentDescription(Words.direction(screen.arrow));
        }
        for (int i = 0; i < rowViews.size() && i < screen.rows.size(); i++) {
            Screen.Row row = screen.rows.get(i);
            rowDistances.get(i).setText(Geo.format(row.metres));
            String pays = row.item.coins > 0 ? ", " + Words.coinsText(row.item.coins) : "";
            rowViews.get(i).setContentDescription(
                    (screen.isNearby() ? "" : "Also near: ") + Words.findName(row.item) + ", " + Geo.format(row.metres) + pays);
        }
    }

    private void build(Screen screen, WalkState walk, boolean canAsk) {
        page.removeAllViews();
        footer.removeAllViews();
        rowDistances.clear();
        rowViews.clear();
        arrow = null;
        distance = null;
        // A new screen or stop starts at the top; rows coming and going do not move it.
        String here = screen.kind + "|" + screen.name + "|" + screen.number;
        if (!here.equals(place)) {
            place = here;
            scroll.scrollTo(0, 0);
        }
        boolean round = getResources().getConfiguration().isScreenRound();
        int side = Math.round(width * (round ? 0.11f : 0.05f));
        page.setPadding(side, Math.round(height * 0.06f), side, Math.round(height * 0.18f));

        if (screen.isWalk()) {
            walkHeader(walk);
        } else if (screen.isDestination()) {
            add(page, muted("Heading to", 12));
        } else if (screen.isNearby()) {
            add(page, muted("Near you", 12));
        }

        switch (screen.kind) {
            case LOCATION_OFF:
                if (getContext().checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                    notice("Location is off", "On your watch, open Settings, then Location, and turn it on.", false);
                } else {
                    notice("Location is off",
                            "On your watch, open Settings, then Apps, then Forest Finds, then Permissions, and allow Location.",
                            canAsk);
                }
                break;
            case PRECISE_OFF:
                notice("Precise location is off",
                        "On your watch, open Settings, then Apps, then Forest Finds, then Permissions, then Location, "
                                + "and turn on Use precise location.", canAsk);
                break;
            case NEARBY_NOTHING:
                add(page, picture("walking", 48));
                add(page, heading("Nothing close by", 16));
                add(page, muted("We’ll show something when you get near", 12));
                break;
            case NEARBY_LOCATING:
                add(page, spinner());
                add(page, heading("Looking for your location", 16));
                add(page, muted("Shows once your watch knows where you are", 12));
                break;
            case NEARBY_FIND:
                pointer(screen);
                add(page, named(screen.item.isTree && screen.icon == null ? "tree" : screen.icon, screen.name, screen.item.coins));
                rows(screen);
                break;
            case NEARBY_ARRIVED:
                arrivedAt(screen.item);
                break;
            case DEST_LOCATING:
                add(page, picture(screen.icon, 40));
                add(page, heading(screen.name, 16));
                add(page, muted("Looking for your location", 12));
                break;
            case DEST_AWAY:
                pointer(screen);
                add(page, named(screen.icon, screen.name, 0));
                rows(screen);
                break;
            case DEST_ARRIVED:
                if (screen.item != null) {
                    arrivedAt(screen.item);
                } else {
                    add(page, picture(screen.icon, 48));
                    add(page, heading(screen.name, 16));
                    add(page, muted("You’ve arrived", 12));
                }
                break;
            case FOLLOWING:
                endable(() -> {
                    pointer(screen);
                    add(page, named("walking-large", screen.name, 0));
                    rows(screen);
                });
                break;
            case ARRIVED_STOP:
                endable(() -> {
                    add(page, badge(String.valueOf(screen.number)));
                    add(page, heading(screen.name, 16));
                    add(page, muted("You’ve arrived", 12));
                    add(page, filled("I’m here", R.color.cta, R.color.cta_ink, actions::checkIn));
                });
                break;
            case WEAK_SIGNAL:
                endable(() -> {
                    add(page, spinner());
                    add(page, heading(screen.name, 16));
                    add(page, muted("Waiting for a clearer location fix", 12));
                });
                break;
            case CHECKED_IN:
                add(page, tick());
                add(page, muted("Stop " + screen.number + " of " + screen.total + " reached", 12));
                if (screen.story != null) add(page, text(screen.story, 12, R.color.ink));
                add(page, muted("Next", 12));
                add(page, heading(screen.next, 16));
                // The story scrolls; "Next stop" stays put below it.
                footer.setPadding(side * 2, 0, side * 2, Math.round(height * 0.05f));
                footer.addView(filled("Next stop", R.color.cta, R.color.cta_ink, actions::nextStop));
                page.setPadding(side, Math.round(height * 0.06f), side, 0);
                break;
            case FINISHED:
                add(page, tick());
                add(page, heading("Walk finished", 16));
                add(page, muted(screen.total == 1 ? screen.title : screen.title + "\nAll " + screen.total + " stops reached", 12));
                if (screen.story != null) add(page, text(screen.story, 12, R.color.ink));
                add(page, outlined("Done", actions::endWalk));
                break;
        }
        if (screen.kind != Screen.Kind.CHECKED_IN) footer.setPadding(0, 0, 0, 0);
    }

    private void walkHeader(WalkState walk) {
        TextView title = muted(walk.snapshot.title, 12);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        add(page, title);
        LinearLayout bars = new LinearLayout(getContext());
        Integer next = walk.nextStop();
        for (int i = 0; i < walk.stops().size(); i++) {
            View bar = new View(getContext());
            bar.setBackground(shape(walk.isReached(i) ? R.color.reached : next != null && next == i ? R.color.gold : R.color.line, 2));
            LayoutParams params = new LayoutParams(0, dp(4), 1);
            params.setMarginStart(dp(2));
            params.setMarginEnd(dp(2));
            bars.addView(bar, params);
        }
        bars.setContentDescription(walk.reachedCount() + " of " + walk.stops().size() + " stops reached");
        bars.setFocusable(true);
        LayoutParams params = new LayoutParams(Math.round(width * 0.55f), LayoutParams.WRAP_CONTENT);
        params.gravity = Gravity.CENTER_HORIZONTAL;
        params.topMargin = dp(4);
        page.addView(bars, params);
    }

    private void pointer(Screen screen) {
        int size = Math.round(width * 0.28f);
        LayoutParams params = new LayoutParams(size, size);
        params.gravity = Gravity.CENTER_HORIZONTAL;
        View view;
        if (screen.arrow != null) {
            arrow = new ArrowView(getContext());
            arrow.setRotation(screen.arrow.floatValue());
            arrow.setFocusable(true);
            view = arrow;
        } else {
            view = new View(getContext());
        }
        page.addView(view, params);
        distance = heading(Geo.format(screen.metres), 34);
        add(page, distance);
    }

    private void rows(Screen screen) {
        if (screen.rows.isEmpty()) return;
        View divider = new View(getContext());
        divider.setBackgroundColor(color(R.color.line));
        LayoutParams line = new LayoutParams(LayoutParams.MATCH_PARENT, dp(1));
        line.topMargin = dp(8);
        page.addView(divider, line);
        for (Screen.Row row : screen.rows) {
            LinearLayout view = inline();
            view.addView(picture(row.item.icon != null ? row.item.icon : row.item.isTree ? "tree" : "pin", 16));
            TextView name = text(row.item.name, 12, R.color.ink);
            name.setTypeface(Typeface.DEFAULT_BOLD);
            name.setSingleLine(true);
            name.setEllipsize(TextUtils.TruncateAt.END);
            name.setMaxWidth(Math.round(width * 0.34f));
            beside(view, name);
            if (row.item.coins > 0) beside(view, pill(row.item.coins));
            TextView metres = muted(Geo.format(row.metres), 12);
            beside(view, metres);
            view.setFocusable(true);
            view.setMinimumHeight(dp(32));
            rowDistances.add(metres);
            rowViews.add(view);
            add(page, view);
        }
    }

    private void arrivedAt(NearbyItem item) {
        if (!item.isTree) {
            add(page, tick());
            add(page, named(item.icon, item.name, 0));
            add(page, muted("You’ve arrived", 12));
            return;
        }
        add(page, picture(item.icon != null ? item.icon : "tree", 56));
        add(page, heading(Words.atTree(item.name), 18));
        LinearLayout line = inline();
        if (item.tag != null) line.addView(text("Look for tag " + item.tag, 12, R.color.green_ink));
        if (item.coins > 0) beside(line, pill(item.coins));
        add(page, line);
        if (item.coins > 0) {
            add(page, filled("Verify on your phone", R.color.forest_deep, R.color.ink, () -> actions.verify(item)));
        }
    }

    private void notice(String title, String body, boolean canAsk) {
        add(page, heading(title, 16));
        add(page, muted(body, 12));
        if (canAsk) add(page, outlined("Allow location", actions::allowLocation));
    }

    private ProgressBar spinner() {
        ProgressBar out = new ProgressBar(getContext());
        out.setLayoutParams(new LayoutParams(dp(32), dp(32)));
        return out;
    }

    /** The content filling the screen, with "End walk" below it, reached by scrolling. */
    private void endable(Runnable content) {
        content.run();
        View gap = new View(getContext());
        page.addView(gap, new LayoutParams(LayoutParams.MATCH_PARENT, Math.round(height * 0.2f)));
        add(page, outlined("End walk", actions::endWalk));
    }

    // Parts

    private LinearLayout column() {
        LinearLayout out = new LinearLayout(getContext());
        out.setOrientation(VERTICAL);
        out.setGravity(Gravity.CENTER_HORIZONTAL);
        return out;
    }

    private LinearLayout inline() {
        LinearLayout out = new LinearLayout(getContext());
        out.setGravity(Gravity.CENTER);
        return out;
    }

    private void beside(LinearLayout line, View view) {
        LayoutParams params = new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT);
        if (line.getChildCount() > 0) params.setMarginStart(dp(4));
        line.addView(view, params);
    }

    private void add(LinearLayout to, View view) {
        ViewGroup.LayoutParams set = view.getLayoutParams();
        LayoutParams params = set != null ? new LayoutParams(set.width, set.height)
                : new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        params.gravity = Gravity.CENTER_HORIZONTAL;
        params.topMargin = to.getChildCount() == 0 ? 0 : dp(4);
        to.addView(view, params);
    }

    private TextView text(String value, int sp, int colour) {
        TextView out = new TextView(getContext());
        out.setText(value);
        out.setTextSize(sp);
        out.setTextColor(color(colour));
        out.setGravity(Gravity.CENTER);
        return out;
    }

    private TextView muted(String value, int sp) {
        return text(value, sp, R.color.muted);
    }

    private TextView heading(String value, int sp) {
        TextView out = text(value, sp, R.color.ink);
        out.setTypeface(slab);
        return out;
    }

    /** A name beside its picture, with the coin pill where it pays. */
    private LinearLayout named(String icon, String name, int coins) {
        LinearLayout line = inline();
        line.addView(picture(icon, 18));
        TextView label = text(name, 14, R.color.ink);
        label.setMaxLines(2);
        label.setEllipsize(TextUtils.TruncateAt.END);
        label.setMaxWidth(Math.round(width * (coins > 0 ? 0.45f : 0.62f)));
        beside(line, label);
        if (coins > 0) beside(line, pill(coins));
        return line;
    }

    /** The app's picture for an icon key, or its pin where there is none. Decorative: the name is beside it. */
    private ImageView picture(String icon, int size) {
        int id = 0;
        String name = Icons.drawableName(icon);
        if (name != null) {
            id = getResources().getIdentifier(name, "drawable", getContext().getPackageName());
        }
        ImageView out = new ImageView(getContext());
        out.setImageResource(id != 0 ? id : R.drawable.place_pin);
        out.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        out.setLayoutParams(new LayoutParams(dp(size), dp(size)));
        return out;
    }

    private TextView pill(int coins) {
        TextView out = text("+" + coins, 11, R.color.pill_ink);
        out.setTypeface(Typeface.DEFAULT_BOLD);
        android.graphics.drawable.Drawable coin = getContext().getDrawable(R.drawable.coin);
        coin.setBounds(0, 0, dp(12), dp(12));
        out.setCompoundDrawablesRelative(coin, null, null, null);
        out.setCompoundDrawablePadding(dp(2));
        out.setBackground(shape(R.color.pill, 12));
        out.setPadding(dp(4), 0, dp(8), 0);
        out.setContentDescription(Words.coinsText(coins));
        return out;
    }

    private TextView tick() {
        TextView out = badge("✓");
        out.setBackground(shape(R.color.reached, 100));
        out.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        return out;
    }

    private TextView badge(String value) {
        TextView out = heading(value, 18);
        out.setBackground(shape(R.color.forest_deep, 100));
        out.setLayoutParams(new LayoutParams(dp(36), dp(36)));
        return out;
    }

    private Button button(String label, int textColour, Runnable action) {
        Button out = new Button(getContext());
        out.setText(label);
        out.setAllCaps(false);
        out.setTextSize(14);
        out.setTypeface(Typeface.DEFAULT_BOLD);
        out.setTextColor(color(textColour));
        out.setStateListAnimator(null);
        out.setMinHeight(dp(48));
        out.setMinimumHeight(dp(48));
        out.setPadding(dp(16), dp(8), dp(16), dp(8));
        out.setOnClickListener(view -> action.run());
        return out;
    }

    private Button filled(String label, int fill, int textColour, Runnable action) {
        Button out = button(label, textColour, action);
        out.setBackground(shape(fill, 100));
        return out;
    }

    private Button outlined(String label, Runnable action) {
        Button out = button(label, R.color.muted, action);
        GradientDrawable border = shape(R.color.background, 100);
        border.setStroke(dp(1), color(R.color.line));
        out.setBackground(border);
        return out;
    }

    private GradientDrawable shape(int fill, int radius) {
        GradientDrawable out = new GradientDrawable();
        out.setColor(color(fill));
        out.setCornerRadius(dp(radius));
        return out;
    }

    private int color(int id) {
        return getContext().getColor(id);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
