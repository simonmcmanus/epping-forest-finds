/*
 * The homepage's scroll story (spec/spec-marketing.md §5). Every stop is real markup that reads over a still picture of
 * the forest. Where the device can draw it, the 3D forest (forest-3d.js, global HomeForest3d) then takes the still's
 * place: each screen of scrolling brings the next beat, the camera flies there and shows what there is by itself, signs say
 * what it is, and the cards' tiles become buttons. Nothing here is needed to read the page or to follow its links.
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
  /* how long the camera is on its way to a stop, and how much of that way it leans over while the page is still being
     scrolled there */
  const FLY_MS = 1200;
  const LEAN = 0.12;
  const TAG = "6664";
  /* what the twelve towns' name signs need of the screen */
  const SIGNS = { wide: 340, high: 240 };
  /* The whole forest is never made smaller than this much of a screen `h` high: from further off it is out of the camera's
     sight. Where there is less room than that, its foot is behind the card or the cookie banner */
  const least = (h) => h * 0.33 + 16;

  /* ---------- the stops: how long each plays, what the camera looks at, what is lit, and whose streets it needs ---------- */
  const WIDE = { yaw: -0.62, pitch: 0.7, share: [0.98, 0.88, -0.02] };
  /* near enough to a town to see its streets: a share over 1 lets the edges of the town go past the clear part of the screen */
  const TOWN = [1.6, 1.45];
  const STOPS = {
    start: { names: 1 },
    nature: { ms: 5000, light: "nature", sub: "wild" },
    food: { ms: 5000, light: "food", sub: "eat" },
    history: { ms: 5000, light: "history" },
    train: { ms: 8000, look: { rail: "main", between: ["Leytonstone", "Woodford"], pitch: 0.5, dist: 46 }, streets: ["wanstead", "leytonstone", "woodford"] },
    /* the train waits here for as long as this plays, and `sights` says from where in it each landmark is shown */
    woodford: { ms: 20000, tells: "woodford", look: { box: [0.0165, 51.601, 0.037, 51.617], yaw: -0.35, pitch: 0.55, train: ["main", "Woodford"] }, sights: [[0.27, "churchill"], [0.635, "church-all-saints"]], streets: ["woodford", "chingford", "buckhurst-hill"] },
    loughton: { tells: "loughton", look: { towns: ["loughton"], yaw: -0.2, pitch: 0.62, share: TOWN, train: ["main", "Loughton"] }, streets: ["loughton", "buckhurst-hill", "high-beach"] },
    trees: { ms: 9000, look: { path: [[0.098, 51.688], [0.068, 51.676], [0.05, 51.668]], yaw: [-0.75, -0.35], pitch: 0.46, far: 104, dist: 60 }, streets: ["high-beach", "loughton", "theydon-bois", "epping"] },
    tag: { ms: 4200, look: { tagged: true, yaw: 0.4, pitch: 0.42, dist: 32, near: 5.4 }, streets: ["high-beach", "loughton"] },
    cows: { ms: 9000, look: { herd: true, yaw: -0.25, pitch: 0.5, dist: 30 }, streets: ["high-beach", "loughton"] },
    walks: { ms: 7000, look: { walk: 0, yaw: -0.3, pitch: 0.95, share: [0.82, 0.8] }, streets: ["high-beach", "loughton", "chingford", "buckhurst-hill"] },
    filters: { free: true },
    news: { look: { yaw: 0.25, pitch: 0.62 } },
  };
  const stopOf = (name) => steps.find((s) => s.dataset.stop === name);
  const close = (look) => ["towns", "box", "path", "tagged", "herd", "rail", "walk", "mark"].some((key) => key in look);

  /* ---------- the beats: what one swipe brings. Some stops share one and take turns (`turns`) at being on, each with a tab. The
     walks take turns too, and their tiles and badges are the tabs ---------- */
  const beats = [...$(".story-stops").children].map((el) => ({ el, card: el.firstElementChild, stops: el.matches(".stop") ? [el] : $$(".stop", el), tabs: [], turns: [], on: 0, picked: false }));
  /* the stop that is on */
  const now = (beat = beats[step]) => STOPS[(beat.stops[beat.on] || beat.el).dataset.stop];
  /* The journey: the train waits at Woodford and takes the reader on to Loughton, by the clock, or as soon as they scroll on or press the tab.
     The beat has a screen of scrolling for each of the two, and it does not go back by itself. `rode` is how far the train has come, from 0 to 1,
     and `pace` how much of the way it goes in a second: it draws away, brakes and turns round as a train does. The button that stops the turns
     stops it on its way too (`braked`) */
  const journey = beats.find(({ el }) => "each" in el.dataset);
  const RIDE = { ride: [STOPS.woodford.look, STOPS.loughton.look], rail: "main", between: ["Woodford", "Loughton"], yaw: [-0.35, -0.2], pitch: 0.5, dist: 46 };
  const SIGHT = { yaw: -0.35, pitch: 0.6, scale: 70, train: STOPS.woodford.look.train };
  const [PACE, PULL] = [0.27, 0.27];
  let rode = 0;
  let pace = 0;
  let side = 0;
  let braked = false;
  /* from a landmark the camera goes to right behind the train, which stands until it is nearly there, so that the reader sees it leave */
  let aboard = false;
  const riding = () => rode !== journey.on;
  function ride(s) {
    if (aboard && flown < 0.6) return;
    const far = journey.on - rode;
    const want = braked ? 0 : Math.sign(far) * Math.min(PACE, Math.sqrt(2 * PULL * Math.abs(far)));
    pace += Math.min(PULL * s, Math.max(-PULL * s, want - pace));
    rode = Math.min(1, Math.max(0, rode + pace * s));
    if (braked || Math.abs(journey.on - rode) > 0.002) return;
    rode = journey.on;
    pace = 0;
  }
  /* which of its two screens the page is at: the second once its middle has come above the line. A card that is not held in view has the one */
  const tall = () => journey.el.matches(".is-tall");
  function half() {
    const { top, height } = journey.el.getBoundingClientRect();
    return tall() ? journey.on : Number(top + height / 2 < line());
  }
  /* the landmark that is shown beside the waiting train. With no movement wanted the card itself has them */
  const sight = () => (beats[step] === journey && !journey.on && !riding() && !calm.matches && STOPS.woodford.sights.findLast(([from]) => done >= from)?.[1]) || null;
  /* its name and what there is to say of it stand under it on the map, as they are in the card's list */
  const exhibits = document.createElement("div");
  exhibits.className = "exhibits";
  exhibits.setAttribute("aria-hidden", "true");
  const captions = new Map($$("[data-sight]").map((item) => {
    const caption = document.createElement("p");
    caption.className = "exhibit";
    caption.append(...[...$("p", item).childNodes].map((n) => n.cloneNode(true)));
    exhibits.append(caption);
    return [item.dataset.sight, caption];
  }));
  /* where the caption goes, and what that leaves clear for the landmark over it: all there is above the card on a phone, and on a wide screen
     there is some of the map round both */
  let laid = "";
  let under = 0;
  function showcase(c, id) {
    const h = back.clientHeight;
    const [top, bottom] = stacked ? [c.top, c.bottom] : [h * 0.15, Math.max(c.bottom, h * 0.13)];
    const key = JSON.stringify([id, h, c]);
    if (key !== laid) {
      laid = key;
      Object.assign(exhibits.style, { left: `${c.left}px`, right: `${c.right}px`, bottom: `${bottom}px` });
      const words = captions.get(id);
      /* with next to no room it has the name only */
      exhibits.classList.remove("is-brief");
      exhibits.classList.toggle("is-brief", h - top - bottom - words.offsetHeight < 100);
      under = words.offsetHeight + 4;
    }
    return { ...c, top, bottom: bottom + under };
  }
  function caption() {
    const id = sight();
    story.classList.toggle("is-showing", !!id);
    for (const [name, el] of captions) el.classList.toggle("here", name === id && flown === 1);
  }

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
  /* the beat that has been reached, the view the camera left for it, how far it has come from there, and how far the clock is
     through the stop that is on */
  let step = -1;
  let left = null;
  let flown = 1;
  /* how much of that way it had leaned over by then, which it does only for a beat that is scrolled to */
  let leant = 0;
  let done = 1;
  let looked = "";
  /* the beat whose card the pointer is moving over, and how long after that it still counts */
  let held = null;
  const HELD_MS = 4000;
  /* the reader has stopped the turns, on every card that has them */
  let stopped = false;
  let lit = null;
  let sub = null;
  let over = null;
  let grown = false;
  let zoomed = false;
  let inView = true;
  let insets = { left: 0, top: 0, right: 0, bottom: 0 };
  const say = (text) => { status.textContent = text; };

  /* ---------- a small round button: what it does, and its sign ---------- */
  const KNOBS = {
    stop: ["Stop changing by itself", "M9.5 8v8M14.5 8v8"],
    go: ["Change by itself", "M9.5 7.5v9l7-4.5z"],
    before: ["Previous walk", "M13.5 7.5 9 12l4.5 4.5"],
    after: ["Next walk", "M10.5 7.5 15 12l-4.5 4.5"],
  };
  function mark(button, does) {
    const [name, sign] = KNOBS[does];
    button.title = name;
    button.setAttribute("aria-label", name);
    $("path", button).setAttribute("d", sign);
  }
  function knob(does, press) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "knob";
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg>';
    mark(button, does);
    button.addEventListener("click", press);
    return button;
  }

  /* ---------- the walks: three on tiles, which take turns, and the others in a row of badges. Each can be picked, with or without
     the forest ---------- */
  const walkStep = stopOf("walks");
  const walkBeat = beats.find(({ el }) => el === walkStep);
  const worn = $(".worn", walkStep);
  const lists = $$(".walk-ways ol", walkStep);
  const row = $(".walk-more ul", walkStep);
  const badges = $$("[data-walk] > *", walkStep).map((made, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = made.className;
    button.append(...made.childNodes);
    made.replaceWith(button);
    button.addEventListener("click", () => pick(i));
    return button;
  });
  Object.assign(walkBeat, { tabs: badges, turns: [...lists.keys()] });

  /* the stops of a walk that has no tile are in walks.json, which comes with the forest or when it is first asked for */
  let listed = null;
  const routes = () => (listed ||= json("walks.json").catch((error) => {
    listed = null;
    throw error;
  }));
  const put = (name, ...inside) => {
    const el = document.createElement(name);
    el.append(...inside);
    return el;
  };
  /* where such a walk is told of: in the place of the lists */
  const other = put("div");
  lists[0].parentElement.append(other);
  /* what there is to say of walk `n` */
  function tell(n, { stops = [], from, shown, near } = {}) {
    const name = $("strong", badges[n]).textContent;
    const long = $("strong ~ span", badges[n])?.textContent || "";
    const names = lists[n] ? $$("li", lists[n]).map((li) => li.textContent) : stops.map((s) => s[2]);
    const where = [!names.length && from && `Starts at ${from}`, shown === false && (near ? "Only its start is on the map" : "Starts beyond this map")].filter(Boolean).join(". ");
    if (!lists[n]) {
      other.replaceChildren(put("p", put("strong", name), " ", put("span", long)));
      if (names.length) other.append(put("ol", ...names.map((stop) => put("li", stop))));
      if (where) other.append(put("p", `${where}.`));
    }
    return `${[name, long, names.join(", "), where].filter(Boolean).join(". ")}.`;
  }
  function pick(n) {
    turnTo(walkBeat, n, true);
    const known = tell(n);
    if (lists[n]) say(known);
    else routes().then((all) => { if (walkBeat.on === n) say(tell(n, all[n])); }, () => say(known));
  }
  /* walk `n` is on: its badge stands on the card, its stops are told and its way is what the camera looks at */
  function follow(n) {
    STOPS.walks.look = { ...STOPS.walks.look, walk: n };
    worn.style.cssText = $(".walk-badge", badges[n]).style.cssText;
    [...lists, other].forEach((way, i) => way.classList.toggle("here", i === Math.min(n, lists.length)));
    if (lists[n]) return other.replaceChildren();
    other.style.cssText = badges[n].parentElement.style.cssText;
    stopAt(badges[n]);
  }

  /* the row is one stop for the keyboard, and the arrow keys go along it. It is moved only by those keys and by the round buttons
     at its ends, never under a finger that is on it */
  const others = badges.slice(lists.length);
  const stopAt = (badge) => others.forEach((b) => { b.tabIndex = b === badge ? 0 : -1; });
  function along(badge) {
    const { offsetLeft, offsetWidth } = badge.parentElement;
    row.scrollTo({ left: offsetLeft + (offsetWidth - row.clientWidth) / 2, behavior: calm.matches ? "auto" : "smooth" });
  }
  others.forEach((b) => { b.title = b.textContent; });
  stopAt(others[0]);
  row.addEventListener("focusin", (event) => stopAt(event.target));
  row.addEventListener("keydown", (event) => {
    const at = others.indexOf(event.target);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: others.length - 1 }[event.key];
    const next = others[(to + others.length) % others.length];
    if (!next || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    next.focus({ preventScroll: true });
    along(next);
  });
  /* a reader who looks along the row is choosing, so the turns stop */
  row.addEventListener("scroll", () => { if (live && beats[step] === walkBeat && !rests(walkBeat)) rest(walkBeat); }, { passive: true });
  /* to the walk before or after the one that is on, past those that the map has nothing of */
  function stride(by) {
    let n = walkBeat.on;
    for (let i = 0; i < badges.length; i++) {
      n = (n + by + badges.length) % badges.length;
      if (walks?.[n].shown !== false) break;
    }
    pick(n);
    if (!lists[n]) along(badges[n]);
  }
  for (const [does, by, where] of [["before", -1, "beforebegin"], ["after", 1, "afterend"]]) {
    const button = knob(does, () => stride(by));
    button.tabIndex = -1;
    row.insertAdjacentElement(where, button);
  }
  turnTo(walkBeat, 0);

  /* the forest draws the walk that is on while the reader is at the walks, and none anywhere else */
  let drawn = -1;
  function stroll() {
    const n = beats[step] === walkBeat ? walkBeat.on : -1;
    if (!api || !walks || n === drawn) return;
    drawn = n;
    api.stroll(n);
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
    for (const { el, card } of beats.slice(1, -1)) {
      const high = card.offsetHeight;
      el.style.setProperty("--card-high", `${high}px`);
      el.classList.toggle("is-tall", high + 16 > h);
    }
    /* the cue has a place of its own under the words, and on a phone some of the forest is to be seen between them */
    story.classList.toggle("no-cue", cue.offsetTop - asked - wordsEnd() < (stacked ? 132 : 8));
  }
  const wordsEnd = () => Math.ceil(hero.getBoundingClientRect().bottom - story.getBoundingClientRect().top);
  /* what the cue and the banner take of the opening's foot */
  const footed = () => (story.classList.contains("no-cue") ? 16 : steps[0].offsetHeight - cue.offsetTop + 2) + asked;
  const resettle = () => {
    settle();
    if (live) wake();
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
    const { card } = beats[i];
    if (!stacked) {
      const left = card.offsetLeft + card.offsetWidth + 24;
      return { left, right: 10, top: i ? 16 : underLink(left), bottom: 10 + asked };
    }
    if (i === 0) {
      const top = Math.min(wordsEnd(), h - 48);
      return { left: 0, right: 0, top, bottom: Math.max(0, Math.min(footed(), h - top - least(h))) };
    }
    if (i === beats.length - 1) return { left: 0, right: 0, top: 20, bottom: Math.max(h * 0.35, asked) };
    const top = now(beats[i]).light ? 46 : 8;
    return { left: 0, right: 0, top, bottom: Math.min(card.offsetHeight + 16 + asked, close(seen(i)) ? h * 0.72 : h - top - least(h)) };
  }
  /* How much of the towns' names is wanted. With a mouse only the town pointed at has its name up, and there is room for that
     wherever the whole forest is seen. With nothing to point with all twelve are up, so they are only in the opening, and only
     where there is room for them */
  function named(i) {
    if (mouse.matches) return close(seen(i)) ? 0 : 1;
    const { left, right } = clear(i);
    const high = stacked ? back.clientHeight - wordsEnd() - footed() : back.clientHeight - 26 - asked;
    return now(beats[i]).names && back.clientWidth - left - right >= SIGNS.wide && high >= SIGNS.high ? 1 : 0;
  }

  /* ---------- the camera ---------- */
  const ease = (u) => u * u * (3 - 2 * u);
  /* stacked, the opening's overview leaves room for the "To London" sign above the "Scroll to explore" cue */
  function seen(i) {
    const s = now(beats[i]);
    if (beats[i] === journey && riding()) return { ...RIDE, back: !journey.on, aboard };
    if (i === step && sight()) return { mark: sight(), ...SIGHT };
    return (s === STOPS.trees && sub ? null : s.look) || (stacked ? (i ? {} : { share: [0.98, 0.9, 0.015] }) : WIDE);
  }
  /* what there is to see at a beat, `u` of the way through it. Where stops take turns the time is theirs, and the camera is still */
  function view(i, u) {
    const along = beats[i] === journey && riding() ? rode : beats[i].tabs.length ? 0 : ease(u);
    return { mix: [seen(i), along, i === step && sight() ? showcase(clear(i), sight()) : clear(i)], names: named(i) };
  }
  function steer() {
    if (!api) return;
    const here = view(step, done);
    let [a, b, t] = [here, here, 0];
    const next = beats[step + 1];
    /* the forest grows whole and at a distance first, wherever the page has been scrolled to meanwhile */
    if (!grown) a = b = view(0, 0);
    else if (flown < 1) [a, t] = [left, leant + (1 - leant) * ease(flown)];
    else if (next && !calm.matches) {
      /* so that the map answers the finger as the next beat comes onto the screen, gently at first: from near to a tree a small
         part of the way is far enough to lose it */
      const near = (innerHeight - next.el.getBoundingClientRect().top) / (innerHeight - line());
      [b, t] = [view(step + 1, 0), LEAN * Math.min(1, Math.max(0, near)) ** 2];
    }
    const [from, to] = [a.mix[2], b.mix[2]];
    insets = Object.fromEntries(Object.keys(from).map((key) => [key, from[key] + (to[key] - from[key]) * t]));
    if (now() === STOPS.tag) lookup(done);
    const was = zoomed;
    zoomed = (t < 0.98 && close(a.mix[0])) || (t > 0.02 && close(b.mix[0]));
    if (zoomed && !was) api.point(null);
    /* the forest draws itself anew each time it is asked, so it is asked only for something else */
    const look = { mix: [a.mix, b.mix, t], names: Math.max(Math.min(a.names, b.names), t < 0.5 ? a.names * (1 - t * 2) : b.names * (t * 2 - 1)) };
    const key = JSON.stringify(look);
    if (live && key === looked) return;
    looked = key;
    const station = api.look(look);
    const label = $(".next-stop strong");
    if (station && now() === STOPS.train && label.textContent !== station) {
      label.textContent = station;
      $$(".rail-line li").forEach((li) => li.classList.toggle("soon", li.dataset.station === station));
    }
  }
  /* the streets of this beat's towns and the next two's are made while the reader reads */
  let soon = 0;
  function ahead() {
    clearTimeout(soon);
    const slugs = beats.slice(step, step + 3).flatMap(({ stops }) => stops.flatMap((s) => STOPS[s.dataset.stop].streets || []));
    soon = setTimeout(() => api?.streets([...new Set(slugs)].slice(0, stacked ? 5 : 6)), 350);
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
    const button = event.target.closest("button.fact:is([data-key], [data-sub])");
    if (!button) return;
    /* the reader has something to look at here, so the turns stop */
    const beat = beats.find(({ card }) => card.contains(button));
    if (beat.tabs.length) rest(beat);
    const { key, sub: kind } = button.dataset;
    if (key) {
      lit = key === lit ? null : key;
      sub = null;
    } else sub = sub === kind ? now().sub || null : kind;
    words();
    signs();
    wake();
    if (key) say(`${total.textContent} ${totalWords.textContent}`);
    else say(button.getAttribute("aria-pressed") === "true" ? `Showing ${$("span", button).textContent} on the map` : "");
  });

  /* ---------- the tagged tree: its number is typed in, then its record fills in, and the coin is paid ---------- */
  const tagCard = $(".stop-card", stopOf("tag"));
  const filled = (u) => (u < 0.42 ? 0 : u < 0.54 ? 1 : u < 0.68 ? 2 : u < 0.8 ? 3 : 4);
  let filledAt = "";
  function lookup(u) {
    const text = TAG.slice(0, Math.min(TAG.length, Math.max(0, Math.ceil((u - 0.2) / 0.045))));
    const at = filled(u);
    win(at > 3);
    if (filledAt === at + text) return;
    filledAt = at + text;
    $(".typed", tagCard).textContent = text || "Tag number";
    $(".ask", tagCard).classList.toggle("some", !!text);
    ["known", "reigned", "checked"].forEach((c, i) => tagCard.classList.toggle(c, at > i));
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
  /* a coin in the air is gone, as when the reader has left the tree */
  function hush() {
    show++;
    purse.replaceChildren();
  }
  function win(yes) {
    if (yes === won) return;
    won = yes;
    hush();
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

  /* ---------- the turns and the beats. The turns rest where the reader has picked something, until they go to another beat, and
     everywhere once they have been stopped ---------- */
  /* the line of the stop that is on. Woodford's says when the train leaves, and Loughton's how far it has come */
  const fill = (beat, u) => beat.tabs[beat.on]?.style.setProperty("--done", beat !== journey || calm.matches ? u : beat.on ? rode : (!rests(beat) || u) ? u : 1);
  function rests(beat) {
    return calm.matches || stopped || beat.picked;
  }
  /* the button on each card says what it would do now */
  function signal() {
    for (const beat of beats) if (beat.knob) mark(beat.knob, rests(beat) ? "go" : "stop");
  }
  function rest(beat) {
    beat.picked = true;
    if (beat === beats[step]) done = 1;
    signal();
    wake();
  }
  /* stops the turns, or sets them going again where they rest */
  function halt(beat) {
    stopped = !rests(beat);
    beat.picked = false;
    /* what is shown at Woodford stays, and goes on from there */
    if (beats[step] === journey) braked = stopped;
    else if (beats[step].tabs.length) done = stopped ? 1 : 0;
    signal();
    wake();
  }
  /* gives stop or walk `n` of a beat its turn. One that the reader has picked keeps it until they go to another beat, but the train leaves all the same */
  function turnTo(beat, n, picked = false, from = beat === beats[step] && view(step, done)) {
    beat.on = n;
    beat.picked = picked && beat !== journey;
    braked = false;
    aboard = !!(n && from && from.mix[0].mark);
    signal();
    beat.tabs.forEach((tab, i) => tab.setAttribute("aria-pressed", String(i === n)));
    if (beat === walkBeat) follow(n);
    else beat.stops.forEach((s, i) => s.classList.toggle("here", i === n));
    if (from) arrive(from);
  }
  /* another stop is on: the camera leaves the view `from` for it, and it plays from its beginning. With reduced motion both are at
     their end at once */
  function arrive(from, lean = 0) {
    const beat = beats[step];
    const s = now();
    if (calm.matches) rode = journey.on;
    lit = s.light || null;
    sub = s.sub || null;
    [left, leant] = [from, lean];
    const stays = JSON.stringify(from.mix) === JSON.stringify(view(step, 0).mix);
    flown = !grown || calm.matches || stays ? 1 : 0;
    done = calm.matches || !s.ms || (beat.tabs.length && !s.sights && rests(beat)) ? 1 : 0;
    /* the town pointed at is let go only as the camera leaves: from nature to food it stays, and so does the name */
    if (!stays) {
      over = null;
      api?.point(null);
    }
    stroll();
    words();
    signs();
    ahead();
    if (live && grown && step) headStart();
    wake();
  }
  /* the beat that the page has been scrolled to is the last whose top has come above this line */
  const line = () => innerHeight * (stacked ? 0.7 : 0.55);
  function reach() {
    let at = 0;
    beats.forEach(({ el }, i) => { if (el.getBoundingClientRect().top < line()) at = i; });
    if (at === step) {
      if (beats[at] !== journey || half() === side) return;
      side = half();
      if (journey.on !== side) turnTo(journey, side);
      return;
    }
    const from = view(Math.max(0, step), done);
    const first = step < 0;
    beats.forEach((beat, i) => {
      beat.el.classList.toggle("here", i === at);
      beat.el.classList.toggle("past", i < at);
      if (i !== at) beat.picked = false;
    });
    signal();
    step = at;
    hush();
    /* The train is at Woodford for whoever comes from above, and at Loughton for whoever comes from below. Who comes to the other of its screens is
       taken there by it. A tall card stays as it is: turning it would take away the button that the keyboard has just scrolled to */
    const here = beats[at] === journey;
    side = here || tall() ? half() : Number(beats.indexOf(journey) < at);
    if (journey.on !== side) turnTo(journey, side, false, null);
    if (!here || first) [rode, pace] = [side, 0];
    arrive(from, LEAN);
  }

  /* ---------- the clock: one for the camera's way to a stop and for what plays there. It runs only while there is more to come ---------- */
  let frame = 0;
  let last = 0;
  function wake() {
    if (!frame) frame = requestAnimationFrame(tick);
  }
  function tick(time) {
    const ms = last && Math.min(time - last, 250);
    frame = last = 0;
    if (!inView || story.classList.contains("is-leaving")) return;
    reach();
    if (live && grown && play(ms)) {
      last = time;
      wake();
    }
    caption();
    steer();
  }
  /* another `ms` have gone by. True while there is more to come */
  function play(ms) {
    const beat = beats[step];
    flown = Math.min(1, flown + ms / FLY_MS);
    if (riding()) ride(ms / 1000);
    /* a stop starts once the camera is nearly there, and the turns wait for a reader who is on their card, except on the button
       that has just set them going */
    const shown = sight();
    const waits = (flown < 0.8 && !shown) || (beat === journey && riding()) || (beat.tabs.length > 0 && (rests(beat) || beat === held || !!$(":focus-visible:not(.knob)", beat.card)));
    if (done < 1 && !waits) {
      const from = beat === journey && view(step, done);
      done = Math.min(1, done + ms / now().ms);
      if (done === 1 && beat.tabs.length) turnTo(beat, beat.turns[(beat.turns.indexOf(beat.on) + 1) % beat.turns.length]);
      /* from one thing to see to the next the camera goes as it does from stop to stop */
      else if (sight() !== shown) [left, flown, leant] = [from, 0, 0];
    }
    fill(beat, done);
    return flown < 1 || (done < 1 && !waits) || (beat === journey && riding() && (!braked || pace !== 0));
  }

  /* with the forest's room made, stops that share a beat are on one card, with a tab for each */
  function deal() {
    back.append(exhibits);
    for (const beat of beats.filter(({ stops }) => stops.length > 1)) {
      beat.tabs = beat.stops.map(({ dataset }, i) => {
        const tab = document.createElement("button");
        tab.type = "button";
        tab.textContent = dataset.stop[0].toUpperCase() + dataset.stop.slice(1);
        tab.addEventListener("click", () => turnTo(beat, i, true));
        return tab;
      });
      beat.turns = [...beat.tabs.keys()];
      const row = document.createElement("div");
      row.className = "turn-tabs";
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", beat.card.dataset.label);
      row.append(...beat.tabs);
      beat.card.prepend(row);
    }
    for (const beat of beats.filter(({ tabs }) => tabs.length)) {
      beat.knob = knob("stop", () => halt(beat));
      $(".turn-tabs, .lead", beat.card).append(beat.knob);
      turnTo(beat, beat.turns[0]);
      /* a page that is scrolled under a mouse lying still does not count, and one left lying there only for so long */
      let lying = 0;
      const letGo = () => {
        clearTimeout(lying);
        held = null;
        wake();
      };
      beat.card.addEventListener("pointermove", (event) => {
        if (!event.movementX && !event.movementY) return;
        letGo();
        if (event.target.closest(".knob") === beat.knob) return;
        held = beat;
        lying = setTimeout(letGo, HELD_MS);
      });
      beat.card.addEventListener("pointerleave", letGo);
      beat.card.addEventListener("focusin", (event) => {
        const n = beat === walkBeat ? -1 : beat.stops.findIndex((s) => s.contains(event.target));
        if (n >= 0 && n !== beat.on) turnTo(beat, n, beat.picked);
      });
      beat.card.addEventListener("focusout", wake);
    }
  }

  /* ---------- a head start: the app draws its map with an engine of its own, and a reader who has gone on from the opening may
     well go there. It is put in the browser's cache, at the address the app will ask for, and nothing of it runs here. One that
     does not come is left to the app ---------- */
  let sent = false;
  function headStart() {
    const { saveData, effectiveType = "4g" } = navigator.connection || {};
    if (sent || saveData || effectiveType !== "4g") return;
    sent = true;
    const get = (address, as) => fetch(address, { priority: "low" }).then((answer) => answer[as]());
    idle(() => get("/js/app-cache-version.js", "text")
      .then((source) => get(`/js/places-map-3d.js?v=${/v\d+/.exec(source.slice(source.indexOf("APP_CACHE_VERSION")))[0]}`, "blob"))
      .catch(() => {}));
  }

  /* ---------- off into the map: the camera starts its move in and the cards fade, then the page changes ---------- */
  let going = 0;
  /* The app is told that its reader comes from the forest, and to which town ("" for all of them), so that it begins with its
     own 3D and not with the flat map */
  function tellApp(href) {
    const to = /^\/places\/(?:([a-z-]+)\/)?(?=$|[?#])/.exec(href);
    try {
      if (to) sessionStorage.setItem("ff-from-forest", to[1] || "");
      else sessionStorage.removeItem("ff-from-forest");
    } catch { /* with nowhere to put it the app begins as it does for anyone */ }
  }
  function leave(href) {
    if (live) tellApp(href);
    if (!live || calm.matches) return location.assign(href);
    story.classList.add("is-leaving");
    hush();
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
    if (!link || !live || event.defaultPrevented || link.target) return;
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
    looked = "";
    if (live) wake();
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
    live = grown = false;
    flown = 1;
    clearTimeout(soon);
    press(false);
    win(false);
    for (const beat of beats) {
      fill(beat, 1);
      beat.knob?.remove();
    }
    try { api?.destroy(); } catch (e) { console.error(e); }
    api = null;
    stage?.remove();
    story.classList.remove("is-live");
    story.classList.add("is-plain");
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

  const idle = (f) => (window.requestIdleCallback || setTimeout)(f, { timeout: 3000 });
  async function start() {
    herd().catch(() => {});
    let list;
    [grid, { towns }, list] = await Promise.all([json("grid.json"), json("towns.json"), routes(), script("/assets/home/forest-3d.js")]);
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
      /* on the journey it keeps close to the train, and has come to rest by the time there is something to read */
      follow: () => (beats[step] === journey ? 3.4 : 1.9),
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
    grown = scrollY >= innerHeight * 1.5;
    steer();
    const opened = forest.open({ animate: !calm.matches && !grown });
    /* the rest of it, while the first of it is on the screen */
    forest.prepare("forest").catch(fail);
    live = true;
    story.classList.add("is-live");
    tagCard.classList.add("is-driven");
    lookup(calm.matches ? 1 : 0);
    for (const beat of beats) fill(beat, calm.matches || beat.picked ? 1 : 0);
    press(true);
    await opened;
    if (api !== forest) return;
    const from = view(grown ? step : 0, 0);
    grown = true;
    arrive(from);
    await new Promise((resolve) => idle(resolve));
    if (api !== forest) return;
    forest.walks(list);
    walks = list;
    if (!lists[walkBeat.on]) tell(walkBeat.on, walks[walkBeat.on]);
    stroll();
    /* the camera can go to a walk only now, so a reader who is at the walks already is taken to theirs */
    looked = "";
    wake();
  }

  if (supported()) {
    /* room for the camera's moves is made before the first paint, so nothing jumps when the forest takes over */
    html.classList.add("story-3d");
    /* so the towns do not stand in the still, vanish and grow again; with reduced motion the 3D appears complete */
    if (!calm.matches) ground("forest", "land");
    deal();
    settle();
    reach();
    addEventListener("scroll", wake, { passive: true });
    new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      if (inView) wake();
      else hush();
    }).observe(story);
    const refit = () => {
      if (!live) return;
      looked = "";
      api.resize();
      wake();
    };
    if ("ResizeObserver" in window) {
      const cards = new ResizeObserver(resettle);
      beats.forEach(({ card }) => cards.observe(card));
      new ResizeObserver(() => { settle(); refit(); }).observe(back);
    }
    dark.addEventListener?.("change", refit);
    const begin = () => idle(() => start().catch(fail));
    if (document.readyState === "complete") begin();
    else addEventListener("load", begin, { once: true });
  }
})();
