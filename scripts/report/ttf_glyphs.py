"""
Minimal TrueType (glyf outline) reader and anti-aliased glyph rasteriser, standard
library only, so the weekly job needs no imaging dependency to draw the email map's
text. Reads head, maxp, loca, glyf, cmap (format 4), hhea and hmtx; flattens
quadratic contours to polylines; fills them with the nonzero rule at sub-row precision.
Pair kerning is read from the 'kern' table (format 0 subtables); a font without one is set
unkerned. Hinting is ignored.
"""
import math
import struct
from pathlib import Path

SUBROWS = 8
_FONTS = {}
_MASKS = {}


class TrueTypeFont:
    def __init__(self, data):
        self.data = data
        count = struct.unpack_from(">H", data, 4)[0]
        self.tables = {}
        for i in range(count):
            tag, _, offset, length = struct.unpack_from(">4sIII", data, 12 + 16 * i)
            self.tables[tag.decode("latin-1")] = (offset, length)
        if "glyf" not in self.tables:
            raise ValueError("font has no glyf table (TrueType outlines required)")
        head = self.tables["head"][0]
        self.units_per_em = struct.unpack_from(">H", data, head + 18)[0]
        loca_format = struct.unpack_from(">h", data, head + 50)[0]
        self.num_glyphs = struct.unpack_from(">H", data, self.tables["maxp"][0] + 4)[0]
        loca = self.tables["loca"][0]
        if loca_format == 0:
            self.loca = [2 * v for v in struct.unpack_from(f">{self.num_glyphs + 1}H", data, loca)]
        else:
            self.loca = list(struct.unpack_from(f">{self.num_glyphs + 1}I", data, loca))
        hhea = self.tables["hhea"][0]
        self.ascent, self.descent = struct.unpack_from(">hh", data, hhea + 4)
        self.num_hmetrics = struct.unpack_from(">H", data, hhea + 34)[0]
        self.cmap = self._read_cmap()
        os2 = self.tables.get("OS/2")
        self.cap_height = 0.0
        if os2 and os2[1] >= 90:
            self.cap_height = struct.unpack_from(">h", data, os2[0] + 88)[0]
        if self.cap_height <= 0:
            self.cap_height = round(self.units_per_em * 0.7)
        self._outlines = {}
        self._kern = None

    @classmethod
    def load(cls, path):
        """Parsed font for `path`, read once per file path and reused."""
        key = str(Path(path).resolve())
        if key not in _FONTS:
            _FONTS[key] = cls(Path(path).read_bytes())
        return _FONTS[key]

    def _read_cmap(self):
        data = self.data
        base = self.tables["cmap"][0]
        count = struct.unpack_from(">H", data, base + 2)[0]
        chosen = None
        for i in range(count):
            platform, encoding, offset = struct.unpack_from(">HHI", data, base + 4 + 8 * i)
            if (platform, encoding) in ((3, 1), (0, 3), (0, 4), (3, 10)) and \
                    struct.unpack_from(">H", data, base + offset)[0] == 4:
                chosen = base + offset
                break
        if chosen is None:
            raise ValueError("no format 4 Unicode cmap")
        seg_x2 = struct.unpack_from(">H", data, chosen + 6)[0]
        segs = seg_x2 // 2
        ends = struct.unpack_from(f">{segs}H", data, chosen + 14)
        starts = struct.unpack_from(f">{segs}H", data, chosen + 16 + seg_x2)
        deltas = struct.unpack_from(f">{segs}h", data, chosen + 16 + 2 * seg_x2)
        range_pos = chosen + 16 + 3 * seg_x2
        offsets = struct.unpack_from(f">{segs}H", data, range_pos)
        mapping = {}
        for i in range(segs):
            for code in range(starts[i], ends[i] + 1):
                if code == 0xFFFF:
                    continue
                if offsets[i] == 0:
                    glyph = (code + deltas[i]) & 0xFFFF
                else:
                    pos = range_pos + 2 * i + offsets[i] + 2 * (code - starts[i])
                    glyph = struct.unpack_from(">H", data, pos)[0]
                    if glyph:
                        glyph = (glyph + deltas[i]) & 0xFFFF
                if glyph:
                    mapping[code] = glyph
        return mapping

    def glyph_index(self, char):
        return self.cmap.get(ord(char), 0)

    def advance(self, char):
        """Advance width in font units (0 for an unmapped character's missing glyph is still its width)."""
        glyph = self.glyph_index(char)
        metric = min(glyph, self.num_hmetrics - 1)
        return struct.unpack_from(">H", self.data, self.tables["hmtx"][0] + 4 * metric)[0]

    def kerning(self, left, right):
        """Horizontal pair adjustment in font units (negative tightens; 0 when the font has no kern table)."""
        if self._kern is None:
            self._kern = self._read_kern()
        return self._kern.get((self.glyph_index(left), self.glyph_index(right)), 0)

    def _read_kern(self):
        pairs = {}
        table = self.tables.get("kern")
        if not table:
            return pairs
        data, pos = self.data, table[0]
        try:
            version, count = struct.unpack_from(">HH", data, pos)
            if version != 0:
                return pairs
            pos += 4
            for _ in range(count):
                _, length, coverage = struct.unpack_from(">HHH", data, pos)
                if coverage >> 8 == 0 and coverage & 1 and not coverage & 4:
                    n_pairs = struct.unpack_from(">H", data, pos + 6)[0]
                    for i in range(n_pairs):
                        a, b, value = struct.unpack_from(">HHh", data, pos + 14 + 6 * i)
                        if coverage & 8:
                            pairs[(a, b)] = value
                        else:
                            pairs[(a, b)] = pairs.get((a, b), 0) + value
                pos += length
        except struct.error:
            return pairs
        return pairs

    # glyph outlines -------------------------------------------------------
    def _raw_contours(self, glyph, depth=0):
        """Contours as lists of (x, y, on_curve) in font units."""
        start, end = self.loca[glyph], self.loca[glyph + 1]
        if end <= start or depth > 4:
            return []
        data = self.data
        pos = self.tables["glyf"][0] + start
        n_contours = struct.unpack_from(">h", data, pos)[0]
        pos += 10
        if n_contours >= 0:
            return self._simple(pos, n_contours)
        contours = []
        while True:
            flags, component = struct.unpack_from(">HH", data, pos)
            pos += 4
            if flags & 1:
                a, b = struct.unpack_from(">hh", data, pos)
                pos += 4
            else:
                a, b = struct.unpack_from(">bb", data, pos)
                pos += 2
            dx, dy = (a, b) if flags & 2 else (0, 0)
            sx = sy = 1.0
            shear = (0.0, 0.0)
            if flags & 8:
                sx = sy = struct.unpack_from(">h", data, pos)[0] / 16384
                pos += 2
            elif flags & 0x40:
                sx, sy = (v / 16384 for v in struct.unpack_from(">hh", data, pos))
                pos += 4
            elif flags & 0x80:
                m = [v / 16384 for v in struct.unpack_from(">hhhh", data, pos)]
                sx, shear, sy = m[0], (m[1], m[2]), m[3]
                pos += 8
            for contour in self._raw_contours(component, depth + 1):
                contours.append([(x * sx + y * shear[1] + dx, y * sy + x * shear[0] + dy, on)
                                 for x, y, on in contour])
            if not flags & 0x20:
                return contours

    def _simple(self, pos, n_contours):
        data = self.data
        ends = struct.unpack_from(f">{n_contours}H", data, pos)
        pos += 2 * n_contours
        pos += 2 + struct.unpack_from(">H", data, pos)[0]
        total = ends[-1] + 1 if ends else 0
        flags = []
        while len(flags) < total:
            f = data[pos]
            pos += 1
            flags.append(f)
            if f & 8:
                flags.extend([f] * data[pos])
                pos += 1
        coords = []
        for short_bit, same_bit in ((2, 16), (4, 32)):
            value, out = 0, []
            for f in flags:
                if f & short_bit:
                    delta = data[pos]
                    pos += 1
                    value += delta if f & same_bit else -delta
                elif not f & same_bit:
                    value += struct.unpack_from(">h", data, pos)[0]
                    pos += 2
                out.append(value)
            coords.append(out)
        contours, first = [], 0
        for end in ends:
            contours.append([(coords[0][i], coords[1][i], bool(flags[i] & 1)) for i in range(first, end + 1)])
            first = end + 1
        return contours

    def outline(self, char, steps=6):
        """Flattened closed polylines in font units (y up) for a character."""
        key = (char, steps)
        if key not in self._outlines:
            polys = []
            for contour in self._raw_contours(self.glyph_index(char)):
                poly = _flatten(contour, steps)
                if len(poly) >= 3:
                    polys.append(poly)
            self._outlines[key] = polys
        return self._outlines[key]


