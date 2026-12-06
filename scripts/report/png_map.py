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

try:
    from . import png_icon, svg_map
    from .categories import style_for
    from .geo import MapProjection, simplify_points
    from .places import TOWNS
except ImportError:  # run as a plain script
    from scripts.report import png_icon, svg_map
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

# 5x7 capital letters and digits; each row is a 5-bit pattern.
_FONT = {
    "0": "01110 10001 10011 10101 11001 10001 01110", "1": "00100 01100 00100 00100 00100 00100 01110",
    "2": "01110 10001 00001 00010 00100 01000 11111", "3": "11110 00001 00001 01110 00001 00001 11110",
    "4": "00010 00110 01010 10010 11111 00010 00010", "5": "11111 10000 11110 00001 00001 10001 01110",
    "6": "00110 01000 10000 11110 10001 10001 01110", "7": "11111 00001 00010 00100 01000 01000 01000",
    "8": "01110 10001 10001 01110 10001 10001 01110", "9": "01110 10001 10001 01111 00001 00010 01100",
    "A": "01110 10001 10001 11111 10001 10001 10001", "B": "11110 10001 10001 11110 10001 10001 11110",
    "C": "01110 10001 10000 10000 10000 10001 01110", "D": "11110 10001 10001 10001 10001 10001 11110",
    "E": "11111 10000 10000 11110 10000 10000 11111", "F": "11111 10000 10000 11110 10000 10000 10000",
    "G": "01110 10001 10000 10111 10001 10001 01111", "H": "10001 10001 10001 11111 10001 10001 10001",
    "I": "01110 00100 00100 00100 00100 00100 01110", "J": "00111 00010 00010 00010 00010 10010 01100",
    "K": "10001 10010 10100 11000 10100 10010 10001", "L": "10000 10000 10000 10000 10000 10000 11111",
    "M": "10001 11011 10101 10101 10001 10001 10001", "N": "10001 11001 10101 10011 10001 10001 10001",
    "O": "01110 10001 10001 10001 10001 10001 01110", "P": "11110 10001 10001 11110 10000 10000 10000",
    "Q": "01110 10001 10001 10001 10101 10010 01101", "R": "11110 10001 10001 11110 10100 10010 10001",
    "S": "01111 10000 10000 01110 00001 00001 11110", "T": "11111 00100 00100 00100 00100 00100 00100",
    "U": "10001 10001 10001 10001 10001 10001 01110", "V": "10001 10001 10001 10001 10001 01010 00100",
    "W": "10001 10001 10001 10101 10101 11011 10001", "X": "10001 10001 01010 00100 01010 10001 10001",
    "Y": "10001 10001 01010 00100 00100 00100 00100", "Z": "11111 00001 00010 00100 01000 10000 11111",
    " ": "00000 00000 00000 00000 00000 00000 00000",
}
GLYPHS = {k: [row for row in v.split()] for k, v in _FONT.items() if v}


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

    def text(self, cx, cy, value, size, colour):
        """Centred 5x7 text, `size` pixels per font pixel, smoothed (bilinear upsample of the bitmap)."""
        value = str(value).upper()
        width = (len(value) * 6 - 1) * size
        x0, y0 = round(cx - width / 2), round(cy - 7 * size / 2)
        for n, ch in enumerate(value):
            rows = GLYPHS.get(ch, GLYPHS[" "])
            if ch not in GLYPHS or ch == " ":
                continue
            gx0 = x0 + n * 6 * size
            for py in range(-size, 7 * size + size):
                v = (py + 0.5) / size - 0.5
                r0 = math.floor(v)
                fy = v - r0
                for px in range(-size, 5 * size + size):
                    u = (px + 0.5) / size - 0.5
                    c0 = math.floor(u)
                    fx = u - c0
                    cover = 0.0
                    for dr, wy in ((0, 1 - fy), (1, fy)):
                        for dc, wx in ((0, 1 - fx), (1, fx)):
                            r, c = r0 + dr, c0 + dc
                            if 0 <= r < 7 and 0 <= c < 5 and rows[r][c] == "1":
                                cover += wy * wx
                    # steepen so strokes keep full ink while diagonals and corners get soft edges
                    alpha = max(0.0, min(1.0, (cover - 0.2) / 0.6))
                    if alpha > 0:
                        self.blend(gx0 + px, y0 + py, colour, alpha)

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


def glyph_size(size_at_scale_2):
    """Font pixel size tuned at scale 2, scaled to SCALE (whole pixels, at least 1)."""
    return max(1, int(size_at_scale_2 * SCALE / 2 + 0.5))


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

    for town in TOWNS:
        x, y = projection.project(town["lon"], town["lat"])
        canvas.circle(x * SCALE, y * SCALE, 2.4 * SCALE, INK_SOFT)
        canvas.text(x * SCALE, (y + 12) * SCALE, town["name"], glyph_size(2), INK_SOFT)

    for pin in pins:
        cx, cy = pin["x"] * SCALE, pin["y"] * SCALE
        category = pin.get("category")
        colour = CATEGORY_RGB.get(category, CATEGORY_RGB["event"])
        if category == "grazing" and cow_icon_path and cow_icon_path.exists():
            cy -= 12 * SCALE
            canvas.circle(cx, cy, 11 * SCALE, colour)
            canvas.circle(cx, cy, 9.5 * SCALE, WHITE)
            canvas.icon(cx, cy, 14 * SCALE, cow_icon_path)
            continue
        canvas.circle(cx, cy, 9.5 * SCALE, WHITE)
        canvas.circle(cx, cy, 8 * SCALE, colour)
        number = str(pin.get("number", ""))
        ink = DARK_TEXT if style_for(category)["css_class"] == "warning" else WHITE
        canvas.text(cx, cy, number, glyph_size(3 if len(number) == 1 else 2), ink)
    return canvas.to_png()
