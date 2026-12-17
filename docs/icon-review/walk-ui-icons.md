# Walk UI icon family

These icons cover the compact walk-summary and walk-entry controls shown in the
prototype screenshots. They intentionally use crisp transparent SVG masters so
the small glyphs keep the screenshot’s exact stroke weight and colour without
soft raster halos.

## Inventory

| Use | Asset | Treatment |
| --- | --- | --- |
| Walking time pill | `data/icons/walk/walking-v1.svg` | Pale cream/yellow walking pictogram |
| Check action | `data/icons/walk/check-v1.svg` | Pale slate-blue shield/check line art |
| Open in Maps | `data/icons/walk/open-in-maps-v1.svg` | Pale slate-blue map-pin line art |
| Share | `data/icons/walk/share-v1.svg` | Pale slate-blue upload/share line art |
| Stops | `data/icons/walk/stops-v1.svg` | Gold pin with cream centre |
| Distance | `data/icons/walk/distance-v1.svg` | Cream route with mint endpoints |
| Duration | `data/icons/walk/duration-v1.svg` | Mint clock/compass face with cream face |
| Difficulty | `data/icons/walk/difficulty-v1.svg` | Mint mountains with cream snowcaps |
| Start the walk | `data/icons/walk/start-v1.svg` | Deep-navy play triangle |
| Compass pointer | `data/icons/walk/compass-pointer-v1.svg` | Pale-blue two-tone directional needle |

## Style contract

- Keep every icon on a transparent 32px viewBox with no baked tile, pill,
  button, text, shadow or glow.
- Use the screenshot palette consistently: pale slate blue for neutral actions,
  mint and cream for walk stats, gold only for the stops pin, and deep navy for
  the Start action.
- Keep line caps and joins rounded for action glyphs; use broad, simple filled
  shapes for the stat glyphs so they remain legible at 18–20px.
- These are walk UI controls and stats, not category illustrations or
  Story-led detail-field icons.
