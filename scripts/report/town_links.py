#!/usr/bin/env python3
"""
Links town names in a Ledger edition's readable text to their town pages (/places/<slug>/).

The page is split into tags and text and only text is ever rewritten, so every other byte stays as it
was; running it again changes nothing. Used by render_report.py, and to backfill published editions:

    python3 scripts/report/town_links.py reports/*.html
"""
import json
import re
import sys
from pathlib import Path

TOWNS_FILE = Path(__file__).resolve().parent.parent.parent / "data" / "towns.json"

# Other names readers use for a town in data/towns.json.
ALIASES = {
    "Woodford Green": "woodford",
    "South Woodford": "woodford",
    "North Chingford": "chingford",
    "High Beech": "high-beach",
    "Forest Gate": "forest-gate",
    "Manor Park": "forest-gate",
}

# Comments, raw-text elements (whole), then any tag; quoted attribute values may hold ">".
TOKEN = re.compile(
    r"""(<!--.*?-->"""
    r"""|<(?:script|style)\b(?:[^>"']|"[^"]*"|'[^']*')*>.*?</(?:script|style)\s*>"""
    r"""|<[!/]?[a-zA-Z](?:[^>"']|"[^"]*"|'[^']*')*>)""",
    re.S | re.I,
)
TAG = re.compile(r"<(/?)([a-zA-Z][\w-]*)")

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
BLOCKS = {"p", "div", "li", "footer", "section", "aside", "header", "main", "td", "ul", "ol", "body"}
# No links anywhere inside these.
SKIPPED = {"a", "h1", "h2", "h3", "h4", "h5", "h6", "head", "title", "svg", "figure", "figcaption",
           "button", "form", "label", "select", "textarea", "nav"}
# The sign-up and app adverts are not edition news.
SKIPPED_SECTIONS = {"newsletter", "app"}


def _town_names():
    towns = json.loads(TOWNS_FILE.read_text(encoding="utf-8"))["towns"]
    names = {town["name"]: town["slug"] for town in towns}
    names.update(ALIASES)
    return names


TOWN_SLUGS = _town_names()

# Longest first, so "Woodford Green" wins over "Woodford". Not part of a longer word, address or URL.
TOWN = re.compile(
    r"(?<![\w/@-])(?<!\w\.)(?:"
    + "|".join(r"\s+".join(map(re.escape, name.split())) for name in sorted(TOWN_SLUGS, key=len, reverse=True))
    + r")(?![\w/@-])(?!\.\w)"
)
# What follows shows the name belongs to something else: a forest or district, a road, or (any capitalised
# word) a venue, business or organisation. "Loughton High Street" is still Loughton.
NOT_THE_TOWN = re.compile(
    r"[ \t\r\n]+(?!High (?:Street|Road)\b)"
    r"(?:[A-Z]|(?i:forest|district|upland|new road|road|way|lane|avenue|bridge|flats)\b)"
)


def link_towns(html):
    """`html` with the first mention of each town in each block of readable text linked to its page."""
    parts = TOKEN.split(html)
    # One frame per open element: (name, class attribute, links are off here, towns linked in this block).
    stack = [("", "", False, set())]
    for i, part in enumerate(parts):
        if i % 2:
            _track(stack, part)
        elif part and not stack[-1][2]:
            parts[i] = _link_text(part, stack)
    return "".join(parts)


def _track(stack, token):
    """Keeps the stack of open elements in step with one tag."""
    match = TAG.match(token)
    if not match:
        return
    closing, name = match.group(1), match.group(2).lower()
    if name in ("script", "style"):
        return
    if closing:
        for depth in range(len(stack) - 1, 0, -1):
            if stack[depth][0] == name:
                del stack[depth:]
                return
        return
    if name == "a":
        # An existing town link counts as this block's mention of that town.
        linked = re.search(r'href="/places/([\w-]+)/"', token)
        if linked:
            stack[-1][3].add(linked.group(1))
    if name in VOID or token.endswith("/>"):
        return
    _, parent_class, off, seen = stack[-1]
    class_name = (re.search(r'\bclass="([^"]*)"', token) or [None, ""])[1]
    section_id = (re.search(r'\bid="([^"]*)"', token) or [None, ""])[1]
    off = (
        off
        or name in SKIPPED
        or (name == "section" and section_id in SKIPPED_SECTIONS)
        # The bold line beside the map is the item's title.
        or (name == "strong" and "txt" in parent_class.split())
    )
    stack.append((name, class_name, off, set() if name in BLOCKS else seen))


def _link_text(text, stack):
    seen = stack[-1][3]
    # The intro sits on the dark masthead, where the page's link colour cannot be read.
    style = ' style="color:inherit"' if any("banner" in frame[1].split() for frame in stack) else ""

    def link(match):
        slug = TOWN_SLUGS[" ".join(match.group(0).split())]
        if slug in seen or NOT_THE_TOWN.match(text, match.end()):
            return match.group(0)
        seen.add(slug)
        return f'<a href="/places/{slug}/"{style}>{match.group(0)}</a>'

    return TOWN.sub(link, text)


def main(paths):
    if not paths:
        print("Usage: town_links.py <edition.html> [...]", file=sys.stderr)
        return 1
    for path in map(Path, paths):
        before = path.read_bytes().decode("utf-8")
        after = link_towns(before)
        if after != before:
            path.write_bytes(after.encode("utf-8"))
            print(f"Linked towns in {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
