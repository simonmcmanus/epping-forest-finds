package uk.eppingforestfinds.wear;

import androidx.concurrent.futures.CallbackToFutureAdapter;
import androidx.wear.protolayout.ActionBuilders;
import androidx.wear.protolayout.ColorBuilders;
import androidx.wear.protolayout.DimensionBuilders;
import androidx.wear.protolayout.LayoutElementBuilders;
import androidx.wear.protolayout.ModifiersBuilders;
import androidx.wear.protolayout.ResourceBuilders;
import androidx.wear.protolayout.TimelineBuilders;
import androidx.wear.tiles.RequestBuilders;
import androidx.wear.tiles.TileBuilders;
import androidx.wear.tiles.TileService;

import com.google.common.util.concurrent.ListenableFuture;

import uk.eppingforestfinds.wear.logic.Geo;
import uk.eppingforestfinds.wear.logic.TileInfo;
import uk.eppingforestfinds.wear.logic.Trend;

/** The current target at a swipe from the watch face. A tile cannot turn an arrow, so it says warmer or colder. */
public class GuideTileService extends TileService {
    private static final String RESOURCES_VERSION = "1";

    @Override
    protected ListenableFuture<TileBuilders.Tile> onTileRequest(RequestBuilders.TileRequest request) {
        return done(new TileBuilders.Tile.Builder()
                .setResourcesVersion(RESOURCES_VERSION)
                // So that an old distance drops off.
                .setFreshnessIntervalMillis(60_000)
                .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout()))
                .build());
    }

    @Override
    protected ListenableFuture<ResourceBuilders.Resources> onTileResourcesRequest(RequestBuilders.ResourcesRequest request) {
        return done(new ResourceBuilders.Resources.Builder().setVersion(RESOURCES_VERSION).build());
    }

    private static <T> ListenableFuture<T> done(T value) {
        return CallbackToFutureAdapter.getFuture(completer -> {
            completer.set(value);
            return "tile";
        });
    }

    private LayoutElementBuilders.LayoutElement layout() {
        TileInfo info = TileInfo.parse(getSharedPreferences(GuideController.PREFS, MODE_PRIVATE)
                .getString(GuideController.KEY_TILE, null));
        LayoutElementBuilders.Column.Builder column = new LayoutElementBuilders.Column.Builder()
                .setWidth(DimensionBuilders.expand())
                .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER);
        String name = info == null ? null : info.name(System.currentTimeMillis());
        if (name == null) {
            column.addContent(text("Forest Finds", 14, R.color.muted, false, 1));
            column.addContent(text("Open to see what’s close", 14, R.color.ink, false, 2));
        } else {
            boolean fresh = info.isFresh(System.currentTimeMillis());
            column.addContent(text(info.heading, 12, R.color.muted, false, 1));
            if (fresh && info.trend != null) {
                boolean warmer = info.trend == Trend.Word.WARMER;
                column.addContent(text(warmer ? "🔥" : "❄️", 28, R.color.ink, false, 1));
                column.addContent(text(warmer ? "Warmer" : "Colder", 14, warmer ? R.color.gold : R.color.colder, true, 1));
            }
            if (fresh && info.metres != null) column.addContent(text(Geo.format(info.metres), 30, R.color.ink, true, 1));
            column.addContent(text(name, 14, R.color.ink, false, 2));
        }
        column.addContent(new LayoutElementBuilders.Spacer.Builder().setHeight(DimensionBuilders.dp(8)).build());
        column.addContent(openButton());
        return new LayoutElementBuilders.Box.Builder()
                .setWidth(DimensionBuilders.expand())
                .setHeight(DimensionBuilders.expand())
                .setModifiers(new ModifiersBuilders.Modifiers.Builder()
                        .setPadding(new ModifiersBuilders.Padding.Builder()
                                .setStart(DimensionBuilders.dp(20))
                                .setEnd(DimensionBuilders.dp(20))
                                .build())
                        .build())
                .addContent(column.build())
                .build();
    }

    private LayoutElementBuilders.Text text(String value, int sp, int colour, boolean bold, int lines) {
        LayoutElementBuilders.FontStyle.Builder style = new LayoutElementBuilders.FontStyle.Builder()
                .setSize(DimensionBuilders.sp(sp))
                .setColor(ColorBuilders.argb(getColor(colour)));
        if (bold) style.setWeight(LayoutElementBuilders.FONT_WEIGHT_BOLD);
        return new LayoutElementBuilders.Text.Builder()
                .setText(value)
                .setMaxLines(lines)
                .setMultilineAlignment(LayoutElementBuilders.TEXT_ALIGN_CENTER)
                .setFontStyle(style.build())
                .build();
    }

    private LayoutElementBuilders.LayoutElement openButton() {
        ModifiersBuilders.Clickable open = new ModifiersBuilders.Clickable.Builder()
                .setId("open")
                .setOnClick(new ActionBuilders.LaunchAction.Builder()
                        .setAndroidActivity(new ActionBuilders.AndroidActivity.Builder()
                                .setPackageName(getPackageName())
                                .setClassName(MainActivity.class.getName())
                                .build())
                        .build())
                .build();
        return new LayoutElementBuilders.Box.Builder()
                .setWidth(DimensionBuilders.dp(80))
                .setHeight(DimensionBuilders.dp(40))
                .setModifiers(new ModifiersBuilders.Modifiers.Builder()
                        .setClickable(open)
                        .setSemantics(new ModifiersBuilders.Semantics.Builder().setContentDescription("Open").build())
                        .setBorder(new ModifiersBuilders.Border.Builder()
                                .setWidth(DimensionBuilders.dp(1))
                                .setColor(ColorBuilders.argb(getColor(R.color.arrow)))
                                .build())
                        .setBackground(new ModifiersBuilders.Background.Builder()
                                .setCorner(new ModifiersBuilders.Corner.Builder().setRadius(DimensionBuilders.dp(20)).build())
                                .build())
                        .build())
                .addContent(text("Open", 14, R.color.ink, true, 1))
                .build();
    }
}
