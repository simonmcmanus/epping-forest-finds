#!/usr/bin/env python3
"""
Tests for scripts/optimise_images.py: replacing a served image with new art must
never leave a stale original behind or lose the new full-size art.

Run with:  python3 scripts/test_optimise_images.py
"""
import importlib.util
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts import optimise_images  # noqa: E402

HAS_IMAGING = all(importlib.util.find_spec(name) for name in ("PIL", "imagequant"))
SERVED = "art/icon.png"


def palette_png(side, colour):
    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    header = struct.pack(">IIBBBBB", side, side, 8, 3, 0, 0, 0)
    rows = (b"\x00" * (side + 1)) * side
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"PLTE", bytes(colour))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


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

    @unittest.skipUnless(HAS_IMAGING, "needs Pillow and imagequant")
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


if __name__ == "__main__":
    unittest.main()
