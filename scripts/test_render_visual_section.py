"""Behaviour of the PR visual-review section: what a reviewer reads in the PR description."""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                    "1f15c4890000000d49444154789c6360f8cfc00000030101005b97c2650000000049454e44ae426082")


def run_node(script, env=None):
    result = subprocess.run(["node", "-e", script], cwd=ROOT, capture_output=True, text=True, env={**os.environ, **(env or {})})
    if result.returncode:
        raise AssertionError(result.stderr)
    return result.stdout


def write_candidates(folder, mobile_manifest):
    evidence = Path(folder) / "visual-evidence-mobile"
    evidence.mkdir(parents=True)
    for name in mobile_manifest.pop("__files__", []):
        (evidence / name).write_bytes(PNG)
    (evidence / "manifest.json").write_text(json.dumps(mobile_manifest))
    Path(folder, "visual-evidence-desktop").mkdir()
    Path(folder, "visual-evidence-desktop", "manifest.json").write_text(json.dumps({"version": 1, "project": "desktop", "status": "passed", "tests": [], "added": []}))
    return Path(folder)


def changed_test(name, ratio, error=None):
    test = {
        "name": name, "status": "failed", "flaky": False,
        "images": [
            {"name": f"{name}-expected.png", "file": f"{name}-e.png"},
            {"name": f"{name}-actual.png", "file": f"{name}-a.png"},
            {"name": f"{name}-diff.png", "file": f"{name}-d.png"},
        ],
        "diffRatio": ratio,
    }
    if error:
        test["error"] = error
    return test


class RenderSectionTests(unittest.TestCase):
    def render(self, manifest, changed_files=None):
        with tempfile.TemporaryDirectory() as folder:
            files = []
            for test in manifest.get("tests", []):
                for image in test.get("images", []):
                    files.append(image["file"])
            manifest["__files__"] = files
            candidates = write_candidates(folder, manifest)
            destination = Path(folder, "out")
            script = (
                "const { render } = require('./.github/scripts/render-visual-section.cjs');"
                "process.stdout.write(render(process.env.CANDIDATES, process.env.DEST, {"
                "repository: 'owner/repo', sha: 'a'.repeat(40), runUrl: 'https://example.test/run', "
                "changedFiles: process.env.FILES ? JSON.parse(process.env.FILES) : null }));"
            )
            return run_node(script, {"CANDIDATES": str(candidates), "DEST": str(destination), "PR_NUMBER": "9",
                             **({"FILES": json.dumps(changed_files)} if changed_files is not None else {})})

    def test_largest_changes_are_listed_first_with_their_share_of_pixels(self):
        markdown = self.render({
            "version": 1, "project": "mobile", "status": "failed", "added": [],
            "tests": [changed_test("small-drift", 0.0021), changed_test("big-change", 0.37)],
        })
        self.assertIn("37.00%", markdown)
        self.assertIn("0.21%", markdown)
        self.assertLess(markdown.index("big-change"), markdown.index("small-drift"))

    def test_each_changed_screen_is_one_row_with_before_beside_after_and_the_diff_collapsed_under_after(self):
        markdown = self.render({
            "version": 1, "project": "mobile", "status": "failed", "added": [],
            "tests": [changed_test("map", 0.1)],
        })
        rows = [line for line in markdown.splitlines() if "</tr><tr><td" in line]
        self.assertEqual(len(rows), 1, rows)
        cells = re.findall(r"<td valign=\"top\" width=\"50%\">(.*?)</td>", rows[0])
        self.assertEqual(len(cells), 2, rows[0])
        before, after = cells
        self.assertEqual(re.findall(r'alt="(\w+)"', before), ["Before"])
        self.assertEqual(re.findall(r'alt="(\w+)"', after), ["After", "Diff"])
        self.assertIn("10.00%", after)
        # The diff is only inside the collapsed details, after the After image.
        details = re.search(r"<details><summary>Pixel diffs</summary>(.*?)</details>", after)
        self.assertIsNotNone(details, after)
        self.assertEqual(re.findall(r'alt="(\w+)"', details.group(1)), ["Diff"])
        self.assertLess(after.index('alt="After"'), after.index("<details>"))

    def test_a_capture_failure_states_why_it_could_not_be_compared(self):
        markdown = self.render({
            "version": 1, "project": "mobile", "status": "failed", "added": [],
            "tests": [{"name": "community-snapshot", "status": "failed", "flaky": False, "images": [], "error": "Timeout 15000ms exceeded waiting for .tree-card"}],
        })
        self.assertIn("Timeout 15000ms exceeded waiting for .tree-card", markdown)
        self.assertNotIn("see CI report", markdown)

    def test_summary_counts_real_changes_separately_from_flaky_passes(self):
        markdown = self.render({
            "version": 1, "project": "mobile", "status": "failed", "added": [],
            "tests": [changed_test("map", 0.1), {"name": "ok", "status": "passed", "flaky": True, "images": []}],
        })
        self.assertIn("1 changed", markdown)
        self.assertIn("1 flaky", markdown)

    def manifest(self, *tests):
        return {"version": 1, "project": "mobile", "status": "failed", "added": [], "tests": list(tests)}

    def test_a_pr_that_touches_no_rendering_files_shows_no_screenshot_images_only_names(self):
        markdown = self.render(self.manifest(changed_test("community-drift", 0.04)),
                               ["dev/fake-tree.js", "server.js", "spec/spec.md", "scripts/strip-dev-tools.js"])
        self.assertNotIn("<img", markdown)
        self.assertNotIn("1 changed", markdown)
        self.assertIn("1 hidden", markdown)
        self.assertIn("community-drift", markdown)
        self.assertIn("baseline drift", markdown)

    def test_a_pr_that_touches_css_still_shows_visible_changes(self):
        markdown = self.render(self.manifest(changed_test("inspector", 0.04)), ["css/inspector.css"])
        self.assertIn("1 changed", markdown)
        self.assertIn("<img", markdown)

    def test_generated_page_scripts_count_as_rendering_files(self):
        markdown = self.render(self.manifest(changed_test("find-page", 0.04)), ["scripts/generate-find-pages.js"])
        self.assertIn("1 changed", markdown)

    def test_a_difference_too_small_to_see_is_named_but_not_pictured(self):
        markdown = self.render(self.manifest(changed_test("hinting", 0.0004), changed_test("real", 0.05)), ["js/renderer.js"])
        self.assertIn("1 changed", markdown)
        self.assertIn("1 hidden", markdown)
        self.assertEqual(markdown.count("<img"), 3)  # only "real": before, after, diff
        self.assertIn("hinting (0.04% of pixels changed)", markdown)

    def test_only_the_largest_changes_are_pictured(self):
        tests = [changed_test(f"screen-{i}", 0.01 * (i + 1)) for i in range(11)]
        markdown = self.render(self.manifest(*tests), ["js/app.js"])
        self.assertIn("8 changed", markdown)
        self.assertIn("3 hidden", markdown)
        self.assertIn("screen-0 (1.00% of pixels changed)", markdown)

    def test_a_ratio_shared_by_several_comparisons_in_one_test_is_not_trusted_to_hide_any_of_them(self):
        test = changed_test("multi", 0.0001)
        test["images"] += [{"name": "multi-b-expected.png", "file": "multi-b-e.png"}, {"name": "multi-b-actual.png", "file": "multi-b-a.png"}]
        markdown = self.render(self.manifest(test), ["css/app.css"])
        self.assertIn("2 changed", markdown)

    def test_unknown_scope_hides_nothing_for_the_file_list(self):
        markdown = self.render(self.manifest(changed_test("map", 0.04)))
        self.assertIn("1 changed", markdown)