def _flatten(contour, steps):
    """Quadratic TrueType contour (implied on-curve midpoints) to a polyline."""
    n = len(contour)
    if n < 2:
        return []
    pts = []
    for i in range(n):
        x, y, on = contour[i]
        nx, ny, non = contour[(i + 1) % n]
        pts.append((x, y, on))
        if not on and not non:
            pts.append(((x + nx) / 2, (y + ny) / 2, True))
    start = next((i for i, p in enumerate(pts) if p[2]), None)
    if start is None:
        return []
    pts = pts[start:] + pts[:start]
    poly = []
    m = len(pts)
    i = 0
    while i < m:
        x0, y0, _ = pts[i]
        poly.append((x0, y0))
        nxt = pts[(i + 1) % m]
        if nxt[2]:
            i += 1
            continue
        cx, cy = nxt[0], nxt[1]
        x2, y2, _ = pts[(i + 2) % m]
        for s in range(1, steps):
            t = s / steps
            u = 1 - t
            poly.append((u * u * x0 + 2 * u * t * cx + t * t * x2, u * u * y0 + 2 * u * t * cy + t * t * y2))
        i += 2
    return poly


def coverage(polys, subrows=SUBROWS):
    """Nonzero-rule coverage of closed polylines in pixel space (y down).
    Returns {(x, y): alpha 0..1} for every partly or fully covered pixel."""
    buckets = {}
    for poly in polys:
        n = len(poly)
        for i in range(n):
            (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % n]
            if y1 == y2:
                continue
            direction = 1
            if y1 > y2:
                x1, y1, x2, y2 = x2, y2, x1, y1
                direction = -1
            slope = (x2 - x1) / (y2 - y1)
            first = math.ceil(y1 * subrows - 0.5)
            last = math.ceil(y2 * subrows - 0.5) - 1
            for s in range(first, last + 1):
                buckets.setdefault(s, []).append((x1 + slope * ((s + 0.5) / subrows - y1), direction))
    cover = {}
    for s, crossings in buckets.items():
        row = s // subrows
        crossings.sort()
        winding = 0
        for k, (x, direction) in enumerate(crossings[:-1]):
            winding += direction
            if winding == 0:
                continue
            a, b = x, crossings[k + 1][0]
            if b <= a:
                continue
            ia, ib = math.floor(a), math.floor(b)
            if ia == ib:
                cover[(ia, row)] = cover.get((ia, row), 0.0) + (b - a) / subrows
                continue
            cover[(ia, row)] = cover.get((ia, row), 0.0) + (ia + 1 - a) / subrows
            for xx in range(ia + 1, ib):
                cover[(xx, row)] = cover.get((xx, row), 0.0) + 1 / subrows
            cover[(ib, row)] = cover.get((ib, row), 0.0) + (b - ib) / subrows
    return {k: min(1.0, v) for k, v in cover.items() if v > 0}


def glyph_mask(font, char, scale, steps, fx, fy):
    """Coverage of `char` at `scale` pixels per font unit with its origin at the sub-pixel
    offset (fx, fy) inside pixel (0, 0) (baseline at y = fy, y down). Cached per font, character,
    size and offset, so repeated labels reuse the rasterised glyph; shift it by whole pixels to place it."""
    key = (id(font), char, scale, steps, fx, fy)
    mask = _MASKS.get(key)
    if mask is None:
        polys = [[(fx + x * scale, fy - y * scale) for x, y in poly] for poly in font.outline(char, steps)]
        mask = _MASKS[key] = tuple(coverage(polys).items())
    return mask


def cache_sizes():
    """(fonts parsed, glyph masks held) -- for tests and diagnostics."""
    return len(_FONTS), len(_MASKS)
