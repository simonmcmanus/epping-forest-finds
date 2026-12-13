# Community rank and badge art

This local pack contains transparent community points artwork. The `rendered/` PNGs are the production-quality direction: complete dimensional medals using the same treasure-coin render language as the existing coin pack. The `briefed/` SVGs remain as lightweight vector explorations, but should not be layered over the rendered medals.

## Files

- `briefed/ranks/`: `seedling.svg`, `sapling.svg`, `woodward.svg`, and `warden.svg`
- `briefed/badges/`: ten earned badge SVGs plus matching `-locked.svg` variants
- `rendered/ranks/`: four complete rendered rank medals as transparent PNGs
- `rendered/coins/coin-simple.png`: a quieter reward coin with one bold oak leaf and acorn
- `rendered/badges/`: ten complete rendered earned badge medals as transparent PNGs
- `rendered/badges-noncoin/`: the meaning-led badge system with shield, rosette, hex-enamel, and ribbon-crest silhouettes
- `briefed/manifest.json`: stable IDs, labels, file paths, and palette tokens
- `briefed-sheet.html`: local light/dark and small-size review sheet
- `badge-system-sheet.html`: full non-coin badge set with sheen toggle and small-size preview
- `rendered/badges-noncoin/manifest.json`: shape assignment and display-size guidance
- `generate-briefed-icons.js`: deterministic generator for the SVGs

## Integration

Use a rendered PNG directly when the UI needs the polished medal treatment:

```html
<img src="/path/to/rendered/ranks/seedling.png" alt="">
```

Recommended display sizes are 20px for hero chips, 40px for badge chips, 56px for rank medals, and about 95px on celebration cards. Do not add a second ring or face behind the rendered PNG. For locked badges, use the same rendered badge with a desaturation/opacity treatment; this keeps the relief and silhouette intact. No names or other UI text are embedded in the artwork.

## Sheen recommendation

Keep the PNG static and add the animation in CSS. The rendered highlight is already baked into the asset, while a second alpha-clipped gradient can provide a subtle moving sheen without storing animation frames, duplicating downloads, or losing control at different display sizes. Respect `prefers-reduced-motion`; the demo in `badge-system-sheet.html` includes the pattern and a toggle.

To regenerate the pack after an art adjustment:

```sh
node work/community-icon-assets/generate-briefed-icons.js
```
