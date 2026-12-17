# Place-check reason icons

This is a separate icon family for the “Help check this place” control shown in
the attached prototype. These glyphs describe a user action or report reason;
they are not static detail-field metadata and should not be mixed into the
Story-led detail icon lookup.

## Inventory

| Prototype meaning | Status / action key | Icon subject | Asset |
| --- | --- | --- | --- |
| Help check this place | `place-check` | Shield with check | `data/icons/review/help-check-v1.png` |
| Confirm — still here and correct | `OPEN_CONFIRMED` | Checked circle | `data/icons/review/confirm-v1.png` |
| Closed — no longer open | `CLOSED` | Crossed circle | `data/icons/review/closed-v1.png` |
| Moved — different location | `MOVED` | Location crosshair | `data/icons/review/moved-v1.png` |
| Name changed | `RENAMED` | Label tag | `data/icons/review/name-changed-v1.png` |
| Wrong details | `DETAILS_CHANGED` | Pencil | `data/icons/review/wrong-details-v1.png` |
| Wrong type | `WRONG_CATEGORY` | Opposing arrows | `data/icons/review/wrong-type-v1.png` |

## Rendering brief

- Keep these glyphs separate from the detail-field family because they sit in
  existing rounded action tiles and carry interaction meaning.
- Export transparent 256px RGBA PNGs only. The consuming UI supplies the tile,
  border, spacing and hover/selected states; no icon may bake in a dark card.
- Match the screenshot’s compact rounded line-art language: slate-blue for
  neutral choices and mint green for Confirm, with crisp even strokes and
  readable silhouettes at roughly 20px.
- Do not include labels, backgrounds, glows, shadows, scenery or extra symbols.
- Keep runtime lookup wiring out of this handoff until the place-check visual
  treatment is approved; the existing inline icon system remains unchanged.

The generation prompts are recorded in `docs/icon-review/prompts.json` under
the `place-check-*` names.
