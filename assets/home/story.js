/*
 * The homepage's scroll story (spec/spec-marketing.md §5). Every stop is real markup that reads over a still picture of
 * the forest. Where the device can draw it, the 3D forest (forest-3d.js, global HomeForest3d) then takes the still's
 * place: the camera goes where the page has been scrolled to, signs say what is there, and the cards' tiles become
 * buttons. Nothing here is needed to read the page or to follow its links.
 */
(function () {
  "use strict";

  const story = document.querySelector(".story");
  if (!story) return;
  const $ = (q, e = story) => e.querySelector(q);
  const $$ = (q, e = story) => [...e.querySelectorAll(q)];
  const html = document.documentElement;
  const back = $(".story-back");
  const steps = $$(".stop");
  const status = $("#storyStatus");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const mouse = matchMedia("(hover: hover) and (pointer: fine)");
  const fmt = (n) => n.toLocaleString("en-GB");

  const BASE = "/assets/home/story/";
  const ICONS = "/assets/home/map-icons/";
  const SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|basic render/i;
  const COWS_URL = "/api/cows?center=0.06371428038973509,51.656022523996725";
  const LEAVE_MS = 450;
  const WALK_TURN_MS = 4600;
  const TAG = "6664";
  /* what the twelve towns' name signs need of the screen */
  const SIGNS = { wide: 340, high: 240 };
  /* The whole forest is never made smaller than this much of a screen `h` high: from further off it is out of the camera's
     sight. Where there is less room than that, its foot is behind the card or the cookie banner */
  const least = (h) => h * 0.33 + 16;

  /* ---------- the stops: what the camera looks at, what is lit, and whose streets it needs ---------- */
  const WIDE = { yaw: -0.62, pitch: 0.7, share: [0.98, 0.88, -0.02] };
  const STOPS = {
    start: { names: 1 },
    nature: { light: "nature", sub: "wild" },
    food: { light: "food", sub: "eat" },
    history: { light: "history" },
    train: { look: { rail: "main", between: ["Leytonstone", "Woodford"], pitch: 0.5, dist: 46 }, streets: ["wanstead", "leytonstone", "woodford"] },
    woodford: { tells: "woodford", look: { towns: ["woodford"], yaw: -0.35, pitch: 0.62, share: [0.96, 0.86] }, streets: ["woodford", "buckhurst-hill", "chingford"] },
    loughton: { tells: "loughton", look: { towns: ["loughton"], yaw: -0.2, pitch: 0.62, share: [0.96, 0.86] }, streets: ["loughton", "buckhurst-hill", "high-beach"] },
    trees: { look: { path: [[0.098, 51.688], [0.068, 51.676], [0.05, 51.668]], yaw: [-0.75, -0.35], pitch: 0.46, far: 104, dist: 60 }, streets: ["high-beach", "loughton", "theydon-bois", "epping"] },
    tag: { look: { tagged: true, yaw: 0.4, pitch: 0.42, dist: 32, near: 5.4 }, streets: ["high-beach", "loughton"] },
    cows: { look: { herd: true, yaw: -0.25, pitch: 0.5, dist: 30 }, streets: ["high-beach", "loughton"] },
    walks: { look: { from: { pitch: 1.12, yaw: -0.45 }, into: { box: [-0.002, 51.612, 0.112, 51.708], pitch: 0.98, yaw: -0.45, share: [1, 1] } } },
    filters: { free: true },
    news: { look: { yaw: 0.25, pitch: 0.62 } },
  };
  const stops = steps.map((s) => STOPS[s.dataset.stop]);
  const stopOf = (name) => steps.find((s) => s.dataset.stop === name);
  const close = (s) => !!s.look && ["towns", "path", "tagged", "herd", "rail"].some((k) => s.look[k]);
  /* what one lit thing is called, one and several */
  const WORDS = {
    nature: ["tree, pond or stream", "trees, ponds and streams"],
    food: ["place to eat, drink and shop", "places to eat, drink and shop"],
    transport: ["way to get here", "ways to get here"],
    history: ["piece of history", "pieces of history"],
    locations: ["local place", "local places"],
    stories: ["story", "stories"],
  };
  const ICON_OF = {
    trees: "tree", oak: "oak", ponds_streams: "ponds", pubs: "beer", restaurants: "restaurant", cafes: "cafe", shops: "shop",
    national_rail: "national-rail", plaques: "blue-plaques", monuments: "monument", ww2: "wwII", churches: "church",
    campsites: "campsite", courts: "court", gyms: "gym", legends: "ghost", film_tv: "film",
    beech: "tree", hornbeam: "tree", other: "tree", under100: "tree", from100: "tree", from150: "tree", over200: "tree",
  };
  const GROUPED = { eat: ["pubs", "restaurants", "cafes"], wild: ["trees", "ponds_streams"] };

  let api = null;
  let live = false;
  let grid = null;
  let towns = null;
  let walks = null;
  let cows = [];
  let step = -1;
  let lit = null;
  let sub = null;
  let over = null;
  let grown = false;
  let zoomed = false;
  let inView = true;
  let insets = { left: 0, top: 0, right: 0, bottom: 0 };
  const now = () => stops[Math.max(0, step)];
  const say = (text) => { status.textContent = text; };

  /* ---------- the walks: every badge can be picked, with or without the forest ---------- */
  const walkStep = stopOf("walks");
  const strip = $(".walk-strip", walkStep);
  const walkName = $(".walk-name", walkStep);
  const worn = $(".worn", walkStep);
  let chosen = -1;
  let turning = 0;
  let paused = false;
  let picked = false;

  const badges = $$("li", strip).map((li, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    button.title = li.textContent.trim();
    button.append(...li.childNodes);
    li.append(button);
    button.addEventListener("click", () => {
      picked = true;
      stopTurning();
      follow(i === chosen ? -1 : i);
      say(chosen < 0 ? "" : walkName.textContent);
    });
    return button;
  });

  function follow(n) {
    chosen = n;
    api?.stroll(n);
    badges.forEach((b, i) => b.setAttribute("aria-pressed", String(i === n)));
    const li = badges[n]?.parentElement;
    walkName.textContent = "";
    const name = document.createElement(li ? "strong" : "span");
    name.textContent = li ? badges[n].title : "Choose a badge to see its walk";
    walkName.append(name);
    if (!li) return;
    const walk = walks?.[n];
    const where = !walk || walk.shown !== false ? "" : walk.near ? "Only its start is on the map" : "Starts beyond this map";
    const facts = [li.dataset.km && `${Number(li.dataset.km).toFixed(1)} km`, where].filter(Boolean).join(". ");
    const detail = document.createElement("span");
    detail.textContent = facts;
    walkName.append(detail);
    const art = $(".walk-badge", badges[n]);
    worn.style.cssText = art.style.cssText;
    strip.scrollTo({ left: li.offsetLeft - strip.clientWidth / 2 + li.offsetWidth / 2, behavior: calm.matches ? "auto" : "smooth" });
  }

  function stopTurning() {
    clearInterval(turning);
    turning = 0;
  }
  /* at its stop, the forest walks them one after another, until the reader takes over */
  function stroll() {
    stopTurning();
    const here = live && inView && steps[step] === walkStep;
    api?.walks(here ? walks : null, "all");
    if (!here) {
      if (step >= 0 && steps[step] !== walkStep) picked = false;
      return;
    }
    badges.forEach((b, i) => { if (walks[i].colour) b.style.setProperty("--walk", walks[i].colour); });
    if (chosen >= 0) api.stroll(chosen);
    if (calm.matches || picked) return;
    const all = walks.flatMap((w, i) => (w.shown ? [i] : []));
    if (!all.length) return;
    const next = () => { if (!paused && !document.hidden) follow(all[(all.indexOf(chosen) + 1) % all.length]); };
    if (chosen < 0) next();
    turning = setInterval(next, WALK_TURN_MS);
  }
  const walkCard = $(".stop-card", walkStep);
  for (const [type, value] of [["pointerenter", true], ["pointerleave", false], ["focusin", true], ["focusout", false]]) {
    walkCard.addEventListener(type, () => { paused = value; });
  }

  /* ---------- the sign-up panel's own button, and pictures that wait for their stop ---------- */
  html.classList.add("story-js");
  if ("IntersectionObserver" in window) {
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("seen");
        seen.unobserve(entry.target);
      }
    }, { rootMargin: "100% 0px" });
    steps.forEach((s) => seen.observe(s));
    new IntersectionObserver(([entry]) => {
      if (inView === entry.isIntersecting) return;
      inView = entry.isIntersecting;
      if (!live) return;
      stroll();
      if (inView) onScroll();
      else win(false);
    }).observe(story);
  } else steps.forEach((s) => s.classList.add("seen"));

  /* ---------- whether this device draws the forest: the same checks as the app's placesMapSupported, kept here ---------- */
  function supported() {
    if (navigator.connection?.saveData) return false;
    if (window.__homeForest3dForce === true) return true;
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) return false;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      return !SOFTWARE_RENDERER.test(renderer);
    } catch {
      return false;
    }
  }

  /* ---------- the room there is: which layout the stylesheet has chosen, what the cookie banner takes of the screen's foot while
     it is asked, and how tall each card is ---------- */
  const hero = steps[0].firstElementChild;
  const cue = $(".cue");
  const ledger = $(".site-head .head-link", document);
  let stacked = false;
  let asked = 0;
  function settle() {
    const styles = getComputedStyle(html);
    stacked = styles.getPropertyValue("--story-layout").trim() === "stacked";
    asked = parseFloat(styles.getPropertyValue("--consent-space")) || 0;
    const h = back.clientHeight;
    for (const s of steps.slice(1, -1)) {
      const high = s.firstElementChild.offsetHeight;
      s.style.setProperty("--card-high", `${high}px`);
      /* a ride's card is what the scrolling drives, so it always waits */
      s.classList.toggle("is-tall", !s.classList.contains("ride") && high + 16 > h);
    }
    /* the cue has a place of its own under the words, and on a phone some of the forest is to be seen between them */
    story.classList.toggle("no-cue", cue.offsetTop - asked - wordsEnd() < (stacked ? 132 : 8));
  }
  const wordsEnd = () => hero.offsetTop + hero.offsetHeight;
  /* what the cue and the banner take of the opening's foot */
  const footed = () => (story.classList.contains("no-cue") ? 16 : steps[0].offsetHeight - cue.offsetTop + 2) + asked;
  const resettle = () => {
    settle();
    if (live) onScroll();
  };
  settle();
  new MutationObserver(resettle).observe(html, { attributes: true, attributeFilter: ["style"] });

  /* ---------- where the forest sits: what each stop leaves clear of its card ---------- */
  /* with nothing to point with, the towns' signs are always there: in the opening they keep under the header's link, where it is
     on their side of `left` */
  function underLink(left) {
    if (mouse.matches) return 16;
    const { right, bottom } = ledger.getBoundingClientRect();
    return right > left ? bottom + scrollY : 16;
  }
  function clear(i) {
    const h = back.clientHeight;
    const card = steps[i].firstElementChild;
    if (!stacked) {
      const left = card.offsetLeft + card.offsetWidth + 24;
      return { left, right: 10, top: i ? 16 : underLink(left), bottom: 10 + asked };
    }
    if (i === 0) {
      const top = Math.min(wordsEnd(), h - 48);
      return { left: 0, right: 0, top, bottom: Math.max(0, Math.min(footed(), h - top - least(h))) };
    }
    if (i === steps.length - 1) return { left: 0, right: 0, top: 20, bottom: Math.max(h * 0.35, asked) };
    const top = stops[i].light ? 46 : 8;
    return { left: 0, right: 0, top, bottom: Math.min(card.offsetHeight + 16 + asked, close(stops[i]) ? h * 0.72 : h - top - least(h)) };
  }
  /* how much of the towns' names is wanted: none where there is not the room for them all */
  function named(i) {
    const { left, right } = clear(i);
    const high = stacked ? back.clientHeight - wordsEnd() - footed() : back.clientHeight - 26 - asked;
    return stops[i].names && back.clientWidth - left - right >= SIGNS.wide && high >= SIGNS.high ? 1 : 0;
  }
  /* where the scroll has got to: `k` is how far through stop `i` we are, and `t` how far on the way to the one after it */
  function along() {
    const H = back.clientHeight;
    const tops = steps.map((s) => s.getBoundingClientRect().top);
    let i = 0;
    while (i < steps.length - 1 && tops[i + 1] <= 0) i++;
    const spare = steps[i].offsetHeight - H;
    const end = tops[i] + spare;
    const u = Math.min(1, Math.max(0, i < steps.length - 1 && end < 0 ? -end / Math.min(H, steps[i].offsetHeight) : 0));
    return { i, u, k: spare > 0 ? Math.min(1, Math.max(0, -tops[i] / spare)) : 0, t: calm.matches ? Math.round(u) : u * u * (3 - 2 * u) };
  }

  /* ---------- the camera ---------- */
  /* stacked, the opening's overview leaves room for the "To London" sign above the "Scroll to explore" cue */
  const seen = (n) => (stops[n] === STOPS.trees && sub ? null : stops[n].look) || (stacked ? (n ? {} : { share: [0.98, 0.9, 0.015] }) : WIDE);
  function steer() {
    if (!api) return;
    /* the forest grows whole and at a distance first, wherever the page has been scrolled to meanwhile */
    if (!grown) return void api.look({ mix: [[seen(0), 0, clear(0)], [seen(0), 0, clear(0)], 0], names: named(0) });
    const { i, k, t } = along();
    const j = Math.min(i + 1, steps.length - 1);
    const at = steps.indexOf(stopOf("tag"));
    const a = clear(i);
    const b = clear(j);
    insets = Object.fromEntries(Object.keys(a).map((key) => [key, a[key] + (b[key] - a[key]) * t]));
    lookup(i > at ? 1 : i === at ? k : 0);
    const was = zoomed;
    zoomed = sub !== null && stops[i] === STOPS.trees ? false : (t < 0.98 && close(stops[i])) || (t > 0.02 && close(stops[j]));
    if (zoomed && !was) api.point(null);
    const next = api.look({ mix: [[seen(i), k, a], [seen(j), 0, b], t], names: t < 0.5 ? named(i) * (1 - t * 2) : named(j) * (t * 2 - 1) });
    const label = $(".next-stop strong");
    if (next && label.textContent !== next) {
      label.textContent = next;
      $$(".rail-line li").forEach((li) => li.classList.toggle("soon", li.dataset.station === next));
    }
  }
  /* the streets of this stop's towns and the next ones are made while the reader reads */
  let soon = 0;
  function ahead() {
    clearTimeout(soon);
    soon = setTimeout(() => api?.ahead([...new Set([step, step + 1, step + 2].flatMap((n) => stops[n]?.streets || []))].slice(0, stacked ? 5 : 6)), 350);
  }

  /* ---------- the signs ---------- */
  const points = new Map();
  let alight = null;
  function pointsFor(key) {
    if (GROUPED[key]) return GROUPED[key].flatMap(pointsFor);
    if (points.has(key)) return points.get(key);
    const cells = {};
    const icons = {};
    for (const [name, list] of Object.entries(grid.cells)) {
      if (name !== key && grid.groups[name] !== key) continue;
      for (let i = 0, at = 0; i < list.length; i += 2) {
        at += list[i];
        cells[at] = (cells[at] || 0) + list[i + 1];
        if (!icons[at] || list[i + 1] > icons[at][1]) icons[at] = [`${ICONS}${ICON_OF[name] || name}.png`, list[i + 1]];
      }
    }
    const found = Object.entries(cells).map(([at, n]) => {
      /* a spot inside its cell that looks scattered and is always the same */
      const v = Math.abs(Math.sin(at * 12.9898) * 43758.5) % 1;
      const u = (v * 7) % 1;
      return [grid.bounds.west + ((at % grid.cols) + 0.2 + v * 0.6) * grid.cellLon, grid.bounds.south + (Math.floor(at / grid.cols) + 0.2 + u * 0.6) * grid.cellLat, n, icons[at][0]];
    });
    points.set(key, found);
    return found;
  }
  function signs() {
    const key = sub || lit;
    if (!api || key === alight) return;
    alight = key;
    /* the kinds of tree are shown over the whole forest, which the camera is still on its way back to */
    api.light(key, key ? pointsFor(key) : [], now().tells, now() === STOPS.trees);
  }

  /* ---------- the filters' words, for the whole forest or the town pointed at ---------- */
  const filterCard = $(".stop-card", stopOf("filters"));
  const total = $(".lead strong", filterCard);
  const totalWords = $(".lead-words", filterCard);
  const see = $(".see", filterCard);
  const tally = new Map($$("[data-key]", filterCard).map((fact) => [fact.dataset.key, $("strong", fact).textContent]));
  const everything = total.textContent;
  function words() {
    const town = towns?.[over];
    const group = lit && tally.has(lit) ? lit : null;
    const count = (key) => (town ? fmt(town.groups[key] || 0) : tally.get(key));
    total.textContent = group ? count(group) : town ? fmt(town.total) : everything;
    totalWords.textContent = (group ? WORDS[group][total.textContent === "1" ? 0 : 1] : "places and features") + (town ? ` in ${town.name}` : "");
    const label = group && $(`[data-key="${group}"] span`, filterCard).textContent;
    see.textContent = group ? `See ${label.toLowerCase()} on the map` : "Open the map";
    see.setAttribute("href", group ? `/nearby/${group}/` : "/nearby");
    $$("[data-key]", filterCard).forEach((b) => {
      if (live) b.setAttribute("aria-pressed", String(b.dataset.key === lit));
      $("strong", b).textContent = count(b.dataset.key);
    });
    $$("[data-sub]").forEach((b) => { if (live) b.setAttribute("aria-pressed", String(b.dataset.sub === sub)); });
  }

  /* with the forest up, a tile that can show its kind on the map is a button; without it, a link or plain figures */
  const tiles = new Map();
  function press(on) {
    if (!on) {
      for (const [button, fact] of tiles) button.replaceWith(fact);
      tiles.clear();
      return;
    }
    for (const fact of $$(".fact[data-sub], .fact[data-key]")) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = fact.className;
      Object.assign(button.dataset, fact.dataset);
      button.setAttribute("aria-pressed", "false");
      button.append(...[...fact.childNodes].map((n) => n.cloneNode(true)));
      const focused = document.activeElement === fact;
      fact.replaceWith(button);
      if (focused) button.focus({ preventScroll: true });
      tiles.set(button, fact);
    }
  }
  story.addEventListener("click", (event) => {
    const button = event.target.closest("button.fact");
    if (!button) return;
    const { key, sub: kind } = button.dataset;
    if (key) {
      lit = key === lit ? null : key;
      sub = null;
    } else sub = sub === kind ? now().sub || null : kind;
    words();
    signs();
    steer();
    if (key) say(`${total.textContent} ${totalWords.textContent}`);
    else say(button.getAttribute("aria-pressed") === "true" ? `Showing ${$("span", button).textContent} on the map` : "");
  });

  /* ---------- the tagged tree: its number is typed in, then its record fills in, as the page is scrolled ---------- */
  const tagCard = $(".stop-card", stopOf("tag"));
  const filled = (k) => (k < 0.42 ? 0 : k < 0.54 ? 1 : k < 0.68 ? 2 : k < 0.8 ? 3 : 4);
  let filledAt = "";
  function lookup(k) {
    if (!tagCard.classList.contains("is-driven")) return;
    const text = TAG.slice(0, Math.min(TAG.length, Math.max(0, Math.ceil((k - 0.2) / 0.045))));
    const at = filled(k);
    if (filledAt === at + text) return;
    filledAt = at + text;
    $(".typed", tagCard).textContent = text || "Tag number";
    $(".ask", tagCard).classList.toggle("some", !!text);
    ["known", "reigned", "checked"].forEach((c, i) => tagCard.classList.toggle(c, at > i));
    win(at > 3 && steps[along().i] === stopOf("tag"));
  }

  /* ---------- the coin for checking a tree: the tag spins round, becomes a coin, and lands in the card ---------- */
  const purse = document.createElement("div");
  purse.className = "story-purse";
  purse.setAttribute("aria-hidden", "true");
  document.body.append(purse);
  let won = false;
  let show = 0;
  function paid(yes) {
    const row = $(".check", tagCard);
    row.classList.toggle("won", yes);
    $(".said", row).textContent = yes ? "It’s there. 1 coin for you" : "Check it’s there, win a coin";
  }
  function win(yes) {
    if (yes === won) return;
    won = yes;
    show++;
    purse.replaceChildren();
    if (yes && !calm.matches && api) reward(show).catch(() => paid(true));
    else paid(yes);
  }
  function make(className, x, y, markup) {
    const el = document.createElement("div");
    el.className = className;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.innerHTML = markup;
    purse.append(el);
    return el;
  }
  const go = (el, frames, options) => el.animate(frames, { fill: "both", easing: "cubic-bezier(.3,.7,.3,1)", ...options }).finished.catch(() => {});
  async function reward(mine) {
    const still = () => mine === show;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    paid(false);
    /* the tag shows a moment after the camera gets here */
    for (let i = 0; i < 25 && !api?.tag(); i++) await wait(120);
    if (!still()) return;
    const t = api?.tag();
    if (!t) return paid(true);
    const box = back.getBoundingClientRect();
    const at = [t.at[0] + box.left, t.at[1] + box.top];
    const size = Math.min(innerWidth, innerHeight) < 600 ? 84 : 116;
    const up = [at[0], at[1] - size * 0.95];
    const to = ([x, y], s = 1) => `translate(${x}px, ${y}px) scale(${s})`;
    const mover = make("mover", 0, 0, `<div class="story-coin"><img src="${BASE}coin-front.webp" alt=""><img src="${BASE}coin-back.webp" alt=""></div>`);
    const coin = mover.firstChild;
    mover.style.setProperty("--size", `${size}px`);
    mover.style.opacity = "0";
    const tag = make("tagcopy", at[0], at[1], `<img src="${BASE}tag-${TAG}.webp" alt="">`);
    tag.style.width = `${t.wide}px`;
    const turn = (y, s) => `translate(-50%,-50%) perspective(600px) rotateY(${y}deg) scale(${s})`;
    await go(tag, [{ transform: turn(0, 1) }, { transform: turn(0, 1.5), offset: 0.5 }, { transform: turn(90, 1.6) }], { duration: 520, easing: "ease-in-out" });
    if (!still()) return;
    tag.remove();
    mover.style.opacity = "1";
    go(mover, [{ transform: to(at, (t.wide / size) * 1.4) }, { transform: to(up, 1.12), offset: 0.75 }, { transform: to(up) }], { duration: 760 });
    await go(coin, [{ transform: "rotateY(-90deg)" }, { transform: "rotateY(720deg)" }], { duration: 900 });
    if (!still()) return;
    const plus = make("plus", up[0], up[1] + size * 0.72, "+1");
    go(plus, [{ transform: "translate(-50%,-50%) scale(.4)", opacity: 0 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 1, offset: 0.25 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 1, offset: 0.8 }, { transform: "translate(-50%,-60%) scale(1)", opacity: 0 }], { duration: 1000 });
    await wait(750);
    if (!still()) return;
    const slot = $(".slot", tagCard).getBoundingClientRect();
    const end = [slot.left + slot.width / 2, slot.top + slot.height / 2];
    const mid = [(up[0] + end[0]) / 2, Math.min(up[1], end[1]) - 60];
    go(coin, [{ transform: "rotateY(0)" }, { transform: "rotateY(360deg)" }], { duration: 620 });
    await go(mover, [{ transform: to(up) }, { transform: to(mid, 0.8), offset: 0.45 }, { transform: to(end, slot.width / size) }], { duration: 620, easing: "ease-in-out" });
    if (!still()) return;
    paid(true);
    purse.replaceChildren();
  }

  /* ---------- the scroll ---------- */
  function arrive() {
    const s = now();
    steps.forEach((v, i) => v.classList.toggle("here", i === step));
    lit = s.light || null;
    sub = s.sub || null;
    over = null;
    stroll();
    words();
    steer();
    signs();
    ahead();
    api?.point(null);
  }
  function walk() {
    if (!api || !inView) return;
    steer();
    const mid = innerHeight * (stacked ? 0.7 : 0.55);
    let at = 0;
    steps.forEach((s, i) => { if (s.getBoundingClientRect().top < mid) at = i; });
    if (at === step) return;
    step = at;
    arrive();
  }
  let waiting = 0;
  function onScroll() {
    if (!waiting) waiting = requestAnimationFrame(() => { waiting = 0; walk(); });
  }

  /* ---------- off into the map: the camera starts its move in and the cards fade, then the page changes ---------- */
  let going = 0;
  function leave(href) {
    if (!live || calm.matches) return location.assign(href);
    story.classList.add("is-leaving");
    purse.replaceChildren();
    stopTurning();
    try {
      const slug = /^\/places\/([a-z-]+)\//.exec(href)?.[1] || "loughton";
      const near = [{ towns: [slug], yaw: 0, pitch: 1.15, share: [1.5, 1.5] }, 0, insets];
      api.look({ mix: [near, near, 0], names: 1 });
    } catch (error) {
      console.error(error);
    }
    /* by the clock, so a forest that has stalled never holds the reader back */
    going = setTimeout(() => location.assign(href), LEAVE_MS);
  }
  story.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (!link || !live || calm.matches || event.defaultPrevented || link.target) return;
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || url.pathname === location.pathname) return;
    event.preventDefault();
    leave(url.pathname + url.search + url.hash);
  });
  /* back again, from the browser's own store: as it was */
  addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    clearTimeout(going);
    story.classList.remove("is-leaving");
    if (!live) return;
    stroll();
    steer();
  });

  /* ---------- the forest itself ---------- */
  let stage = null;
  /* the still picture: the flat land the opening begins from, or the forest standing */
  function ground(from, to) {
    for (const el of $$(".story-still source, .story-still img")) {
      const name = el.tagName === "IMG" ? "src" : "srcset";
      el.setAttribute(name, el.getAttribute(name).replace(`/still/${from}-`, `/still/${to}-`));
    }
  }
  function fail(error) {
    console.error(error);
    ground("land", "forest");
    live = false;
    stopTurning();
    clearTimeout(soon);
    press(false);
    win(false);
    try { api?.destroy(); } catch (e) { console.error(e); }
    api = null;
    stage?.remove();
    story.classList.remove("is-live");
    tagCard.classList.remove("is-driven", "known", "reigned", "checked");
    $(".typed", tagCard).textContent = TAG;
    $(".ask", tagCard).classList.add("some");
    over = lit = sub = null;
    words();
  }
  const script = (src) => new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error(`${src} did not load`));
    document.head.append(el);
  });
  const json = async (name) => {
    const response = await fetch(BASE + name);
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    return response.json();
  };
  /* where the longhorns were last reported; with no answer the forest keeps its own pastures */
  async function herd() {
    const response = await fetch(COWS_URL);
    if (!response.ok) return;
    const { collars = [] } = await response.json();
    cows = collars.flatMap((c, i) => {
      const [lon, lat] = (c?.position?.coordinates || []).map(Number);
      return Number.isFinite(lon) && Number.isFinite(lat) ? [{ lon, lat, serial: c.serialNo || i + 1 }] : [];
    });
    api?.resize();
  }

  async function start() {
    herd().catch(() => {});
    [grid, { towns }, walks] = await Promise.all([json("grid.json"), json("towns.json"), json("walks.json"), script("/assets/home/forest-3d.js")]);
    stage = document.createElement("div");
    stage.className = "story-forest";
    back.append(stage);
    const forest = await window.HomeForest3d.create({
      stage,
      /* the app's own 2D map, which this page has none of */
      mapCanvas: Object.assign(document.createElement("canvas"), { width: 1, height: 1 }),
      assetBase: "/data/places-map/",
      storyBase: BASE,
      insets: () => insets,
      viewport: () => ({ scale: 1000, tx: 0, ty: 0 }),
      pins: () => [],
      dark: () => dark.matches,
      still: () => zoomed,
      calm: () => calm.matches,
      you: () => null,
      busy: () => false,
      cows: () => cows,
      onTown: (slug) => leave(`/places/${slug}/`),
      onOpen: () => {},
      onError: fail,
      free: () => false,
      rest: () => clear(0),
      follow: () => 1.9,
      onPoint: (slug) => {
        if (slug === over || !now().free) return;
        over = slug;
        words();
      },
    });
    insets = clear(0);
    api = forest;
    steer();
    await forest.prepare("opening");
    if (api !== forest) return;
    grown = scrollY >= innerHeight * 3;
    steer();
    const opened = forest.open({ animate: !calm.matches && !grown });
    /* the rest of it, while the first of it is on the screen */
    forest.prepare("forest").catch(fail);
    live = true;
    story.classList.add("is-live");
    tagCard.classList.add("is-driven");
    press(true);
    await opened;
    grown = true;
    step = -1;
    walk();
    signs();
  }

  if (supported()) {
    /* room for the camera's moves is made before the first paint, so nothing jumps when the forest takes over */
    html.classList.add("story-3d");
    /* so the towns do not stand in the still, vanish and grow again; with reduced motion the 3D appears complete */
    if (!calm.matches) ground("forest", "land");
    addEventListener("scroll", onScroll, { passive: true });
    const refit = () => {
      if (!live) return;
      api.resize();
      onScroll();
    };
    if ("ResizeObserver" in window) {
      const cards = new ResizeObserver(resettle);
      steps.forEach((s) => cards.observe(s.firstElementChild));
      new ResizeObserver(() => { settle(); refit(); }).observe(back);
    }
    dark.addEventListener?.("change", refit);
    const begin = () => (window.requestIdleCallback || setTimeout)(() => start().catch(fail), { timeout: 3000 });
    if (document.readyState === "complete") begin();
    else addEventListener("load", begin, { once: true });
  }
})();
