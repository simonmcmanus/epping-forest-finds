"""
The report's shared design system (extracted once from the last hand-authored
report, reports/epping-forest-ledger-2026-09-03.html, plus a handful of
additive rules for the search-area map outline, the "grazing" finding
category, the app link, and the plain-English "about this report" note --
see scripts/report/render_report.py).

Editing the look of the report happens here, in one place, instead of an
LLM re-typing (and slowly drifting) a copy of the CSS every week.
"""

REPORT_CSS = """
  :root{
    --bg:#f4f4ec;
    --surface:#ffffff;
    --surface-2:#eaeedd;
    --ink:#181c11;
    --ink-soft:#52514e;
    --muted:#898781;
    --line:#ded9c6;
    --line-strong:#c9c3ac;
    --forest:#2e6b44;
    --forest-deep:#1d4a2f;
    --bark:#9c6b34;
    --forest-opacity:0.4;
    --status-good:#2e6b44;
    --status-good-ink:#0a4a0a;
    --status-warning:#fab219;
    --status-warning-ink:#6b4a00;
    --status-critical:#d03b3b;
    --status-event:#4a3aa7;
    --shadow: 0 1px 2px rgba(24,28,17,0.06), 0 8px 24px -12px rgba(24,28,17,0.18);
  }
  *{box-sizing:border-box;}
  body{
    margin:0;
    background:var(--bg);
    color:var(--ink);
    font-family:"Public Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    line-height:1.5;
  }
  .wrap{max-width:1040px;margin:0 auto;padding:0 24px 64px;}
  a{color:var(--forest-deep);}
  .mono{font-family:ui-monospace, monospace; font-variant-numeric: tabular-nums;}

  .site-head{max-width:1040px;margin:auto;padding:22px 24px;display:flex;align-items:center;justify-content:space-between;gap:16px;}
  .site-head a{font-weight:700;text-decoration:none;}
  .brand{display:flex;align-items:center;gap:12px;color:var(--ink);}
  .brand img{flex-shrink:0;}
  .skip-link{position:absolute;top:-100px;left:16px;padding:12px;background:var(--surface);z-index:10;}
  .skip-link:focus{top:10px;}
  a:focus-visible{outline:3px solid var(--forest);outline-offset:4px;}
  header.masthead{max-width:992px;margin:8px auto 48px;padding:0;display:grid;grid-template-columns:minmax(0,1fr) 180px;gap:0;align-items:center;background:var(--forest-deep);color:var(--bg);border-radius:18px;overflow:hidden;}
  header.masthead .inner{padding:28px 28px 16px;min-width:0;display:flex;flex-direction:column;justify-content:center;}
  header.masthead h1.title{margin-bottom:0;}
  header.masthead > .banner{grid-column:1 / -1;max-width:none;margin:0;padding:0 28px 28px;}
  .eyebrow{color:#c9dfc9;font-size:.82rem;font-weight:600;letter-spacing:.06em;margin:0 0 16px;}
  h1.title{font-family:"Roboto Slab","Roboto Slab Fallback",Georgia,serif;font-weight:600;font-size:clamp(2.6rem,5vw,4rem);letter-spacing:-.04em;line-height:1.05;margin:0 0 20px;text-wrap:balance;}
  .meta-row{display:flex;flex-direction:column;gap:10px;font-size:.9rem;color:#d8e5d3;}
  .meta-row .coverage{font-size:.78rem;line-height:1.6;}
  .ledger-name{display:block;margin:0 0 12px;font-family:"Public Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:.85rem;font-weight:600;line-height:1.5;letter-spacing:.08em;text-transform:uppercase;color:#d8e5d3;}
  .visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;}
  .hero-photo{align-self:start;margin:28px 28px 16px 0;overflow:hidden;border-radius:8px;background:var(--forest-deep);display:flex;flex-direction:column;}
  .hero-photo picture{display:contents;}
  .hero-photo img{display:block;width:100%;height:114px;object-fit:cover;}
  .hero-photo figcaption{padding:12px 16px;font-size:.75rem;color:#d8e5d3;}
  .newsletter{display:flex;align-items:flex-start;gap:24px;background:var(--surface-2);padding:28px;border-radius:16px;}
  .newsletter p{max-width:42em;color:var(--ink-soft);}
  .newsletter img{flex:0 0 80px;}
  @media(max-width:1040px){header.masthead{margin-left:24px;margin-right:24px;}}
  @media(max-width:650px){
    header.masthead{grid-template-columns:minmax(0,1fr) 112px;gap:0;margin-bottom:32px;}
    header.masthead .inner{padding:28px 24px 16px;}
    header.masthead h1.title{font-size:clamp(1.9rem,7vw,2.6rem);}
    header.masthead > .banner{padding:0 24px 24px;}
    .hero-photo{width:88px;margin:28px 24px 16px 0;}
    .hero-photo img{height:66px;}
    .site-head{font-size:.8rem;gap:10px;}
    .brand{gap:8px;}
    .brand img{width:34px;height:34px;}
    .newsletter{flex-direction:column;padding:24px;gap:12px;}
  }
  .tag{
    display:inline-flex;
    align-items:center;
    gap:6px;
    padding:4px 10px;
    border-radius:999px;
    font-size:0.78rem;
    font-weight:600;
    letter-spacing:0.03em;
    text-transform:uppercase;
  }
  .tag.sample{
    background:rgba(250,178,25,0.18);
    color:#ffd98a;
    border:1px solid rgba(250,178,25,0.4);
  }
  .banner{margin:20px 0 0;max-width:65ch;font-size:1.04rem;line-height:1.65;color:#d8e5d3;}
  footer.coverage{margin:40px 0 0;color:var(--ink-soft);font-size:.82rem;line-height:1.7;}

  .stat-strip{
    display:grid;
    grid-template-columns:repeat(5,1fr);
    gap:1px;
    background:var(--line);
    border:1px solid var(--line);
    border-radius:12px;
    overflow:hidden;
    margin:0;grid-column:1 / -1;border-radius:0 0 18px 18px;
    box-shadow:var(--shadow);
    position:relative;
    z-index:2;
  }
  .stat{
    color:var(--ink);
    background:var(--surface);
    padding:18px 16px;
    text-align:left;
  }
  .stat .n{
    font-family:ui-monospace, monospace;
    font-variant-numeric: tabular-nums;
    font-size:clamp(1.2rem,1.8vw,1.65rem);
    font-weight:600;
    line-height:1;
  }
  .stat .n.good{color:var(--status-good-ink);}
  .stat .n.critical{color:var(--status-critical);}
  .stat .n.warning{color:var(--status-warning-ink);}
  .stat .n.event{color:var(--status-event);}
  .stat .n.grazing{color:var(--bark);}
  .stat .lbl{
    margin-top:4px;
    font-size:0.78rem;
    color:var(--ink-soft);
    text-transform:uppercase;
    letter-spacing:0.04em;
  }

  section{margin:48px 0;}
  h2.section-title{
    font-family:"Roboto Slab","Roboto Slab Fallback",Georgia,serif;
    font-weight:600;
    font-size:1.5rem;
    margin:0 0 4px;
  }
  .section-sub{color:var(--ink-soft); font-size:0.95rem; margin:0 0 20px;}
  .event-subgroup-title{
    font-family:"Public Sans", sans-serif;
    font-weight:600;
    font-size:0.85rem;
    text-transform:uppercase;
    letter-spacing:0.04em;
    color:var(--ink-soft);
    margin:20px 0 10px;
  }
  .event-subgroup-title:first-of-type{margin-top:0;}

  .map-card{
    background:var(--surface);
    border:1px solid var(--line);
    border-radius:16px;
    box-shadow:var(--shadow);
    padding:20px;
    display:grid;
    grid-template-columns:minmax(0,340px) 1fr;
    gap:24px;
    align-items:start;
  }
  .map-svg-holder{
    background:var(--surface-2);
    border-radius:12px;
    border:1px solid var(--line);
    padding:10px;
  }
  .map-svg-holder svg{display:block;width:100%;height:auto;}
  .forest-fill{fill:var(--forest); opacity:var(--forest-opacity);}
  .town-dot{fill:var(--muted);}
  .town-label{
    font-family:"Public Sans", sans-serif;
    font-size:10.5px;
    fill:var(--ink-soft);
  }
  .pin-ring{stroke:var(--surface); stroke-width:2;}
  .pin-num{
    font-family:ui-monospace, monospace;
    font-size:10px;
    font-weight:600;
    fill:#fff;
    text-anchor:middle;
    dominant-baseline:central;
  }
  .compass text{font-family:"Roboto Slab","Roboto Slab Fallback",Georgia,serif; font-size:12px; fill:var(--ink-soft); font-weight:600;}
  .compass line{stroke:var(--ink-soft); stroke-width:1;}

  .legend{
    display:flex;
    flex-wrap:wrap;
    gap:10px 16px;
    margin-top:14px;
    padding-top:14px;
    border-top:1px solid var(--line);
  }
  .legend-item{display:flex;align-items:center;gap:7px;font-size:0.84rem;color:var(--ink-soft);}
  .legend-dot{width:11px;height:11px;border-radius:50%;flex:none;}

  .map-side{display:flex;flex-direction:column;gap:14px;}
  .map-side p{margin:0; color:var(--ink-soft); font-size:0.92rem;}
  .find-mini{
    display:flex;
    gap:10px;
    align-items:flex-start;
    font-size:0.88rem;
  }
  .find-mini .badge{
    flex:none;
    width:20px;height:20px;border-radius:50%;
    display:flex;align-items:center;justify-content:center;
    font-family:ui-monospace, monospace;font-size:11px;font-weight:600;color:#fff;
    margin-top:1px;
  }
  .find-mini .txt strong{display:block;}
  .find-mini .txt span{color:var(--ink-soft);}

  .cards{display:flex; flex-direction:column; gap:14px;}
  .card{
    background:var(--surface);
    border:1px solid var(--line);
    border-left-width:5px;
    border-radius:10px;
    padding:16px 18px;
    box-shadow:var(--shadow);
  }
  .card.good{border-left-color:var(--status-good);}
  .card.critical{border-left-color:var(--status-critical);}
  .card.warning{border-left-color:var(--status-warning);}
  .card.event{border-left-color:var(--status-event);}
  .card-head{
    display:flex;
    align-items:flex-start;
    gap:10px;
    margin-bottom:6px;
    flex-wrap:wrap;
  }
  .pin-chip{
    width:22px;height:22px;border-radius:50%;
    display:flex;align-items:center;justify-content:center;
    font-family:ui-monospace, monospace;font-size:12px;font-weight:600;color:#fff;
    flex:none;
  }
  .line-icon{display:inline-flex;flex:none;line-height:0;}
  /* Icons align to the first title line (about 22.4px: 1.12rem x line-height 1.25), not the middle of a wrapped title.
     The margin-top values are tuned to that h3 line-height: 3px puts the icon centre on the first line centre,
     4px sits the smaller status label on the first line. Revisit both if the h3 size or line-height changes. */
  .card-head>.pin-chip,.card-head>.line-icon,.card-head>.card-subicon{margin-top:3px;}
  .card-head>.status-label{margin-top:4px;}
  /* 22px matches the numbered pin chip and the transport line icons so the card head reads as one row. */
  .card-subicon{width:22px;height:22px;object-fit:contain;flex:none;}
  .line-bus{color:var(--status-critical);}
  .line-central,.line-weaver{color:var(--ink);}
  .pin-chip.good{background:var(--status-good);}
  .pin-chip.critical{background:var(--status-critical);}
  .pin-chip.warning{background:var(--status-warning); color:var(--status-warning-ink);}
  .pin-chip.event{background:var(--status-event);}
  /* Small flex-basis lets the title wrap beside the icons instead of being pushed to its own row. */
  .card h3{font-family:"Roboto Slab","Roboto Slab Fallback",Georgia,serif; font-weight:600; font-size:1.12rem; margin:0; line-height:1.25; flex:1 1 12ch; min-width:0;}
  .status-label{
    font-size:0.72rem;
    font-weight:700;
    letter-spacing:0.05em;
    text-transform:uppercase;
    padding:2px 8px;
    border-radius:999px;
  }
  .status-label.good{background:color-mix(in srgb, var(--status-good) 18%, transparent); color:var(--status-good-ink);}
  .status-label.critical{background:color-mix(in srgb, var(--status-critical) 16%, transparent); color:var(--status-critical);}
  .status-label.warning{background:color-mix(in srgb, var(--status-warning) 22%, transparent); color:var(--status-warning-ink);}
  .status-label.event{background:color-mix(in srgb, var(--status-event) 16%, transparent); color:var(--status-event);}
  .card p{margin:6px 0; color:var(--ink-soft); font-size:0.94rem;}
  .card .addr{font-family:ui-monospace, monospace; font-size:0.82rem; color:var(--muted);}
  .card .src{font-size:0.82rem; margin-top:8px;}
  /* One line's planned closures, listed in date order on a single card. */
  .card .closures{list-style:none; margin:6px 0; padding:0;}
  .card .closures li{padding:8px 0; color:var(--ink-soft); font-size:0.94rem; overflow-wrap:anywhere;}
  .card .closures li + li{border-top:1px solid var(--line);}
  .card .flag{
    margin-top:10px;
    padding:8px 10px;
    background:var(--surface-2);
    border-radius:8px;
    font-size:0.84rem;
    color:var(--ink-soft);
  }

  .methodology{
    background:var(--surface-2);
    border-radius:12px;
    padding:22px 24px;
    border:1px solid var(--line);
  }
  .methodology ol{padding-left:1.1em; margin:10px 0 0;}
  .methodology li{margin-bottom:10px; color:var(--ink-soft); font-size:0.94rem;}
  .methodology li strong{color:var(--ink);}

  footer.sources{
    margin-top:56px;
    padding-top:24px;
    border-top:1px solid var(--line);
    color:var(--muted);
    font-size:0.86rem;
  }
  footer.sources h4{
    font-family:"Roboto Slab","Roboto Slab Fallback",Georgia,serif;
    font-weight:600;
    color:var(--ink-soft);
    font-size:0.95rem;
    margin:0 0 10px;
  }
  footer.sources ul{margin:0; padding-left:1.1em; columns:2; column-gap:24px;}
  footer.sources li{margin-bottom:6px; break-inside:avoid;}
  footer.sources a{color:var(--ink-soft); text-decoration:underline; text-decoration-color:var(--line-strong);}

  @media (max-width: 760px){
    .map-card{grid-template-columns:1fr;}
    .stat-strip{grid-template-columns:repeat(2,1fr);}
    footer.sources ul{columns:1;}
  }


  /* --- Added for the scripted report renderer (scripts/report/) --- */

  /* A 6th stat cell (the cattle-grazing update) needs a wider grid than
     the original 5-column layout. */
  .stat-strip.cols-6{grid-template-columns:repeat(6,1fr);}
  @media (max-width: 760px){
    .stat-strip.cols-6{grid-template-columns:repeat(2,1fr);}
  }


  /* "grazing" is a 5th finding category (the cattle/grazing update),
     reusing --bark (already defined above in both themes) rather than
     introducing a new colour -- it reads naturally as cattle/grazing and
     keeps the same "four steps, one shared hue per theme" pattern the
     other categories use. */
  .card.grazing{border-left-color:var(--bark);}
  .pin-chip.grazing{background:var(--bark);}
  .status-label.grazing{background:color-mix(in srgb, var(--bark) 18%, transparent); color:var(--bark);}

  /* The dashed outline on the map showing the area this report searches
     for updates in (see "This week on the map"). */
  .search-area{
    fill:none;
    stroke:var(--line-strong);
    stroke-width:1.2;
    stroke-dasharray:5 4;
  }

  .map-caption{
    font-size:0.84rem;
    color:var(--muted);
    margin:10px 0 0;
  }
  .map-caption .search-key{display:inline-flex; align-items:center; gap:6px;}
  .map-caption .search-swatch{
    display:inline-block; width:14px; height:0; border-top:1.4px dashed var(--line-strong);
  }

  .app-link{
    display:inline-flex;
    align-items:center;
    gap:8px;
    margin-top:14px;
    padding:9px 16px;
    background:#f4f4ec;
    color:var(--forest-deep);
    font-weight:600;
    font-size:0.92rem;
    border-radius:999px;
    text-decoration:none;
  }
  .app-link:hover, .app-link:focus-visible{ text-decoration:underline; }

  /* "What's on the map" -- the running inventory of everything the app can
     draw, headline total plus a breakdown by the app's own filter groups.
     The total sits in the card's own header rather than the stat strip at
     the top, which is strictly about what changed this week. */
  .inventory-card{
    background:var(--surface);
    border:1px solid var(--line);
    border-radius:16px;
    box-shadow:var(--shadow);
    overflow:hidden;
  }
  .inventory-head{
    display:flex;
    align-items:baseline;
    gap:14px;
    flex-wrap:wrap;
    padding:20px 22px;
    border-bottom:1px solid var(--line);
    background:var(--surface-2);
  }
  .inventory-head .n{
    font-family:ui-monospace, monospace;
    font-variant-numeric: tabular-nums;
    font-size:2.4rem;
    font-weight:600;
    line-height:1;
  }
  .inventory-head .lbl{color:var(--ink-soft); font-size:0.95rem;}
  .inventory-groups{
    display:grid;
    grid-template-columns:repeat(3,1fr);
    gap:1px;
    background:var(--line);
  }
  .inventory-group{background:var(--surface); padding:16px 20px 18px;}
  /* The always-shown features have no filter to sit beside, so they get a
     row of their own rather than leaving two empty cells next to them. */
  .inventory-group.full{grid-column:1 / -1;}
  .inventory-group .grp{
    display:flex;
    align-items:center;
    justify-content:space-between;
    gap:10px;
    font-weight:600;
    margin-bottom:8px;
  }
  .inventory-group .grp > span:first-child{display:flex; align-items:center; gap:9px;}
  .inventory-icon{width:38px; height:38px; object-fit:contain; flex:0 0 auto;}
  .inventory-group .grp .c{
    font-family:ui-monospace, monospace;
    font-variant-numeric: tabular-nums;
  }
  .inventory-group ul{margin:0; padding:0; list-style:none;}
  .inventory-group li{
    display:flex;
    justify-content:space-between;
    gap:10px;
    font-size:0.88rem;
    color:var(--ink-soft);
    padding:2px 0;
  }
  .inventory-group li > span:first-child{display:flex; align-items:center; gap:8px;}
  .inventory-subicon{width:23px; height:23px; object-fit:contain; flex:0 0 auto;}
  .inventory-group li .c{
    font-family:ui-monospace, monospace;
    font-variant-numeric: tabular-nums;
  }
  @media (max-width: 760px){
    .inventory-groups{grid-template-columns:1fr;}
  }

  .about-note{
    margin-top:40px;
    padding:18px 20px;
    background:var(--surface-2);
    border-radius:12px;
    border:1px solid var(--line);
    color:var(--ink-soft);
    font-size:0.92rem;
  }

  /* The cattle marker: the app's own white map pin with its cow icon inside,
     so a cow reads as a cow here exactly as it does on the map. Used in the
     legend, the list beside the map, and on the cattle card. The map SVG
     draws the same shape -- see .cow-pin-body / .cow-pin-icon below. */
  .cow-marker{
    background-color:#fff !important;
    background-image:var(--cow-icon);
    background-size:76% 76%;
    background-position:center;
    background-repeat:no-repeat;
    border:1px solid var(--line-strong);
    display:inline-block;
    flex:none;
  }
  .legend-item .cow-marker{width:17px;height:17px;border-radius:50%;}
  .cow-pin-body{fill:#fff; stroke:rgba(0,0,0,0.25); stroke-width:1.1;}

  /* The advert for the app itself, near the foot of the report -- after the
     week's news, where a reader has a reason to want the map. */
  .app-promo{
    background:var(--surface);
    border:1px solid var(--line);
    border-radius:16px;
    box-shadow:var(--shadow);
    padding:26px 28px 24px;
  }
  .app-promo .section-sub{margin-bottom:18px; max-width:62ch;}
  .promo-points{
    list-style:none;
    margin:0 0 22px;
    padding:0;
    display:grid;
    grid-template-columns:repeat(2,minmax(0,1fr));
    gap:16px 28px;
  }
  .promo-points li{display:flex; flex-direction:column; gap:2px;}
  .promo-points strong{font-size:0.95rem;}
  .promo-points span{color:var(--ink-soft); font-size:0.9rem;}
  .promo-cta{margin:0;}
  /* The masthead version of this button sat on the dark green header; here it
     sits on a light card, so it needs the colours the other way round. */
  .app-promo .app-link, .newsletter .app-link{
    margin-top:0;
    background:var(--forest-deep);
    color:#f4f4ec;
    padding:12px 22px;
    font-size:1rem;
  }
  .promo-foot{margin:14px 0 0; color:var(--muted); font-size:0.85rem;}
  @media (max-width: 760px){
    .promo-points{grid-template-columns:1fr;}
  }

  /* "Nothing to report" cards: present on purpose, so a quiet week reads as a
     quiet week rather than a missing section. */
  .card.empty h3{font-size:1rem;}
  .card.empty p{margin-bottom:0;}

  /* The AI-authored notice. Last thing on the page, quiet but not hidden. */
  .ai-note{
    margin-top:40px;
    padding:18px 20px;
    border:1px dashed var(--line-strong);
    border-radius:12px;
    color:var(--ink-soft);
    font-size:0.88rem;
  }
  .ai-note h4{
    font-family:"Roboto Slab","Roboto Slab Fallback",Georgia,serif;
    font-weight:600;
    font-size:0.95rem;
    color:var(--ink);
    margin:0 0 8px;
  }
  .ai-note p{margin:0 0 8px;}
  .ai-note p:last-child{margin-bottom:0;}
"""

# Self-hosted, same files as the marketing pages (assets/home/fonts/, OFL): no third-party font host, works offline.
# .mono uses the system monospace stack (no web monospace font is loaded).
FONT_LINKS = (
    '<link rel="preload" href="/assets/home/fonts/RobotoSlab-latin-var.woff2" as="font" type="font/woff2" crossorigin>\n'
    '<link rel="preload" href="/assets/home/fonts/PublicSans-latin-var.woff2" as="font" type="font/woff2" crossorigin>\n'
    '<style>\n'
    '@font-face{font-family:"Roboto Slab";font-style:normal;font-weight:400 800;font-display:swap;src:url("/assets/home/fonts/RobotoSlab-latin-var.woff2") format("woff2");}\n'
    '@font-face{font-family:"Public Sans";font-style:normal;font-weight:400 700;font-display:swap;src:url("/assets/home/fonts/PublicSans-latin-var.woff2") format("woff2");}\n'
    '@font-face{font-family:"Roboto Slab Fallback";font-weight:400 800;src:local("Times New Roman"),local("Liberation Serif"),local("Times");size-adjust:110%;ascent-override:98%;descent-override:26%;line-gap-override:0%;}\n'
    '</style>'
)
