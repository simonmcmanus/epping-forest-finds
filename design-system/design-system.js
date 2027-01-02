// The design-system guide (/design-system/). A developer page, not part of the app: it loads the app's real stylesheets and the
// pure render modules (shared.js, categories.js, section-tabs.js, towns.js, walks.js, points-currency.js) and draws each shared
// component by calling the same function the app calls, with sample data. Markup that only an app render function produces
// (js/app.js, js/inspector.js) is written here with the real classes and captioned with its source. Screens whose render
// functions need app state (settings, forms, Community) are drawn by design-system/stage.js in a sandbox; gamification is
// in design-system/gamification.js and the contents, search and position marker in design-system/contents.js.
// Add a new shared component to the guide whenever you add one to the app (see spec/spec.md "Design system page").
(function () {
  "use strict";

  const esc = escapeHtml;
  const hosts = {};
  document.querySelectorAll("[data-ds]").forEach((host) => { hosts[host.getAttribute("data-ds")] = host; });

  // The page lives at /design-system/, the app's icons are page-relative ("data/icons/..."): make them root-relative.
  const fixUrls = (html) => String(html)
    .replace(/(src|href)="data\//g, '$1="/data/')
    .replace(/url\('data\//g, "url('/data/")
    .replace(/srcset="([^"]*)"/g, (m, list) => `srcset="${list.replace(/(^|,\s*)data\//g, "$1/data/")}"`);
  const icon = (name, cls = "app-icon") => fixUrls(typeof appIconHtml === "function" ? appIconHtml(name, cls) : "");
  const code = (text) => `<code>${esc(text)}</code>`;

  /** One demo: a title, the stage the real component renders in, then its class and source captions. */
  function demo(id, { title, html, classes = [], source = "", note = "", bare = false, stageClass = "" }) {
    const host = hosts[id];
    if (!host) return null;
    const figure = document.createElement("figure");
    figure.className = "ds-demo";
    figure.style.margin = "";
    const caps = [];
    if (classes.length) caps.push(`Classes ${classes.map(code).join(" ")}`);
    if (source) caps.push(`Source ${code(source)}`);
    figure.innerHTML = (title ? `<h3>${esc(title)}</h3>` : "") +
      `<div class="ds-stage${bare ? " is-bare" : ""}${stageClass ? " " + stageClass : ""}">${fixUrls(html)}</div>` +
      (caps.length ? `<p class="ds-cap">${caps.join(" · ")}</p>` : "") +
      (note ? `<p class="ds-cap">${note}</p>` : "");
    figure.querySelectorAll('img[loading="lazy"]').forEach((img) => { img.loading = "eager"; img.decoding = "sync"; });
    host.appendChild(figure);
    return figure;
  }

  function placeholder(id, title, classes, source, why) {
    return demo(id, { title, html: `<div class="ds-placeholder">${esc(why)}</div>`, classes, source, bare: true });
  }

  /** A real inspector panel (the sheet) holding `body`, optionally under a `header`. Flows on the page instead of docking to the map. */
  function frame(body, { header = "", cls = "nearby-overview" } = {}) {
    return `<div class="ds-frame"><aside class="inspector ds-inspector ${cls}"><div class="inspector-scroll"><div class="inspector-screen">${header}<div class="inspector-body">${body}</div></div></div></aside></div>`;
  }

  /** The panel header, as app.html writes it. The app's CSS keys the title on #inspectorTitle, so each demo repeats that id. */
  function header({ emojiHtml = "", title, sub = "", titleHtml = "", action = "", typeHtml = "", typeClass = "", signOut = false, crumb = "" }) {
    return `<div class="inspector-title-section panel-header"${crumb ? ` data-crumb="${title.length <= 16 ? "inline" : "stacked"}"` : ""}>` +
      `<span class="inspector-title-emoji" aria-hidden="true"${emojiHtml ? "" : " hidden"}>${emojiHtml}</span>` +
      `<div class="inspector-title-copy"><h2 id="inspectorTitle">${titleHtml || esc(title)}</h2><p id="inspectorType" class="type${typeClass ? ` ${typeClass}` : ""}">${typeHtml || esc(sub)}</p></div>` +
      `<span class="inspector-header-action"${action ? "" : " hidden"}>${action}</span>` +
      (signOut ? `<a class="community-signout" href="#panel-header">Sign out</a>` : "") + crumb + `</div>`;
  }

  // ---- Theme toggle (the app's own mechanism: js/theme.js, localStorage "ff-theme") ----------------------------------

  function wireTheme() {
    const buttons = [...document.querySelectorAll("[data-theme-choice]")];
    const sync = () => {
      const choice = window.ForestFindsTheme ? window.ForestFindsTheme.choice() : "auto";
      buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-theme-choice") === choice)));
    };
    buttons.forEach((b) => b.addEventListener("click", () => { window.ForestFindsTheme.set(b.getAttribute("data-theme-choice")); sync(); }));
    if (window.ForestFindsTheme) window.ForestFindsTheme.onChange(sync);
    sync();
  }

  /** Publishes the sticky header's height so the contents list sticks just below it at any width or font size. */
  function trackHeaderHeight() {
    const top = document.querySelector(".ds-top");
    if (!top) return;
    const set = () => document.documentElement.style.setProperty("--ds-top-h", `${top.offsetHeight}px`);
    set();
    window.addEventListener("resize", set);
    if (window.ResizeObserver) new ResizeObserver(set).observe(top);
  }

  // ---- Foundations -------------------------------------------------------------------------------------------------

  function spacing() {
    const live = getComputedStyle(document.documentElement);
    const withValues = [1, 2, 3, 4, 5].map((n) => `<code>--space-${n}</code><div style="display:flex;align-items:center;gap:var(--space-3)"><i style="display:block;height:18px;background:var(--accent);border-radius:3px;width:var(--space-${n})"></i><span class="ds-readout" style="font-size:.78rem;color:var(--muted)">${esc(live.getPropertyValue(`--space-${n}`).trim())}</span></div>`);
    demo("spacing", { title: "Scale", html: `<div class="ds-space">${withValues.join("")}</div>`, classes: ["--space-1", "--space-2", "--space-3", "--space-4", "--space-5"], source: "css/base.css :root", note: "Also <code>--list-gap</code> (12px, the gap between sibling rows, tiles and cards in any list), <code>--panel-pad-top</code> (20px under the header or tab strip, including the gap below <code>.town-tabs</code>) and <code>--panel-pad-bottom</code> (32px, above the sheet's bottom edge, which already clears the device safe area; set once on <code>.inspector-body</code>, so no screen adds its own), <code>--stat-chip-h</code>, <code>--row-icon</code> (32px, the picture of a Nearby or Your Finds row), <code>--row-field-icon</code> (36px, the picture of a place detail row) and <code>--tile-padding</code> (12px 16px; Nearby rows use <code>--panel-row-padding</code>, 12px 10px)." });
    const row = (name, meta) => `<li><span class="nearest-item"><span class="nearest-content"><span class="nearest-header"><span class="nearest-name">${name}</span></span><span class="nearest-footer"><span class="nearest-meta">${meta}</span></span></span></span></li>`;
    demo("spacing", {
      title: "List gap",
      html: frame(`<ul class="nearest-list">${row("The Crown", "Pub · 120 m")}${row("English Oak", "Tree · 180 m")}${row("Queen Elizabeth's Hunting Lodge", "Museum · 240 m")}</ul>`),
      classes: ["--list-gap", ".nearest-list", ".nearest-item"], source: "css/base.css :root",
      note: "<code>--list-gap</code> (12px) is the vertical gap between sibling rows, tiles and cards in every list. Set it on the list container with <code>gap: var(--list-gap)</code>, never on the rows.",
    });
  }

  // Every custom property declared on :root in the app's stylesheets, in file order.
  function rootTokenNames() {
    const names = [];
    const seen = new Set();
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      if (!sheet.href || !/\/css\/(base|inspector|map-ui|filter|loading|onboarding)\.css/.test(sheet.href)) continue;
      for (const rule of rules) {
        if (!rule.selectorText || !/^:root(\[data-theme="dark"\])?$/.test(rule.selectorText.trim())) continue;
        for (let i = 0; i < rule.style.length; i += 1) {
          const name = rule.style[i];
          if (name.startsWith("--") && !seen.has(name)) { seen.add(name); names.push(name); }
        }
      }
    }
    return names;
  }

  const COLOUR_VALUE = /^(#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|color-mix\()/i;

  /** Reads every token once per theme by flipping data-theme for one synchronous pass (no paint happens between). */
  function readTokens(names) {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    const out = { light: {}, dark: {} };
    root.classList.add("ds-measuring");
    const style = document.createElement("style");
    style.textContent = "html.ds-measuring *, html.ds-measuring *::before, html.ds-measuring *::after { transition: none !important; animation: none !important; }";
    document.head.appendChild(style);
    for (const theme of ["light", "dark"]) {
      root.dataset.theme = theme;
      const computed = getComputedStyle(root);
      for (const name of names) out[theme][name] = computed.getPropertyValue(name).trim();
    }
    if (previous === undefined) root.removeAttribute("data-theme"); else root.dataset.theme = previous;
    root.classList.remove("ds-measuring");
    style.remove();
    return out;
  }

  function tokenGroup(name) {
    if (/^--you-blue/.test(name)) return "Reader";
    if (name === "--compass-north") return "Map controls";
    if (/status|^--ok-|warn|surface-warning|reported-amber|tint-ok|amber-line|moved-line|error-ink|recover-ink/.test(name)) return "Status";
    if (/^--walk-(map|route|crease)/.test(name)) return "Walk map";
    if (/^--tile-/.test(name) || /verified-green/.test(name)) return "Tile";
    if (/surface|^--(panel|paper|hover-surface|divider-soft|rail-on-bg|tint-disc|disc-idle|card-hover-bg|action-hover-bg|disabled-bg)|tree-guide-frame|tree-guide-photo-rule|current-soft/.test(name)) return "Surface";
    if (/^--(ink|muted|line|chip-outline|chip-ink|on-fill|disabled-line|tint-hairline|tint-border|edge-|border-|nav-active-ink|cta-ink|c-hairline)|chip-outline/.test(name)) return "Ink and lines";
    return "Accent";
  }

  function colours() {
    const names = rootTokenNames().filter((n) => !/-rgb$/.test(n));
    const values = readTokens(names);
    const groups = new Map(["Surface", "Ink and lines", "Accent", "Status", "Tile", "Walk map", "Reader", "Map controls"].map((g) => [g, []]));
    for (const name of names) {
      if (!COLOUR_VALUE.test(values.light[name]) && !COLOUR_VALUE.test(values.dark[name])) continue;
      groups.get(tokenGroup(name)).push(name);
    }
    let total = 0;
    for (const [label, list] of groups) {
      if (!list.length) continue;
      total += list.length;
      const cards = list.map((name) => {
        const l = values.light[name];
        const d = values.dark[name] || l;
        return `<div class="ds-swatch"><span class="ds-swatch-live" style="background:repeating-conic-gradient(var(--surface-tint) 0 25%,var(--surface) 0 50%) 0 0/12px 12px"><span style="display:block;height:100%;background:var(${name})"></span></span>` +
          `<div class="ds-swatch-body"><code>${esc(name)}</code>` +
          `<span class="ds-swatch-pair"><i style="background:${esc(l)}"></i>light ${esc(l)}</span>` +
          `<span class="ds-swatch-pair"><i style="background:${esc(d)}"></i>dark ${esc(d)}</span></div></div>`;
      }).join("");
      demo("colours", { title: `${label} (${list.length})`, html: `<div class="ds-swatches">${cards}</div>`, bare: true });
    }
    demo("colours", { html: `<p class="ds-cap" style="margin:0">${total} colour tokens. Tokens ending <code>-rgb</code> are the channel lists behind the rgba() tints and are not shown. Dark values come from <code>:root[data-theme="dark"]</code> in css/base.css and the dark blocks at the end of each stylesheet.</p>`, bare: true, source: "css/base.css, css/inspector.css, css/map-ui.css" });
  }

  function typography() {
    const rows = [
      ["Panel title", "h2 in .panel-header", header({ emojiHtml: icon("epping-forest-sign", "app-icon title-icon title-sign"), title: "Epping Forest Finds", sub: "Panel subtitle (.type)" }), "#inspectorTitle", ".panel-header #inspectorTitle"],
      ["Panel subtitle", ".inspector .type", "", "#inspectorType", ".type"],
      ["Section heading", ".detail-section-heading", `<h3 class="detail-section-heading">Places close by</h3>`, ".detail-section-heading", ".detail-section-heading"],
      ["Tile name", ".nearest-name", `<ul class="nearest-list"><li><span class="nearest-item"><span class="nearest-content"><span class="nearest-header"><span class="nearest-name">The Crown</span></span><span class="nearest-footer"><span class="nearest-meta">Pub · 120 m</span></span></span></span></li></ul>`, ".nearest-name", ".nearest-name"],
      ["Tile meta", ".nearest-meta", "", ".nearest-meta", ".nearest-meta"],
      ["Story text", ".town-about p.town-story", `<section class="town-about"><p class="town-story">A sourced paragraph of town history reads at this size with a drop cap.</p><p>Body copy inside a panel (<code>.town-about p</code>).</p></section>`, ".town-story", ".town-about p.town-story"],
      ["Body copy", ".town-about p", "", ".town-about p:not(.town-story)", ".town-about p"],
      ["Stat count", ".town-stat-count", `<ul class="town-stats-list"><li><span class="town-stat"><strong class="town-stat-count">12</strong> <span class="town-stat-label">pubs</span></span></li></ul>`, ".town-stat-count", ".town-stat-count"],
      ["Stat label", ".town-stat-label", "", ".town-stat-label", ".town-stat-label"],
      ["Chip text", ".walk-chip", `<span class="walk-chip walk-chip--ready"><span class="walk-chip-values">3 min walk</span></span>`, ".walk-chip", ".walk-chip"],
      ["Primary button", ".button", `<button class="button" type="button">Keep exploring</button>`, ".button", ".button"],
      ["Empty state", ".empty", `<p class="empty">Nothing found nearby.</p>`, ".empty", ".empty"],
    ];
    const html = frame(rows.map(([label, , sample]) => {
      return `<div class="ds-type-row" data-ds-type="${esc(label)}"><div class="ds-sample">${sample}</div><span class="ds-readout"></span></div>`;
    }).join(""));
    const figure = demo("typography", { title: "Type scale in use", html, classes: rows.map((r) => r[4]), source: "css/inspector.css, css/base.css", bare: true });
    if (!figure) return;
    // Read each size from the rendered sample, so the numbers can never drift from the stylesheet.
    figure.querySelectorAll(".ds-type-row").forEach((row) => {
      const [label, , , selector, caption] = rows.find((r) => r[0] === row.getAttribute("data-ds-type"));
      const sample = row.querySelector(".ds-sample");
      let target = sample.querySelector(selector);
      if (!target) {
        // Rows with no sample of their own read the element drawn by an earlier one.
        target = figure.querySelector(selector);
      }
      if (!target) { row.querySelector(".ds-readout").textContent = label; return; }
      const cs = getComputedStyle(target);
      row.querySelector(".ds-readout").innerHTML = `<strong>${esc(label)}</strong> ${code(caption)} · ${esc(cs.fontFamily.split(",")[0].replace(/"/g, ""))} · ${esc(cs.fontSize)} / ${esc(cs.lineHeight)} · weight ${esc(cs.fontWeight)} · ${esc(cs.letterSpacing === "normal" ? "tracking normal" : "tracking " + cs.letterSpacing)}`;
      if (!sample.children.length) row.removeChild(sample);
    });
  }

  function radiiShadows() {
    const radii = [
      ["--tile-radius", "var(--tile-radius)"], ["--stat-chip-radius", "var(--stat-chip-radius)"], ["--c-radius", "var(--c-radius)"],
      ["--c-radius-sm", "var(--c-radius-sm)"], ["pill (999px)", "999px"],
    ].map(([label, r]) => `<div style="border-radius:${r}">${esc(label)}</div>`).join("");
    demo("radii-shadows", { title: "Radii", html: `<div class="ds-radius-grid">${radii}</div>`, classes: ["--tile-radius", "--stat-chip-radius", "--c-radius", "--c-radius-sm"], source: "css/base.css, css/inspector.css" });
    const shadows = ["--tile-shadow", "--tile-hover-shadow", "--c-lift", "--shadow", "--inspector-shadow", "--inspector-shadow-small", "--tile-press-shadow", "--button-shadow", "--press-shadow"]
      .map((name) => `<div style="border-radius:var(--tile-radius);box-shadow:var(${name})">${esc(name)}</div>`).join("");
    demo("radii-shadows", { title: "Shadows", html: `<div class="ds-shadow-grid">${shadows}</div>`, classes: ["--tile-shadow", "--c-lift", "--shadow", "--inspector-shadow", "--button-shadow", "--press-shadow"], source: "css/base.css, css/inspector.css" });
  }

  function christmasRobinDemo() {
    const figure = demo("christmas-robin", {
      title: "Perched robin (tap to hop and turn round)", html: "",
      classes: [".christmas-robin", ".christmas-snow", ".is-tilting", ".is-skipping", ".is-side-eyeing", ".is-flicking", "--motion-robin-flight", "--motion-robin-peck", "--motion-robin-hop", "--motion-robin-visit-peck", "--motion-robin-leave", "--motion-robin-return", "--motion-snow-fall", "--snow-flake"],
      source: "js/christmas-robin.js; css/map-ui.css",
      note: "In the app it flies in once a session to the Nearby panel while snow falls for about four seconds. Every now and then it hops to the panel title, pecks it and hops back. With reduced motion it is already perched and there is no snow.",
    });
    if (!figure) return;
    const robin = christmasRobinElement();
    robin.addEventListener("click", () => christmasRobinTap(robin));
    figure.querySelector(".ds-stage").appendChild(robin);
  }

  function motion() {
    const root = getComputedStyle(document.documentElement);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const tokens = [["--motion-fast", "press feedback", "--ease-out"], ["--motion-base", "a colour or shadow change", "--ease-out"], ["--motion-slow", "a slide or entrance, and a screen opening (slide in with a --space-2 rise; Back slides the list in again)", "--ease-in-out"],
      ["--motion-screen", "a longer move: the nav highlight sliding (desktop; the phone takes 460ms), cards folding open and shut, the Map setup list entering, the sheet shake, the loading bar and the town page sign and tabs", "--ease-in-out"],
      ["--motion-town-entrance", "a once-per-session arrival: the towns map boundary and swinging crests, a town page header crest and its counting tiles; any input finishes it", "--ease-in-out"],
      ["--motion-waking", "the 3D Places map on its way: the light going over the land once, and its small trees breathing", "linear"],
      ["--motion-still-up", "the still picture of the 3D Places forest coming up from where the reader was", "--ease-still-up"],
      ["--motion-still-off", "that picture going off into the screen that is opened", "--ease-still-off"],
      ["--motion-still-seen", "one still picture fading in over the one before", "linear"],
      ["--motion-still-town", "a town's still picture springing up", "linear"],
      ["--motion-spin", "one turn of a loading spinner (Nearby locating, loading steps)", "linear"],
      ["--motion-shimmer", "one sweep of a skeleton shimmer (Nearby, Community), and each of the two pulses that nudge the check card", "linear"],
      ["--motion-attention", "a look-here cue: the check card highlight (once), and the ring and glint on Verify or Confirm (twice)", "--ease-out"],
      ["--motion-robin-flight", "the Christmas robin flying in to the Nearby panel", "--ease-out"],
      ["--motion-robin-peck", "one of the robin's two pecks on landing", "--ease-in-out"],
      ["--motion-robin-hop", "the robin hopping to the panel title and back, or along the panel edge", "--ease-out"],
      ["--motion-robin-visit-peck", "one of the robin's three pecks at the title", "--ease-in-out"],
      ["--motion-robin-leave", "the robin crouching and flying off as its panel goes", "--ease-in-out"],
      ["--motion-robin-return", "the robin swooping back in and landing", "--ease-out"],
      ["--motion-snow-fall", "one snowflake falling over the map at Christmas", "linear"],
      ["--motion-entrance", "the first-load map spreading out from the reader, with the walking ring growing", "--ease-in-out"],
      ["--motion-stagger", "the gap between pieces or list rows that arrive one after another on first load", "--ease-out"]];
    const timing = (ease) => (ease.startsWith("--") ? `var(${ease})` : ease);
    const rows = tokens.map(([name, use, ease]) => `<div class="ds-motion-row"><div><code>${name}</code> ${esc(root.getPropertyValue(name).trim())} · <code>${ease}</code> · ${esc(use)}</div>` +
      `<button class="ds-play" type="button" data-play="${name}" data-ease="${ease}">Play</button><div class="ds-track" data-track="${name}"><span class="ds-ball" style="transition:transform var(${name}) ${timing(ease)}"></span></div></div>`).join("");
    const figure = demo("motion", { title: "Durations and easing", html: `<div class="ds-motion">${rows}<p class="ds-cap" data-motion-state style="margin:0"></p></div>`, classes: [...tokens.map(([name]) => name), "--ease-out", "--ease-in-out", "--ease-still-up", "--ease-still-settle", "--ease-still-off", "--ease-still-shift", "--ease-clump-sink"], source: "css/base.css :root" });
    if (!figure) return;
    const transitions = [
      ["Screen slide, forward and Back", "The whole panel: it moves 62% sideways while rising --space-2 and fading in, and the outgoing screen leaves the other way. Back comes in from the left.", "--motion-slow, --ease-in-out", "No slide: the new screen is shown at once."],
      ["Tab switch", "Only the content under the header and strip; the selected bar slides to the new tab. The header and strip stay still.", "--motion-slow, --ease-out", "No slide, the bar jumps."],
      ["Walk stop to stop", "The stop's body only; the progress marker slides along the bars, which stay put.", "--motion-slow, --ease-in-out", "No slide: the new stop is shown at once."],
      ["Phone sheet height", "The sheet glides between its resting height and a walk stop's content height (420ms sheet transition).", "420ms sheet transition", "The sheet jumps to its height."],
      ["Map detail", "Place detail fades in on the map after the camera moves and the slide ends (450ms).", "450ms fade", "Detail appears without the fade."],
      ["List and chip entrances", "Rows and chips ease in as a list or screen appears (rail chips run 260ms on the rail's own deceleration curve).", "260ms rail chips, rail ease", "Shown at once."],
      ["Town page entrance", "The sign settles in, the tab strip drops in, the About count tiles pop into place in turn (a small overshoot), then the story and monarch card rise. The monarch portrait (not the box) replays its load animation once, when it is first scrolled into view. Once per town: never on a refresh, GPS fix or tab change.", "--motion-screen (sign and tabs), --motion-slow with --ease-out (tiles, story, card); the portrait keeps its own timings", "Shown at once, no shine."],
      ["First-load entrance", "Nearby, first open of a visit: the panel rises, the sign swings on its top edge, the title, its line and the first rows rise in turn and the tab bar grows; on the map (kept back up to 3 seconds for the reader's location when one is coming) the view spreads from the reader, the walking ring grows, the reader's dot ripples and pins drop in, nearest first. Later opens in the visit: the panel and pins only. Any tap, scroll or key finishes it.", "--motion-entrance, --motion-stagger, --motion-slow, --motion-screen", "No entrance."],
      ["Places panel entrance", "A load of /places/ or a town's page: the header title and line, then the first rows or count tiles (eight at most), then the blocks under them, one after another, each rising --space-2 and fading in; over in about half a second. Once per page load.", "--motion-slow, --motion-stagger (halved), --ease-out", "No entrance."],
      ["Town entrances", "Towns map: the forest edge draws itself, then the crests drop in and swing to rest north to south, names following. Town page: the header crest swings and the About counts run up from 0. Once per session; any input finishes them.", "--motion-town-entrance", "The finished state at once."],
      ["3D Places still picture", "The forest comes up from where the reader was and takes its last step into rest; it goes off into the screen that is opened; a town springs up; it moves with the panel, and the small trees of the wait go into the ground as their towns come up.", "--motion-still-up (--ease-still-up, then --ease-still-settle), --motion-still-off (--ease-still-off), --motion-still-town, --motion-still-seen; --motion-base with --ease-still-shift and --ease-clump-sink", "No movement: the picture is shown or gone at once."],
      ["Press feedback", "A pressed button or tile changes colour or scale.", "--motion-fast, --ease-out", "Kept, as a state change without movement."],
    ];
    demo("motion", { title: "Screen transitions", html: `<table class="ds-motion-table" style="border-collapse:collapse;width:100%;text-align:left"><thead><tr><th>Transition</th><th>What moves</th><th>Token</th><th>Reduced motion</th></tr></thead><tbody>${transitions.map((row) => `<tr>${row.map((cell) => `<td style="vertical-align:top;padding:var(--space-1) var(--space-2) var(--space-1) 0">${esc(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`, source: "js/inspector.js applyScreenTransition, js/section-tabs.js" });
    const state = figure.querySelector("[data-motion-state]");
    const paint = () => { state.textContent = reduced.matches ? "Reduced motion is on: the ball jumps instead of gliding, as the app does." : "Reduced motion is off: the ball glides over the token's duration."; };
    paint();
    if (reduced.addEventListener) reduced.addEventListener("change", paint);
    figure.querySelectorAll("[data-play]").forEach((button) => {
      const track = figure.querySelector(`[data-track="${button.getAttribute("data-play")}"]`);
      const ball = track.querySelector(".ds-ball");
      button.addEventListener("click", () => {
        track.style.setProperty("--ds-track-w", `${track.clientWidth}px`);
        if (reduced.matches) ball.style.transition = "none";
        track.classList.toggle("is-run");
      });
    });
  }

  // ---- Components --------------------------------------------------------------------------------------------------

  const WALK_PROGRESS = [
    { status: "not-started", count: 0, total: 0, reached: [] },
    { status: "in-progress", count: 2, total: 5, reached: [0, 1] },
    { status: "complete", count: 5, total: 5, reached: [0, 1, 2, 3, 4] },
  ];

  function coinIcon() {
    try { return fixUrls(`<img class="walk-coin-img" src="${pointsCurrencyImageSrc("front", 32)}" alt="" width="22" height="22">`); } catch { return ""; }
  }

  function panelHeaders() {
    // ONE component. The icon (sign size or the small icon), a title and a subtitle; only the optional top-right slot differs.
    const base = { emojiHtml: icon("epping-forest-sign", "app-icon title-icon title-sign"), title: "Epping Forest Finds", sub: "A line under the title" };
    const variants = [
      { title: "No action", html: header(base), note: "The icon, title and subtitle are vertically centred. The header is the 84px icon plus --space-2 above and below, so it is just taller than the picture. The top-right slot is empty and hidden." },
      { title: "With a button", html: header({ ...base, signOut: true }), note: "A button in the top-right slot: Sign out on Community when signed in (44px tap target)." },
      { title: "Back chip", html: header({ ...base, title: "Pubs in Epping", sub: "10 pubs in the parish", crumb: townCrumbMarkup({ slug: "epping", name: "Epping" }, esc) }), note: "Back to a town (category pages): a quiet chip (the walk-chip look, 0.72rem, weight 500) in its own thin row above the title, right-aligned over the title column. A short title is centred against the badge with the chip in the top-right corner (data-crumb=\"inline\"); a title long enough to run under the chip drops below the chip's row (data-crumb=\"stacked\"), measured by js/inspector.js fitTownCrumb. The header stays 101px either way. The label is one line; the tap area is 44px through an invisible ::after, and the link's aria-label is \"Back to Epping\"." },
      { title: "Back chip, town page", html: header({ ...base, title: "Loughton", sub: "Town tagline", crumb: forestCrumbMarkup() }), note: "The same chip on a town page: \"‹ Epping Forest\", back to the Places overview. Same row, same tap area." },
      { title: "Small icon", html: header({ ...base, emojiHtml: headerUiIconHtml("search"), title: "Search", sub: "Search, Community and Settings" }), note: "A restrained monochrome line glyph, centred in the same icon box; the title-copy block is centred against it. The title column and header height do not change." },
    ];
    demo("panel-header", {
      html: `<div class="ds-cols">${variants.map((v) => `<div class="ds-pair"><strong>${esc(v.title)}</strong>${frame("", { header: v.html })}<p class="ds-cap">${esc(v.note)}</p></div>`).join("")}</div>`,
      classes: [".inspector-title-section.panel-header", ".inspector-title-emoji", ".title-icon-sm", ".inspector-title-copy", ".type", ".community-signout"],
      source: "app.html (header markup), js/inspector.js setInspectorSelectionChrome, js/town-sheet.js townSheetIconHtml",
      note: "The demos repeat <code>id=\"inspectorTitle\"</code> because the app's CSS keys the title size on it.",
      bare: true,
    });
    const chevron = `<svg class="app-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
    demo("panel-header", {
      title: "Fold button (phone sheet)",
      html: `<div class="ds-cols ds-panel-fold">${[["Open: folds the sheet", true], ["Folded: opens it", false]].map(([name, open]) => `<div class="ds-pair"><strong>${name}</strong><button class="panel-fold" type="button" aria-label="Show or hide the panel" aria-expanded="${open}">${chevron}</button></div>`).join("")}</div>`,
      classes: [".panel-fold"],
      source: "app.html #inspectorFold, js/nav.js foldPanel",
      note: "At the top right of a phone's sheet, a 44px target; never shown beside the map. The header keeps clear of it.",
    });
  }

  function sectionTabs(towns) {
    const strip = (current) => sectionTabsMarkup({ current, hrefs: { places: "/places/", nearby: "/nearby", walks: "/walks" }, label: "Sections", walks: true, escape: esc });
    const town = towns && towns[0];
    demo("section-tabs", {
      title: "Nearby, Places, Walks",
      html: `<div class="ds-cols">${["nearby", "places", "walks"].map((current) => `<div class="ds-pair"><span class="ds-cap">current = ${current}</span>${frame(strip(current))}</div>`).join("")}</div>`,
      classes: [".town-tabs", ".town-tab", ".town-tab.is-on"], source: "js/section-tabs.js sectionTabsMarkup()", bare: true,
      note: "Tab motion: switching tabs slides the content under the strip and the active 3px bar (.town-tab.is-on::before) from the old tab to the new one (--motion-slow, --ease-out; barSlideKeyframes); the screen-level panel slide is skipped for a tab switch (isSectionTabSwitch), so the header and strip never move. Nothing moves under reduced motion.",
    });
    if (town) {
      demo("section-tabs", {
        title: "A town page (Nearby, About, Walks)",
        html: `<div class="ds-cols">${["nearby", "about", "walks"].map((current) => `<div class="ds-pair"><span class="ds-cap">current = ${current}</span>${frame(townTabsMarkup(town, current, esc))}</div>`).join("")}</div>`,
        classes: [".town-tabs", ".town-tab"], source: "js/towns.js townTabsMarkup()", bare: true,
      });
    }
  }

  function nearbyTiles(towns) {
    const walkInfo = (values) => `<span class="nearest-walk"><span class="nearest-walk-values">${values}</span> ${icon("walking-large", "app-icon walk-icon")}</span>`;
    const verifiedClue = `<span class="nearest-community-slot"><span class="nearest-community-clue" aria-hidden="true">\u2713</span></span>`;
    // Every tile is the real shared builder (nearestTileHtml, js/shared.js), the one the Nearby list, Search and a place's Places close by draw with.
    const tile = (opts) => `<li>${nearestTileHtml({ iconHtml: icon("beer"), name: "The Crown", arrow: { lat: 51.65, lon: 0.05 }, ...opts })}</li>`;
    const states = [
      ["Default: passive walk metadata, category, arrow", tile({ metaParts: [walkInfo("120 m · 2 min"), "Pub"] })],
      ["Verified (is-verified)", tile({ classes: "is-verified", nameExtraHtml: verifiedClue, metaParts: [walkInfo("120 m · 2 min"), "Pub"] })],
      ["Reported (is-reported)", tile({ classes: "is-reported", metaParts: [walkInfo("120 m · 2 min"), "Pub"] })],
      ["Out of radius", tile({ classes: "out-of-radius", iconHtml: icon("cafe"), name: "Beyond the radius", metaParts: [walkInfo("1.4 km · 17 min"), "Café"] })],
      ["No distance: name and category only", tile({ arrow: null, metaParts: ["Pub"] })],
      ["A place with a painting of its own", tile({ iconHtml: fixUrls(placePaintingHtml({ findSlug: "st-john-the-baptist-ig10" }, iconPath("church"), { meanwhile: false })), name: "St John the Baptist", metaParts: [walkInfo("230 m · 3 min"), "Churches"] })],
      ["A tree, with its tag", tile({ iconHtml: fixUrls(treeSpeciesIconHtml("English Oak", "Quercus robur")), name: "English Oak", metaParts: [walkInfo("120 m · 2 min"), "Tree · #4215"] })],
    ];
    demo("nearby-tile", {
      title: "Row tile: every state",
      html: frame(`<ul class="nearest-list overview-list">${states.map(([, html]) => html).join("")}</ul>`),
      classes: [".nearest-item", ".nearest-icon", ".place-painting", ".nearest-content", ".nearest-name", ".nearest-meta", ".nearest-arrow", ".nearest-item.is-verified", ".nearest-item.is-reported", ".nearest-item.out-of-radius", ".nearest-walk"],
      source: "js/shared.js nearestTileHtml(), the builder behind js/app.js renderNearestItemsHtml()",
      note: `Top to bottom: ${states.map(([label]) => label.toLowerCase()).join("; ")}. Hover, press and focus states are the real ones: try them.`,
    });
    demo("nearby-tile", {
      title: "Places close by (a place's neighbour)",
      html: frame(`<ul class="nearest-list related-cards">${tile({ tag: "a", href: "#nearby-tile", iconHtml: icon("cafe"), name: "The Neighbour", nameExtraHtml: verifiedClue, classes: "is-verified", metaParts: [walkInfo("340 m · 5 min"), "Cafés"] })}</ul>`),
      classes: [".nearest-item", ".nearest-arrow", ".nearest-walk"], source: "js/inspector.js nearbyPlacesSectionHtml() through js/app.js nearestEntryTileHtml()",
      note: "The same tile as a Nearby row, as a link, with passive walking metadata measured from the selected place.",
    });
    if (towns && towns.length) {
      const rows = towns.slice(0, 3).map((t) => `<li>${townRowMarkup({ slug: t.slug, name: t.name, tagline: townTagline(t), iconHtml: icon(townButtonIconName(t.signpost) || t.icon || "nearby") }, esc)}</li>`).join("");
      demo("nearby-tile", {
        title: "Town row (Places list)",
        html: frame(`<ul class="nearest-list related-cards">${rows}</ul>`),
        classes: [".nearest-item.town-row", ".nearby-link"], source: "js/towns.js townRowMarkup()", note: "The crest sits in a 56px slot and fills it to within 2px (52px image); the slot and row height are unchanged.",
      });
    }
  }

  function treeKinds() {
    const row = (kind, label) => `<p class="source-note"><span class="tree-kind-mark tree-kind-mark--${kind}" aria-hidden="true"></span>${label}</p>`;
    demo("tree-kind", {
      title: "Public-realm and protected",
      html: frame(row("ordinary", "Public-realm tree") + row("protected", "Protected tree (TPO)")),
      classes: [".tree-kind-mark", ".tree-kind-mark--protected"], source: "js/town-trees.js townTreeKindMarkHtml(); canvas twin drawTownTreeMark() in js/renderer.js",
      note: "Shape differs as well as colour.",
    });
  }

  /** The map's town name as a static rendition (the map draws the same shape on its canvas, js/renderer.js townLabelSprite). */
  function townLabels(towns) {
    const list = (towns && towns.length ? towns : [{ slug: "loughton", name: "Loughton" }]).slice(0, 1);
    const label = (name, sign) => `<span class="ds-town-label">${sign ? `<span class="${sign}" aria-hidden="true"></span>` : ""}<span class="ds-town-label-name">${esc(name)}</span></span>`;
    const row = label(list[0].name, "roundel") + label("Chingford", "roundel roundel--overground") + label("High Beach", "");
    demo("town-label", {
      title: "Name and station sign: light and dark",
      html: `<div class="ds-town-label-panels"><div class="ds-town-label-panel is-light">${row}</div><div class="ds-town-label-panel is-dark">${row}</div></div>`,
      classes: [".ds-town-label", ".roundel", ".roundel--overground"], source: "js/renderer.js townLabelSprite(), placement in js/towns.js placeTownTags()",
      note: "The 3D forest's names (places-map/src/names.js). Two sizes, phone and wider; a town with no station has no sign.",
    });
  }

  /** The label of a next town, off a raised one (css/map-ui.css .places-next-town). The map paints the face; here the town label stands in. */
  function nextTown() {
    const arrow = '<span class="places-next-arrow" style="right:0" aria-hidden="true"></span>';
    demo("next-town", {
      title: "A state of the label",
      html: `<div style="position:relative;height:var(--tap-target)"><button type="button" class="places-next-town is-there" aria-label="Go to Loughton" style="width:180px;height:var(--tap-target)"><span class="ds-town-label"><span class="ds-town-label-name">Loughton</span></span>${arrow}</button></div>`,
      classes: [".places-next-town", ".places-next-arrow", ".places-next-face"], source: "places-map/src/next.js, css/map-ui.css",
      note: "A button named Go to the town, at least --tap-target high. Under reduced motion it appears with no fade.",
    });
  }

  /** The pins of a group that no zoom can part (css/map-ui.css .pin-spread). */
  function spreadPins() {
    demo("spread-pins", {
      html: `<div style="position:relative;height:120px"><div class="pin-spread" role="group" aria-label="2 places at this spot" style="left:50%;top:50%"><span class="pin-spread-line" style="width:52px;transform:rotate(180deg)"></span><button type="button" class="pin-spread-pin" aria-label="First tree" style="--pin-x:-52px;--pin-y:0px"><img class="pin-spread-icon" src="/data/icons/tree.png" alt=""></button><span class="pin-spread-line" style="width:52px"></span><button type="button" class="pin-spread-pin" aria-label="Second tree" style="--pin-x:52px;--pin-y:0px"><img class="pin-spread-icon" src="/data/icons/tree.png" alt=""></button></div></div>`,
      classes: [".pin-spread", ".pin-spread-pin", ".pin-spread-line"], source: "js/renderer.js pinSpreadSync(), css/map-ui.css",
      note: "Each pin is a button named for its place. The line is --border-accent.",
    });
  }

  /** The pill over the still picture while the 3D Places map is on its way (css/map-ui.css .map-wait-pill). */
  function mapWait() {
    demo("map-wait", {
      title: "Part of the way there",
      html: `<div class="ds-map-wait-stage"><div class="map-wait-pill is-there"><div class="map-wait-words">Growing the forest</div><div class="map-wait-bar" style="--share: 0.6"></div></div></div>`,
      classes: [".map-wait-pill", ".map-wait-bar"], source: "js/places-map.js placesMapWake(), css/map-ui.css",
      note: "The line is --tree on --surface-tint.",
    });
  }

  /** The pill over the Nearby map for something within 20 m that is out of view (css/map-ui.css .ahead-hint). */
  function aheadHint() {
    const pill = (name, where, angle, short = "") => `<button type="button" class="ahead-hint is-shown${short}"><span class="ahead-hint-arrow" style="transform: rotate(${angle}deg)" aria-hidden="true">\u2191</span><span class="ahead-hint-text"><span class="ahead-hint-name">${name}</span> <span class="ahead-hint-where">${where}</span></span></button>`;
    const spare = (words) => `<span class="ahead-hint-spare">${words}</span>`;
    demo("ahead-hint", {
      title: "Behind you, to one side, and shortened on a narrow map",
      html: `<div class="ds-ahead-hint-stage">${pill("Common Beech", "15m behind you", 170)}${pill("Pub", "18m to your left", -100)}${pill("English Oak", `12m behind${spare(" you")}`, 200, " is-short")}${pill("Church", `17m to ${spare("your ")}right`, 95, " is-short")}</div>`,
      classes: [".ahead-hint", ".ahead-hint.is-short", ".ahead-hint.is-wide"], source: "js/ahead-hint.js, css/map-ui.css",
      note: "In a bottom corner beside the blue dot. The arrow turns with the phone. A long name gives way to the kind of place. Text too large to fit there goes across the top of the map (is-wide).",
    });
  }

  function walkTiles(walks) {
    if (!walks || !walks.length) { placeholder("walk-tile", "Walk tile", [".walk-card", ".walk-card-map", ".walk-progress-ring", ".walk-card-chips"], "js/walks.js walkCardMarkup()", "data/walks.json could not be loaded, so the sample walks are not drawn."); return; }
    const chosen = walks.slice(0, 3);
    const cards = chosen.map((walk, i) => walkCardMarkup(walk, WALK_PROGRESS[i], walkSummaryText(walk, undefined, 80), esc, {
      colour: walkColourFor(walk, walks), iconHtml: icon(walk.icon, "app-icon"), coinTotal: i === 1 ? 3 : 0, coinIconHtml: coinIcon(),
    })).join("");
    const figure = demo("walk-tile", {
      title: "Not started, in progress, complete",
      html: `<ul class="walk-list" style="max-width:420px;margin:0 auto">${cards}</ul>`,
      classes: [".walk-card", ".walk-card-map", ".walk-card-foot", ".walk-card-title", ".walk-card-meta", ".walk-card-chips", ".walk-progress-ring", ".walk-card-icon"],
      source: "js/walks.js walkCardMarkup(), walkMapPreviewSvg(), walkProgressMarkup()",
      note: "Real walks from data/walks.json. The map preview is the route alone (no backdrop), as on first paint in the app. The entrance (\"unfold the map\", li.is-entering) plays once as a card is first seen; reduced motion keeps every card still.",
    });
    if (!figure) return;
    figure.querySelector(".ds-stage").insertAdjacentHTML("beforeend", '<button type="button" class="button button-ghost button-small" data-ds-walk-replay>Play the entrance</button>');
    figure.querySelector("[data-ds-walk-replay]").addEventListener("click", () => {
      figure.querySelectorAll(".walk-list > li").forEach((card, order) => {
        unholdWalkCard(card);
        void card.offsetWidth; // so the animations start again
        prepareWalkRoute(card);
        card.style.setProperty("--walk-order", order);
        card.style.setProperty("--walk-hinge", `-${card.querySelector(".walk-card-map").offsetHeight}px`);
        card.classList.add("is-entering");
      });
    });
  }

  function walkRow(walks) {
    if (!walks || !walks.length) { placeholder("walk-row", "Walk row", [".place-walk-row", ".place-walk-text"], "js/walks.js walkStopRowMarkup()", "data/walks.json could not be loaded, so the sample walk is not drawn."); return; }
    const walk = walks[0];
    demo("walk-row", {
      title: "On a place that is a stop of a walk",
      html: `<div style="max-width:420px;margin:0 auto">${walkStopRowMarkup(walk, 1, walkSummaryText(walk, undefined, 80), icon(walk.icon, "app-icon"), esc)}</div>`,
      classes: [".place-walk-row", ".place-walk-text", ".place-walk-title", ".place-walk-meta", ".place-walk-chev"],
      source: "js/walks.js walkStopRowMarkup()",
      note: "The compact walk tile for a place screen. The whole tile is one link to the walk (44px+ target, focus ring, named by its words); there is no \"See this walk\" text. One unframed badge, never a badge inside a second box.",
    });
  }

  function coinsToEarn() {
    const row = (label, html, aria) => `<div style="display:flex;align-items:center;gap:var(--space-3);flex-wrap:wrap;margin-bottom:var(--space-2)"><span style="min-width:48px">${esc(label)}</span>${html}<code>aria-label="${esc(aria)}"</code></div>`;
    const sizes = ["sm", "md", "lg"].map((size) => row(size, pointsCurrencyEarnHtml(3, { size }), pointsCurrencyEarnLabel(3))).join("");
    const counts = [1, 3, 10].map((n) => row(`+${n}`, pointsCurrencyEarnHtml(n, { size: "md" }), pointsCurrencyEarnLabel(n))).join("");
    const upTo = row("up to", pointsCurrencyEarnHtml(2, { size: "md", upTo: true }), pointsCurrencyEarnLabel(2, { upTo: true }));
    const sentence = `<p style="margin:0">Verify to earn ${pointsCurrencyEarnHtml(2, { size: "sm", prefix: false, className: "community-points-inline" })} once you are within 10m.</p>`;
    demo("coins-to-earn", {
      title: "Sizes, counts, up to and in a sentence",
      html: `${sizes}${counts}${upTo}${sentence}`,
      classes: [".points-earn", ".points-earn--sm", ".points-earn--md", ".points-earn--lg", ".points-earn-coin"],
      source: "js/points-currency.js pointsCurrencyEarnHtml(), pointsCurrencyEarnLabel()",
      note: "Rule: an amount you can earn is always the coin followed by <code>+N</code>, everywhere. Never words (\"3 coins to earn\") and never \"up to\" in view: a range is still <code>+N</code> and says \"up to\" in the accessible name only. Totals already earned are a different display. Inside a sentence that already says \"earn\", pass <code>prefix: false</code> so the accessible name is just \"2 coins\" (never \"earn earn 2 coins\"). Plain-text places (a title, a notification) use <code>pointsCurrencyEarnLabel()</code>. Use the theme toggle above to see it in light and dark.",
    });
  }

  function visitStamp() {
    const replay = '<button type="button" class="button button-ghost button-small" data-ds-replay>Replay the arrival</button>';
    demo("visit-stamp", {
      title: "Once, 20 times, 100 times, with the coin line, and the arrival",
      html: `<div class="visit-stamp-slot">${visitStampHtml(1, 0)}</div><div class="visit-stamp-slot">${visitStampHtml(20, Date.UTC(2026, 2, 14))}</div>`
        + `<div class="visit-stamp-slot">${visitStampHtml(100, Date.UTC(2026, 2, 14))}</div>`
        + `<div class="visit-stamp-slot">${visitStampHtml(1, Date.UTC(2026, 2, 14), { extraHtml: `<span class="visit-stamp-note visit-stamp-earn">Verify this to earn ${pointsCurrencyEarnHtml(2, { prefix: false })}</span>` })}</div>`
        + `<div class="visit-stamp-slot" data-ds-arrival>${visitStampHtml(21, Date.UTC(2026, 2, 14), { from: 20, arrival: true })}</div>${replay}`,
      classes: [".visit-stamp-slot", ".visit-stamp-wrap", ".visit-stamp", ".visit-stamp-ring", ".visit-stamp-ring::before", ".visit-stamp-odo", ".visit-stamp-copy", ".visit-stamp-earn", ".is-arriving"],
      source: "js/visit-log.js visitStampHtml(), visitStampText(), visitWelcomeText()",
      note: "The count of times this phone has been at or close to a place. Ink (<code>--visit-stamp-ink</code>, <code>--accent</code> at the chosen mix) and the panel heading font only; the stamp itself is never a coin or a reward. A veteran tree whose verify still pays has one <code>.visit-stamp-earn</code> line under the bold line (js/community.js). Only a visit recorded while the place is open plays the arrival (about 1.3 s: the stamp lifts in large, lands with an ink ripple and a 2px thud of the stamp's row, the count rolls up, a welcome line fades in), with one light haptic (under reduced motion too, at once). The visible welcome is <code>aria-hidden</code>; the place screen has one persistent <code>role=status</code> region that announces it. Reduced motion shows the final state at once. When the same fix is also the arrival, the sequence starts at once, while the map pin hops (js/arrival.js). The ring is an ink impression: <code>--visit-stamp-noise</code> (a fixed-seed data-URI mask on <code>.visit-stamp-ring::before</code>) gives it an uneven stroke, a rough edge and a few ink dropouts (the same on every render, coverage only, the one ink colour; under forced colours the mask is dropped for a plain ring); the label and count stay clean. The stamp is decorative; the copy beside it carries a text equivalent.",
    });
    const arrival = document.querySelector("[data-ds-arrival]");
    const again = document.querySelector("[data-ds-replay]");
    if (arrival && again) {
      again.addEventListener("click", () => {
        const wrap = arrival.firstElementChild;
        wrap.classList.remove("is-arriving");
        void wrap.offsetWidth;
        wrap.classList.add("is-arriving");
      });
    }
  }

  function stats(towns, walks) {
    const walk = walks && walks[0];
    const chips = [
      `<span class="walk-chip walk-chip--ready"><span class="walk-chip-values">120 m · 2 min</span> ${icon("walking-large", "app-icon walk-icon")}</span>`,
      `<button class="walk-chip walk-chip--ready walk-chip-btn walk-chip-go" type="button" aria-label="Start walking there, 2 minutes"><span class="walk-chip-values">120 m · 2 min</span> ${icon("walking-large", "app-icon walk-icon")}</button>`,
      `<span class="walk-chip walk-chip--pending" role="status" aria-label="Working out walking time"><span class="walk-chip-spinner" aria-hidden="true"></span>${icon("walking-large", "app-icon walk-icon")}</span>`,
      `<span class="walk-chip walk-chip--pending walk-chip--route-pending" role="status"><span class="walk-chip-spinner" aria-hidden="true"></span><span class="walk-chip-values">Working out the walking route\u2026</span></span>`,
      `<span class="walk-chip walk-chip--ready walk-chip--far" role="img" aria-label="Too far away to walk"><span class="walk-chip-values">Too far to walk</span> ${icon("walking-far", "app-icon walk-icon")}</span>`,
      walk ? `<span class="walk-chip walk-chip--ready walk-difficulty-chip">${walkDifficultyIconSvg()}<span class="walk-chip-values">Easy</span></span>` : "",
      walk ? walkStatTiles(walk, undefined, 80).map((tile) => `<span class="walk-chip walk-chip--ready walk-stat" data-walk-stat="${esc(tile.label.toLowerCase())}">${walkStatIconSvg(tile.label)}<span class="walk-stat-text">${/^Stops?$/.test(tile.label) ? `<strong>${esc(tile.value)}</strong> ${esc(tile.label.toLowerCase())}` : `<span class="sr-only">${esc(tile.label)}: </span><strong>${esc(tile.value)}</strong>`}</span></span>`).join("") : "",
      walkCoinChipHtml({ total: 3, coinIconHtml: coinIcon() }),
    ].join("");
    demo("stats", {
      title: "Chips",
      html: frame(`<div class="detail-top-row">${chips}</div>`, { cls: "" }),
      classes: [".walk-chip", ".walk-chip--ready", ".walk-chip-go", ".walk-chip--far", ".walk-chip--pending", ".walk-chip--route-pending", ".walk-difficulty-chip", ".walk-coin-chip", ".walk-stat", "--stat-chip-h", "--stat-chip-radius"],
      source: "js/inspector.js walkInfoHtml(), walkChipPendingHtml(); js/walks.js walkDetailMarkup(), walkStatTiles()",
      note: "Ready, set off (<code>.walk-chip-go</code>: the walking figure of a place or tree as a button, a firmer edge and a 44px hit area, named \"Start walking there, 2 minutes\"), too far (<code>.walk-chip--far</code>: the words Too far to walk with the crossed-out walker and no figure, for a reader too far away; a list says it once above its rows with <code>.walk-far-note</code>), pending (working out the walk), route-pending (<code>.walk-chip--route-pending</code>: the same pending chip with the words \"Working out the walking route\u2026\" while paths and roads load, so a straight-line figure is never shown as a walk), difficulty, coins and the walk figures (stops, distance, time: <code>.walk-stat</code>, the same chip with an icon). Chips pad <code>--space-1</code> by <code>--space-3</code>. On a place page the chip is <code>--stat-chip-h</code> tall with <code>--stat-chip-radius</code> corners.",
    });
    demo("stats", {
      title: "Coin chip",
      html: frame(`<div class="detail-top-row">${walkCoinChipHtml({ total: 1, coinIconHtml: coinIcon() })}${walkCoinChipHtml({ total: 5, coinIconHtml: coinIcon() })}${walkCoinChipHtml({ total: 5, earned: 2, coinIconHtml: coinIcon() })}${walkCoinChipHtml({ total: 5, earned: 5, coinIconHtml: coinIcon() })}${walkCoinChipHtml({ total: 1, coinIconHtml: coinIcon(), className: "walk-coin-chip--bare" })}</div>`, { cls: "" }),
      classes: [".walk-chip", ".walk-coin-chip", ".walk-coin-chip--bare", ".walk-coin-state", ".walk-coin-total-text"],
      source: "js/walks.js walkCoinChipHtml({ total, earned, coinIconHtml })",
      note: "The one coin chip, always the same: the coin then \"+N\" for what a walk or a tree checkpoint can earn (+1 on a tree stop), or \"E of N\" once some is earned, with a ticked coin when all of it is. The caller passes only the total and the amount earned; the title width sets its size and the gap is <code>--space-1</code>. Nothing is drawn when the total is 0. Used on the walk tile, the walk page and each checkpoint. In a stop or checkpoint row add <code>.walk-coin-chip--bare</code>: no fill, border or padding, just the coin and \"+1\" (the row is the tap target, so a bordered chip would read as a button inside a button).",
    });
    demo("stats", {
      title: "Place action row",
      html: frame(`<article class="place-detail"><div class="detail-top-row"><span class="walk-chip walk-chip--ready" data-live-field="distance"><span class="walk-chip-values">275m · 3 min</span> ${icon("walking-large", "app-icon walk-icon")}</span><span class="detail-top-actions"><span class="community-pointer-slot is-shown"><span class="community-pointer-inner"><button type="button" class="community-check-pointer"><span class="community-check-pointer-label">Check</span></button></span></span><a class="detail-map-link detail-map-link--icon" href="#" aria-label="Open in Maps"></a><button type="button" class="detail-map-link detail-map-link--icon" aria-label="Share"></button></span></div></article>`, { cls: "" }),
      classes: [".detail-top-row", ".detail-top-actions", ".walk-chip", ".community-check-pointer", ".detail-map-link--icon", "--stat-chip-radius", "--place-control"],
      source: "js/inspector.js placeDetailMarkup(); css/inspector.css .place-detail .detail-top-row",
      note: "Every control in the row is 40px tall (with a 44px hit area through an invisible <code>::after</code>), shares <code>--stat-chip-radius</code> corners, the <code>--place-control</code> fill and the accent border, and sits 8px from its neighbour. Icon content is centred; every glyph reads about 18-20px: the walker is 24px (--walker-size), Check, Maps and Share 24-32px boxes sized to their artwork. Check shows its label when it fits and collapses to a 40px square otherwise.",
    });
    demo("stats", {
      title: "Walker icon",
      html: frame(`<div style="display:grid;gap:var(--space-3)"><span class="walk-chip walk-chip--ready" style="max-width:220px"><span class="walk-chip-values">173 m · 2 min</span>${icon("walking-large", "app-icon walk-icon")}</span><span class="nearest-walk" style="font-size:1rem"><span class="nearest-walk-values">173 m · 2 min</span>${icon("walking-large", "app-icon walk-icon")}</span></div>`, { cls: "" }),
      classes: [".walk-icon", "--walker-size"],
      source: "js/inspector.js walkInfoHtml(), nearestWalkInfoHtml(); css/map-ui.css .walk-icon; css/base.css --walker-size",
      note: "One walker everywhere (place pill, result rows, static pages): the <code>walking-large</code> artwork in <code>.walk-icon</code>, sized by <code>--walker-size</code> (24px, the figure reads about 20px, level with the 24px Check, Maps and Share glyphs). Never size a walker per screen.",
    });
    if (towns && towns.length) {
      // The category art is the app's own icon for each filter (FILTER_SUBFILTERS_BY_KEY), as the About tab passes it in.
      const art = { pubs: "beer", cafes: "cafe", restaurants: "restaurant", shops: "shop", history: "blue-plaques" };
      // The tiles as the About tab picks them: `counts` by category key (a missing key has none), run through selectTownStatTiles via townStatsMarkup.
      const tiles = (counts, walks, trees) => {
        const defs = TOWN_CATEGORY_DEFS.filter((def) => counts[def.key] > 0);
        const entries = townStatEntries(towns[0], defs.map((def) => ({ def, count: counts[def.key], iconHtml: icon(art[def.key] || "pin") })));
        const frameHtml = townStatsMarkup({ ...towns[0], treeCount: trees }, { stats: entries }, walks, "parish", (value) => esc(value), (name, cls) => icon(name, cls));
        return frame(`<div class="town-about" style="max-width:390px;margin:0 auto">${frameHtml}</div>`);
      };
      const classes = [".town-stats", ".town-stats-list", ".town-stat", ".town-stat-icon", ".town-stat-count", ".town-stat-label", "[data-town-chip]"];
      const source = "js/towns.js townStatsMarkup(), selectTownStatTiles(), townStatEntries(); scripts/sync-town-tree-counts.js";
      demo("stats", {
        title: "Count tiles: the usual six",
        html: tiles({ pubs: 14, cafes: 6, restaurants: 9, shops: 21, history: 76 }, 3, 12506), classes, source,
        note: "Two tiles to a row, each linking to that category's list. Veteran trees, pubs, walks and history sites always lead, in that order; under them come the two other categories with the most places (here shops and restaurants, ties keep the category order). In the left column the count sits over its label, both right-aligned against the category's own art; the right column mirrors it. Veteran trees is not a place category: the tile shows <code>treeCount</code> from <code>data/towns.json</code> (<code>npm run sync:tree-counts</code>) and opens the town's Nearby list with the Trees chip on.",
      });
      demo("stats", {
        title: "Count tiles: a smaller town, still even",
        html: tiles({ pubs: 2, cafes: 1, history: 1 }, 0, 568), classes, source,
        note: "A fixed tile with nothing to count is left out and the next best category takes its place, and the total is always even so the grid has no orphan: here veteran trees, pubs, history sites and the one other category make four. When the count would be odd the last tile is dropped.",
      });
    }
  }

  function detailFields() {
    const fieldIcon = (file, label) => `<img class="detail-field-icon" src="/data/icons/detail/${file}.png" width="36" height="36" alt="" aria-hidden="true">`;
    const labelledRow = (file, label, value) => `<div class="row row--with-icon">${fieldIcon(file, label)}<dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
    const valueRow = (file, value) => `<div class="row row--value-only row--with-icon">${fieldIcon(file, value)}<dd>${esc(value)}</dd></div>`;
    const note = `<p class="details-description details-description--note">${fieldIcon("record-v1", "Note")}<span class="details-description-copy">Local notes and useful context sit in the same padded card as the practical facts.</span></p>`;
    demo("detail-fields", {
      title: "Location facts",
      html: frame(`<article class="place-detail place-detail--landmark">${note}<dl>${labelledRow("address-v1", "Address", "Forest Road, Loughton")}${labelledRow("hours-v1", "Opening hours", "Open today · 09:00–17:00")}${labelledRow("website-v1", "Website", "eppingforest.gov.uk")}</dl></article>`, { cls: "" }),
      classes: [".place-detail", ".details-description--note", ".detail-field-icon", ".row.row--with-icon"],
      source: "js/inspector.js showLandmarkDetails(), detailsHtml(); css/inspector.css",
      note: "The field picture (<code>--row-field-icon</code>, 36px) shares one first column with the note and facts. It stays at the top of its row, and the first line of each label, value and paragraph is centred on it.",
    });
    demo("detail-fields", {
      title: "Value-only facts",
      html: frame(`<article class="place-detail place-detail--landmark"><dl>${valueRow("address-v1", "Forest Road, Loughton")}${valueRow("address-v1", "Hollow Ponds, Leytonstone")}${valueRow("website-v1", "eppingforest.gov.uk")}<div class="row row--value-only"><dd>Confidence: High</dd></div></dl></article>`, { cls: "" }),
      classes: [".row.row--value-only.row--with-icon", ".detail-field-icon"],
      source: "js/inspector.js detailsHtml(rows, { labels: false })",
      note: "Value-only rows keep the same icon column and divider treatment when the field label is omitted. Address and Location share the pin picture; a legend's certainty reads \"Confidence: High\" in the same row form.",
    });
  }

  function filters() {
    const chip = (key, label, ico, on) => `<button class="rail-chip${on ? " is-on" : ""}" type="button" aria-pressed="${on}">${icon(ico)}<span>${esc(label)}</span>${typeof RAIL_CHIP_CHECK === "string" ? RAIL_CHIP_CHECK : ""}</button>`;
    const peek = `<div class="rail-peek-wrap"><div class="rail-peek" role="group" aria-label="Food"><span class="rail-peek-title">${icon("food")}<b>Food</b></span><div class="rail-peek-chips">${chip("pubs", "Pubs", "beer", true)}${chip("cafes", "Cafés", "cafe", false)}${chip("restaurants", "Restaurants", "restaurant", false)}${chip("shops", "Shops", "shop", false)}</div></div></div>`;
    const groups = [["nature", "nature", true, 2], ["food", "food", true, 1], ["transport", "bus", false, 0], ["history", "blue-plaques", true, 1], ["locations", "pin", false, 0], ["events", "event", true, 1]];
    const ico = groups.map(([key, ic, on, n]) => `<button class="rail-ico${on ? " is-on" : ""}${key === "food" ? " is-open" : ""}" type="button" aria-label="${esc(key)}"><span class="rail-ico-disc">${icon(ic)}${on ? `<span class="rail-ico-n" aria-hidden="true"><span class="rail-n-val">${n}</span></span>` : ""}</span></button>`).join("");
    const rail = `<nav class="filter-rail" aria-label="Filter nearby places"><div class="rail-strip"><div class="rail-icons">${ico}<span class="rail-ind" aria-hidden="true"></span></div></div>${peek}</nav>`;
    demo("filters", {
      title: "Category rail with an open group",
      html: frame(rail),
      classes: [".filter-rail", ".rail-ico", ".rail-ico.is-on", ".rail-ico.is-open", ".rail-ico-n", ".rail-peek", ".rail-chip", ".rail-chip.is-on", ".rail-chip-check"],
      source: "js/app.js filterRailHtml(), railChipHtml(); js/categories.js RAIL_CHIP_CHECK",
      note: "Markup written here with the real classes (the function reads live filter state). Chips and group discs are tappable: the pressed look is the real CSS.",
    });
    demo("filters", {
      title: "Inline chips and pills",
      html: frame(`<div class="ds-row"><span class="chip">Base chip</span><span class="walk-chip">3 min walk</span><span class="community-points-chip">+1</span><span class="community-pill">Waiting for others</span><span class="walks-count">45 walks</span><span class="report-location-pill">Near the car park</span></div>`),
      classes: [".chip", ".walk-chip", ".community-points-chip", ".community-pill", ".walks-count", ".report-location-pill"], source: "css/inspector.css",
      note: "<code>.chip</code> is the shared base (inline, centred, heavy type); each variant sets its own size and colour. Every text chip has the same square corner, <code>--stat-chip-radius</code>; circles are for icon discs and the nav coin count.",
    });
  }

  function categoryList() {
    const chip = (label, ico, on) => `<button class="rail-chip${on ? " is-on" : ""}" type="button" aria-pressed="${on}">${icon(ico)}<span>${esc(label)}</span>${typeof RAIL_CHIP_CHECK === "string" ? RAIL_CHIP_CHECK : ""}</button>`;
    const chevron = '<svg class="rail-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    // A group with chips gets the expander; one without (a single type) is a static summary.
    const group = (label, ico, count, on, chips = "", open = false) => {
      const summary = `<span class="category-list-icon">${icon(ico)}</span><span class="category-list-text"><span class="category-list-name">${esc(label)}</span><span class="category-list-count">${count}</span></span>`;
      const head = chips
        ? `<button class="category-list-summary category-list-toggle" type="button" aria-expanded="${open}">${summary}${chevron}</button>`
        : `<div class="category-list-summary">${summary}</div>`;
      return `<div class="category-list-group" role="group" aria-label="${esc(label)}"><div class="category-list-row">${head}<label class="settings-switch"><input type="checkbox" aria-label="Show ${esc(label)}"${on ? " checked" : ""}></label></div>${chips ? `<div class="category-list-chips"${open ? "" : " hidden"}>${chips}</div>` : ""}</div>`;
    };
    const list = group("Nature", "nature", "2 of 3", true, chip("Trees", "tree", true) + chip("Cows", "cow", true) + chip("Ponds & streams", "ponds", false)) +
      group("Food", "food", "1 of 4", true, chip("Pubs & bars", "beer", true) + chip("Restaurants", "restaurant", false) + chip("Cafés", "cafe", false) + chip("Shops", "shop", false), true) +
      group("Stories", "stories", "Off", false, chip("Legends", "ghost", false)) +
      group("Events", "event", "1 of 1", true);
    demo("filters", {
      title: "Category list (a switch per group, types behind an expander)",
      html: frame(`<div class="category-list">${list}</div>`),
      classes: [".category-list", ".category-list-group", ".category-list-row", ".category-list-summary", ".category-list-toggle", ".category-list-icon", ".category-list-text", ".category-list-name", ".category-list-count", ".category-list-chips", ".settings-switch", ".rail-chevron", ".rail-chip"],
      source: "js/onboarding.js mapSetupCategoryListMarkup(); css/onboarding.css",
      note: "The Map setup dialog: one row per group with the Settings switch, inside the onboarding card with one Done button. The name, count and chevron are one button that opens the group's rail chips; a single-type group has none. Only the list scrolls; on a short screen or with large text the heading scrolls with it.",
    });
  }

  function listCta() {
    const row = (name, tagline) => `<li>${townRowMarkup({ slug: name.toLowerCase().replace(/ /g, "-"), name, tagline, iconHtml: icon("nearby") }, esc)}</li>`;
    const list = `<ul class="nearest-list">${row("Loughton", "Forest edge town")}${row("Theydon Bois", "Village green and station")}</ul>`;
    const walks = icon("walks-waymarked", "app-icon");
    demo("list-cta", {
      html: frame(`${list}<div class="ds-stretch">${listCtaMarkup({ href: "/places/", label: "Explore the forest" })}</div><div class="ds-stretch">${listCtaMarkup({ href: "/walks", label: "See all walks", iconHtml: walks })}</div>`),
      note: "Token: <code>--list-cta-glow</code> (css/base.css), a soft, wide halo (80% white in dark theme) for the optional icon, which keeps a dark icon visible on dark surfaces. Spacing is --space-5 above and below.",
      classes: [".list-cta", ".list-cta-link"], source: "css/inspector.css .list-cta; listCtaMarkup() in js/towns.js",
    });
  }

  function buttons() {
    const items = [
      ["Primary (gold)", ".button", `<button class="button" type="button">Enable location</button>`],
      ["Ghost", ".button-ghost", `<button class="button button-ghost" type="button">Not now</button>`],
      ["Skip / text", ".onboarding-skip-btn", `<button class="onboarding-skip-btn" type="button">Not now</button>`],
      ["Small (ghost)", ".button.button-ghost.button-small", `<button class="button button-ghost button-small" type="button">Retry</button>`],
      ["Small (gold)", ".button.button-small", `<button class="button button-small" type="button">Restart now</button>`],
      ["Settings action", ".settings-btn", `<button class="button button-ghost button-small settings-btn" type="button">Map setup</button>`],
      ["Walk primary", ".walk-btn-primary", `<div class="walk-actions"><button class="button walk-btn walk-btn-primary" type="button"><span class="walk-btn-icon-slot" aria-hidden="true">▶</span><span>Start the walk</span></button></div>`],
      ["Walk secondary", ".walk-btn", `<div class="walk-actions"><button class="button button-ghost walk-btn" type="button">Share</button></div>`],
      ["Share action", ".walk-share-action", `<button class="button button-ghost walk-share-action" type="button">Copy link</button>`],
      ["Community send", ".community-send", `<button class="button community-send" type="button">Send report</button>`],
      ["I found it", ".community-add", `<button class="button button-ghost button-small community-add" type="button">+ I found it</button>`],
      ["Show more", ".nearest-more-btn", `<button class="nearest-more-btn" type="button">Show more</button>`],
      ["Disabled", "button:disabled", `<button class="button" type="button" disabled>Sending...</button>`],
    ];
    demo("buttons", {
      html: frame(`<div style="display:grid;gap:var(--space-4)">${items.map(([label, cls, html]) => `<div class="ds-pair"><span class="ds-cap" style="margin:0">${esc(label)} ${code(cls)}</span>${html}</div>`).join("")}</div>`, { cls: "" }),
      classes: items.map((i) => i[1]), source: "css/base.css .button, .button-ghost, .button-small; css/inspector.css; css/onboarding.css",
      note: "One button: 12px corners, at least 44px tall, weight 800. Gold (<code>.button</code>) is the primary action, <code>.button-ghost</code> the quiet one, <code>.button-small</code> the size for lists, cards and settings rows. Other classes on a button are hooks for place and size only. The map's own controls (<code>.recentre-map-button</code> in css/map-ui.css) are drawn below.",
    });

    // The pointer button over the map, held still here. Its crosshair is communityIcon("recentre") (js/community.js), which this page does not load.
    const recentre = '<svg class="recentre-map-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="7.2"/><path d="M12 1.5v3.6M12 18.9v3.6M1.5 12h3.6M18.9 12h3.6"/></svg>';
    const pointer = (attrs, label, inner = "") => `<button type="button" class="recentre-map-button${label ? " is-route" : ""}" style="position:static" ${attrs}>${inner}${recentre}${label ? `<span class="recentre-map-label">${label}</span>` : ""}</button>`;
    const pointers = [
      ["Following you", `aria-label="Recentre map" aria-pressed="true"`, ""],
      ["Map moved", `aria-label="Recentre map" aria-pressed="false"`, ""],
      ["Back to a route", `aria-label="Back to route"`, "Back to route"],
      ["3D navigation offered", `aria-label="Navigate in 3D"`, "3D"],
      ["3D being made ready", `aria-label="Navigate in 3D" aria-busy="true"`, "3D", '<span class="walk-chip-spinner" aria-hidden="true"></span>'],
      ["Navigating in 3D", `aria-label="Back to the flat map"`, "Flat"],
    ];
    demo("buttons", {
      title: "Map pointer button",
      html: frame(`<div style="display:grid;gap:var(--space-4)">${pointers.map(([cap, attrs, label, inner]) => `<div class="ds-pair"><span class="ds-cap" style="margin:0">${esc(cap)}</span><span>${pointer(attrs, label, inner)}</span></div>`).join("")}</div>`, { cls: "" }),
      classes: [".recentre-map-button", ".recentre-map-button.is-route", '.recentre-map-button[aria-busy="true"]'], source: "js/nav.js syncLocationButton(); js/nav-3d.js",
      note: "Where the button has words they say what a tap does, so it is not a pressed or unpressed control then.",
    });
  }

  function treePhotos() {
    // Without the data-tree-* hooks, so the demo's buttons open nothing.
    const still = (html) => html.replace(/ data-tree-[a-z-]+(="[^"]*")?/g, "");
    const thumb = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><rect width="240" height="180" fill="#cfdde0"/><circle cx="120" cy="50" r="70" fill="#5e8550"/><rect x="105" y="60" width="30" height="120" fill="#6b5a4a"/></svg>')}`;
    const section = (photos) => still(treePhotosSectionHtml("demo", "Common Beech", { photos }));
    demo("tree-photos", {
      title: "Section on a tree's page: none yet, and with photos",
      html: frame(`<div class="tree-detail">${section([])}${section([{ id: "a", takenAt: Date.UTC(2026, 9, 12, 12), thumb }, { id: "b", takenAt: Date.UTC(2026, 11, 24, 12), thumb }])}</div>`, { cls: "" }),
      classes: [".tree-photos", ".tree-photo-grid", ".tree-photo", ".tree-photo-date", ".tree-photos-text"], source: "js/tree-photos.js treePhotosSectionHtml(); css/tree-photos.css",
    });
    demo("tree-photos", {
      title: "Camera and photo dialog",
      html: `<dialog class="tree-camera" open style="position:static;height:420px"><div class="tree-camera-top"><button type="button" class="button button-ghost button-small">Cancel</button><h4 class="tree-camera-title">Common Beech</h4></div><div class="tree-camera-view">${TREE_PHOTO_OUTLINE}<p class="tree-camera-hint">Stand back until the trunk fits between the lines</p></div><div class="tree-camera-bar"><button type="button" class="button button-ghost button-small tree-camera-toggle">Hide old</button><button type="button" class="tree-camera-shutter" aria-label="Take photo"></button></div></dialog>`,
      classes: [".tree-camera", ".tree-camera-top", ".tree-camera-view", ".tree-camera-outline", ".tree-camera-hint", ".tree-camera-bar", ".tree-camera-shutter", ".tree-camera-message"], source: "js/tree-photos.js; css/tree-photos.css",
      note: "A native modal dialog filling the screen, dark in both themes. In the app the live camera fills the view behind the outline; the review and photo screens put two <code>.button</code>s in the bar.",
    });
  }

  function sheetsModals(towns) {
    demo("sheets-modals", {
      title: "Sheet (the inspector panel)",
      html: frame(`<ul class="nearest-list"><li><span class="nearest-item"><span class="nearest-icon" aria-hidden="true">${icon("beer")}</span><span class="nearest-content"><span class="nearest-header"><span class="nearest-name">Panel body</span></span><span class="nearest-footer"><span class="nearest-meta">on --surface-panel-body</span></span></span></span></li></ul>`, { header: header({ emojiHtml: icon("epping-forest-sign", "app-icon title-icon title-sign"), title: "A sheet", sub: "Header on --surface-soft" }) }),
      classes: [".inspector", ".inspector-scroll", ".inspector-screen", ".inspector-body", ".inspector-drag-handle"], source: "app.html #inspector; css/inspector.css",
      note: "On a phone the sheet docks to the bottom of the map with a drag handle (max-width 760px); on desktop it is a card at the right. Here it flows on the page.",
    });
    const row = (cells, cls = "") => `<li class="departure-item${cls}">${cells}</li>`;
    const go = (cells) => `<li class="departure-item has-go"><button class="departure-go" type="button">${cells}<span class="town-row-chevron" aria-hidden="true">›</span></button></li>`;
    const due = (time) => `<span class="departure-time${time === "Due" ? " due" : ""}">${time}</span>`;
    const name = (text) => `<span class="departure-direction">${text}</span>`;
    const head = (title, sub) => `<div class="inspector-title-section panel-header"><span class="inspector-title-emoji" aria-hidden="true">${icon("bus")}</span><div class="inspector-title-copy"><h2 class="transit-title">${title}</h2><p class="type">${sub}</p></div><span class="inspector-header-action"><button class="button button-ghost button-small" type="button">Close</button></span></div>`;
    demo("sheets-modals", {
      title: "Bus, stop and train panel",
      html: frame(`<div class="departures-section transit-board"><p class="departures-note departures-note--lead">Bus position estimated from TfL arrival times at about 18 km/h, not GPS. It can lag.</p><h3 class="detail-section-heading departures-heading">Stops</h3><ul class="departures-list departures-list--stops">${row(`${name("Debden Station")}${due("")}`, " is-passed")}${go(`${name("The Broadway")}${due("Due")}`)}${go(`${name("Loughton Station")}${due("6 min")}`)}</ul><h3 class="detail-section-heading departures-heading">Buses due</h3><ul class="departures-list">${go(`<span class="departure-line">20</span>${name("Debden")}${due("4 min")}`)}</ul><p class="departures-note">Live from Transport for London. Times can change.</p></div>`, { header: head("Bus 20", "To Debden") }),
      classes: [".transit-screen", ".transit-title", ".departures-list--stops", ".departure-go", ".departure-item.is-passed", ".departures-note", ".departures-note--lead"], source: "js/transit.js; css/inspector.css",
      note: "Takes the place of the sheet's screen while open (<code>.inspector.is-transit</code>). A row that leads somewhere is a <code>.departure-go</code> button with a chevron; times count down. A bus's panel leads with a <code>.departures-note--lead</code> saying its position on the map is an estimate.",
    });
    const now = Date.now();
    const arriving = (mode, lineId, label, direction, minutesAway, vehicleId) => ({ mode, lineId, line: label, direction, minutesAway, vehicleId, due: minutesAway === 0 });
    const board = StationCard.boardHtml("Leytonstone", { fetchedAt: now, departures: [arriving("tube", "central", "Central", "Epping", 0, "a"), arriving("bus", "145", "145", "Dagenham", 2, "b"), arriving("overground", "weaver", "Weaver", "London Liverpool Street", 4, "c")] }, { now });
    const stationCard = StationCard.cardHtml("Leytonstone", { mapHref: "#sheets-modals" })
      .replace(/(<div class="station-board" data-station-board>)[\s\S]*?(<\/div><p class="station-card-note">)/, `$1${board}$2`);
    demo("sheets-modals", {
      title: "Station card",
      html: frame(stationCard),
      classes: [".station-card", ".station-board", ".station-board-live", ".departure-line--bus", ".departure-mode", ".station-card-map"],
      source: "js/station-card.js; css/inspector.css",
      note: "A station's page. The board marks a bus with <code>--bus-red</code>, and says Live, with a dot, only while its answer is fresh.",
    });
    // The age and girth sheet, drawn open in place; in the app it is a modal dialog (top layer) opened by the info button.
    demo("sheets-modals", {
      title: "Age and girth info sheet",
      html: frame(`<div class="tree-embedded"><dialog class="tree-age-info" open style="position:static"><div class="tree-age-info-grab" aria-hidden="true"></div><div class="tree-age-info-inner"><div class="tree-age-info-head"><span class="tree-age-info-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5"/><path d="M12 7.6v.2"/></svg></span><h3 class="tree-age-info-title">How we work out age and girth</h3></div><p>Girth is the distance around the trunk, as recorded in the veteran tree register.</p><form method="dialog"><button class="button button-ghost tree-age-info-close">Close</button></form></div></dialog></div>`),
      classes: [".tree-age-info", ".tree-age-info-head", ".tree-age-info-icon", ".button-ghost", ".tree-age-info-close"], source: "js/inspector.js treeAgeInfoButtonHtml(); css/inspector.css",
      note: "A native modal dialog that rises from the bottom, opened by the question-mark button beside Estimated age.",
    });
    // The overlay, card and cross come from the app's builder; here they sit in a frame, so they are not a real dialog.
    const modal = uiModalCard({ id: "", overlayClass: "badge-moment-overlay", cardClass: "badge-moment-card" });
    for (const name of ["id", "aria-modal", "aria-labelledby", "aria-describedby"]) modal.overlay.removeAttribute(name);
    modal.overlay.setAttribute("role", "presentation");
    modal.card.innerHTML = `${modal.close.outerHTML}<div class="badge-moment-scroll"><p class="badge-moment-eyebrow">New badge</p><div class="badge-moment-visual">${fixUrls('<img src="data/icons/badges/first-check-192.png" alt="" width="80" height="80">')}</div><h2 class="badge-moment-title">First check</h2><p class="badge-moment-body">You checked your first tree.</p></div>` +
      `<div class="badge-moment-actions"><button class="button" type="button">Keep exploring</button></div>`;
    modal.overlay.append(modal.card);
    const card = modal.overlay.outerHTML;
    demo("sheets-modals", {
      title: "Modal card (new badge)",
      html: `<div class="ds-modal">${card}</div>`,
      classes: [".onboarding-overlay", ".onboarding-card", ".onboarding-close", ".badge-moment-card", ".badge-moment-title", ".badge-moment-actions"],
      source: "js/ui.js uiModalCard(), uiModalBehaviour(); filled by js/badge-moment.js, js/beta-notices.js, js/community.js",
      note: "Other modals reuse the same overlay and card: map setup (js/onboarding.js), the town picker (js/town-sheet.js openTownPicker) and permission asks (js/permission-asks.js).",
      bare: true,
    });
  }

  function headings() {
    demo("headings", {
      title: "Panel section heading",
      html: frame(`<h3 class="detail-section-heading">Places close by</h3><h3 class="detail-section-heading">Nearest</h3><h3 class="detail-section-heading">Stops along the way</h3><h3 class="detail-section-heading">Neighbouring places</h3>`),
      classes: [".detail-section-heading"], source: "css/inspector.css; used by js/towns.js, js/walks.js, js/inspector.js",
      note: "Small caps ink, a trailing hairline, 20px above and 8px below. The level (h2 or h3) follows the page's outline; the look does not change.",
    });
    demo("headings", {
      title: "The shared base and the other headings",
      html: frame(`<h3 class="section-heading">Base heading</h3><h3 class="detail-section-heading departures-heading">Next departures</h3><div class="nearby-heading"><strong>12 results</strong></div><h3 class="detail-section-heading walk-start-heading">Getting to the start</h3><div class="community-walks-heading"><h3 class="detail-section-heading">Your walks</h3><span class="walks-count">2 started · 1 done</span></div>`),
      classes: [".section-heading", ".departures-heading", ".nearby-heading", ".walk-start-heading", ".community-walks-heading"], source: "css/inspector.css; js/app.js (departures), js/map-search.js, js/walks.js, js/community.js",
      note: "<code>.section-heading</code> (muted, heavy capitals) is the base of <code>.detail-section-heading</code>, which departures, Getting to the start and Your walks use too. Only the result count has its own look.",
    });
  }

  const BADGES = ["first-check", "ten-checks", "fifty-checks", "tree-finder", "week-streak", "second-opinion", "place-spotter", "epping-plaque-hunter", "loughton-plaque-hunter", "plaque-completist"];

  function shieldsBadges(towns, walks) {
    if (towns && towns.length) {
      const signs = towns.map((t) => `<div class="ds-pair" style="justify-items:center;text-align:center"><span class="town-sheet-icon" style="display:inline-block">${icon(t.signpost || "epping-forest-sign", "app-icon title-icon")}</span><span class="ds-cap" style="margin:0">${esc(t.name)}</span></div>`).join("");
      demo("shields-badges", {
        title: "Town signs (shields)",
        html: `<div class="ds-row" style="gap:var(--space-4)">${signs}</div>`,
        classes: [".town-sheet-icon", ".title-sign", ".walk-place-shield"], source: "data/icons/town-*-sign.png via js/categories.js appIconHtml()",
        note: "The sign with its post heads a panel; the <code>-no-post</code> variant sits in rows and buttons (<code>townButtonIconName()</code>).",
      });
      demo("shields-badges", {
        title: "Town badges on a walk",
        html: frame(walkPlacesMarkup(towns.slice(0, 3).map((t) => ({ name: t.name, href: `/places/${t.slug}/`, iconHtml: icon(townButtonIconName(t.signpost) || t.signpost, "app-icon") })), esc)),
        classes: [".walk-place-tile", ".walk-place-shield", ".nearest-item"], source: "js/walks.js walkPlacesMarkup()",
      });
    }
    const plaques = [1, 2, 3, 4, 5].map((n) => walkStopBadgeMarkup(n, n < 3, esc, "walk-stop-num")).join("");
    demo("shields-badges", {
      title: "Walk stop plaques",
      html: `<div class="ds-row" style="gap:var(--space-3)">${plaques}</div>`,
      classes: [".walk-stop-num", ".walk-stop-num.is-reached", ".walk-stop-check"], source: "js/walks.js walkStopBadgeMarkup()", note: "Stops 1 and 2 reached, 3 to 5 not yet. Past stop 20 the blank plaque carries its number.",
    });
    const pill = (n, zero) => `<span class="ds-pair" style="justify-items:center"><span class="nav-points" style="position:static;transform:none"><span class="nav-points-body${zero ? " is-zero" : ""}"><span class="nav-points-coin-slot" aria-hidden="true">${coinIcon()}</span><span class="nav-points-num" aria-hidden="true">${n}</span></span></span><span>${zero ? "Zero" : n > 99 ? "Three digits" : "Some coins"}</span></span>`;
    demo("shields-badges", {
      title: "Points count (above the Community tab)",
      html: `<div class="ds-row" style="gap:var(--space-5)">${pill(0, true)}${pill(12)}${pill(248)}</div>`,
      classes: [".nav-points", ".nav-points-body", ".nav-points-body.is-zero", ".nav-points-coin-slot", ".nav-points-num"], source: "css/inspector.css .nav-points; js/points-hud.js",
      note: "The coin total in a pill over the Community tab: 24px tall, <code>--space-2</code> side padding, a 16px coin, digits at 0.95rem (held to 16px) in weight 800 with tabular numerals so they do not jitter while counting. It grows from a circle to a pill with more digits, and rests muted at zero.",
    });
    if (walks && walks.length) {
      demo("shields-badges", {
        title: "Walk badges",
        html: `<div class="ds-row" style="gap:var(--space-3)">${walks.slice(0, 6).map((w) => `<span class="ds-pair" style="justify-items:center"><span style="display:inline-block;width:64px;height:64px">${icon(w.icon, "app-icon")}</span><span class="ds-cap" style="margin:0;max-width:96px;text-align:center">${esc(w.title)}</span></span>`).join("")}</div>`,
        classes: [".walk-card-icon", ".walk-title-icon"], source: "data/walks.json icon ids via appIconHtml()",
      });
    }
    const chips = BADGES.map((id) => `<button type="button" class="community-badge-chip has-art" aria-label="${esc(id)}"><img src="data/icons/badges/${id}-96.png" alt="" aria-hidden="true" width="40" height="40" draggable="false"></button>`).join("");
    demo("shields-badges", {
      title: "Achievement and collection badges",
      html: frame(`<span class="community-badge-chips" role="group" aria-label="Badges earned" style="flex-wrap:wrap">${chips}</span>`, { cls: "" }),
      classes: [".community-badge-chips", ".community-badge-chip.has-art", ".community-badge-medal", ".community-badge-item.is-earned"], source: "js/community.js communityBadgeChipsHtml(), communityBadgeImageHtml()",
      note: "Check, streak and plaque-collection badges (js/collections.js). A badge without artwork shows a line icon on a ringed disc.",
    });
    demo("shields-badges", {
      title: "Coin",
      html: `<div class="ds-row">${coinIcon().replace('width="22" height="22"', 'width="48" height="48"')}<span class="ds-cap" style="margin:0">${esc(typeof pointsCurrencyPhrase === "function" ? pointsCurrencyPhrase(3) : "3 coins")}</span></div>`,
      classes: [".walk-coin-img"], source: "js/points-currency.js pointsCurrencyImageSrc(), pointsCurrencyPhrase()",
    });
  }

  // ---- Icons -------------------------------------------------------------------------------------------------------
  // Built from design-system/icon-inventory.json (generated by scripts/generate-icon-inventory.js) and design-system/icon-catalogue.js
  // (hand-written groups, inline SVG markup and emoji). Each icon is shown on two panels, --surface and --ink, so it is seen on both
  // a light and a dark ground in either theme.

  function iconPanels(inner, cls = "") {
    return `<div class="ds-icon-panels${cls ? " " + cls : ""}"><span class="ds-icon-panel ds-icon-on-surface">${inner}</span><span class="ds-icon-panel ds-icon-on-ink">${inner}</span></div>`;
  }
  const iconImg = (file, label) => `<img data-lazy src="/${esc(file)}" alt="${esc(label)}" loading="lazy" decoding="async">`;
  function usedInHtml(row) {
    const list = row.usedIn || [];
    const built = !list.length && row.usedInBuilt && row.usedInBuilt.length ? row.usedInBuilt : [];
    if (!list.length && !built.length) return `<p class="ds-cap ds-icon-used">Used in: no direct reference found (named at run time or not yet used)</p>`;
    const files = list.length ? list : built;
    const label = list.length ? `Used in ${list.length} file${list.length === 1 ? "" : "s"}` : `Name built in ${built.length} file${built.length === 1 ? "" : "s"}`;
    return `<details class="ds-icon-used"><summary>${esc(label)}</summary><ul>${files.map((f) => `<li>${code(f)}</li>`).join("")}</ul></details>`;
  }
  function iconCard(row) {
    const sizes = row.kind === "family" ? `${row.count} file${row.count === 1 ? "" : "s"} · ${row.sizes.join(", ")}` : (row.width ? `${row.width} × ${row.height} px` : "SVG");
    const title = row.kind === "family" ? row.name : row.slugs[0] || row.name;
    if (row.gallery && row.members) {
      const thumbs = row.members.map((m) => `<img data-lazy src="/${esc(m.file)}" alt="${esc(m.slug || m.file)}" title="${esc(m.slug || m.file)}" loading="lazy" decoding="async">`).join("");
      return `<li class="ds-icon-card ds-icon-wide"><div class="ds-icon-name">${code(row.file + "/")}</div>${iconPanels(`<span class="ds-icon-thumbs">${thumbs}</span>`)}<p class="ds-cap">${esc(sizes)}</p>${usedInHtml(row)}</li>`;
    }
    const file = row.kind === "family" ? row.preview : row.file;
    const extra = row.slugs.length > 1 ? `<p class="ds-cap">Also: ${row.slugs.slice(1).map(code).join(" ")}</p>` : "";
    return `<li class="ds-icon-card" data-icon="${esc(row.id)}"><div class="ds-icon-name">${code(title)}</div>${iconPanels(iconImg(file, title))}<p class="ds-cap">${esc(row.kind === "family" ? row.name + " · " : "")}${esc(sizes)}</p>${extra}${usedInHtml(row)}</li>`;
  }
  function svgCard(entry) {
    return `<li class="ds-icon-card${entry.wide ? " ds-icon-wide" : ""}" data-icon="${esc(entry.id)}"><div class="ds-icon-name">${code(entry.name)}</div>${iconPanels(entry.svg, "is-svg" + (entry.wide ? " is-wide" : ""))}<p class="ds-cap">Inline SVG · ${esc(entry.size)} · ${code(entry.source)}</p><p class="ds-cap">${esc(entry.where)}</p></li>`;
  }
  function emojiCard(entry) {
    return `<li class="ds-icon-card" data-icon="${esc(entry.id)}"><div class="ds-icon-name">${code(entry.name)}</div>${iconPanels(`<span class="ds-icon-emoji" aria-hidden="true">${esc(entry.glyph)}</span>`)}<p class="ds-cap">Emoji · ${code(entry.source)}</p><p class="ds-cap">${esc(entry.where)}</p></li>`;
  }

  function icons(inventory) {
    const catalogue = window.IconCatalogue;
    if (!hosts.icons) return;
    if (!catalogue || !inventory) { placeholder("icons", "Icons", [], "design-system/icon-inventory.json", "The icon inventory could not be loaded. Run node scripts/generate-icon-inventory.js and reload."); return; }
    for (const group of catalogue.groups) {
      const rows = inventory.icons.filter((r) => r.group === group.id);
      const svgs = catalogue.inlineSvgs.filter((e) => e.group === group.id);
      const emojis = catalogue.emoji.filter((e) => e.group === group.id);
      const total = rows.reduce((n, r) => n + (r.kind === "family" ? r.count : 1), 0) + svgs.length + emojis.length;
      if (!total) continue;
      const excluded = group.id === "ui-glyphs" ? catalogue.excluded.map((e) => `<p class="ds-cap">Not catalogued: ${code(e.source)}. ${esc(e.reason)}</p>`).join("") : "";
      const html = `<p class="ds-lead">${esc(group.purpose)}</p><p class="ds-icon-where"><strong>Where used.</strong> ${esc(group.whereUsed)}</p>` +
        `<ul class="ds-icon-grid">${rows.map(iconCard).join("")}${svgs.map(svgCard).join("")}${emojis.map(emojiCard).join("")}</ul>${excluded}`;
      const figure = demo("icons", { title: `${group.title} (${total})`, html, bare: true, source: "design-system/icon-catalogue.js" });
      // demo() makes lazy images eager so component screenshots paint in full; thousands of icons here stay lazy.
      if (figure) figure.querySelectorAll("img[data-lazy]").forEach((img) => { img.loading = "lazy"; img.decoding = "async"; });
    }
  }

  function states() {
    demo("states", {
      title: "Loading: Nearby skeleton",
      html: frame(uiNearbySkeletonHtml()),
      classes: [".nearby-skeleton", ".nearby-skel-rail", ".nearby-skel-row", ".nearby-skel-icon", ".nearby-skel-line", ".skel"], source: "js/ui.js uiNearbySkeletonHtml(), used by js/inspector.js nearbySkeletonHtml()",
      note: "Rows shimmer until position and data settle (still under reduced motion).",
    });
    const rows = uiNearbySkelListHtml([74, 58]);
    demo("states", {
      title: "Loading: finding your location",
      html: frame(`<p class="nearby-locating-inline" role="status">Finding your location…</p>${rows}`),
      classes: [".nearby-locating-inline"], source: "js/inspector.js nearbyLocatingLineHtml()",
      note: "One muted line above the list while a location request is pending. The list below it stays on screen.",
    });
    demo("states", {
      title: "Loading: finding your location, still looking",
      html: frame(`<div class="nearby-locating-inline nearby-locating-inline--slow"><p>Still looking for your location…</p><p class="nearby-locating-hint">Check that location is allowed for this site and switched on for your device. Or continue to see places near High Beach.</p><div class="nearby-locating-actions"><button class="button" type="button">Try again</button><button class="button button-ghost" type="button">Continue without location</button></div></div>${rows}`),
      classes: [".nearby-locating-inline--slow", ".nearby-locating-hint", ".nearby-locating-actions", ".button", ".button-ghost"], source: "js/inspector.js nearbyLocatingLineHtml()",
      note: "After 8 s with no answer the same line says it is still looking. Try again asks again; Continue without location stops the request. The list stays on screen throughout.",
    });
    const steps = ["Places &amp; landmarks", "Paths &amp; trails", "Forest boundaries"].map((label, i) => `<li class="loading-step ${["done", "active", "pending"][i]}"><span class="step-icon" aria-hidden="true"></span><span class="step-label">${label}</span></li>`).join("");
    demo("states", {
      title: "Loading: first-load card",
      html: `<div class="loading-card" style="position:static;margin:0 auto"><div class="loading-brand">${fixUrls('<img class="loading-logo" src="data/icons/trees/logo.png" alt="" width="36" height="36">')}<strong>Epping Forest Finds</strong></div><div class="loading-progress"><div class="loading-progress-bar" style="width:55%"></div></div><ul class="loading-steps">${steps}</ul></div>`,
      classes: [".loading-card", ".loading-progress-bar", ".loading-step", ".step-icon", ".step-label"], source: "app.html #loadingOverlay; css/loading.css",
      note: "Step states are <code>pending</code>, <code>active</code> and <code>done</code>.",
    });
    demo("states", {
      title: "Loading: a map on its way",
      html: `<div style="position:relative;height:88px"><div class="map-wait-pill is-there" role="status"><div class="map-wait-words">Growing the forest</div><div class="map-wait-bar" style="--share:0.62"></div></div></div><div style="position:relative;height:104px"><div class="map-wait-pill is-there" role="status"><div class="map-wait-words">Slow signal, but it's growing. The list of places is ready</div><div class="map-wait-bar" style="--share:0.24"></div></div></div>`,
      classes: [".map-wait-pill", ".map-wait-words", ".map-wait-bar"], source: "js/places-map.js placesMapWake(); css/map-ui.css",
      note: "Over a map whose picture stands there already while the live one is on its way. It comes after 0.7 s, so a quick one says nothing, and changes its words after 8 s. The line is what has really arrived (<code>--share</code>); a screen reader hears the words only.",
    });
    demo("states", {
      title: "Empty",
      html: frame(`<p class="empty">No pubs found in this place.</p>${uiEmptyStateHtml({ className: "walks-empty", title: "No walks to show yet.", hintHtml: "Walks will appear here as soon as they are ready.", actionsHtml: '<button class="button button-ghost button-small walks-empty-pick" type="button">Choose another place</button>' })}${uiEmptyStateHtml({ className: "community-empty", title: "No reports yet", hintHtml: "Open a tree or a place and tap “Help check”." })}${uiEmptyStateHtml({ title: "No matches", hintHtml: "Nothing on the map matches “zzzz”." })}<p class="empty departures-empty">No departures in the next few minutes.</p><p class="empty community-empty-filter">Nothing needs attention.</p>${uiEmptyStateHtml({ className: "nearby-too-far", title: "You're a bit far from the forest", hintHtml: "Nearby shows what's within a walk of you. Come back when you're closer, or look round the towns and forest now.", actionsHtml: '<a class="button button-small" href="#">Explore the forest</a>' })}<p class="source-note walk-far-note">${icon("walking-far", "app-icon walk-icon")} Too far away to walk</p>`),
      classes: [".empty", ".empty-state", ".empty-state-icon", ".empty-state-title", ".empty-state-hint", ".empty-state-actions", ".nearby-too-far", ".walk-far-note", ".walks-empty", ".departures-empty", ".community-empty-filter"], source: "js/ui.js uiEmptyStateHtml(); js/app.js, js/community.js, js/map-search.js",
      note: "<code>uiEmptyStateHtml()</code> is the one empty screen (walks, Community reports, search, Nearby far from the forest): the forest sign at 64px, a bold title, a muted hint and any action. <code>.empty</code> is the base of a text-only empty line inside a screen.",
    });
    demo("states", {
      title: "Loading: the placeholder",
      html: frame(`<span class="nearby-skel-line skel" style="width:70%"></span><span class="nearby-skel-line nearby-skel-line--short skel"></span><span class="community-skel-text"></span>`),
      classes: [".skel", ".nearby-skel-line", ".community-skel-text"], source: "css/inspector.css; js/inspector.js nearbySkeletonHtml(), js/walks.js walksSkeletonHtml(), js/community.js",
      note: "<code>.skel</code> is the one shimmer (still under reduced motion). Nearby, Walks and Community use the same default pair; <code>--skel-base</code> and <code>--skel-glint</code> can retune it.",
    });
    demo("states", {
      title: "Error and notice",
      html: frame(`<div class="town-notice" role="status"><p>Walks couldn't be loaded.</p><button class="button button-ghost button-small walks-retry" type="button">Retry</button></div><p class="empty">Could not fully load map data. Try a hard refresh.</p>`),
      classes: [".town-notice", ".walks-retry", ".empty"], source: "js/app.js (walks and towns notices, boot error)",
      note: "A failure says what happened and, where a retry can help, offers it. Errors use <code>--status-error</code> for emphasis only; the text is plain.",
    });
  }

  function freeText(towns) {
    const town = towns && towns.find((t) => t.story && t.story.text);
    const text = town ? townStoryHtml(town.story, esc) : "A short passage of prose sits here, set in the panel's reading type, with room at each side.";
    const figure = town ? townFigureMarkup(town, esc, icon) : "";
    const withPicture = townFreeTextMarkup(text, figure);
    demo("free-text", {
      title: "With a picture set in, and without",
      html: `<div class="ds-cols"><div class="ds-pair">${frame(`<div class="town-about">${withPicture}</div>`)}</div><div class="ds-pair">${frame(`<div class="town-about"><p class="free-text">${text}</p></div>`)}</div></div>`,
      classes: [".free-text", ".free-text-figure"], source: "css/inspector.css .free-text; js/towns.js townAboutMarkup()",
      note: "Padding is the panel's 16px plus <code>--panel-text-inset</code> (17px, the same as the monarch box's border plus padding, so their text edges line up) and <code>--space-3</code> above and below, with 1.7 line height; the picture floats at the top right with a <code>--space-3</code> gap to the words, which wrap on its left; a story is at most 40 words. Type is pinned (size, leading, kerning, smoothing) so desktop and phone render alike.",
    });
  }

  function monarch(towns) {
    const town = towns && towns.find((t) => t.royal);
    if (!town) { placeholder("monarch", "Monarch box", [".town-royal", ".tree-history-badge"], "js/towns.js townRoyalMarkup()", "data/towns.json could not be loaded."); return; }
    demo("monarch", {
      html: frame(`<div class="town-about">${townRoyalMarkup(town, esc, icon)}</div>`),
      classes: [".town-royal", ".town-royal-fact", ".town-royal-year", ".town-royal-aside", ".town-royal-spacer", ".tree-history-badge"], source: "js/towns.js townRoyalMarkup()",
      note: `Real data for ${esc(town.name)}: one sentence with the year in bold, slightly larger text inline, and the monarch's portrait on its round badge at the bottom left (mirrored so the monarch faces the words), the text wrapping around it.`,
    });
    demo("monarch", {
      title: "Place era badge",
      html: frame(`<div class="tree-measurement-story place-era"><div class="tree-measurements"><dl><div class="row"><dt>From</dt><dd>1933</dd></div></dl></div><div class="tree-history"><p>In George V's reign.</p><span class="tree-history-badge"><span class="tree-history-disc"></span><span class="tree-history-shine"></span><span class="tree-history-ring"></span><span class="tree-history-clip">${icon("monarch-george-v", "tree-history-icon tree-history-portrait")}</span></span></div></div>`),
      classes: [".tree-measurement-story", ".place-era", ".tree-history", ".tree-history-badge"], source: "js/inspector.js placeEraHtml()",
      note: "On a place card whose connection to a year is sourced: the tree story card with one From row. Before 1066 the badge gives way to the history scroll at the same size.",
    });
  }

  function sources(towns) {
    const town = towns && towns.find((t) => t.story && (t.story.sources || []).length);
    const real = town ? town.story.sources.map((x) => ({ url: x.url, title: x.label })) : [];
    const classes = [".sources-block", ".sources-heading", ".sources-list", ".sources-row", ".sources-row-title", ".sources-row-host"];
    const source = "js/shared.js sourcesSectionHtml()";
    demo("sources", {
      title: "One source",
      html: frame(sourcesSectionHtml([{ url: "https://example.org/history", title: "A history of the parish" }])),
      classes, source,
      note: "One component for every Sources block: place pages, named trees and town About tabs. Each row is at least 44px tall and opens in a new tab.",
    });
    demo("sources", {
      title: "Several sources",
      html: frame(sourcesSectionHtml(real.length > 1 ? real : [{ url: "https://example.org/a", title: "A source page" }, { url: "https://www.example.org/two", title: "Another source" }, { url: "https://example.org/three" }])),
      classes, source,
      note: real.length > 1 ? `Real data for ${esc(town.name)}.` : "The example.org links are sample targets.",
    });
    demo("sources", {
      title: "External links",
      html: frame(sourcesSectionHtml([{ url: "https://example.org/web", title: "Official website" }], { heading: "External links", kind: "links" })),
      classes, source,
      note: "The same block with the link icon, for a place's own website and pages.",
    });
  }

  function neighbours(towns) {
    const town = towns && towns[0];
    if (!town) { placeholder("neighbours", "Neighbouring places", [".town-neighbours"], "js/towns.js townNeighboursMarkup()", "data/towns.json could not be loaded."); return; }
    const near = townNeighbours(town, towns).map((o) => ({ slug: o.slug, name: o.name, tagline: townTagline(o), signpost: townButtonIconName(o.signpost) || o.signpost }));
    demo("neighbours", {
      html: frame(`<div class="town-about">${townNeighboursMarkup(town, { neighbours: near, headingLevel: 2 }, esc, (name, cls) => icon(name, cls))}</div>`),
      classes: [".town-neighbours", ".detail-section-heading", ".nearest-item.town-neighbour"], source: "js/towns.js townNeighboursMarkup(), townNeighbours()",
      note: `Real neighbours of ${esc(town.name)} from data/towns.json.`,
    });
    demo("neighbours", {
      title: "Located in (place to town)",
      html: frame(townLocatedInMarkup(town, icon(townButtonIconName(town.signpost) || town.icon || "nearby"), esc)),
      classes: [".detail-section-heading", ".nearest-list", ".nearest-item.town-row"], source: "js/towns.js townLocatedInMarkup(), townRowMarkup()",
    });
  }

  function onboarding() {
    const card = `<div class="onboarding-overlay filter-setup" role="presentation"><div class="onboarding-card"><button class="onboarding-close" type="button" aria-label="Close map setup">×</button>` +
      `<div class="onboarding-content"><div class="onboarding-step-heading"><h2 class="onboarding-step-title">What would you like to see?</h2></div><p class="onboarding-step-subtitle">Choose what appears on the map and in your Nearby list.</p></div>` +
      `<div class="onboarding-actions"><p class="onboarding-hint" role="status"></p><button class="button" type="button">Done</button></div></div></div>`;
    const nothingPicked = card
      .replace('role="status"></p>', 'role="status">Pick at least one</p>')
      .replace('type="button">Done', 'type="button" disabled>Done');
    demo("onboarding", {
      html: `<div class="ds-modal">${card}</div><div class="ds-modal">${nothingPicked}</div>`,
      classes: [".onboarding-card", ".onboarding-close", ".onboarding-content", ".onboarding-step-heading", ".onboarding-step-title", ".onboarding-step-subtitle", ".onboarding-actions", ".onboarding-hint"],
      source: "js/onboarding.js, css/onboarding.css",
      note: "The Map setup shell. Its content is the category list under Filter chips. With nothing picked (second card) Done is disabled and .onboarding-hint, a polite live region that takes no room while empty, says why.",
      bare: true,
    });
  }

  function structures() {
    const screens = [
      ["Map", "/nearby", "The canvas map with the nav bar and the sheet over it: everything else sits on this."],
      ["Nearby", "/nearby", "The sheet's default: the category rail and the nearest places as row tiles."],
      ["Place panel", "/nearby/#place=id:1", "A selected place or tree: header, distance chip, facts, sources and Part of its town."],
      ["Town panel", "/places/loughton/", "A town's About, Nearby and Walks tabs under the town sign."],
      ["Places", "/places/", "Every town as a row tile."],
      ["Walk list", "/walks", "All walks as map-preview tiles with progress."],
      ["Walk detail", "/walks/save-the-forest", "A walk's figures, Start button, stops and the places it passes."],
      ["Stop view", "/walks/save-the-forest#stop-1", "One stop of a walk: plaque, name, a fact and the way on."],
      ["Settings", "/settings", "Walking radius, appearance, map setup and updates."],
      ["Community", "/community", "Points, rank, badges and your finds."],
      ["Feedback", "/feedback", "Report a problem or a missing place."],
    ];
    demo("structures", {
      html: `<ul class="ds-structures">${screens.map(([name, href, line]) => `<li><a href="${esc(href)}">${esc(name)}</a><span>${esc(line)}</span></li>`).join("")}</ul>`,
      bare: true, source: "spec/spec-data-rendering.md; netlify.toml routes",
      note: "Links open the live app. Some screens need the walks or Community beta on that device.",
    });
  }

  // ---- Screens and notices drawn by the app's own render functions -------------------------------------------------
  // Banners and the nav bar are cloned from app.html; everything else comes from the sandboxed stage
  // (design-system/stage.js), which runs the real render functions with sample data.

  async function appDocument() {
    try {
      const response = await fetch("/app.html");
      return response.ok ? new DOMParser().parseFromString(await response.text(), "text/html") : null;
    } catch { return null; }
  }

  function chrome(app, selector, adjust) {
    const node = app && app.querySelector(selector);
    if (!node) return `<p class="ds-placeholder" data-ds-failed="${esc(selector)}">${esc(selector)} was not found in app.html.</p>`;
    const clone = node.cloneNode(true);
    clone.removeAttribute("hidden");
    if (adjust) adjust(clone);
    return `<div class="ds-chrome">${clone.outerHTML}</div>`;
  }

  async function appScreens(app) {
    const game = window.DsGamification;
    const points = (total) => (nav) => {
      const pill = nav.querySelector("#navPoints");
      pill.hidden = false;
      pill.querySelector(".nav-points-coin-slot").innerHTML = pointsCurrencyIconHtml("nav-points-coin", 14);
      pill.querySelector(".nav-points-body").classList.remove("is-zero");
      pill.querySelector(".nav-points-num").textContent = String(total);
      pill.querySelector(".nav-points-text").textContent = pointsCurrencyPhrase(total);
    };
    demo("nav-bar", { title: "On Nearby", html: chrome(app, ".inspector-actions"), classes: [".inspector-actions", ".nav-content", ".nav-icon", ".nav-label", ".screen-active"], source: "app.html .inspector-actions" });
    demo("nav-bar", { title: "With a coin total", html: chrome(app, ".inspector-actions", points(12)), classes: [".nav-points"], source: "app.html #navPoints; js/points-hud.js" });

    demo("search", { title: "Before typing", html: frame(await game.render("search-empty")), classes: [".search-screen", ".search-field", ".search-number", ".search-examples", ".search-example"], source: "js/map-search.js searchScreenHtml(), searchExamplesHtml()" });

    demo("forms", { title: "Feedback", html: frame(await game.render("report")), classes: [".report-form", ".report-textarea", ".report-photo-field", ".report-form-actions"], source: "js/report.js reportFormHtml(), reportPhotoFieldHtml()" });
    demo("forms", { title: "Problem with a location", html: frame(`${await game.render("location-issue-toggle")}${await game.render("location-issue")}`), classes: [".report-issue-toggle", ".report-issue-question", ".report-status", ".report-note"], source: "js/report.js locationIssueFormHtml()" });

    demo("settings", { title: "The Settings screen", html: frame(await game.render("settings")), classes: [".settings-form", ".settings-section", ".settings-section-title", ".settings-description", ".settings-switch", ".settings-segmented", ".walk-radius-range", ".settings-btn"], source: "js/settings.js settingsFormHtml()" });

    demo("settings", { title: "A switch for a setting", html: frame(`<div class="settings-form"><section class="settings-section"><label class="settings-switch"><span><strong>3D navigation</strong><span class="settings-description">Show the way on the 3D map when you set off. A slower phone or connection gets the flat map.</span></span><input type="checkbox"></label></section></div>`), classes: [".settings-switch"], source: "js/nav-3d.js nav3dSettingHtml()" });

    demo("settings", { title: "iPhone app: under the reminder switch", html: frame(`<div class="settings-form"><section class="settings-section"><p class="settings-description">A line with the coin ${pointsCurrencyIconHtml("inline-icon", 16)} and the walker ${appIconHtml("walking-large", "app-icon walk-icon inline-icon")} set in it.</p><div class="tree-alerts-row"><p class="report-note">Notifications are off for Epping Forest Finds. Turn them on in iPhone Settings.</p><button class="button button-ghost button-small settings-btn" type="button">Open iPhone Settings</button></div></section></div>`), classes: [".inline-icon", ".tree-alerts-row"], source: "js/tree-alerts.js treeCheckDescriptionHtml(), treeAlertsRowHtml()" });

    const banner = (title, selector, classes, adjust) => demo("banners", { title, html: chrome(app, selector, adjust), classes, source: `app.html ${selector}` });
    banner("Consent banner", "#consentBanner", [".consent-banner", ".consent-banner-logo", ".consent-banner-copy", ".consent-banner-actions"]);
    banner("Location invite", "#locationInviteBanner", [".consent-banner"], (el) => { el.querySelector("#locationInviteMessage").textContent = "Turn on location to see what is near you."; });
    banner("Compass calibration", "#compassCalibrationBanner", [".compass-calibration-banner"]);
    banner("Nearby anchor bar", "#nearbyAnchorBar", [".nearby-anchor-bar", ".walk-chip-btn"]);
    banner("Could not refresh", "#refreshNotice", [".refresh-notice"]);
    const bannerHtml = (el) => `<div class="ds-chrome">${el.outerHTML}</div>`;
    demo("banners", { title: "Saved for offline", html: bannerHtml(offlineSavedBannerEl()), classes: [".corner-tick", ".update-banner-icon", ".sr-only"], source: "js/ui.js offlineSavedBannerEl()" });
    demo("banners", { title: "Update ready", html: bannerHtml(updateBannerEl("Update ready", "Restart to load the latest version. It only takes a moment.")), classes: [".update-banner"], source: "js/ui.js uiBannerCard(), updateBannerEl()" });
    demo("banners", { title: "Sign-in failed", html: `<div class="ds-chrome">${await game.render("signin-failed")}</div>`, classes: [".beta-notice-toast"], source: "js/beta-notices.js showSigninFailedNotice()" });

    demo("states", { title: "Loading: walks", html: frame(walksSkeletonHtml()), classes: [".walks-skeleton", ".walk-skel-card", ".skel"], source: "js/walks.js walksSkeletonHtml()" });
    demo("states", { title: "Error: walks", html: frame(walksUnavailableHtml()), classes: [".town-notice", ".walks-retry"], source: "js/walks.js walksUnavailableHtml()" });
    demo("sheets-modals", { title: "Walk share card", html: frame(await game.render("walk-share")), classes: [".walk-share-card", ".walk-share-route", ".walk-share-fact"], source: "js/walks.js walkShareCardMarkup()" });

    const data = await game.data();
    const account = await game.render("community-account");
    if (data) {
      const walkStages = WALK_PROGRESS.map((progress) => `<span class="ds-walk-stage"><span class="ds-walk-slot">${walkProgressMarkup(progress, esc)}</span><span class="ds-cap">${esc(progress.status.replace("-", " "))}</span></span>`).join("");
      demo("journey", { html: game.journeyHtml(data, { walkStages, account: frame(account) }), source: "COMMUNITY_RANKS, COMMUNITY_BADGES, COMMUNITY_POINTS (js/community.js); COLLECTIONS (js/collections.js); WALK_STOP_RANGE_METRES (js/walks.js)", bare: true });
    } else {
      placeholder("journey", "The journey", [], "design-system/stage.js", "The sandbox did not start, so the journey cannot be read from the app.");
    }
    demo("celebrations", { html: game.celebrationsHtml(), bare: true });

    demo("community-screen", { title: "Signed out: account line", html: frame(account), classes: [".community-account", ".button", ".community-signin-button", ".community-recover"], source: "js/community.js communityAccountHtml(), communityRenderAccount()" });
    demo("community-screen", { title: "Hero, actions and Your Finds", html: frame(await game.render("community-screen")), classes: [".community-hero", ".community-rank-card", ".community-progress", ".community-stats", ".community-action-row", ".community-log", ".community-log-item", ".community-pill"], source: "js/community.js communityContributionsHtml(), communityPaintContributions(), communityActionsHtml()" });
    const boardRow = (place, name, rankName, coins, you) => `<li class="community-board-row${you ? " is-you" : ""}" value="${place}"><span class="community-board-place" aria-hidden="true">${place}</span><span class="community-board-who"><span class="community-board-name">${name}${you ? ' <span class="community-pill">You</span>' : ""}</span><span class="community-board-rank">${rankName}</span></span><span class="community-board-coins"><strong>${coins}</strong> coins</span></li>`;
    demo("community-screen", { title: "Testers' leaderboard", html: frame(`<p class="community-board-about">Only beta testers can see this. Updated about every hour.</p><ol class="community-board">${boardRow(1, "Priya", "Woodward", 164, false)}${boardRow(2, "Walker 3fa91c0d", "Sapling", 31, true)}</ol>`), classes: [".community-leaderboard", ".community-board", ".community-board-row", ".community-board-name", ".community-board-coins", ".community-pill"], source: "js/community-leaderboard.js" });
    demo("community-screen", { title: "Check card on a tree", html: frame(await game.render("check-card")), classes: [".community-check", ".community-quiet-toggle", ".community-verify"], source: "js/community.js communitySectionHtml()" });
  }

  // ---- Collapsible sections ---------------------------------------------------------------------------------------
  // Pattern for a new component: add a <section id="x"> with a <div class="ds-host" data-ds="x"> to index.html, a contents
  // link, and call demo("x", ...) once per variant. This pass runs after every demo is drawn: the FIRST demo is the
  // representative one and stays visible; a section with more demos gets a toggle that reveals the rest. Nothing to wire.

  function collapsible() {
    const sections = [...document.querySelectorAll(".ds-main > section[id]")];
    const setOpen = (section, open, { silent = false } = {}) => {
      section.classList.toggle("is-open", open);
      const btn = section.querySelector(".ds-toggle");
      if (btn) btn.setAttribute("aria-expanded", String(open));
      const more = section.querySelector(".ds-more");
      if (more) { more.textContent = open ? "Show fewer variants" : more.dataset.label; more.removeAttribute("aria-expanded"); }
      if (!silent) writeHash();
    };

    // The URL hash records where the reader is, so a refresh (or a shared link) returns to the same point:
    //   #<section-id>&open=<id>,<id>&y=<px below that section's top>
    // `open` lists the expanded sections; it is written with replaceState, so scrolling and toggling add no history entries.
    const topOffset = () => (document.querySelector(".ds-top") ? document.querySelector(".ds-top").offsetHeight : 0) + 16;
    const currentSection = () => {
      let found = null;
      for (const s of sections) { if (s.getBoundingClientRect().top <= topOffset() + 1) found = s; else break; }
      return found;
    };
    let restoring = true;
    function writeHash() {
      if (restoring) return;
      const current = currentSection();
      const open = sections.filter((s) => s.classList.contains("ds-collapsible") && s.classList.contains("is-open")).map((s) => s.id);
      const parts = [];
      if (current) parts.push(current.id);
      if (open.length) parts.push(`open=${open.join(",")}`);
      if (current && window.scrollY > 0) parts.push(`y=${Math.max(0, Math.round(topOffset() - current.getBoundingClientRect().top - 16))}`);
      const next = parts.length ? `#${parts.join("&")}` : "";
      // Safari throttles replaceState and throws past its budget; a lost update only costs one hash write.
      try { if (next !== location.hash) history.replaceState(null, "", location.pathname + location.search + next); } catch { /* throttled */ }
    }
    let writeTimer = 0;
    window.addEventListener("scroll", () => {
      clearTimeout(writeTimer);
      writeTimer = setTimeout(writeHash, 200);
    }, { passive: true });
    sections.forEach((section) => {
      const host = section.querySelector(".ds-host");
      const demos = host ? [...host.children].filter((el) => el.classList.contains("ds-demo")) : [];
      const heading = section.querySelector("h2.ds-h2");
      const extra = demos.length - 1;
      if (extra < 1 || !heading) return;
      host.id = host.id || `ds-host-${section.id}`;
      section.classList.add("ds-collapsible");
      const title = heading.textContent;
      heading.innerHTML = `<button type="button" class="ds-toggle" aria-expanded="false" aria-controls="${host.id}"></button>`;
      heading.firstChild.textContent = title;
      const more = document.createElement("button");
      more.type = "button";
      more.className = "ds-more";
      more.dataset.label = `Show all ${demos.length} variants`;
      more.setAttribute("aria-controls", host.id);
      host.after(more);
      const flip = () => setOpen(section, !section.classList.contains("is-open"));
      heading.firstChild.addEventListener("click", flip);
      more.addEventListener("click", flip);
      setOpen(section, false, { silent: true });
    });

    const main = document.querySelector(".ds-main");
    const bar = document.createElement("div");
    bar.className = "ds-overview";
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Overview");
    bar.innerHTML = `<p class="ds-cap">Each section shows one representative example. Open it to see every variant.</p>` +
      `<div class="ds-overview-actions"><button type="button" class="ds-play" data-ds-all="open">Expand all</button><button type="button" class="ds-play" data-ds-all="close">Collapse all</button></div>`;
    const lead = main.querySelector("noscript");
    if (lead) lead.after(bar); else main.prepend(bar);
    const all = (open) => { sections.forEach((s) => s.classList.contains("ds-collapsible") && setOpen(s, open, { silent: true })); writeHash(); };
    bar.querySelector('[data-ds-all="open"]').addEventListener("click", () => all(true));
    bar.querySelector('[data-ds-all="close"]').addEventListener("click", () => all(false));

    const reveal = () => {
      restoring = true;
      let raw = location.hash.slice(1);
      try { raw = decodeURIComponent(raw); } catch { /* keep the raw text */ }
      const [id, ...rest] = raw.split("&");
      const params = new Map(rest.map((p) => p.split("=")).map(([k, v]) => [k, v || ""]));
      const opened = (params.get("open") || "").split(",").filter(Boolean);
      if (params.has("open")) sections.forEach((s) => { if (s.classList.contains("ds-collapsible")) setOpen(s, opened.includes(s.id), { silent: true }); });
      const target = id && document.getElementById(id);
      if (target) {
        const section = target.closest(".ds-main > section");
        if (section && section.classList.contains("ds-collapsible")) setOpen(section, true, { silent: true });
      }
      requestAnimationFrame(() => {
        if (target) {
          // Same reference as writeHash: the section's top sits level with the sticky header, plus the saved offset.
          const y = Math.max(0, Number(params.get("y")) || 0);
          window.scrollTo(0, window.scrollY + target.getBoundingClientRect().top - (topOffset() - 16) + y);
        }
        restoring = false;
        writeHash();
      });
    };
    window.addEventListener("hashchange", reveal);
    document.querySelectorAll(".ds-toc a").forEach((a) => a.addEventListener("click", () => {
      const section = document.getElementById(a.getAttribute("href").slice(1));
      if (section && section.classList.contains("ds-collapsible")) setOpen(section, true, { silent: true });
    }));
    reveal();
  }

  async function load(url) {
    try {
      const response = await fetch(url);
      return response.ok ? await response.json() : null;
    } catch { return null; }
  }

  async function boot() {
    wireTheme();
    trackHeaderHeight();
    spacing(); colours(); typography(); radiiShadows(); motion();
    const [townDoc, walkDoc] = await Promise.all([load("/data/towns.json"), load("/data/walks.json")]);
    if (townDoc) setLoadedTowns(townDoc);
    const towns = townDoc && Array.isArray(townDoc.towns) ? townDoc.towns.filter((t) => t && t.slug) : null;
    const walks = walkDoc && Array.isArray(walkDoc.walks) ? walkDoc.walks.filter(isUsableWalk) : null;
    panelHeaders();
    sectionTabs(towns);
    nearbyTiles(towns);
    townLabels(towns);
    nextTown();
    treeKinds();
    christmasRobinDemo();
    aheadHint();
    spreadPins();
    mapWait();
    walkTiles(walks);
    walkRow(walks);
    coinsToEarn();
    visitStamp();
    stats(towns, walks);
    detailFields();
    filters();
    categoryList();
    buttons();
    listCta();
    sheetsModals(towns);
    treePhotos();
    headings();
    shieldsBadges(towns, walks);
    icons(await load("/design-system/icon-inventory.json"));
    states();
    freeText(towns);
    monarch(towns);
    sources(towns);
    neighbours(towns);
    onboarding();
    structures();
    await appScreens(await appDocument());
    window.DsContents.build();
    collapsible();
    window.DsContents.mark();
    document.documentElement.setAttribute("data-ds-ready", "true");
  }

  boot();
})();
