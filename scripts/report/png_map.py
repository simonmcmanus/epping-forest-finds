"""
Renders the report's "This week on the map" as a static PNG for the Ledger
email, using only the standard library (an email cannot carry the page's inline
SVG, and the repository needs no imaging dependency for it).

Same projection, forest outline, town dots and numbered category-coloured pins
as svg_map.py, drawn at SCALE pixels per SVG unit with anti-aliased edges.

Public entry points (both return bytes):
  render_map_png(forest_geojson, findings, projection=None, cow_icon_path=None)  findings with lon/lat
  render_pins_png(forest_geojson, pins, projection=None, cow_icon_path=None)     pins already in SVG space
"""
import math
from pathlib import Path

try:
    from . import png_icon, svg_map, ttf_glyphs
    from .categories import style_for
    from .geo import MapProjection, simplify_points
    from .places import TOWNS
except ImportError:  # run as a plain script
    from scripts.report import png_icon, svg_map, ttf_glyphs
    from scripts.report.categories import style_for
    from scripts.report.geo import MapProjection, simplify_points
    from scripts.report.places import TOWNS

SCALE = 3
SUBROWS = 4
BACKGROUND = (0xf4, 0xf4, 0xec)
FOREST = (0x2e, 0x6b, 0x44)
FOREST_OPACITY = 0.4
INK_SOFT = (0x52, 0x51, 0x4e)
OUTLINE = (0x9a, 0x99, 0x94)
WHITE = (255, 255, 255)
CATEGORY_RGB = {
    "opening": (0x2e, 0x6b, 0x44),
    "closing": (0xd0, 0x3b, 0x3b),
    "road": (0xfa, 0xb2, 0x19),
    "event": (0x4a, 0x3a, 0xa7),
    "grazing": (0x9c, 0x6b, 0x34),
}
DARK_TEXT = (0x6b, 0x4a, 0x00)

FONT_PATH = Path(__file__).resolve().parents[2] / "assets" / "fonts" / "LiberationSans-Regular.ttf"
LABEL_EM = 10 * SCALE          # town labels: em size in pixels (cap height about 7 SVG units)
PIN_EM_ONE_DIGIT = 13 * SCALE
PIN_EM_TWO_DIGITS = 11 * SCALE
PIN_NUDGE_MAX = 14             # SVG units a pin may move from its point to clear another pin
PIN_GAP = 1                    # SVG units of clear space kept between two pin discs
PIN_SEPARATION = 2 * 9.5 + PIN_GAP  # SVG units between the centres of two ordinary pins

_font_cache = []


def font():
    """The committed Liberation Sans (SIL OFL), parsed once."""
    if not _font_cache:
        _font_cache.append(ttf_glyphs.TrueTypeFont.load(FONT_PATH))
    return _font_cache[0]


def text_size(value, em):
    """(advance width, cap height) in pixels of `value` set at `em` pixels."""
    f = font()
    scale = em / f.units_per_em
    return _units_width(f, str(value)) * scale, f.cap_height * scale


def _units_width(f, value):
    """Advance of `value` in font units, with pair kerning."""
    return sum(f.advance(ch) for ch in value) + sum(f.kerning(a, b) for a, b in zip(value, value[1:]))