class PixelStatsTests(unittest.TestCase):
    def stats(self, message):
        script = (
            "const R = require('./.github/scripts/visual-reporter.cjs');"
            "process.stdout.write(JSON.stringify(R.pixelDifferenceStats({errors:[{message: process.env.MSG}]})));"
        )
        return json.loads(run_node(script, {"MSG": message}))

    def test_reads_the_changed_pixel_count_and_ratio_from_playwright_output(self):
        stats = self.stats("Error: expect(page).toHaveScreenshot(map.png) failed\n\n  1234 pixels (ratio 0.37 of all image pixels) are different.")
        self.assertEqual(stats, {"pixels": 1234, "ratio": 0.37})

    def test_exact_ratio_comes_from_pixels_over_the_image_size(self):
        with tempfile.TemporaryDirectory() as folder:
            png = Path(folder, "a.png")
            header = bytearray(24)
            header[16:20] = (100).to_bytes(4, "big")
            header[20:24] = (200).to_bytes(4, "big")
            png.write_bytes(bytes(header))
            script = (
                "const R = require('./.github/scripts/visual-reporter.cjs');"
                "process.stdout.write(JSON.stringify([R.exactRatio(40, process.env.P), R.exactRatio(40, process.env.P + '.missing') ?? null]));"
            )
            self.assertEqual(json.loads(run_node(script, {"P": str(png)})), [0.002, None])

    def test_absent_when_the_failure_is_not_a_comparison(self):
        self.assertIsNone(self.stats("Timeout 15000ms exceeded").get("ratio"))


if __name__ == "__main__":
    unittest.main()
