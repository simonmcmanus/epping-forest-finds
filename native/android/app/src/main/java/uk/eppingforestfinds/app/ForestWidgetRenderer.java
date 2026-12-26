package uk.eppingforestfinds.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import uk.eppingforestfinds.core.AroundYou;
import uk.eppingforestfinds.core.GuideState;
import uk.eppingforestfinds.core.WidgetData;
import uk.eppingforestfinds.core.WidgetModel;

/** Draws the core's {@link WidgetModel} as RemoteViews at one size. */
final class ForestWidgetRenderer {
    private static final int SMALL_BELOW_WIDTH_DP = 220;
    private static final int MEDIUM_FROM_HEIGHT_DP = 140;
    private static final int LARGE_FROM_HEIGHT_DP = 260;
    private static final float LARGE_TEXT = 1.15f;
    private static final float HUGE_TEXT = 1.6f;
    private static final int LONG_WALK_NAME = 24;
    /** A story this short fits two lines. */
    private static final int SHORT_STORY = 70;
    private static final int CRAMPED_ROOM = 120;
    private static final int CRAMPED_LARGE_ROOM = 150;
    private static final int TWO_LINE_NAME_FROM_HEIGHT_DP = 170;
    /** Narrower than this, larger text leaves no room for a coin chip beside "Verify" and a tag. */
    private static final int ROOMY_WIDTH_DP = 300;
    private static final String FALLBACK_ICON = "icons/tree.png";

    private enum Size { SMALL, MEDIUM, LARGE }

    private final Context context;
    private final long now;
    private final WidgetData.Source source;
    private final AroundYou.Input input = new AroundYou.Input();
    private final Map<String, Bitmap> pictures = new HashMap<>();
    private WidgetData data;

    ForestWidgetRenderer(Context context, long now) {
        this(context, now, assets(context));
    }

    ForestWidgetRenderer(Context context, long now, WidgetData.Source source) {
        this.context = context;
        this.now = now;
        this.source = source;
        input.now = now;
        input.state = GuideState.parse(StateStore.load(context));
        input.locationAllowed = WidgetLocation.allowed(context);
        if (input.locationAllowed) {
            input.fix = StateStore.fix(context);
            input.before = StateStore.fixBefore(context);
        } else {
            StateStore.clearFix(context);
        }
    }

    /** The data build's files, under forest/ in the APK. */
    static WidgetData.Source assets(Context context) {
        return path -> {
            try (InputStream in = context.getAssets().open("forest/" + path)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[16 * 1024];
                for (int read = in.read(buffer); read >= 0; read = in.read(buffer)) out.write(buffer, 0, read);
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            } catch (FileNotFoundException missing) {
                return null;
            }
        };
    }

