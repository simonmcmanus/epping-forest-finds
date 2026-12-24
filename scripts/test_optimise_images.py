#!/usr/bin/env python3
"""
Tests for scripts/optimise_images.py: replacing a served image with new art must
never leave a stale original behind or lose the new full-size art.

Run with:  python3 scripts/test_optimise_images.py
"""
import json
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts import optimise_images  # noqa: E402

SERVED = "art/icon.png"


def palette_png(side, colour):
    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    header = struct.pack(">IIBBBBB", side, side, 8, 3, 0, 0, 0)
    rows = (b"\x00" * (side + 1)) * side
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"PLTE", bytes(colour))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def rgba_png(side, colour):
    """Full-colour art, stored uncompressed so that the palette copy is always smaller."""
    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    header = struct.pack(">IIBBBBB", side, side, 8, 6, 0, 0, 0)
    rows = (b"\x00" + bytes(colour + (255,)) * side) * side
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(rows, 0)) + chunk(b"IEND", b""))


def fake_shrink(data, limit):
    """Stands in for the real resize and quantise, so these tests need no imaging libraries."""
    side = min(struct.unpack(">I", data[16:20])[0], limit)
    if data[25] == 3:
        colour_at = data.index(b"PLTE") + 4
        return palette_png(side, data[colour_at:colour_at + 3])
    return palette_png(side, (1, 2, 3))


class ReplacedArtTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.served = self.root / SERVED
        self.original = self.root / "image-originals" / SERVED
        self.served.parent.mkdir(parents=True)
        (self.root / "scripts").mkdir()
        budgets = {"roots": ["art"], "exclude": [], "rules": [{"match": ".", "max": 64}], "responsive": []}
        for patch in (mock.patch.object(optimise_images, "ROOT", self.root),
                      mock.patch.object(optimise_images, "BUDGETS", budgets),
                      mock.patch.object(optimise_images, "shrink", fake_shrink),
                      mock.patch.object(optimise_images.subprocess, "run"),
                      mock.patch("builtins.print")):
            patch.start()
            self.addCleanup(patch.stop)

    def optimise(self, art=None):
        if art is not None:
            self.served.write_bytes(art)
        optimise_images.main()

    def test_new_palette_art_replaces_the_stale_original(self):
        self.optimise(palette_png(32, (200, 0, 0)))
        new_art = palette_png(32, (0, 200, 0))
        self.optimise(new_art)
        self.assertEqual(self.original.read_bytes(), new_art)
        self.assertEqual(self.served.read_bytes(), new_art)

    def test_a_second_run_changes_nothing(self):
        art = palette_png(32, (200, 0, 0))
        self.optimise(art)
        self.optimise()
        self.assertEqual(self.served.read_bytes(), art)
        self.assertEqual(self.original.read_bytes(), art)

    def test_new_full_size_palette_art_is_kept_before_it_is_resized(self):
        self.optimise(palette_png(32, (200, 0, 0)))
        new_art = palette_png(128, (0, 200, 0))
        self.optimise(new_art)
        self.assertEqual(self.original.read_bytes(), new_art)
        self.assertEqual(struct.unpack(">II", self.served.read_bytes()[16:24]), (64, 64))
        resized = self.served.read_bytes()
        self.optimise()
        self.assertEqual(self.served.read_bytes(), resized)
        self.assertEqual(self.original.read_bytes(), new_art)

    def test_a_run_that_fails_part_way_keeps_the_full_size_originals(self):
        art = palette_png(128, (200, 0, 0))
        later = self.root / "art" / "later.png"
        later.write_bytes(palette_png(128, (0, 0, 200)))

        def fail_on_later(data, limit):
            if data == later.read_bytes():
                raise KeyboardInterrupt
            return fake_shrink(data, limit)

        with mock.patch.object(optimise_images, "shrink", fail_on_later), self.assertRaises(KeyboardInterrupt):
            self.optimise(art)
        self.optimise()
        self.assertEqual(self.original.read_bytes(), art)

    def test_a_stale_manifest_never_lets_a_shrunk_copy_replace_its_original(self):
        art = palette_png(128, (200, 0, 0))
        for limit in (64, 32):  # 32: the rule was lowered, so the shrunk copy is also oversize
            with self.subTest(limit=limit):
                optimise_images.BUDGETS["rules"][0]["max"] = 64
                (self.root / "scripts" / "image-manifest.json").unlink(missing_ok=True)
                self.original.unlink(missing_ok=True)
                self.optimise(art)
                shrunk = self.served.read_bytes()
                (self.root / "scripts" / "image-manifest.json").write_text(json.dumps({SERVED: "stale"}))
                optimise_images.BUDGETS["rules"][0]["max"] = limit
                with self.assertRaisesRegex(SystemExit, "image-originals/art/icon.png"):
                    self.optimise()
                self.assertEqual(self.original.read_bytes(), art)
                self.assertEqual(self.served.read_bytes(), shrunk)

    def test_a_stale_manifest_never_lets_a_quantised_copy_replace_its_full_colour_original(self):
        art = rgba_png(32, (200, 0, 0))
        manifest = self.root / "scripts" / "image-manifest.json"
        self.optimise(art)
        quantised = self.served.read_bytes()
        self.assertEqual(struct.unpack(">II", quantised[16:24]), (32, 32))
        for entry in ({SERVED: "stale"}, {}):
            with self.subTest(entry=entry):
                manifest.write_text(json.dumps(entry))
                with self.assertRaisesRegex(SystemExit, "image-originals/art/icon.png"):
                    self.optimise()
                self.assertEqual(self.original.read_bytes(), art)
                self.assertEqual(self.served.read_bytes(), quantised)

    def test_new_full_colour_art_of_the_same_size_refreshes_the_original(self):
        self.optimise(rgba_png(32, (200, 0, 0)))
        new_art = rgba_png(32, (0, 200, 0))
        self.optimise(new_art)
        self.assertEqual(self.original.read_bytes(), new_art)
        self.assertEqual(self.served.read_bytes()[25], 3)


if __name__ == "__main__":
    unittest.main()
