# Community rank and badge art

This local pack contains transparent community points artwork. The `rendered/` PNGs are the production-quality direction: complete dimensional medals using the same treasure-coin render language as the existing coin pack. The `briefed/` SVGs remain as lightweight vector explorations, but should not be layered over the rendered medals.

## Files

- `briefed/ranks/`: `seedling.svg`, `sapling.svg`, `woodward.svg`, and `warden.svg`
- `briefed/badges/`: ten earned badge SVGs plus matching `-locked.svg` variants
- `rendered/ranks/`: four complete rendered rank medals as transparent PNGs
- `rendered/badges/`: ten complete rendered earned badge medals as transparent PNGs
- `briefed/manifest.json`: stable IDs, labels, file paths, and palette tokens
- `briefed-sheet.html`: local light/dark and small-size review sheet
- `generate-briefed-icons.js`: deterministic generator for the SVGs

## Integration

Use a rendered PNG directly when the UI needs the polished medal treatment:

```html
<img src="/path/to/rendered/ranks/seedling.png" alt="">
```

Recommended display sizes are 20px for hero chips, 40px for badge chips, 56px for rank medals, and about 95px on celebration cards. Do not add a second ring or face behind the rendered PNG. For locked badges, use the same rendered badge with a desaturation/opacity treatment; this keeps the relief and silhouette intact. No names or other UI text are embedded in the artwork.

To regenerate the pack after an art adjustment:

```sh
node work/community-icon-assets/generate-briefed-icons.js
```
