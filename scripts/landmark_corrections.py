"""Preserve plaque tags and reapply reviewed corrections after an OSM refresh."""
import json
import math

MAX_OVERRIDE_METRES = 2000


def load_corrections(data_dir):
    path = data_dir / 'landmark-corrections.json'
    return json.loads(path.read_text())['corrections'] if path.exists() else {}


def load_merged_duplicates(data_dir):
    """OSM ids that duplicate a place already on the map; a refresh from Overpass drops them so a merge is not undone."""
    path = data_dir / 'landmark-corrections.json'
    return json.loads(path.read_text()).get('mergedDuplicates') or {} if path.exists() else {}


def load_left_out(data_dir):
    """OSM ids a refresh must not add: merged duplicates, and objects reviewed and left out (not identifiable, private)."""
    path = data_dir / 'landmark-corrections.json'
    excluded = json.loads(path.read_text()).get('excluded') or {} if path.exists() else {}
    return {*load_merged_duplicates(data_dir), *excluded}


def load_included(data_dir):
    """OSM ids reviewed and kept however far they are from the forest land or a town."""
    path = data_dir / 'landmark-corrections.json'
    return set(json.loads(path.read_text()).get('included') or {}) if path.exists() else set()


def load_eras(data_dir):
    """The researched `era` of each place already on the map, by id. OSM has none, so a refresh carries it over."""
    eras = {}
    for path in sorted(data_dir.glob('local-landmarks-*.geojson')):
        for feature in json.loads(path.read_text(encoding='utf-8')).get('features', []):
            properties = feature.get('properties', {})
            if properties.get('era'):
                eras[properties.get('id')] = properties['era']
    return eras


def corrected_coordinates(feature_id, coordinates, corrections):
    """A finite in-range [lon, lat] within 2 km of the OSM point replaces it; anything else keeps OSM's."""
    override = corrections.get(feature_id, {}).get('coordinates')
    if not (isinstance(override, list) and len(override) == 2
            and all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in override)):
        return coordinates
    lon, lat = override
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        return coordinates
    dx = (lon - coordinates[0]) * 111320 * math.cos(math.radians(coordinates[1]))
    dy = (lat - coordinates[1]) * 110574
    return [lon, lat] if math.hypot(dx, dy) <= MAX_OVERRIDE_METRES else coordinates


def corrected_properties(properties, tags, corrections):
    result = {**properties, **{key: tags[key] for key in ('memorial', 'memorial:type', 'colour') if key in tags}}
    result.update(corrections.get(properties['id'], {}).get('properties', {}))
    kinds = {str(result.get(key) or '').strip().lower().replace(' ', '_') for key in ('memorial', 'memorial:type', 'historic', 'category')}
    blue = 'blue_plaque' in kinds or ('plaque' in kinds and str(result.get('colour', '')).strip().lower() == 'blue')
    if blue or 'plaque' in kinds:
        result.update(category='plaque', categoryLabel='Blue plaque' if blue else 'Plaque')
    return result
