package uk.eppingforestfinds.wear.logic;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Objects;

/** What the tile shows, as last worked out by the app. */
public final class TileInfo {
    /** A distance older than this is not shown. */
    public static final long FRESH_MS = 2 * 60 * 1000;

    public final String heading;
    /** Null when there is nothing to name. */
    public final String name;
    /** Null when not known. */
    public final Double metres;
    public final Trend.Word trend;
    public final long at;
    /** When the target expires and is no longer named; null for one that does not. */
    public final Long until;

    public TileInfo(String heading, String name, Double metres, Trend.Word trend, long at, Long until) {
        this.heading = heading;
        this.name = name;
        this.metres = metres;
        this.trend = trend;
        this.at = at;
        this.until = until;
    }

    /** How far a kept time may fall behind before it is written again, well inside {@link #FRESH_MS}. */
    private static final long KEPT_MS = FRESH_MS / 4;

    /** Whether this is worth writing over {@code kept}: the tile would read differently, or the kept time is ageing. */
    public boolean differsFrom(TileInfo kept) {
        return kept == null || !heading.equals(kept.heading) || !Objects.equals(name, kept.name) || trend != kept.trend
                || !Objects.equals(distance(), kept.distance()) || !Objects.equals(until, kept.until)
                || at - kept.at >= KEPT_MS;
    }

    private String distance() {
        return metres == null ? null : Geo.format(metres);
    }

    public boolean isFresh(long nowMs) {
        return nowMs - at <= FRESH_MS;
    }

    /** The target to name now; null when there is none or it has expired. */
    public String name(long nowMs) {
        return until != null && nowMs >= until ? null : name;
    }

    public String toJson() {
        try {
            JSONObject out = new JSONObject().put("heading", heading).put("at", at);
            if (name != null) out.put("name", name);
            if (metres != null) out.put("metres", metres.doubleValue());
            if (trend != null) out.put("trend", trend.name());
            if (until != null) out.put("until", until.longValue());
            return out.toString();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    public static TileInfo parse(String json) {
        if (json == null) return null;
        try {
            JSONObject from = new JSONObject(json);
            return new TileInfo(from.getString("heading"), from.has("name") ? from.getString("name") : null,
                    from.has("metres") ? from.getDouble("metres") : null,
                    from.has("trend") ? Trend.Word.valueOf(from.getString("trend")) : null, from.getLong("at"),
                    from.has("until") ? from.getLong("until") : null);
        } catch (JSONException | IllegalArgumentException e) {
            return null;
        }
    }
}
