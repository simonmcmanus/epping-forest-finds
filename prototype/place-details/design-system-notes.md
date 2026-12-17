# Place details prototype — interaction language

This prototype keeps the information model from the existing place and tree panels while testing a more expressive layout.

- Static facts use `info-box` or `fact-row`. They have no arrow, hover state, pressed state, or link styling.
- Navigable content uses `clickable-tile`. It follows the app tile tokens: `--tile-radius`, `--tile-padding`, `--tile-border`, `--tile-shadow`, hover/pressed states, and the circular arrow affordance. The dark prototype values mirror the `:root[data-theme="dark"]` roles in `css/base.css`.
- Resting clickable tiles have the shared green-accent arrow disc and a slightly raised tile surface; static facts stay neutral and flat. This gives the interaction distinction before hover, without changing the production tile behavior.
- The Story-led `Useful details` comparison now has three treatments at a shared 50px visual anchor: Simple (polished SVG symbols using one shared slate base and pale highlight), Colour marks (custom duotone symbols), and Illustrated (existing app artwork where it fits). The Simple treatment uses one recessed icon well per fact, without gradients or nested boxes, so the icons feel set into the tile. This keeps the decision about the whole language rather than tiny image chips or pixelated raster artwork.
- Existing navigable sections remain represented: `Located in`, `Help check`, `Places close by`, `Nearest`, `Related`, and `Explore other finds` with `See all`.
- The same tile treatment is used for business, tree, trail, transport, and historic examples; only the available record fields and section content change.

The production implementation should reuse the shared tile tokens and selectors from `css/base.css` and `css/map-ui.css` rather than introducing a second interaction language.
