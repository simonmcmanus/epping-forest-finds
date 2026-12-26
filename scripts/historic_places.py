"""
Which places count as historic, and whether one stands inside a town.

Other places are only carried if they are a short walk from the forest land. A historic place inside a town border
(data/towns.json) is carried however far from the forest it is. scripts/historic-places.js is the same rule for the
Node importer; keep them in step.
"""
import json

HISTORIC_CATEGORIES = {
    "historic", "memorial", "monument", "archaeological_site", "ruins", "castle",
    "boundary_stone", "roman_road", "plaque", "milestone", "tomb",
}
# Tourism categories that keep their own name and file but count as historic when their historic tag does.
SIGHT_CATEGORIES = {"attraction", "museum", "viewpoint"}


def landmark_category(category, tags):
    """(category, categoryLabel or None) for the tags the plain tag order gets wrong, or None to leave the place out."""
    historic = tags.get("historic")
    if tags.get("amenity") == "fountain" or category == "fountain":
        if tags.get("fountain") == "splash_pad":
            return None  # a play area, not a landmark
        if historic in HISTORIC_CATEGORIES:
            return historic, None
        if tags.get("drinking_water") == "yes" and not historic:
            return "drinking_water", None
        return "historic", "Fountain"
    # A war memorial or monument is often also tagged as artwork.
    if category == "artwork" and historic in HISTORIC_CATEGORIES:
        return historic, None
    return category, None


def is_historic(properties):
    """True for a historic category, a sight that is also historic, or a structure on a heritage list."""
    category, historic = properties.get("category"), properties.get("historic")
    return (category in HISTORIC_CATEGORIES
            or (category in SIGHT_CATEGORIES and historic in HISTORIC_CATEGORIES)
            or bool(properties.get("heritage") and category == historic))


def load_towns(data_dir):
    return json.loads((data_dir / "towns.json").read_text(encoding="utf-8"))["towns"]


def _in_ring(ring, lon, lat):
    inside = False
    for (xi, yi), (xj, yj) in zip(ring, ring[-1:] + ring[:-1]):
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
    return inside


def in_a_town(towns, lon, lat):
    return any(_in_ring(town["border"], lon, lat) for town in towns)