    static Intent openIntent(Context context, String path) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse("eppingforestfinds://open" + path), context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private PendingIntent open(String path) {
        return PendingIntent.getActivity(context, 0, openIntent(context, path),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    RemoteViews render(int width, int height) throws IOException {
        // Too short for a header and a row: the small layout holds the one thing that matters.
        Size size = width < SMALL_BELOW_WIDTH_DP || height < MEDIUM_FROM_HEIGHT_DP ? Size.SMALL : height >= LARGE_FROM_HEIGHT_DP ? Size.LARGE : Size.MEDIUM;
        // As many rows as fit under the header and whatever else the size shows; larger text needs more of the height.
        int room = room(height);
        if (size == Size.LARGE) {
            input.nearbyRows = clamp((room - 120) / 36, 1, 6);
            input.alsoRows = clamp((room - 202) / 36, 0, 4);
        } else {
            input.nearbyRows = clamp((room - 68) / 31, 1, 3);
            input.alsoRows = room >= 155 ? 1 : 0;
        }
        if (data == null) data = WidgetData.load(source, input.locationAllowed ? input.fix : null);
        WidgetModel model = AroundYou.model(data, input);
        return size == Size.SMALL ? small(model, height) : main(model, size == Size.LARGE, width, height);
    }

    /** The height as it is for larger text: what fits shrinks as the text grows. */
    private int room(int height) {
        return Math.round(height / Math.max(1f, fontScale()));
    }

    private boolean stacksWalkName(String name) {
        return largeText() || name.length() > LONG_WALK_NAME;
    }

    private float fontScale() {
        return context.getResources().getConfiguration().fontScale;
    }

    private boolean largeText() {
        return fontScale() >= LARGE_TEXT;
    }

    private static int clamp(int value, int low, int high) {
        return Math.max(low, Math.min(high, value));
    }

    private RemoteViews views(int layout) {
        return new RemoteViews(context.getPackageName(), layout);
    }

    private RemoteViews small(WidgetModel model, int height) {
        WidgetModel.Small small = model.small;
        RemoteViews views = views(R.layout.widget_small);
        views.setTextViewText(R.id.widget_small_caption, small.caption);
        picture(views, R.id.widget_small_icon, small.icon);
        show(views, R.id.widget_small_icon, room(height) >= 140);
        views.setTextViewText(R.id.widget_small_title, small.title);
        // Too short for two lines of name and two of distance: the distance keeps its room.
        views.setInt(R.id.widget_small_title, "setMaxLines", height < MEDIUM_FROM_HEIGHT_DP ? 1 : 2);
        views.setTextViewText(R.id.widget_small_detail, small.detail);
        coins(views, R.id.widget_small_coin, R.id.widget_small_coin_icon, R.id.widget_small_coin_text, small.coins);
        views.setContentDescription(android.R.id.background,
                join(small.caption, small.title, small.detail, coinWords(small.coins)));
        views.setOnClickPendingIntent(android.R.id.background, open(small.path));
        return views;
    }

    private RemoteViews main(WidgetModel model, boolean large, int width, int height) {
        RemoteViews views = views(R.layout.widget_main);
        views.setOnClickPendingIntent(android.R.id.background, open(model.path));
        views.setOnClickPendingIntent(R.id.widget_refresh, PendingIntent.getActivity(context, 0,
                new Intent(context, RefreshActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE));

        text(views, R.id.widget_title, model.title);
        String caption = large ? model.caption : model.shortCaption;
        String end = large ? model.captionEnd : model.shortCaptionEnd;
        // Huge text on a short widget has no height for a second caption line or the progress bar.
        boolean cramped = room(height) < (large ? CRAMPED_LARGE_ROOM : CRAMPED_ROOM);
        // So does what "Nothing matches" is missing, where one line cannot hold it.
        boolean stacked = !cramped && (model.kind == WidgetModel.Kind.WALK && stacksWalkName(caption)
                || model.kind == WidgetModel.Kind.NOTHING_MATCHES && width < ROOMY_WIDTH_DP && caption.length() > LONG_WALK_NAME);
        // A name may take a second line in the large size, and with larger text on a medium one tall enough for it.
        int nameLines = large || largeText() && height >= Math.max(TWO_LINE_NAME_FROM_HEIGHT_DP, 130 * fontScale()) ? 2 : 1;
        // Nor, when huge, for a caption over a nearby row that wraps: the row is what matters.
        boolean squat = !large && fontScale() >= HUGE_TEXT && height < TWO_LINE_NAME_FROM_HEIGHT_DP;
        boolean bare = squat && model.kind == WidgetModel.Kind.NEARBY;
        // There the walk's name would be squeezed to nothing beside the stop number, so the number stands alone.
        if (squat && model.kind == WidgetModel.Kind.WALK) {
            caption = null;
            end = end.replaceFirst("^ · ", "");
        }
        text(views, R.id.widget_caption, stacked || bare ? null : caption);
        text(views, R.id.widget_caption_end, stacked || bare ? null : end);
        text(views, R.id.widget_caption_walk, stacked ? caption : null);
        text(views, R.id.widget_caption_walk_end, stacked ? end.replaceFirst("^ · ", "") : null);

        WidgetModel.Target target = model.target;
        show(views, R.id.widget_target, target != null);
        if (target != null) {
            String meta = large ? target.longMeta : target.meta;
            picture(views, R.id.widget_target_icon, target.icon);
            views.setTextViewText(R.id.widget_target_name, target.name);
            views.setInt(R.id.widget_target_name, "setMaxLines", nameLines);
            views.setTextViewText(R.id.widget_target_meta, meta);
            if (squat) {
                // Huge text on a short widget: the name is set smaller so the distance under it still fits.
                views.setTextViewTextSize(R.id.widget_target_name, TypedValue.COMPLEX_UNIT_SP, 12);
                views.setViewPadding(R.id.widget_target, 0, 0, 0, 0);
                // Narrow, the picture's room goes to the name and the distance.
                show(views, R.id.widget_target_icon, width >= ROOMY_WIDTH_DP);
            }
            views.setContentDescription(R.id.widget_target, join(target.name, meta));
            views.setOnClickPendingIntent(R.id.widget_target, open(target.path));
        }

        show(views, R.id.widget_steps, !model.steps.isEmpty() && !cramped);
        views.removeAllViews(R.id.widget_steps);
        for (WidgetModel.Step step : model.steps) {
            views.addView(R.id.widget_steps, views(step == WidgetModel.Step.DONE ? R.layout.widget_step_done
                    : step == WidgetModel.Step.CURRENT ? R.layout.widget_step_current : R.layout.widget_step_todo));
        }
        if (!model.steps.isEmpty()) {
            int done = 0;
            for (WidgetModel.Step step : model.steps) {
                if (step == WidgetModel.Step.DONE) done++;
            }
            views.setContentDescription(R.id.widget_steps, done + " of " + model.steps.size() + " stops reached");
        }

        // The walk's button is filled; "Open the map" is an outline.
        boolean walking = model.kind == WidgetModel.Kind.WALK;
        action(views, R.id.widget_action, large && walking ? model.action : null);
        action(views, R.id.widget_action_outline, large && !walking ? model.action : null);

        boolean medium = !large;
        boolean card = model.kind == WidgetModel.Kind.NOTHING_MATCHES || model.kind == WidgetModel.Kind.LOCATION_OFF;
        // "Nothing matches" has its nearest row above the card, so the card needs more room.
        int cardRoom = model.rows.isEmpty() || model.kind == WidgetModel.Kind.LOCATION_OFF ? 147 : 165;
        WidgetModel.Banner banner = medium && !(card && room(height) >= cardRoom) ? null : model.banner;
        banner(views, banner);
        // Narrow, the subtitle has just said nothing matches, and the title would only be cut beside the button.
        if (stacked && model.kind == WidgetModel.Kind.NOTHING_MATCHES) show(views, R.id.widget_banner_title, false);
        views.setInt(R.id.widget_banner_title, "setMaxLines", nameLines);

        show(views, R.id.widget_also, large && target != null && !model.rows.isEmpty());
        views.removeAllViews(R.id.widget_rows);
        int rows = model.rows.size();
        if (medium) {
            // Two-line rows are taller, and a medium card leaves room for one row or none.
            if (rows > 0 && model.rows.get(0).twoLines) rows = Math.min(rows, room(height) >= 165 ? 2 : 1);
            if (model.kind == WidgetModel.Kind.LOCATION_OFF && banner != null) rows = 0;
            if (model.kind == WidgetModel.Kind.DESTINATION || walking) rows = Math.min(rows, input.alsoRows);
            // The walk's progress bar takes the room "Also near" would need.
            if (walking && room(height) < 162) rows = 0;
        }
        for (int i = 0, added = 0; i < model.rows.size() && added < rows; i++) {
            WidgetModel.Row each = model.rows.get(i);
            // A medium size has two lines for a story: a longer one gives way to the row after it.
            if (medium && each.whole && each.detail.length() > SHORT_STORY) continue;
            views.addView(R.id.widget_rows, row(each, large, medium && target != null, width < ROOMY_WIDTH_DP));
            added++;
        }
        return views;
    }

    private RemoteViews row(WidgetModel.Row row, boolean large, boolean alsoNear, boolean tight) {
        RemoteViews views = views(row.twoLines ? R.layout.widget_row_two
                : large ? R.layout.widget_row : R.layout.widget_row_compact);
        // With larger text a tagged tree goes by "Beech 9931", so its tag still fits.
        // So does a narrow widget where "about" lengthens the distance.
        String name = largeText() || tight && row.detail.startsWith("about ") ? row.shortTitle : row.title;
        String title = alsoNear ? "Also near: " + row.shortTitle : name;
        picture(views, R.id.widget_row_icon, row.icon);
        views.setTextViewText(R.id.widget_row_title, title);
        // With larger text a title wraps rather than lose its tag.
        if (!row.twoLines && largeText()) views.setInt(R.id.widget_row_title, "setMaxLines", 2);
        views.setTextViewText(R.id.widget_row_detail, row.detail);
        if (row.whole) views.setInt(R.id.widget_row_detail, "setMaxLines", Integer.MAX_VALUE);
        if (!row.twoLines) {
            show(views, R.id.widget_row_verify, row.verify);
            // Still read out; "Verify" says there is something to do here.
            boolean crowded = tight && largeText();
            // Huge text leaves a "Verify" row no room for its coins and "Here" at any width.
            boolean huge = fontScale() >= HUGE_TEXT && (tight || row.verify);
            coins(views, R.id.widget_coin, R.id.widget_coin_icon, R.id.widget_coin_text,
                    huge || crowded && row.verify || tight && row.detail.startsWith("about ") ? 0 : row.coins);
            show(views, R.id.widget_row_detail, !(huge && row.verify));
        }
        views.setContentDescription(R.id.widget_row,
                join(title, row.verify ? context.getString(R.string.widget_verify) : "", coinWords(row.coins), row.detail));
        views.setOnClickPendingIntent(R.id.widget_row, open(row.path));
        return views;
    }

    private void banner(RemoteViews views, WidgetModel.Banner banner) {
        show(views, R.id.widget_banner, banner != null);
        if (banner == null) return;
        boolean walk = banner.icon != null;
        show(views, R.id.widget_banner_icon, walk);
        if (walk) picture(views, R.id.widget_banner_icon, banner.icon);
        views.setTextViewText(R.id.widget_banner_title, banner.title);
        text(views, R.id.widget_banner_walk, walk ? banner.text : null);
        text(views, R.id.widget_banner_text, walk ? null : banner.text);
        show(views, R.id.widget_banner_button, banner.button != null);
        if (banner.button != null) {
            views.setTextViewText(R.id.widget_banner_button, banner.button.title);
            views.setContentDescription(R.id.widget_banner_button, join(banner.button.title, banner.title));
            views.setOnClickPendingIntent(R.id.widget_banner_button, open(banner.button.path));
        }
        views.setOnClickPendingIntent(R.id.widget_banner, open(banner.path));
    }

    private void action(RemoteViews views, int id, WidgetModel.Action action) {
        show(views, id, action != null);
        if (action == null) return;
        views.setTextViewText(id, action.title);
        views.setOnClickPendingIntent(id, open(action.path));
    }

    private static void show(RemoteViews views, int id, boolean shown) {
        views.setViewVisibility(id, shown ? View.VISIBLE : View.GONE);
    }

    private static void text(RemoteViews views, int id, String text) {
        show(views, id, text != null && !text.isEmpty());
        views.setTextViewText(id, text == null ? "" : text);
    }

    private void coins(RemoteViews views, int chip, int icon, int label, int coins) {
        show(views, chip, coins > 0);
        if (coins <= 0) return;
        // The coin alone: how many depends on who else has checked, which the widget cannot know.
        picture(views, icon, "icons/coin.png");
        show(views, label, false);
    }

    private static String coinWords(int coins) {
        return coins <= 0 ? "" : "earns a coin";
    }

    private static String join(String... parts) {
        StringBuilder out = new StringBuilder();
        for (String part : parts) {
            if (part == null || part.isEmpty()) continue;
            if (out.length() > 0) out.append(", ");
            out.append(part);
        }
        return out.toString();
    }

    private void picture(RemoteViews views, int id, String path) {
        Bitmap bitmap = bitmap(path);
        if (bitmap == null) bitmap = bitmap(FALLBACK_ICON);
        views.setImageViewBitmap(id, bitmap);
    }

    /** At most 48dp, which keeps the widget well inside the size Android lets it send to the home screen. */
    private Bitmap bitmap(String path) {
        if (pictures.containsKey(path)) return pictures.get(path);
        int wanted = Math.round(48 * context.getResources().getDisplayMetrics().density);
        Bitmap bitmap = null;
        try (InputStream in = context.getAssets().open("forest/" + path)) {
            Bitmap whole = BitmapFactory.decodeStream(in);
            if (whole != null) {
                float scale = Math.min(1f, (float) wanted / Math.max(whole.getWidth(), whole.getHeight()));
                bitmap = scale < 1 ? Bitmap.createScaledBitmap(whole, Math.round(whole.getWidth() * scale),
                        Math.round(whole.getHeight() * scale), true) : whole;
            }
        } catch (IOException missing) {
            // Drawn with the fallback.
        }
        pictures.put(path, bitmap);
        return bitmap;
    }
}
