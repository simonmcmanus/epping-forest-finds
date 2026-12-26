# London landmark composition guide

These PNGs are independent transparent layers. Compose them from back to front so the cluster feels like one small painted destination while each piece can animate separately.

## Layers

1. `london-bush-woodland.png` — sparse rear foliage, mainly behind the tall buildings.
2. `london-shard.png` — rear right, tallest silhouette.
3. `london-st-pauls.png` — central rear anchor, slightly in front of the Shard.
4. `london-gherkin.png` — right of St Paul’s, a little lower than the Shard.
5. `london-big-ben.png` — left of St Paul’s, slightly angled outward.
6. `london-bush-round.png` — side foliage to soften the outer edges and fill gaps.
7. `london-tower-bridge.png` — foreground, spanning across the lower third of the cluster.
8. `london-bush-cluster.png` — low foreground foliage, hiding the lower joins and giving the group a shared base.

## Placement

- Use one transparent square container with all layers absolutely positioned inside it.
- Align each landmark by its visual bottom rather than its canvas bottom; the assets are independent and may have different proportions.
- Keep the landmark group compact: St Paul’s is the centre, Big Ben and the Gherkin balance either side, and the Shard supplies the rear height.
- Let Tower Bridge overlap the lower part of the buildings. Keep its towers visible and avoid covering the main bridge span with the foreground bush.
- Scale the bushes to about 60–85% of the landmark height. Use the low bush cluster at the bottom rather than adding a separate ground plane.

## Animation

- Give every layer `transform-origin: 50% 100%` so it can bob or rotate from its base.
- Animate the distant layers first with small, slow movement; use slightly larger motion on the foreground bushes and Tower Bridge.
- Keep rotations subtle, around ±2–4 degrees. Use a small stagger between layers so the cluster feels assembled rather than spinning as one object.
- If the whole group is moved or rotated toward London, apply that transform to the container; keep the individual layer transforms nested inside it.
- Do not add a background, track or train to this asset set. Those should remain separate overlay elements if needed later.