class Canvas:
    def __init__(self, width, height, background):
        self.width, self.height = width, height
        self.px = bytearray(bytes(background) * (width * height))

    def blend(self, x, y, colour, alpha):
        if alpha <= 0 or not (0 <= x < self.width and 0 <= y < self.height):
            return
        i = (y * self.width + x) * 3
        px = self.px
        for k in range(3):
            px[i + k] = round(px[i + k] * (1 - alpha) + colour[k] * alpha)

    def fill_rings(self, rings, colour, opacity=1.0):
        """Even-odd scanline fill of closed rings of (x, y) with sub-row anti-aliasing."""
        buckets = {}
        for ring in rings:
            n = len(ring)
            for i in range(n):
                (x1, y1), (x2, y2) = ring[i], ring[(i + 1) % n]
                if y1 == y2:
                    continue
                if y1 > y2:
                    x1, y1, x2, y2 = x2, y2, x1, y1
                slope = (x2 - x1) / (y2 - y1)
                first = max(0, math.ceil(y1 * SUBROWS - 0.5))
                last = min(self.height * SUBROWS - 1, math.ceil(y2 * SUBROWS - 0.5) - 1)
                for s in range(first, last + 1):
                    buckets.setdefault(s, []).append(x1 + slope * ((s + 0.5) / SUBROWS - y1))
        for row in range(self.height):
            cover = None
            for s in range(row * SUBROWS, row * SUBROWS + SUBROWS):
                xs = sorted(buckets.get(s, ()))
                for a, b in zip(xs[0::2], xs[1::2]):
                    a, b = max(a, 0.0), min(b, float(self.width))
                    if b <= a:
                        continue
                    if cover is None:
                        cover = [0.0] * self.width
                    ia, ib = int(a), int(b)
                    if ia == ib:
                        cover[ia] += (b - a) / SUBROWS
                        continue
                    cover[ia] += (ia + 1 - a) / SUBROWS
                    for x in range(ia + 1, ib):
                        cover[x] += 1 / SUBROWS
                    if ib < self.width:
                        cover[ib] += (b - ib) / SUBROWS
            if cover:
                for x, c in enumerate(cover):
                    if c > 0:
                        self.blend(x, row, colour, min(1.0, c) * opacity)

    def rect(self, x1, y1, x2, y2, colour):
        for y in range(max(0, int(y1)), min(self.height, int(y2) + 1)):
            for x in range(max(0, int(x1)), min(self.width, int(x2) + 1)):
                self.blend(x, y, colour, 1.0)

    def circle(self, cx, cy, r, colour):
        for y in range(int(cy - r - 1), int(cy + r + 2)):
            for x in range(int(cx - r - 1), int(cx + r + 2)):
                d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
                self.blend(x, y, colour, max(0.0, min(1.0, r + 0.5 - d)))

    def line(self, x1, y1, x2, y2, width, colour):
        """Anti-aliased straight line of `width` pixels."""
        dx, dy = x2 - x1, y2 - y1
        length2 = dx * dx + dy * dy or 1.0
        half = width / 2
        for y in range(int(min(y1, y2) - half - 1), int(max(y1, y2) + half + 2)):
            for x in range(int(min(x1, x2) - half - 1), int(max(x1, x2) + half + 2)):
                t = max(0.0, min(1.0, ((x + 0.5 - x1) * dx + (y + 0.5 - y1) * dy) / length2))
                d = math.hypot(x + 0.5 - (x1 + t * dx), y + 0.5 - (y1 + t * dy))
                self.blend(x, y, colour, max(0.0, min(1.0, half + 0.5 - d)))

    def text(self, cx, cy, value, em, colour):
        """Text centred on (cx, cy) horizontally and on its capital height vertically,
        set in Liberation Sans at `em` pixels with anti-aliased outlines."""
        value = str(value)
        f = font()
        scale = em / f.units_per_em
        width, cap = text_size(value, em)
        pen = cx - width / 2
        baseline = cy + cap / 2
        steps = max(3, min(12, int(em / 5)))
        for i, ch in enumerate(value):
            polys = [[(pen + x * scale, baseline - y * scale) for x, y in poly] for poly in f.outline(ch, steps)]
            for (x, y), alpha in ttf_glyphs.coverage(polys).items():
                if 0 <= x < self.width and 0 <= y < self.height:  # clip to the canvas
                    self.blend(x, y, colour, alpha)
            pen += f.advance(ch) * scale
            if i + 1 < len(value):
                pen += f.kerning(ch, value[i + 1]) * scale

    def icon(self, cx, cy, size, png_path):
        w, h, rgba = png_icon.load_rgba(png_path.read_bytes())
        factor = max(1, w // size)
        while factor > 1 and w % factor:
            factor -= 1
        w, h, rgba = png_icon.downscale(w, h, rgba, factor)
        x0, y0 = round(cx - w / 2), round(cy - h / 2)
        for y in range(h):
            for x in range(w):
                i = (y * w + x) * 4
                self.blend(x0 + x, y0 + y, tuple(rgba[i:i + 3]), rgba[i + 3] / 255)

    def to_png(self):
        rgba = bytearray(self.width * self.height * 4)
        rgba[0::4], rgba[1::4], rgba[2::4] = self.px[0::3], self.px[1::3], self.px[2::3]
        rgba[3::4] = b"\xff" * (self.width * self.height)
        return png_icon.encode_png(self.width, self.height, bytes(rgba))


def _forest_rings(forest_geojson, projection):
    rings = []
    for feature in forest_geojson.get("features", []):
        for ring in svg_map._iter_rings(feature.get("geometry") or {}):
            points = projection.project_ring(ring)
            if len(points) < 3:
                continue
            span_x, span_y = svg_map._ring_span(points)
            if span_x < svg_map.MIN_RING_SPAN_PX and span_y < svg_map.MIN_RING_SPAN_PX:
                continue
            points = simplify_points(points, svg_map.FOREST_SIMPLIFY_TOLERANCE_PX)
            if len(points) >= 3:
                rings.append([(x * SCALE, y * SCALE) for x, y in points])
    return rings


def render_map_png(forest_geojson, findings, projection=None, cow_icon_path=None):
    projection = projection or MapProjection()
    pins = []
    for finding in findings:
        for lon, lat in svg_map.located_points(finding, projection):
            x, y = projection.project(lon, lat)
            pins.append({"number": finding.get("number", ""), "category": finding.get("category"), "x": x, "y": y})
    return render_pins_png(forest_geojson, pins, projection=projection, cow_icon_path=cow_icon_path)


def _rect_hits_rect(a, b):
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def discs_touch_box(cx, cy, r, box):
    """True when the disc of radius r at (cx, cy) overlaps the rectangle (x1, y1, x2, y2)."""
    nx, ny = min(max(cx, box[0]), box[2]), min(max(cy, box[1]), box[3])
    return math.hypot(cx - nx, cy - ny) < r


def _inside(box, bounds):
    return box[0] >= bounds[0] and box[1] >= bounds[1] and box[2] <= bounds[2] and box[3] <= bounds[3]


def _dot_hits(cx, cy, radius, dots, dot_r=2.4 * SCALE):
    """How many town dots (pixel centres) the pin disc at (cx, cy) would cover."""
    return sum(math.hypot(cx - x, cy - y) < radius + dot_r for x, y in dots)


def layout_map(projection, pins, cow_icon=False):
    """Place pin discs and town labels so they do not cover each other (pixel units).

    Deterministic: pins first, in the order given, each at its default spot (clamped inside
    the search area when that falls outside it) or else the nearest free spot within
    PIN_NUDGE_MAX SVG units of the default (8 directions, growing radius; no two discs
    closer than their radii plus PIN_GAP); a short relaxation then pushes any still-touching
    pins apart, never beyond the cap or the search area; then
    town labels, each below, above, right or left of its dot, first candidate that touches
    no pin, town dot or earlier label and stays inside the search area (the one touching
    least when none is clear). Returns {"labels": [...], "pins": [...]} of dicts in pixels."""
    corners = [(x * SCALE, y * SCALE) for x, y in projection.search_area_corners()]
    bounds = (corners[0][0], corners[0][1], corners[2][0], corners[2][1])
    cap = PIN_NUDGE_MAX * SCALE
    placed_pins = []

    def clamp(cx, cy, radius):
        return (min(max(cx, bounds[0] + radius), bounds[2] - radius),
                min(max(cy, bounds[1] + radius), bounds[3] - radius))

    def clearance(cx, cy, radius):
        """Smallest gap between this disc's edge and the others' edges plus PIN_GAP (>= 0 is clear)."""
        return min((math.hypot(cx - o["cx"], cy - o["cy"]) - radius - o["radius"] - PIN_GAP * SCALE
                    for o in placed_pins), default=math.inf)

    for pin in pins:
        category = pin.get("category")
        grazing = category == "grazing" and cow_icon
        radius = (11 if grazing else 9.5) * SCALE
        px, py = pin["x"] * SCALE, pin["y"] * SCALE
        dx0, dy0 = px, py - (12 * SCALE if grazing else 0)
        sx, sy = clamp(dx0, dy0, radius)
        candidates = [(sx, sy)]
        for ring in (6, 10, PIN_NUDGE_MAX):
            for k in range(8):
                angle = k * math.pi / 4
                cx, cy = sx + ring * SCALE * math.cos(angle), sy + ring * SCALE * math.sin(angle)
                if (_inside((cx - radius, cy - radius, cx + radius, cy + radius), bounds)
                        and math.hypot(cx - dx0, cy - dy0) <= cap + 1e-6):
                    candidates.append((cx, cy))
        chosen = max(candidates, key=lambda c: round(min(clearance(*c, radius), 0), 2))  # first clear one, else the least bad
        for cx, cy in candidates:
            if clearance(cx, cy, radius) >= 0:
                chosen = (cx, cy)
                break
        placed_pins.append({"number": pin.get("number", ""), "category": category, "grazing": grazing,
                            "x": dx0, "y": dy0, "px": px, "py": py, "cx": chosen[0], "cy": chosen[1],
                            "radius": radius})

    dot_discs = [(x * SCALE, y * SCALE) for x, y in
                 (projection.project(t["lon"], t["lat"]) for t in TOWNS)]
    for _ in range(40):
        moved = False
        for i, a in enumerate(placed_pins):
            for b in placed_pins[i + 1:]:
                need = a["radius"] + b["radius"] + PIN_GAP * SCALE
                dx, dy = b["cx"] - a["cx"], b["cy"] - a["cy"]
                dist = math.hypot(dx, dy)
                if dist >= need - 1e-6:
                    continue
                ux, uy = (dx / dist, dy / dist) if dist else (1.0, 0.0)
                # the later pin gives way first; the earlier one only moves for what is left.
                # Among directions that close the gap, prefer one that keeps off the town dots.
                for pin, sign in ((b, 1), (a, -1)):
                    other = a if pin is b else b
                    short = need - math.hypot(b["cx"] - a["cx"], b["cy"] - a["cy"])
                    if short <= 1e-6:
                        break
                    best = None
                    for turn in (0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5):
                        ca, sa = math.cos(turn), math.sin(turn)
                        vx, vy = sign * (ux * ca - uy * sa), sign * (ux * sa + uy * ca)
                        cx, cy = clamp(pin["cx"] + vx * (short + 1e-3), pin["cy"] + vy * (short + 1e-3), pin["radius"])
                        off = math.hypot(cx - pin["x"], cy - pin["y"])
                        if off > cap:
                            cx, cy = pin["x"] + (cx - pin["x"]) * cap / off, pin["y"] + (cy - pin["y"]) * cap / off
                        gap = math.hypot(cx - other["cx"], cy - other["cy"])
                        score = (max(0.0, round(need - gap, 3)), _dot_hits(cx, cy, pin["radius"], dot_discs))
                        if best is None or score < best[0]:
                            best = (score, cx, cy)
                    pin["cx"], pin["cy"] = best[1], best[2]
                moved = True
        if not moved:
            break

    dots = []
    for town in TOWNS:
        x, y = projection.project(town["lon"], town["lat"])
        dots.append((town, x * SCALE, y * SCALE))
    dot_r = 2.4 * SCALE
    dot_boxes = [(x - dot_r, y - dot_r, x + dot_r, y + dot_r) for _, x, y in dots]
    labels = []
    for n, (town, x, y) in enumerate(dots):
        name = str(town["name"]).upper()
        width, cap = text_size(name, LABEL_EM)
        pad = 1.5 * SCALE
        gap = 12 * SCALE
        side = dot_r + 3 * SCALE + width / 2
        candidates = [(x, y + gap), (x, y - gap), (x + side, y), (x - side, y)]
        best = None
        for order, (cx, cy) in enumerate(candidates):
            box = (cx - width / 2 - pad, cy - cap / 2 - pad, cx + width / 2 + pad, cy + cap / 2 + pad)
            hits = sum(discs_touch_box(p["cx"], p["cy"], p["radius"], box) for p in placed_pins)
            hits += sum(_rect_hits_rect(box, b) for i, b in enumerate(dot_boxes) if i != n)
            hits += sum(_rect_hits_rect(box, other["box"]) for other in labels)
            hits += 0 if _inside(box, bounds) else 1
            if best is None or hits < best[0]:
                best = (hits, cx, cy, box)
            if hits == 0:
                break
        labels.append({"name": name, "cx": best[1], "cy": best[2], "box": best[3], "dot": (x, y)})
    return {"labels": labels, "pins": placed_pins}


def render_pins_png(forest_geojson, pins, projection=None, cow_icon_path=None):
    """Same drawing from pins already placed in SVG space: dicts of {number, category, x, y}.
    Used to redraw the image of a published edition from the pins on its page."""
    projection = projection or MapProjection()
    height = projection.height or svg_map.VIEWBOX_HEIGHT_FALLBACK
    canvas = Canvas(int(projection.width * SCALE), round(height * SCALE), BACKGROUND)

    corners = [(x * SCALE, y * SCALE) for x, y in projection.search_area_corners()]
    (x1, y1), (x2, y2) = corners[0], corners[2]
    for a, b, c, d in ((x1, y1, x2, y1 + 1), (x1, y2 - 1, x2, y2), (x1, y1, x1 + 1, y2), (x2 - 1, y1, x2, y2)):
        canvas.rect(a, b, c, d, OUTLINE)

    canvas.fill_rings(_forest_rings(forest_geojson, projection), FOREST, FOREST_OPACITY)

    cow = bool(cow_icon_path and cow_icon_path.exists())
    layout = layout_map(projection, pins, cow_icon=cow)
    for label in layout["labels"]:
        x, y = label["dot"]
        canvas.circle(x, y, 2.4 * SCALE, INK_SOFT)
        canvas.text(label["cx"], label["cy"], label["name"], LABEL_EM, INK_SOFT)

    for pin in layout["pins"]:
        cx, cy, category = pin["cx"], pin["cy"], pin["category"]
        colour = CATEGORY_RGB.get(category, CATEGORY_RGB["event"])
        if math.hypot(cx - pin["x"], cy - pin["y"]) > 0.5 * SCALE:
            # nudged clear of a neighbour: a short leader keeps it attached to its point
            canvas.line(pin["px"], pin["py"], cx, cy, 1.5 * SCALE, colour)
            canvas.circle(pin["px"], pin["py"], 2 * SCALE, colour)
        if pin["grazing"]:
            canvas.circle(cx, cy, 11 * SCALE, colour)
            canvas.circle(cx, cy, 9.5 * SCALE, WHITE)
            canvas.icon(cx, cy, 14 * SCALE, cow_icon_path)
            continue
        canvas.circle(cx, cy, 9.5 * SCALE, WHITE)
        canvas.circle(cx, cy, 8 * SCALE, colour)
        number = str(pin["number"])
        ink = DARK_TEXT if style_for(category)["css_class"] == "warning" else WHITE
        canvas.text(cx, cy, number, PIN_EM_ONE_DIGIT if len(number) == 1 else PIN_EM_TWO_DIGITS, ink)
    return canvas.to_png()
