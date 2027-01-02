/*
 * The homepage's scroll story (spec/spec-marketing.md §5). Every stop is real markup that reads over a still picture of
 * the forest. Where the device can draw it, the 3D forest (forest-3d.js, global HomeForest3d) then takes the still's
 * place: each screen of scrolling brings the next beat, the camera flies there and shows what there is by itself, signs say
 * what it is, and the cards' tiles become buttons. Nothing here is needed to read the page or to follow its links.
 */
(function () {
  "use strict";

  const milesOff = (metres) => {
    const miles = metres / 1609.344;
    const to = miles < 20 ? 1 : miles < 100 ? 5 : miles < 1000 ? 10 : 100;
    const n = Math.round(miles / to) * to;
    return miles < 1 ? "less than a mile" : `about ${n.toLocaleString("en-GB")} ${n === 1 ? "mile" : "miles"}`;
  };
  // The same small formatter is exercised by the Node unit tests without booting the DOM.
  if (typeof document === "undefined" && typeof module !== "undefined" && module.exports) {
    module.exports = { milesOff };
    return;
  }

  const story = document.querySelector(".story");
  if (!story) return;
  const $ = (q, e = story) => e.querySelector(q);
  const $$ = (q, e = story) => [...e.querySelectorAll(q)];
  const html = document.documentElement;
  /* an error while this starts leaves the plain page, with a card for every stop, as where it does not load (index.html) */
  const plain = () => {
    html.classList.remove("js", "story-3d", "story-js");
    history.scrollRestoration = "auto";
    $$(".turn-tabs, .knob, .pilot, .play").forEach((el) => el.remove());
  };
  addEventListener("error", plain);
  const back = $(".story-back");
  const steps = $$(".stop");
  const status = $("#storyStatus");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const mouse = matchMedia("(hover: hover) and (pointer: fine)");
  const fmt = (n) => n.toLocaleString("en-GB");
  const onScreen = (el) => {
    const { top, bottom } = el.getBoundingClientRect();
    return bottom > 0 && top < innerHeight;
  };

  const BASE = "/assets/home/story/";
  const ICONS = "/assets/home/map-icons/";
  const COWS_URL = "/api/cows?center=0.06371428038973509,51.656022523996725";
  const LEAVE_MS = 450;
  /* on the way into a town its still picture begins to come up over the forest at `at`, as the camera comes to its place, and takes `ms` until the
     page may change: a little more than it needs (--motion-slow), so that all of it has been on the screen */
  const RAISE = { at: 300, ms: 300 };
  /* how long the page that a reader goes to may take to come before they have this one again */
  const STAY_MS = 6000;
  /* how long the page takes from one stage to the next */
  const GLIDE_MS = 1100;
  /* how long the camera is on its way to a stop, and how much of that way it leans over while the page is still being
     scrolled there */
  const FLY_MS = 1500;
  /* a stop starts to play once the camera has gone this much of its way there */
  const NEARLY = 0.8;
  const LEAN = 0.12;
  /* what the twelve towns' name signs need of the screen */
  const SIGNS = { wide: 340, high: 240 };
  /* The whole forest is never made smaller than this much of a screen `h` high: from further off it is out of the camera's
     sight. Where there is less room than that, its foot is behind the card or the cookie banner */
  const least = (h) => h * 0.33 + 16;

  /* The walks go by one after another, in milliseconds. Only the first of them and that by the veteran trees are taken stop by stop, so that it can take its time; each of the others has its line drawn whole, in `whole` of the usual time. The first is drawn from stop to stop: it comes to the
     first name `come` after the camera has set out, to another in every `each`, and the finished round is seen until the walk's `drawn` are over, which begin once the camera is nearly there. For the others the
     camera goes back once to the ground of all of them, for which the first of these has `back` and any after it `by`, and only the name of each comes up there: `named` after the camera has set out for them, and `soon` where it is there already. The line by the
     veteran trees sets out after `sets` and is all there after `ends`. Its card is picked after `picks`, and it is there for `last` */
  const RAIL = { come: 1500, each: 2000, drawn: 5400, back: 2400, by: 1500, named: 1300, soon: 200, sets: 1400, ends: 3900, picks: 4200, last: 5000, whole: 0.35 };
  /* to a walk, and from one to the next, the camera takes so long, and goes closely (`follow`) */
  const TO_WALK = { ms: 1800 };
  /* The map keeps so much clear for a walk and its pins: at the top there is room for a name over the highest of them under the buttons in the corner. A name goes no nearer to the edge than `edge` */
  const NAMED = { top: 96, side: 24, edge: 8 };
  /* west, south, east and north of all of them */
  const ALL_WALKS = [0.009, 51.6275, 0.062, 51.673];

  /* ---------- the stops: how long each plays (`ms`), and how much longer it stays (`more`) before the journey goes on. What the map does in its
     own time is waited for, and then there is `rest` to look at it. What the camera looks at, what is lit, and whose streets it needs ---------- */
  const WIDE = { yaw: -0.62, pitch: 0.7, share: [0.98, 0.88, -0.02] };
  /* near enough to a town to see its streets: a share over 1 lets the edges of the town go past the clear part of the screen */
  const TOWN = [1.6, 1.45];
  /* Where the land is in each still picture, as shares of it: left, top, right and foot, with nothing to point with and then with a mouse,
     for which the engine keeps more room over the buildings. They are the app's own (`boxes` in PLACES_MAP_STILLS): `npm run sync:counts` writes them */
  const LIES = {
    phone: [[0.2728, 0.1836, 0.7628, 0.7364], [0.2728, 0.1509, 0.7628, 0.7364]],
    tall: [[0.2437, 0.1305, 0.7563, 0.7501], [0.2437, 0.0854, 0.7563, 0.7501]],
    wide: [[0.3286, 0.0944, 0.6714, 0.8149], [0.3286, 0.0402, 0.6714, 0.8149]],
  };
  /* Nature shows the types of its trees for the first of these ms, with all of nature on the map, and then goes through their ages, each for the second. The signs take up to 0.4 s to come up, and are to be
     there in full for half of that at least */
  const AGES = { after: 2400, each: 1100, of: ["under100", "from100", "from150", "over200"] };
  const NATURE_MS = AGES.after + AGES.each * AGES.of.length;
  const STOPS = {
    start: { names: 1 },
    /* `tour`: from where in it each age of the trees is shown on the map. Its figures go by with that, and add nothing to it as words to read */
    nature: { ms: NATURE_MS, short: true, light: "nature", sub: "wild", tour: AGES.of.map((key, i) => [(AGES.after + AGES.each * i) / NATURE_MS, key]) },
    food: { ms: 6000, light: "food" },
    history: { ms: 6000, light: "history" },
    /* The train and the buses are how to get here and not what the page is about, so neither keeps the reader long (owner, 2 Jan 2027).
       The train comes out from behind the painted London at the south end of the land, and the camera then goes on with it. `london`: how far through this it is half out */
    train: { ms: 5500, short: true, even: true, look: { rail: "main", between: ["Leyton", "Leytonstone"], pitch: 0.5, dist: 46, london: 0.25 }, streets: ["leyton", "leytonstone", "wanstead", "woodford"] },
    /* The train waits at Leytonstone among the real buses, with the station's next departures on the card (`calls`) */
    leytonstone: { ms: 5000, short: true, look: { box: [0.0055, 51.566, 0.0105, 51.5708], yaw: 0.5, pitch: 0.85, share: [0.27, 0.3], train: ["main", "Leytonstone"] }, streets: ["leytonstone", "wanstead", "leyton"] },
    /* the train waits here for as long as this plays, and `sights` says from where in it each landmark is shown, and between them all of the ground again. Before each the walk to it is
       drawn from the one before, the first from the station: `walks` says from where to where (sights.json) */
    woodford: { ms: 17000, walks: [[0.4 / 17, 2.6 / 17], [9 / 17, 11.4 / 17]], look: { box: [0.0165, 51.601, 0.037, 51.617], yaw: -0.35, pitch: 0.55, train: ["main", "Woodford"] }, sights: [[2.6 / 17, "churchill"], [8 / 17, null], [11.4 / 17, "church-all-saints"]], streets: ["woodford", "buckhurst-hill", "chingford"] },
    /* The train comes to the station, which is seen (`at`) for `calls` ms. Then a herd is searched for from over all of the forest, and the camera comes in with the line of the way to it (`seek`) for `hunts` ms,
       and goes along that to the herd, with the tagged tree beside it, for `walks` ms (`look`) */
    cows: { ms: 13200, calls: 1000, hunts: 7600, walks: 4600, more: 1800, at: { box: [0.0465, 51.6345, 0.0645, 51.648], yaw: -0.2, pitch: 0.65, train: ["main", "Loughton"] },
      seek: { herd: true, hunt: { pitch: 0.75, share: [0.62, 0.56] }, yaw: -0.25, train: ["main", "Loughton"] }, look: { herd: true, along: 1, train: ["main", "Loughton"] }, streets: ["loughton", "high-beach", "buckhurst-hill"] },
    /* The tree beside the herd is looked up: its number is typed in, and its record comes (`LOOKS`). The coin is paid in the time that is left (`more`), and `rest` of that is for a look at the card */
    tag: { ms: 3300, more: 3100, rest: 1000, short: true, look: { tagged: true, yaw: -0.45, pitch: 0.26, tall: 0.6, train: ["main", "Loughton"] }, streets: ["loughton", "high-beach"] },
    /* The walks go by on their rail, and the last of them, by the veteran trees, is picked (`goBy`), each in its own time (`starts`). One whose route is shown is seen from above by itself (`near`), with all of its
       stops, as that by the veteran trees is, and `look` is for the others, whose lines and names come up over the ground of all of them (`walkLook`), and for as long as nothing of them has come */
    walks: { ms: 0, short: true, even: true, look: { box: ALL_WALKS, yaw: -0.3, pitch: 0.95, share: [0.96, 0.94], placed: true }, near: { yaw: [-0.9, 0.3], pitch: 0.75, share: [0.94, 0.94], placed: true }, streets: ["loughton", "high-beach", "chingford"] },
    /* All of the app's own walk by the veteran trees is seen from above, and stays: its line, which was picked at the walks, and its eight trees. One after another they are checked and pay their coins, the
       first after `first` ms and then one in each `each` (`checked`), while the card tells of three of them for three seconds or more (`telling`) */
    trees: { ms: 12000, even: true, first: 1900, each: 1050, look: { veterans: true, yaw: -0.9, pitch: 0.75, share: [0.9, 0.84] }, streets: ["high-beach", "loughton"] },
    /* `alone`: a reader who does nothing with the card has it for no longer than this, and one who does has the other from then on (`handle`) */
    filters: { free: true, more: 10000, alone: 4500 },
    news: { look: { yaw: 0.25, pitch: 0.62 } },
  };
  const stopOf = (name) => steps.find((s) => s.dataset.stop === name);
  const close = (look) => ["towns", "box", "path", "tagged", "found", "herd", "rail", "walk", "veterans", "mark"].some((key) => key in look);

  /* ---------- the beats: what one swipe brings. Some stops share one and take turns (`turns`) at being on, each with a tab. The
     walks go by on a rail of cards, with a quiet mark for each in the place of a tab ---------- */
  const beats = [...$(".story-stops").children].map((el) => ({ el, card: el.firstElementChild, stops: el.matches(".stop") ? [el] : $$(".stop", el), tabs: [], on: 0, picked: false }));
  /* the stop that is on */
  const now = (beat = beats[step], n = beat.on) => STOPS[(beat.stops[n] || beat.el).dataset.stop];
  /* The journey: the train waits at Leytonstone and takes the reader on to Woodford and Loughton, by the clock, or as soon as they scroll on or press
     a station. The beat has a screen of scrolling for each of its stops, and it does not go back by itself. `rode` is how far the train has come, from 0 to 1,
     and `pace` how much of the way it goes in a second: it draws away, brakes and turns round as a train does. The button that stops the turns
     stops it on its way too (`braked`). `HALTS`: where it is on that way for each of the stops, as the page has it (`data-halts`). It goes by Buckhurst Hill on its way */
  const journey = beats.find(({ el }) => "each" in el.dataset);
  const HALTS = journey.el.dataset.halts.split(" ").map(Number);
  const LAST = HALTS.length - 1;
  const WOODFORD = journey.stops.indexOf(stopOf("woodford"));
  const haltLook = (n) => (n === LAST ? STOPS.cows.at : (n ? STOPS.woodford : STOPS.leytonstone).look);
  /* The stretch that the train is on: from the station that was behind it as it set out to the one that it goes to, past any between them */
  let leg = null;
  function stretch() {
    const to = journey.on;
    if (leg?.to !== to) leg = { to, ends: rode < HALTS[to] ? [HALTS.findLastIndex((at) => at <= rode), to] : [to, HALTS.findIndex((at) => at >= rode)] };
    return leg.ends;
  }
  const along = ([a, b]) => (rode - HALTS[a]) / (HALTS[b] - HALTS[a]);
  /* the parts of the forest by the line, as the card names them, each under its own sign on the map as the train goes past it */
  const BY_LINE = [...document.querySelectorAll("[data-stop=train] .by-line li")].map((li) => {
    const [name, walk] = [...li.children].map((part) => part.textContent);
    return [{ at: li.dataset.at.split(",").map(Number), text: `${name} \u00b7 ${walk.replace(/ from .*/, "")}` }];
  });
  STOPS.train.look.spots = STOPS.leytonstone.look.spots = BY_LINE[0];
  function onRails() {
    const ends = stretch();
    return { spots: BY_LINE[ends.includes(LAST) ? 1 : 0], ride: ends.map(haltLook), rail: "main", between: ends.map((n) => haltLook(n).train[1]), yaw: ends.map((n) => haltLook(n).yaw), pitch: 0.5, dist: 46, back: rode > HALTS[journey.on], aboard };
  }
  const SIGHT = { yaw: -0.35, pitch: 0.6, scale: 70, train: STOPS.woodford.look.train };
  const [PACE, PULL] = [0.127, 0.127];
  let rode = 0;
  let pace = 0;
  let side = 0;
  let braked = false;
  /* from a landmark, or from the herd, the camera goes to right behind the train, which stands until it is nearly there, so that the reader sees it leave */
  let aboard = false;
  const riding = () => rode !== HALTS[journey.on];
  function ride(s) {
    if (aboard && flown < 0.6) return;
    const far = HALTS[journey.on] - rode;
    const want = braked ? 0 : Math.sign(far) * Math.min(PACE, Math.sqrt(2 * PULL * Math.abs(far)));
    pace += Math.min(PULL * s, Math.max(-PULL * s, want - pace));
    rode = Math.min(1, Math.max(0, rode + pace * s));
    if (braked || Math.abs(HALTS[journey.on] - rode) > 0.002) return;
    rode = HALTS[journey.on];
    pace = 0;
  }
  /* which of its screens the page is at: the next once its head has come above the line. A card that is not held in view has the one */
  const tall = () => journey.el.matches(".is-tall");
  function half() {
    const { top, height } = journey.el.getBoundingClientRect();
    return tall() ? journey.on : Math.min(LAST, Math.max(0, Math.floor(((line() - top) * (LAST + 1)) / height)));
  }
  /* The stop at Loughton: the camera is still at the station, then the herd is searched for (`searched`, how far through that it is, as the forest reckons it), and then it is walked to (`trod`), each from 0 to 1 */
  const played = () => done * STOPS.cows.ms;
  const alights = () => beats[step] === journey && now() === STOPS.cows && !riding() && played() < STOPS.cows.calls;
  const searched = () => Math.min(1, Math.max(0, played() - STOPS.cows.calls) / STOPS.cows.hunts) * HUNT.ends;
  const trod = () => Math.min(1, Math.max(0, played() - STOPS.cows.calls - STOPS.cows.hunts) / STOPS.cows.walks);
  /* how much of the time at the tagged tree has gone by, in milliseconds */
  const visit = () => (calm.matches || stopped ? 1 : done) * STOPS.tag.ms;
  /* How far the walk to Woodford's landmarks has come: at the first of them at 1 and at the second at 2. It is all there with no movement wanted, and for a reader who has stopped that before
     it set out. A row that is pressed (`part`) has it as far as its own landmark at once, where the card has its rows to be seen */
  let part = null;
  function walked() {
    if (part !== null) return part + 1;
    const { walks: legs } = STOPS.woodford;
    const far = calm.matches ? 0 : legs.reduce((sum, [from, to]) => sum + ease(Math.min(1, Math.max(0, (done - from) / (to - from)))), 0);
    return (calm.matches || stopped) && !far ? legs.length : far;
  }
  const strides = () => beats[step] === journey && journey.on === WOODFORD && !riding() && done > 0;
  /* the landmark that is shown beside the waiting train. With no movement wanted the card itself has them, and where it has kept them (`kept`)
     under the forest there is no room over it for a caption */
  const captioned = () => !calm.matches && part === null && !(kept && stacked);
  const sight = () => (live && beats[step] === journey && journey.on === WOODFORD && !riding() && captioned() && STOPS.woodford.sights.findLast(([from]) => done >= from)?.[1]) || null;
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
    /* it stands in the middle, clear of the buttons in the corner */
    const [top, bottom] = stacked ? [8, c.bottom] : [h * 0.15, Math.max(c.bottom, h * 0.13)];
    const key = JSON.stringify([id, h, c]);
    if (key !== laid) {
      laid = key;
      Object.assign(exhibits.style, { left: `${c.left}px`, right: `${c.right}px`, bottom: `${bottom}px` });
      const words = captions.get(id);
      /* with little room it goes without its stamp, which the card has, then without how far the walk there is, and with next to none it has the name only */
      exhibits.classList.remove("is-bare", "is-short", "is-brief");
      for (const less of ["is-bare", "is-short", "is-brief"]) if (h - top - bottom - words.offsetHeight < 84) exhibits.classList.add(less);
      under = words.offsetHeight + 4;
    }
    return { ...c, top, bottom: bottom + under };
  }
  /* The caption that is on the map, and whether it is `up` yet, which takes it `--motion-leave` and then `--motion-entrance`. Its stamp lands on it only then */
  const UP_MS = 1000;
  let titled = { id: null, up: false, lands: 0 };
  function caption() {
    const id = sight();
    /* nor does the card's own church stand in its corner while the walk to the other one is on the map */
    story.classList.toggle("is-showing", !!id || (live && !calm.matches && !stopped && strides()));
    const there = flown >= NEARLY ? id : null;
    if (there !== titled.id) {
      for (const [name, el] of captions) el.classList.toggle("here", name === there);
      clearTimeout(titled.lands);
      titled = { id: there, up: false, lands: there && setTimeout(() => { titled.up = true; arrivals(); }, UP_MS) };
    }
    /* Where the map shows neither landmark the card has both rows to be seen: as the reader comes to it before the forest does, and where they
       have stopped the movement. It changes only while the reader is above its foot: a card that grows over them would move the page under their eyes.
       On a screen lower than 600px the card with both is taller than the screen, so the page would get shorter, and Back from a town would miss its stop */
    const at = beats.indexOf(journey);
    if (step <= at && !kept) {
      if (!live) story.classList.toggle("is-told", step >= at - 1 && journey.on <= WOODFORD && back.clientHeight >= 600);
      else if (!stopped || id) story.classList.remove("is-told");
      else if (journey.on <= WOODFORD) story.classList.add("is-told");
    }
    /* a row can be pressed only where it is to be seen */
    const seen = calm.matches || story.matches(".is-told") ? 0 : -1;
    for (const row of rows) if (row.tabIndex !== seen) row.tabIndex = seen;
  }

  /* what one lit thing is called, one and several */
  const WORDS = {
    nature: ["veteran tree, pond or stream", "veteran trees, ponds and streams"],
    food: ["place to eat, drink and shop", "places to eat, drink and shop"],
    transport: ["way to get here", "ways to get here"],
    history: ["piece of history", "pieces of history"],
    locations: ["local place", "local places"],
    stories: ["story", "stories"],
  };
  const ICON_OF = {
    trees: "tree", ponds_streams: "ponds", pubs: "beer", restaurants: "restaurant", cafes: "cafe", shops: "shop",
    national_rail: "national-rail", plaques: "blue-plaques", monuments: "monument", ww2: "wwII", churches: "church",
    campsites: "campsite", courts: "court", gyms: "gym", legends: "ghost", film_tv: "film",
    under100: "tree", from100: "tree", from150: "tree", over200: "tree",
  };
  /* on the map each kind of the trees has its own leaf. Of the others more are hollies than anything else, as on nature's card */
  const LEAF_OF = { beech: "beech", oak: "oak", hornbeam: "hornbeam", other: "holly" };
  const GROUPED = { wild: ["trees", "ponds_streams"] };

  /* the stage that the page is on its way to, with the place that it has there */
  let bound = null;
  /* the journey's buttons */
  let pilot = null;
  let api = null;
  let live = false;
  let grid = null;
  let towns = null;
  let walks = null;
  let cows = [];
  /* what the app calls each of them: by the number of her collar, where that has one */
  const called = new Map();
  /* the app's own names for the cows, which go by the number of the collar, or by where she stands for one that has none (test/home-story.test.js holds the two together) */
  const HERD_NAMES = "Mabel Elsie Bessie Maud Nellie Hilda Pearl Ada Edith Agnes Ethel Dora Ivy Winnie Vera Florence Beatrice Cora Olive Ruby Gladys Millicent Winifred Alma Clara Lottie Minnie Violet Sybil Eliza".split(" ");
  function herdName(serial, lat, lon) {
    const key = String(serial ?? "").trim().toLowerCase() || `position:${lat.toFixed(5)},${lon.toFixed(5)}`;
    let hash = 2166136261;
    for (const letter of key) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
    return HERD_NAMES[(hash >>> 0) % HERD_NAMES.length];
  }
  /* the beat that has been reached, the view the camera left for it, how far it has come from there, and how far the clock is
     through the stop that is on */
  let step = -1;
  let left = null;
  let flown = 1;
  /* how much of that way it had leaned over by then, which it does only for a beat that is scrolled to */
  let leant = 0;
  let done = 1;
  let looked = "";
  /* The journey goes on by itself: for how long the reader has had this stop, and how long the map has been waited for beyond its time. It begins
     once they have set off, and only where the page stands with the card whole in view. */
  let spent = 0;
  let late = 0;
  let off = false;
  let placed = false;
  /* a card taller than the screen whose foot the reader has come to */
  let read = null;
  let fingers = 0;
  /* the beat whose card the pointer is moving over, and how long after that it still counts */
  let held = null;
  const HELD_MS = 4000;
  /* whether the reader has done anything with the card that is on: from there on a stop that waits for that (`alone`) has all of its time */
  let handled = false;
  const handle = (beat) => {
    if (beat !== beats[step] || !now().alone) return;
    handled = true;
    spent = 0;
    wake();
  };
  /* the reader has stopped all that moves by itself, at every stop */
  let stopped = false;
  /* the two rows of Woodford's card were on the screen as the forest came, and have not been off it since (`clean`) */
  let kept = false;
  let lit = null;
  let sub = null;
  let over = null;
  /* the forest is made and takes the still picture's place, and has done so: from then on the camera goes where the page is */
  let made = false;
  let grown = false;
  let zoomed = false;
  let inView = true;
  let insets = { left: 0, top: 0, right: 0, bottom: 0 };
  const say = (text) => { status.textContent = text; };

  /* ---------- a small round button: what it does, and its sign ---------- */
  const KNOBS = {
    stop: ["Pause", "M9.5 8v8M14.5 8v8"],
    go: ["Play", "M9.5 7.5v9l7-4.5z"],
    freeze: ["Pause movement", "M9.5 8v8M14.5 8v8"],
    move: ["Play movement", "M9.5 7.5v9l7-4.5z"],
    back: ["Previous stop", "M13.5 7.5 9 12l4.5 4.5"],
    on: ["Next stop", "M10.5 7.5 15 12l-4.5 4.5"],
  };
  function mark(button, does) {
    const [name, sign] = KNOBS[does];
    button.title = name;
    button.setAttribute("aria-label", name);
    $(".sign", button).setAttribute("d", sign);
  }
  function knob(does, press, ring = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "knob";
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="sign"/></svg>' + ring;
    mark(button, does);
    button.addEventListener("click", press);
    return button;
  }

  /* ---------- the walks: they go by on a rail of cards. The whole list stays in the page for a screen reader, on paper, and where nothing moves (story.css) ---------- */
  const walkStep = stopOf("walks");
  const walkBeat = beats.find(({ el }) => el === walkStep);
  const put = (name, ...inside) => {
    const el = document.createElement(name);
    el.append(...inside);
    return el;
  };
  const piece = (name, className, ...inside) => Object.assign(put(name, ...inside), { className });
  /* a walk's place in walks.json is on its panel, and that by the veteran trees, the last of them, has its line by itself (`wantRound`) */
  const lists = $$(".walk-way", walkStep);
  const numbers = lists.map(({ dataset: { n } }) => (n ? Number(n) : "veterans"));
  walkBeat.tabs = lists.map(() => piece("i", ""));
  const turnMarks = piece("div", "walk-turns", ...walkBeat.tabs);
  turnMarks.setAttribute("aria-hidden", "true");

  /* The rail: a card for each walk with its badge, its name and what there is to see on it, one in the middle and the next to be seen beside it. The map has the route of the one in the middle, and for one not taken stop by stop its name too, over the ground of all of them (`RAIL`). There is nothing more of a walk to open here: they are what a list has to choose from, and the one in the middle is chosen. The last is the walk that the
     journey goes on with: it is picked in the end, and a press on it goes there at once */
  const railed = () => beats[step] === walkBeat;
  const LAST_WALK = lists.length - 1;
  /* whether one has only its name on the map, and from when on in the rail's time each is in the middle. The way to the first of them is not in that */
  const onlyNamed = (i) => i >= 0 && i < LAST_WALK && !lists[i].dataset.names;
  const starts = [0];
  for (let i = 0; i < LAST_WALK; i++) starts.push(starts[i] + (!onlyNamed(i) ? RAIL.drawn : onlyNamed(i - 1) ? RAIL.by : RAIL.back));
  STOPS.walks.ms = starts[LAST_WALK] + RAIL.last;
  const railCards = lists.map((way, i) => {
    const of = (what) => [...$(what, way).childNodes].map((n) => n.cloneNode(true));
    const [name, earns] = [$("h3", way).textContent, $(".pays", way)?.cloneNode(true)];
    const badge = $(".walk-badge", way).cloneNode();
    const card = piece("div", "rail-walk", badge, piece("span", "rail-name", put("strong", name), " ", put("span", ...of(".walk-about"))), " ", piece("span", "rail-pays", ...of(".long"), ...(earns ? [" ", earns] : [])));
    card.id = `rail-${way.dataset.way}`;
    card.setAttribute("role", "option");
    card.style.cssText = way.style.cssText;
    card.addEventListener("click", () => pickCard(i));
    return card;
  });
  const railRow = piece("div", "rail-row", ...railCards);
  railRow.setAttribute("role", "presentation");
  const rail = piece("div", "walk-rail", railRow);
  rail.tabIndex = 0;
  for (const [name, value] of [["role", "listbox"], ["aria-label", "Walks"], ["aria-orientation", "horizontal"]]) rail.setAttribute(name, value);
  $(".walk-ways", walkStep).before(turnMarks);
  $(".walk-ways", walkStep).append(rail);

  /* the last is pressed, and the others go back (story.css) */
  const picks = (yes) => rail.classList.toggle("is-picked", yes);
  /* what the map has in view for card `n` */
  const walkLook = (n) => (numbers[n] === "veterans" ? { ...STOPS.trees.look, lit: -1, placed: true } : handed && !onlyNamed(n) ? { ...STOPS.walks.near, walk: numbers[n] } : STOPS.walks.look);
  /* the camera is on its way from one of them to another */
  let hops = false;
  /* card `i` comes to the middle, and its walk onto the map */
  function toMiddle(i) {
    picks(false);
    /* between two that only have their names it stays where it is, or goes on there */
    if (railed() && live && i !== walkBeat.on && walkLook(i) !== walkLook(walkBeat.on)) [left, flown, leant, hops] = [view(step, done), calm.matches ? 1 : 0, 0, true];
    walkBeat.on = i;
    railRow.style.setProperty("--on", i);
    for (const row of [railCards, walkBeat.tabs]) row.forEach((el, n) => el.classList.toggle("here", n === i));
    railCards.forEach((card, n) => card.setAttribute("aria-selected", String(n === i)));
    rail.setAttribute("aria-activedescendant", railCards[i].id);
    if (railed()) stroll();
  }
  /* how much of the rail's time has gone by as the card in the middle comes there */
  const railTime = () => starts[walkBeat.on] / STOPS.walks.ms;
  /* It is there until Play, and then the rail goes on from that one, with the time that it has left */
  function keepAt(i) {
    toMiddle(i);
    if (railed()) {
      done = railTime();
      spent = late = 0;
    }
    rest(walkBeat);
  }
  /* the reader has brought it there, by whatever hand */
  function bring(i) {
    off = true;
    keepAt(Math.min(LAST_WALK, Math.max(0, i)));
  }
  function pickCard(i) {
    off = true;
    if (i === LAST_WALK) {
      reach();
      toMiddle(i);
      picks(true);
      return goTo(stages.findIndex(({ el }) => el === stopOf("trees")));
    }
    if (live && !railed()) return goFirst(walkBeat, () => pickCard(i));
    reach();
    /* the one that is there goes by once more */
    const again = i === walkBeat.on;
    bring(i);
    if (again) stroll(true);
  }
  /* the rail as far as the time of the stop has come (`play`) */
  function goBy() {
    const at = done * STOPS.walks.ms + 0.5;
    const i = starts.filter((from) => from <= at).length - 1;
    if (i !== walkBeat.on) toMiddle(i);
    if (i === LAST_WALK && done >= railTime() + RAIL.picks / STOPS.walks.ms) picks(true);
  }
  /* A finger, a pen or a mouse that is held down moves the rail along, and it goes on to the nearest card. While it is down (`pulled`) nothing goes by (`attends`) */
  let pulled = null;
  rail.addEventListener("pointerdown", (event) => {
    if (event.button || !event.isPrimary || !railed()) return;
    pulled = { id: event.pointerId, x: event.clientX, y: event.clientY, by: 0 };
  });
  rail.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pulled?.id) return;
    /* a button that was let go where the page did not hear of it */
    if (event.pointerType === "mouse" && !event.buttons) return letGoOf();
    const by = event.clientX - pulled.x;
    if (!pulled.by && (Math.abs(by) < 8 || Math.abs(by) < Math.abs(event.clientY - pulled.y))) return;
    if (!pulled.by) rail.setPointerCapture(event.pointerId);
    pulled.by = by;
    /* past the first and the last it gives a little */
    const end = (walkBeat.on === 0 && by > 0) || (walkBeat.on === LAST_WALK && by < 0);
    railRow.classList.add("is-pulled");
    railRow.style.setProperty("--by", `${end ? by / 4 : by}px`);
  });
  /* the rail is free again, and has gone `by` so far */
  function letGoOf(by = 0) {
    if (!pulled) return;
    pulled = null;
    railRow.classList.remove("is-pulled");
    railRow.style.removeProperty("--by");
    if (Math.abs(by) >= 32 && railed()) bring(walkBeat.on - Math.sign(by));
    else wake();
  }
  addEventListener("pointerup", ({ pointerId }) => { if (pointerId === pulled?.id) letGoOf(pulled.by); });
  addEventListener("pointercancel", ({ pointerId }) => { if (pointerId === pulled?.id) letGoOf(); });
  addEventListener("blur", () => letGoOf());
  /* the browser would take a picture along in place of the card that it is on */
  rail.addEventListener("dragstart", (event) => event.preventDefault());
  /* a browser that does not know `clip` scrolls to a card that has the focus (story.css) */
  rail.addEventListener("scroll", () => { rail.scrollLeft = 0; });
  rail.addEventListener("keydown", (event) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === "Enter" && railed()) {
      /* any other key would end the way there as it sets out */
      event.stopPropagation();
      return pickCard(walkBeat.on);
    }
    if (!by || !railed()) return;
    event.preventDefault();
    bring(walkBeat.on + by);
  });

  /* the walks for the forest, which it has as soon as it is there or when one is first wanted */
  const wantWalks = () => want("walks.json", (all) => {
    walks = all;
    hand();
  });
  /* The forest has them as soon as both are there, whichever asked for them. It has all of its opening behind it by then (`idled`) */
  let idled = false;
  let handed = false;
  function hand() {
    if (!idled || !walks || handed) return;
    handed = true;
    try {
      api.walks(walks);
      stroll();
      /* the camera can go to a walk only now, so a reader who is at the walks already is taken to theirs */
      looked = "";
      wake();
    } catch (error) {
      fail(error);
    }
  }
  /* the forest has the walk that is on while the reader is at the walks: its line and its stops as they go by, of which the last stays at the veteran trees, or its name, with those of the ones before it. It has none anywhere else. With `again` the same one goes by once more */
  let drawn = -1;
  let bare = false;
  const alone = () => railed() || now() === STOPS.trees;
  const walkOn = () => (railed() ? walkBeat.on : now() === STOPS.trees ? LAST_WALK : -1);
  function stroll(again = false) {
    const i = walkOn();
    if (i >= 0 && idled && !walks) wantWalks();
    if (!handed || !api || (!again && i === drawn && bare === alone())) return;
    const before = drawn;
    drawn = i;
    bare = alone();
    if (!bare) return api.stroll(-1, { quick: 0.6 });
    const { left } = clear(step);
    const room = [stacked ? NAMED.edge : left - 24 + NAMED.edge, back.clientWidth - NAMED.edge];
    if (onlyNamed(i)) {
      const names = numbers.slice(0, i + 1).filter((n, k) => onlyNamed(k));
      return api.stroll(numbers[i], { names, from: (onlyNamed(before) ? RAIL.soon : RAIL.named) / 1000, room, quick: RAIL.whole });
    }
    const [from, each] = i < LAST_WALK ? [RAIL.come, RAIL.each] : [RAIL.sets, RAIL.ends - RAIL.sets];
    api.stroll(numbers[i], { bare, again, from: from / 1000, each: each / 1000, begins: RAIL.sets / 1000, room });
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

  /* ---------- the room there is: which layout the stylesheet has chosen, what the cookie banner takes of the screen's foot while
     it is asked, and how tall each card is ---------- */
  const hero = steps[0].firstElementChild;
  const cue = $(".cue");
  /* the row at the opening's foot: the cue, and a button beside it that sets the journey going (`deal`) */
  let foot = cue;
  const ledger = $(".site-head .head-link", document);
  let stacked = false;
  let asked = 0;
  /* how tall a card that stops share is for one of them */
  const tallAt = ({ card, stops }, n) => ($(".turn-tabs", card)?.offsetHeight || 0) + stops[n].offsetHeight;
  /* How much of a card that stops share the one that is on has no need of, which is not seen (story.css). The map has that room */
  function trim(beat, eases = false) {
    const { card, stops, on } = beat;
    const tabs = $(".turn-tabs", card);
    if (!tabs || !stops[on]) return;
    card.classList.toggle("eases", eases);
    beat.spared = Math.max(0, card.offsetHeight - tallAt(beat, on));
    card.style.setProperty("--spare", `${beat.spared}px`);
  }
  /* where the foot of its card is on the screen, as it is seen: on a phone what is spared is at the head, but for a card taller than the screen */
  const footOf = ({ el, card, spared = 0 }) => card.getBoundingClientRect().bottom - (stacked && !el.matches(".is-tall") ? 0 : spared);
  function settle() {
    const styles = getComputedStyle(html);
    stacked = styles.getPropertyValue("--story-layout").trim() === "stacked";
    const room = asked;
    asked = parseFloat(styles.getPropertyValue("--consent-space")) || 0;
    const h = back.clientHeight;
    /* a card further up that is held in view again, or no longer, leaves the page where the reader has it */
    const top = () => (step > 0 && !bound ? beats[step].el.getBoundingClientRect().top : 0);
    /* what the banner took under such a card has gone, or come, already (story.css) */
    const was = top() + (stacked ? (room - asked) * beats.slice(1, Math.max(1, step)).filter(({ el }) => el.matches(".is-tall")).length : 0);
    let other = false;
    const whole = tall();
    for (const beat of beats.slice(1, -1)) {
      const { el, card } = beat;
      const high = card.offsetHeight;
      el.style.setProperty("--card-high", `${high}px`);
      /* With no movement wanted the journey's card has the most on it. Where the cookie banner leaves too little for that under the buttons in the corner it is not held in view either,
         or some of its tabs and buttons would always be behind one of those. With this much over it the middle of each tab is clear of them. The walks' list of all four goes by the same */
      const taken = !asked || !calm.matches ? 0 : beat === walkBeat ? asked : beat === journey && stacked ? asked + 28 : 0;
      const before = el.matches(".is-tall");
      if (el.classList.toggle("is-tall", high + 16 > h - taken) !== before) other = true;
    }
    if (other && Math.abs(top() - was) > 1) scrollBy({ top: top() - was, behavior: "instant" });
    /* held in view the journey's card has a screen for each of its stops, and past it only the one: the reader stays at theirs */
    if (whole !== tall() && beats[step] === journey && !bound) scrollBy({ top: (whole ? 1 : -1) * journey.on * innerHeight, behavior: "instant" });
    beats.forEach((beat) => trim(beat));
    /* the cue has a place of its own under the words, and on a phone some of the forest is to be seen between them */
    story.classList.toggle("no-cue", foot.offsetTop - asked - wordsEnd() < (stacked ? 132 : 8));
    /* The opening's pause button is on that row too, where all of it has 16px at each side: 8px on from Play, and 44px wide. With a mouse a wide screen has it
       in its own place at the foot. Elsewhere it is under the header's link */
    const fits = stacked ? foot.offsetWidth + 52 + 32 <= back.clientWidth : !mouse.matches;
    story.classList.toggle("in-row", !!pilot?.isConnected && fits && !story.classList.contains("no-cue"));
    const px = { "--link-foot": ledger.getBoundingClientRect().bottom + scrollY, "--row-top": foot.offsetTop + (foot.offsetHeight - 44) / 2, "--row-end": foot.getBoundingClientRect().right };
    for (const [name, value] of Object.entries(px)) story.style.setProperty(name, `${Math.ceil(value)}px`);
  }
  const wordsEnd = () => Math.ceil(hero.getBoundingClientRect().bottom - story.getBoundingClientRect().top);
  /* what the cue and the banner take of the opening's foot */
  const footed = () => (story.classList.contains("no-cue") ? 16 : steps[0].offsetHeight - foot.offsetTop + 2) + asked;
  /* Where the towns' names may be in a stacked opening: from the header down to the cue, beside the words but never over them. As it all lies before the page is scrolled */
  let roomy = null;
  function roomForNames() {
    const top = story.getBoundingClientRect().top;
    const lines = [];
    const text = document.createTreeWalker(hero, NodeFilter.SHOW_TEXT);
    while (text.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(text.currentNode);
      lines.push(...range.getClientRects());
    }
    const words = [...lines, ledger.getBoundingClientRect(), $(".site-head .brand", document).getBoundingClientRect()].filter((box) => box.width > 1 && box.height > 1);
    const keep = words.map((box) => ({ x: box.left, y: box.top - top, w: box.width, h: box.height }));
    const y = Math.max(8, ledger.getBoundingClientRect().bottom - top);
    return { x: 8, y, w: back.clientWidth - 16, h: back.clientHeight - footed() - 8 - y, keep };
  }
  const resettle = () => {
    roomy = null;
    settle();
    reaim();
    stand();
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
  /* a walk is on that has the names of its stops over them */
  const namesUp = (i) => beats[i] === walkBeat && handed && walkBeat.on < LAST_WALK;
  /* `turn`: as it is while that stop of a card is on */
  function clear(i, turn = null) {
    const h = back.clientHeight;
    /* no name or sign is behind the journey's buttons (.pilot) */
    const pilots = !i ? 0 : stacked ? 52 : 56;
    const { card } = beats[i];
    if (!stacked) {
      const left = card.offsetLeft + card.offsetWidth + 24;
      const names = namesUp(i);
      return { left, right: names ? NAMED.side : 10, top: names ? NAMED.top : i ? 16 : underLink(left), bottom: 10 + pilots + asked };
    }
    if (i === 0) {
      const top = Math.min(wordsEnd(), h - 48);
      return { left: 0, right: 0, top, bottom: Math.max(0, Math.min(footed(), h - top - least(h))) };
    }
    /* the last card is nearly as tall as a phone's screen or taller, and the forest goes on up ahead of it and out at the top: getting smaller first, or with no movement wanted only as the page itself goes */
    if (i === beats.length - 1) {
      const bottom = Math.max(h * 0.35, asked, h + 16 - lastHead());
      return { left: 0, right: 0, top: Math.min(8 + pilots, h - bottom - (calm.matches ? h * 0.65 - 8 - pilots : h * 0.22)), bottom };
    }
    const on = now(beats[i], turn ?? beats[i].on);
    const names = namesUp(i);
    const side = names ? NAMED.side : 0;
    const top = names ? NAMED.top : pilots + (on.light ? 34 : on === STOPS.cows ? 46 : 8);
    const high = turn === null ? card.offsetHeight - (beats[i].spared || 0) : tallAt(beats[i], turn);
    return { left: side, right: side, top, bottom: Math.min(high + 16 + asked, close(turn === null ? seen(i) : now(beats[i], turn).look) ? h * 0.72 : h - top - (i === 1 ? h * 0.22 : least(h))) };
  }
  /* where the last card begins, with the pictures that stand on it */
  function lastHead() {
    const { card } = beats[beats.length - 1];
    const tops = [card, ...$$(".join-art > *", card)].map((el) => el.getBoundingClientRect()).filter((box) => box.height).map((box) => box.top);
    return Math.min(...tops) - back.getBoundingClientRect().top;
  }
  /* How much of the towns' names is wanted. With a mouse only the town pointed at has its name up, and there is room for that
     wherever the whole forest is seen. With nothing to point with all twelve are up, so they are only in the opening, and only
     where there is room for them */
  function calledAt(i) {
    if (mouse.matches) return close(seen(i)) ? 0 : 1;
    const { left, right } = clear(i);
    const high = stacked ? back.clientHeight - wordsEnd() - footed() : back.clientHeight - 26 - asked;
    return now(beats[i]).names && back.clientWidth - left - right >= SIGNS.wide && high >= SIGNS.high ? 1 : 0;
  }

  /* ---------- the camera ---------- */
  let zoom = null;
  const ease = (u) => u * u * (3 - 2 * u);
  /* stacked, the land in the opening is a little smaller than its room, clear of the words above it and of the "Scroll to explore" cue below */
  function seen(i) {
    const s = now(beats[i]);
    if (beats[i] === journey && riding()) return onRails();
    /* the town chosen from the filters' list has the camera to itself */
    if (s === STOPS.filters && zoom && zoom === over) return { towns: [zoom], yaw: 0, pitch: 0.75, share: [0.92, 0.9] };
    if (i === step && sight()) return { mark: sight(), ...SIGHT, trace: walked() };
    if (i === step && alights()) return STOPS.cows.at;
    if (!s.look && !stacked && !i && calm.matches) return { share: [...WIDE.share.slice(0, 2), 0] };
    if (s === STOPS.woodford) return { ...s.look, trace: i === step || calm.matches ? walked() : 0 };
    if (s === STOPS.walks) return walkLook(walkBeat.on);
    if (s === STOPS.trees) return { ...s.look, lit: i === step && !wholly() ? AT_REST[telling()] : -1 };
    if (s === STOPS.cows && i === step) {
      return trod() ? { ...s.look, along: trod() } : { ...s.seek, hunt: { ...s.seek.hunt, out: stacked ? {} : WIDE, known: searched() >= HUNT.known, picked: searched() >= HUNT.picked } };
    }
    return s.look || (stacked ? (i ? {} : { share: [0.98, 0.9, 0.015] }) : WIDE);
  }
  /* what there is to see at a beat, `u` of the way through it. Where stops take turns the time is theirs, and the camera is still */
  function view(i, u) {
    if (!i && stacked && !mouse.matches) return asStill();
    const far = beats[i] === journey && riding() ? along(stretch()) : i === step && now() === STOPS.cows ? searched() : beats[i].tabs.length ? 0 : now(beats[i]).even ? u : ease(u);
    return { mix: [seen(i), far, i === step && sight() ? showcase(clear(i), sight()) : clear(i)], names: calledAt(i) };
  }
  /* The forest just as the still picture has it. The 3D begins there, so nobody sees it take over, and in a stacked opening with nothing to
     point with it stays there. The names have all the room that the opening leaves them, evenly above the land and below it, as the engine sets the land in the middle of that */
  function asStill() {
    const shape = /forest-(\w+)-/.exec(picture.currentSrc)?.[1];
    const { left, top, right, bottom } = clear(0);
    if (!shape || !picture.naturalWidth) return { mix: [seen(0), 0, { left, top, right, bottom }], names: calledAt(0) };
    const stage = back.getBoundingClientRect();
    const at = picture.getBoundingClientRect();
    const [x0, y0, x1, y1] = LIES[shape][Number(mouse.matches)].map((v, i) => (i % 2 ? at.top - stage.top + v * at.height : at.left - stage.left + v * at.width));
    const mid = (y0 + y1) / 2;
    const high = Math.max((y1 - y0) / 2 + 8, Math.min(mid - top, stage.height - bottom - mid));
    /* the engine keeps 8px clear inside the edges that it is told of */
    const wide = stage.width - left - right - 16;
    const share = [(x1 - x0) / wide, (y1 - y0) / (2 * high - 16), ((x0 + x1) / 2 - left - 8) / wide - 0.5];
    return { mix: [{ share }, 0, { left, top: mid - high, right, bottom: stage.height - mid - high }], names: step ? 0 : calledAt(0), still: true };
  }
  /* ---------- Where the cards come up under the forest the land goes up ahead of the first of them, and no card goes over it. The page's own scrolling moves it, so it is just as far for a finger that goes back. From 0 in the
     opening to 1 once that card is where the first stop has it. The land's foot has less far to go than the card's head in that time and sets out from higher up, so it is always ahead. With no movement wanted
     it is up there at once, by the time that the card would touch it ---------- */
  function risen(foot) {
    if (!stacked) return 1;
    const { el, spared = 0 } = beats[1];
    const h = back.clientHeight;
    const head = el.getBoundingClientRect().top + parseFloat(getComputedStyle(el).paddingTop) + (el.matches(".is-tall") ? 0 : spared);
    if (calm.matches) return head - 16 < h - foot ? 1 : 0;
    const rests = scrollY + head - (h - clear(1).bottom + 16);
    const t = Math.min(1, Math.max(0, scrollY / Math.max(1, rests)));
    /* a little ahead on the way, as the camera comes a frame or two after the page */
    return t + 0.25 * t * (1 - t);
  }
  /* it was moved so just now, when that was, and since when, where that cut the camera's way from another stop short: that is not to end in a jump */
  let rises = false;
  let [rose, joined] = [-1e9, -1e9];
  const closely = () => Math.min(30, 1.9 + 28 * ((performance.now() - joined) / 1200) ** 2);
  /* the towns' names go as soon as the page sets out, and so does what there is to press at the opening's foot (story.css) */
  const setOff = () => (stacked ? Math.min(1, Math.max(0, scrollY - 1) / 24) : 0);
  function leaveOpening() {
    story.classList.toggle("is-off", stacked && step < 2 && scrollY > 4);
    /* the journey's buttons are there from when the words have made room for them */
    story.classList.toggle("is-away", step > 0 || (stacked && step === 0 && hero.getBoundingClientRect().bottom < 56));
  }
  /* and a card that has been read is out of sight before it goes up over the land. Its own way up from its place of rest fades it, so it is there again in the same way for a finger that goes back. The
     first of these px bring its head no further than the land's foot, for a page that has not stopped quite in its place. One
     taller than the screen has been over the forest all along and is still read at its foot, so it goes as the next stop is reached, and the last card has no other after it */
  const GONE = { from: 12, by: 64 };
  function fadeUp() {
    /* a stop that is short of a screen (the filters, for the beta to peek in under them) rests its card that much higher, which is not a way up */
    const ways = beats.slice(1, -1).map(({ el, card }) => (stacked && !el.matches(".is-tall") ? innerHeight - parseFloat(getComputedStyle(card).bottom) - card.getBoundingClientRect().bottom - Math.max(0, innerHeight - el.offsetHeight) : 0));
    ways.forEach((way, i) => {
      const { el } = beats[i + 1];
      const stays = Math.min(1, Math.max(0, (GONE.by - way) / (GONE.by - GONE.from))) ** 2;
      el.classList.toggle("goes-up", stays < 1);
      el.classList.toggle("is-gone", stays < 0.5);
      if (stays < 1) el.style.setProperty("--stays", stays.toFixed(3));
      else el.style.removeProperty("--stays");
    });
  }
  /* until the 3D is there the still picture does the same */
  const stillRoom = $(".story-still");
  function raiseStill() {
    const shape = !grown && stacked && step >= 0 && /forest-(\w+)-/.exec(picture.currentSrc)?.[1];
    stillRoom.style.removeProperty("transform");
    if (!shape || !picture.offsetHeight) return;
    const [stage, room] = [back.getBoundingClientRect(), stillRoom.getBoundingClientRect()];
    /* as it lies, without the movement that it comes up with */
    const [, y0, , y1] = LIES[shape][Number(mouse.matches)];
    const middle = picture.offsetTop + (parseFloat(getComputedStyle(picture).translate.split(" ")[1]) / 100 || 0) * picture.offsetHeight;
    const [head, foot] = [y0, y1].map((v) => room.top - stage.top + middle + v * picture.offsetHeight);
    const { top, bottom } = clear(1);
    const t = risen(stage.height - foot);
    if (!t) return;
    const by = Math.min(1, (stage.height - top - bottom - 16) / (foot - head)) ** t;
    const mid = (head + foot) / 2;
    let goes = (stage.height - bottom + top) / 2;
    /* where it stays the picture it goes out at the top with the card, which is as long as all that it has to say */
    if (story.matches(".is-plain") && t === 1) goes = Math.min(goes, beats[1].card.getBoundingClientRect().top - stage.top - 16 - (by * (foot - head)) / 2);
    stillRoom.style.transformOrigin = `50% ${mid - (room.top - stage.top)}px`;
    stillRoom.style.transform = `translateY(${((goes - mid) * t).toFixed(1)}px) scale(${by.toFixed(4)})`;
  }
  const label = $(".next-stop strong");
  const trainLine = $(".rail-line", stopOf("train"));
  let marked = null;
  function steer() {
    if (!api) return;
    const here = view(step, done);
    let [a, b, t] = [here, here, 0];
    const next = beats[step + 1];
    /* the forest makes way for two cards as the page goes: the first, and the last, which is the only other one that comes up over it */
    const last = beats.length - 1;
    const comes = step < 2 ? 1 : last;
    const start = grown && stacked && (step < 2 || step >= last - 1) && (step === comes ? view(comes - 1, comes > 1 ? 1 : 0) : here);
    const up = !start ? 0 : comes === 1 ? risen(start.mix[2].bottom) : calm.matches ? Number(step === last) : Math.min(1, Math.max(0, (innerHeight - beats[last].el.getBoundingClientRect().top) / (innerHeight - line())));
    const goes = !!start && (up > 0 || step === comes) && (up < 1 || step !== 1);
    /* the whole forest comes first, wherever the page has been scrolled to meanwhile: as the opening has it, where the names get their
       places, and then as the still picture has it */
    if (!grown) {
      a = b = made ? asStill() : view(0, 0);
      /* it lies where the picture has gone up to */
      const gone = made && stacked && step >= 0 ? risen(a.mix[2].bottom) : 0;
      if (gone) [b, t, rose] = [view(1, 0), gone, performance.now()];
    }
    else if (goes) {
      if (flown < 1 && !rises) joined = performance.now();
      flown = 1;
      [a, b, t] = [start, view(comes, step === comes ? done : 0), up];
      rose = performance.now();
    }
    else if (flown < 1) {
      /* from the still picture's view the page has not leaned over yet */
      const lean = left.still ? 0 : leant;
      [a, t] = [left, lean + (1 - lean) * ease(flown)];
    }
    else if (next && !calm.matches) {
      /* so that the map answers the finger as the next beat comes onto the screen, gently at first: from near to a tree a small
         part of the way is far enough to lose it */
      const near = (innerHeight - next.el.getBoundingClientRect().top) / (innerHeight - line());
      [b, t] = [view(step + 1, 0), LEAN * Math.min(1, Math.max(0, near)) ** 2];
    }
    rises = goes;
    const [from, to] = [a.mix[2], b.mix[2]];
    insets = Object.fromEntries(Object.keys(from).map((key) => [key, from[key] + (to[key] - from[key]) * t]));
    if (live && now() === STOPS.tag && (blank || unchecked())) lookup(visit());
    if (live && now() === STOPS.cows) {
      hunt(riding() ? Number(stopped) : trod() < 1 ? searched() : 1);
      cowCard.classList.toggle("nears", !riding() && trod() > 0.5);
    }
    const was = zoomed;
    zoomed = (t < 0.98 && close(a.mix[0])) || (t > 0.02 && close(b.mix[0]));
    if (zoomed && !was) api.point(null);
    /* `next`: on the journey what the train comes to next is on this same card, and its buildings are fetched before it is there */
    const calling = journey.on + (riding() ? 0 : 1);
    /* `shows`: and so is the large painting of the landmark that is shown next, from when the train sets off for Woodford */
    const shows = beats[step] === journey && journey.on === WOODFORD && !calm.matches && part === null && !(kept && stacked) && STOPS.woodford.sights.find(([from, id]) => id && done < from)?.[1];
    /* and what the next walk of the rail stops at */
    const follows = railed() && walkBeat.on < LAST_WALK && walkLook(walkBeat.on + 1);
    /* the forest draws itself anew each time it is asked, so it is asked only for something else */
    const look = { mix: [a.mix, b.mix, t], ...(beats[step] === journey && calling <= LAST && { next: [haltLook(calling), 0, clear(step, calling)] }), ...(follows && { next: [follows, 0, clear(step)] }), ...(shows && { shows }), names: Math.max(Math.min(a.names, b.names), t < 0.5 ? a.names * (1 - t * 2) : b.names * (t * 2 - 1)) * (mouse.matches ? 1 : 1 - (step ? 0 : setOff())) };
    const key = JSON.stringify(look);
    if (live && key === looked) return;
    looked = key;
    const station = api.look(look);
    if (station && now() === STOPS.train && marked !== station) {
      label.textContent = marked = station;
      $$("li", trainLine).forEach((li) => li.classList.toggle("soon", li.dataset.station === station));
    }
  }
  /* the streets of this beat's towns and the next two's are made while the reader reads */
  let soon = 0;
  function ahead() {
    clearTimeout(soon);
    /* whoever only opens the page is not made to load them */
    if (!step) return;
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
        if (!icons[at] || list[i + 1] > icons[at][1]) icons[at] = [LEAF_OF[name] ? `${BASE}leaf-${LEAF_OF[name]}.webp` : `${ICONS}${ICON_OF[name] || name}.png`, list[i + 1]];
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
    if (key && !grid) return wantGrid();
    alight = key;
    api.light(key, key ? pointsFor(key) : []);
  }

  /* ---------- the filters' words, for the whole forest or the town pointed at ---------- */
  const filterCard = $(".stop-card", stopOf("filters"));
  const total = $(".lead strong", filterCard);
  const totalWords = $(".lead-words", filterCard);
  const see = $(".see", filterCard);
  const tally = new Map($$("[data-key]", filterCard).map((fact) => [fact.dataset.key, $("strong", fact).textContent]));
  const everything = total.textContent;
  /* Whose figures they are: a list of the towns, for a keyboard, a finger and a screen reader, as a mouse points at one on the map */
  const whose = document.createElement("label");
  const chosen = document.createElement("select");
  whose.className = "whose";
  whose.append("Figures for", chosen);
  chosen.addEventListener("change", () => {
    const slug = chosen.value;
    if (!now().free) {
      return goFirst(beats.find(({ card }) => card === filterCard), () => {
        chosen.value = slug;
        chosen.dispatchEvent(new Event("change"));
      });
    }
    over = zoom = slug || null;
    if (over || lit) rest(beats[step]);
    else letOn(beats[step]);
    if (over) pictureAhead(over);
    api?.point(over);
    words();
    /* the camera stands here, so it is asked for the view of the town at once */
    if (live) steer();
    say(`${total.textContent} ${totalWords.textContent}`);
  });
  function words() {
    if (live && towns && !whose.isConnected) {
      const named = Object.entries(towns).map(([slug, { name }]) => new Option(name, slug)).sort((a, b) => a.text.localeCompare(b.text));
      chosen.replaceChildren(new Option("The whole forest", ""), ...named);
      $(".lead", filterCard).after(whose);
    }
    chosen.value = over || "";
    const town = towns?.[over];
    if (over && !towns) wantTowns();
    /* what another stop has lit on the map is not chosen here */
    const group = now().free && tally.has(lit) ? lit : null;
    const count = (key) => (town ? fmt(town.groups[key] || 0) : tally.get(key));
    total.textContent = group ? count(group) : town ? fmt(town.total) : everything;
    totalWords.textContent = (group ? WORDS[group][total.textContent === "1" ? 0 : 1] : "places and features") + (town ? ` in ${town.name}` : "");
    /* the town's own page, where the button goes, counts these with the veteran trees. The map here has no signs for them */
    const more = !group || group === "nature" ? (town?.ordinary || 0) + (town?.protected || 0) : 0;
    if (more) {
      const besides = put("span", "and ", put("strong", fmt(more)), group ? " other trees" : town.protected ? " street, park and protected trees" : " street and park trees");
      besides.className = "whole";
      totalWords.append(", ", besides);
    }
    const label = group && $(`[data-key="${group}"] span`, filterCard).textContent;
    const [does, to] = town ? [`Go into ${town.name}`, `/places/${over}/`] : group ? [`See ${label.toLowerCase()} on the map`, `/nearby/${group}/`] : ["Open the map", "/nearby"];
    see.textContent = does;
    see.setAttribute("href", to);
    $$("[data-key]", filterCard).forEach((b) => {
      if (live) b.setAttribute("aria-pressed", String(b.dataset.key === group));
      $("strong", b).textContent = count(b.dataset.key);
    });
    $$("[data-sub]").forEach((b) => { if (live) b.setAttribute("aria-pressed", String(beats[step].picked && b.dataset.sub === sub)); });
    turnLeaf();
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
    const beat = beats.find(({ card }) => card.contains(button));
    if (beat !== beats[step]) return goFirst(beat, () => button.click());
    /* the reader has something to look at here, so the turns stop */
    const { key, sub: kind } = button.dataset;
    if (key) {
      lit = key === lit ? null : key;
      sub = null;
    }
    const putAway = !key && beat.picked && sub === kind;
    if (!key) sub = putAway ? due() : kind;
    if (key ? lit || over : !putAway) rest(beat);
    else letOn(beat);
    words();
    signs();
    wake();
    if (key) say(`${total.textContent} ${totalWords.textContent}`);
    else say(button.getAttribute("aria-pressed") === "true" ? `Showing ${$("span", button).textContent} on the map` : "");
  });

  /* ---------- what nature's card has of the trees: how many there are of each kind and of each age, one list in the place of the other. While it plays the ages
     are on the map one after another, and marked here (`tour`), and a kind is when it is pressed ---------- */
  const natureCard = $(".stop-card", stopOf("nature"));
  let leaf = "kind";
  let toured = false;
  /* the kind that a stop itself has on the map */
  function due() {
    const { tour, sub: own = null } = now();
    return (toured && tour?.findLast(([from]) => done >= from)?.[1]) || own;
  }
  const leaves = document.createElement("div");
  leaves.className = "leaves";
  leaves.setAttribute("role", "group");
  leaves.setAttribute("aria-label", "The trees");
  for (const [name, text, from] of [["kind", "Trees by type", 0], ["age", "By age", STOPS.nature.tour[0][0]]]) {
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: text });
    button.dataset.to = name;
    button.addEventListener("click", () => {
      const beat = beats.find(({ card }) => card.contains(button));
      if (beat !== beats[step]) return goFirst(beat, () => button.click());
      if (now() !== STOPS.nature) turnTo(beat, 0);
      leaf = name;
      /* where it moves it goes on from there */
      toured = !calm.matches;
      if (toured) {
        done = from;
        [spent, late] = [done * time(STOPS.nature, stopOf("nature")), 0];
      }
      beat.picked = false;
      sub = due();
      signal();
      words();
      signs();
      wake();
    });
    leaves.append(button);
  }
  function turnLeaf() {
    const on = sub && $(`[data-leaf] [data-sub="${sub}"]`, natureCard);
    if (on) leaf = on.closest("[data-leaf]").dataset.leaf;
    $$("[data-leaf]", natureCard).forEach((el) => el.classList.toggle("here", el.dataset.leaf === leaf));
    $$("button", leaves).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.to === leaf)));
    $$("[data-sub]", natureCard).forEach((el) => el.classList.toggle("its", live && el === on && !beats[step].picked));
  }

  /* ---------- the veteran trees, on the walk round them. Its line on the card has a mark for each, and the box tells of one that has its tag up on the map ---------- */
  const treeCard = $(".stop-card", stopOf("trees"));
  const treeWalk = $(".tree-walk", treeCard);
  const veterans = $$(".veterans li", treeWalk);
  const VETERANS = veterans.map(({ dataset: { at, tag, kind } }) => ({ at: at.split(",").map(Number), tag, kind }));
  /* those that are told of */
  const AT_REST = veterans.flatMap((li, i) => ("told" in li.dataset ? [i] : []));
  const treeMarks = veterans.map(() => piece("i", "tree"));
  const treeLine = piece("div", "walk-line", ...treeMarks);
  treeLine.style.setProperty("--marks", veterans.length);
  const treeStops = AT_REST.map((i) => {
    const [name, tag, tells] = [...veterans[i].children].map((el) => el.cloneNode(true));
    const box = piece("div", "walk-stop tree-stop", name, tag, tells);
    box.dataset.kind = VETERANS[i].kind;
    return box;
  });
  const treeNow = piece("div", "walk-now", treeLine, piece("div", "walk-box", ...treeStops));
  treeNow.setAttribute("aria-hidden", "true");
  $(".walk-named", treeWalk).after(treeNow);
  /* ---------- the visit stamp, as the app has it: each place that the story goes to is stamped as the camera or the train comes there, on the card and on the map, with how often that has been.
     What the app counts as a visit is a place or a veteran tree, and no cow. The count is of this page only: the app's own log is neither read nor written ---------- */
  /* app element: visit stamp (scripts/build-home-story.js writes it from the app's source) */
function visitFirstWhen(time, now = Date.now()) {
  if (!Number.isFinite(time) || time <= 0) return "";
  try {
    const then = new Date(time);
    if (then.toDateString() === new Date(now).toDateString()) {
      return `today at ${then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
    }
    return then.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return "";
  }
}
function visitStampText(count, firstAt, now = Date.now()) {
  if (!Number.isInteger(count) || count < 1) return null;
  const when = visitFirstWhen(firstAt, now);
  const headline = !when ? (count === 1 ? "First visit" : "")
    : when.startsWith("today") ? `First visit ${when}` : `First visited ${when}`;
  const spoken = count === 1
    ? (when ? `Visited once. ${headline}.` : "Visited once.")
    : `Visited ${count} times${when ? `, first visited ${when}` : ""}.`;
  return { count, headline, spoken };
}
function visitWelcomeText(count) {
  if (!Number.isInteger(count) || count < 1) return "";
  return count === 1 ? "Welcome. That is your first visit." : `Welcome back. That is visit ${count}.`;
}
function visitStampHtml(count, firstAt, { from = null, arrival = false, extraHtml = "" } = {}) {
  const text = visitStampText(count, firstAt);
  if (!text) return "";
  const digits = Math.min(String(text.count).length, 7); // 7 stands for "7 or more": the smallest size, so nothing clips
  const odo = from !== null && from !== text.count
    ? `${from > 0 ? `<span class="visit-stamp-old">${from}</span>` : ""}<span class="visit-stamp-new">${text.count}</span>`
    : `<span class="visit-stamp-new">${text.count}</span>`;
  const welcome = arrival ? visitWelcomeText(text.count) : "";
  return `<div class="visit-stamp-wrap${arrival ? " is-arriving" : ""}">`
    + `<span class="visit-stamp" aria-hidden="true"><span class="visit-stamp-ripple"></span><span class="visit-stamp-ring"><small>Visits</small><span class="visit-stamp-odo" data-digits="${digits}">${odo}</span></span></span>`
    + `<span class="visit-stamp-copy"><span class="sr-only">${text.spoken}</span>`
    + `<span aria-hidden="true">${text.headline ? `<strong class="visit-stamp-title">${text.headline}</strong>` : ""}</span>`
    + extraHtml
    + `<span class="visit-stamp-welcome" aria-hidden="true">${welcome}</span></span></div>`;
}
  /* app element: end */
  const stamps = new Map();
  function stamped(key, says, ...places) {
    const marks = places.map((place) => {
      const mark = piece("div", "visit-stamp-slot");
      mark.setAttribute("aria-hidden", "true");
      place.append(mark);
      return mark;
    });
    /* said in the place's own words on the page, and there only once it is true */
    const words = piece("span", "visually-hidden");
    says.append(words);
    stamps.set(key, { marks, words, count: 0, stay: 0 });
  }
  /* a town or a station has none: only a place in it that there is to visit */
  stamped("tag", $("p.visually-hidden", stopOf("tag")), $(".ask", stopOf("tag")));
  const SEEN_THERE = $$("[data-sight]").map((item) => item.dataset.sight);
  for (const item of $$("[data-sight]")) stamped(item.dataset.sight, $("p", item), item, captions.get(item.dataset.sight));
  veterans.forEach((item, i) => stamped(`tree ${i}`, $("p", item), item, ...(AT_REST.includes(i) ? [treeStops[AT_REST.indexOf(i)]] : [])));
  /* The stop that the reader has stayed at last, and how many they have stayed at so far. A place is counted once in each stay: a stop that plays again is the same one, and so is one that is
     left and come back to before they have stayed anywhere else. Its first stamp is there at once, and then only a page that stands (`still`, from `stand()`) is a stay, and not a stop that is scrolled past */
  let [stayed, stays, still] = [null, 0, false];
  function stamp(key, stay) {
    const one = stamps.get(key);
    if (!one || one.stay === stay || (one.count && !still)) return;
    one.stay = stay;
    one.count += 1;
    one.words.textContent = ` ${visitStampText(one.count).spoken}`;
    for (const mark of one.marks) mark.innerHTML = visitStampHtml(one.count, null, calm.matches || stopped ? {} : { from: one.count - 1, arrival: true });
  }
  function arrivals() {
    if (!live || step < 0 || flown < NEARLY || (beats[step] === journey && riding())) return;
    const at = beats[step].stops[beats[step].on] || beats[step].el;
    const stay = at === stayed ? stays : stays + 1;
    if (still) [stayed, stays] = [at, stay];
    const s = now();
    if (s === STOPS.trees) for (let i = checked(); i >= 0; i--) stamp(`tree ${i}`, stay);
    if (s === STOPS.tag) stamp("tag", stay);
    if (s !== STOPS.woodford) return;
    /* The walk comes to a landmark before the camera does, and its caption after that. The stamp waits for the caption, so that it is seen to land, and where the card alone has the landmark it
       lands there with the walk */
    const waits = !stopped && captioned() && !titled.up && (sight() || STOPS.woodford.sights.find(([from]) => done < from)?.[1]);
    SEEN_THERE.forEach((id, i) => { if (walked() > i + 0.999 && id !== waits) stamp(id, stay); });
  }
  /* All of them are checked at once with no movement wanted, and for a reader who has stopped that before it set out */
  const wholly = () => calm.matches || (stopped && done === 0);
  /* the last tree that has been checked by now, or -1 before the first */
  function checked() {
    const { ms, first, each } = STOPS.trees;
    return wholly() ? VETERANS.length - 1 : Math.min(VETERANS.length - 1, Math.floor((done * ms - first) / each));
  }
  /* which of the three is told of: each from a little before it is checked itself */
  const BEFORE = 350;
  function telling() {
    const { ms, first, each } = STOPS.trees;
    return Math.max(0, AT_REST.findLastIndex((i) => done * ms >= first + i * each - BEFORE));
  }
  let met = "";
  let fared = "";
  /* `moved`: the page may have. Nothing else takes the card out of sight, so only then is it looked for */
  function introduce(moved) {
    const here = live && now() === STOPS.trees;
    const still = live && (calm.matches || stopped);
    /* what has been told last stays for as long as any of it is to be seen */
    if (met && live && !here && (!moved || onScreen(treeWalk))) return;
    const n = here ? telling() : 0;
    /* a mark is filled as the coin of its tree is in the score */
    let at = here ? checked() : -1;
    while (at >= 0 && aloft.has(treeKey(at))) at--;
    if (here) {
      const { ms, first, each } = STOPS.trees;
      const far = Math.min(wholly() ? 1 : (done * ms - first - SMALL.flies - SMALL.lands) / each / (VETERANS.length - 1), 1);
      const says = Math.max(0, far).toFixed(3);
      if (says !== fared) treeLine.style.setProperty("--far", fared = says);
    } else if (fared) treeLine.style.setProperty("--far", fared = "0");
    const key = [live, n, at, still].join();
    if (met === key) return;
    met = key;
    treeWalk.classList.toggle("is-whole", still);
    if (still) veterans[0].parentNode.tabIndex = 0;
    else veterans[0].parentNode.removeAttribute("tabindex");
    treeStops.forEach((el, i) => el.classList.toggle("here", i === n));
    treeMarks.forEach((el, i) => {
      el.classList.toggle("been", i <= at);
      el.classList.toggle("here", i === at);
    });
  }

  /* ---------- the tagged tree: its number is typed in, then its record fills in, and the coin is paid ---------- */
  const tagStop = stopOf("tag");
  const tagCard = $(".stop-card", tagStop);
  const TAG = $(".typed", tagCard).textContent;
  const check = $(".check", tagCard);
  /* what is printed, however much of the number is typed in by then */
  const printed = put("span", TAG);
  printed.className = "printed";
  $(".typed", tagCard).after(printed);
  /* when, in milliseconds of this stop's own time: the field is pressed, and then the number is typed in, `each` for a figure. After that all else comes in: what it is, the
     monarch, the check, and that is pressed */
  const LOOKS = { pressed: 500, typed: 700, each: 180, comes: [1900, 2300, 2750, 3200] };
  const filled = (ms) => LOOKS.comes.filter((at) => ms >= at).length;
  let filledAt = "";
  /* `checks`: the check is made and paid with it, which only the camera at the tree can do */
  function lookup(ms, checks = true) {
    const text = TAG.slice(0, Math.min(TAG.length, Math.max(0, Math.ceil((ms - LOOKS.typed) / LOOKS.each))));
    const at = filled(ms);
    const pressed = ms >= LOOKS.pressed;
    if (checks) win(at > 3);
    if (filledAt === at + text + pressed) return;
    filledAt = at + text + pressed;
    tagCard.classList.add("is-driven");
    $(".ask", tagCard).classList.toggle("pressed", pressed);
    $(".typed", tagCard).textContent = text || "Tag number";
    $(".ask", tagCard).classList.toggle("some", !!text);
    ["known", "reigned", "checked"].forEach((c, i) => tagCard.classList.toggle(c, at > i));
  }
  /* What a reader saw as the forest came, or as they went on, stays as it was until it has been off the screen. Then the map has what is on Woodford's
     two rows, and the record is emptied: it is `blank`, and typed in the next time that its stop is on */
  let blank = false;
  /* a record that was whole before the forest came still has its check to be made, once the camera has been at the tree for as long as the others wait for theirs */
  const unchecked = () => !won && !calm.matches && filled(visit()) > 3;
  function clean() {
    kept &&= journey.on === WOODFORD && onScreen($(".sights"));
    if (!live) return;
    /* the cows' words may still be going out of the journey's card */
    const herds = cowStop.matches(".here") || cowStop.getAnimations({ subtree: true }).length > 0;
    if (now() !== STOPS.cows && !(herds && onScreen(cowCard))) hunt(calm.matches || stopped ? 1 : 0);
    if (now() === STOPS.tag || onScreen($(".lookup", tagCard))) return;
    empty();
  }
  /* Whoever opens the page at a stop that plays has it wait for the forest, as they do who come there with it. One that is late is not waited for:
     the record is whole then, and its check stays as it is printed until the camera does come to the tree (`unchecked`) */
  const LATE_MS = 6000;
  function await3d() {
    /* the trees are told of one at a time from here on, but where nothing moves by itself, and the check is of all of them */
    if (!calm.matches) marks(treeCheck, 0);
    if (step < 1 || calm.matches) return;
    treeCard.classList.add("is-met");
    if (now() === STOPS.cows) hunt(0);
    if (now() === STOPS.tag) empty();
    setTimeout(() => {
      if (live || story.matches(".is-plain")) return;
      if (now() === STOPS.cows) hunt(1);
      if (!blank) return;
      lookup(STOPS.tag.ms, false);
      blank = false;
    }, LATE_MS);
  }
  function empty() {
    blank = true;
    lookup(calm.matches || stopped ? STOPS.tag.ms : 0);
  }
  /* nobody is left with half of it, which can still be seen as they go on */
  function complete() {
    if (!live || now() !== STOPS.tag || !blank) return;
    won = true;
    lookup(STOPS.tag.ms);
    blank = false;
  }

  /* ---------- the cows: they are searched for, as in the app, each herd comes up on the map and in the list, and the way to the nearest is drawn as the camera comes in with it ---------- */
  const cowStop = stopOf("cows");
  const cowCard = $(".stop-card", cowStop);
  /* `known`: the herds are on the map, `picked`: the nearest is the one, and the way to it is drawn from then on, all of it by `ends` (GOES, places-map/src/story/hunt.js). At 1 the camera has
     walked there and it is `found`. The word is one that the app finds each cow by */
  const HUNT = { word: "cow", types: 0.05, letter: 0.036, known: 0.19, picked: 0.33, ends: 0.93, found: 1 };
  /* a distance and the time that it takes on foot, in the app's own words for them (its formatDistance and walkTimeStr) */
  function onFoot(metres) {
    const km = metres / 1000;
    const far = Math.round(metres) < 1000 ? `${Math.round(metres)}m` : `${km.toFixed(km < 10 ? 1 : 0).replace(/\.0$/, "")}km`;
    const mins = metres / (5000 / 60);
    const [h, m] = [Math.floor(mins / 60), Math.round(mins % 60)];
    return `${far} · ${mins < 1 ? "< 1 min" : mins < 60 ? `${Math.round(mins)} min` : m ? `${h}h ${m}min` : `${h}h`}`;
  }
  /* what the search finds, which stays the same until the herds or the ways to them change. A screen reader has it at the end of the card's own sentence */
  const herdSaid = put("span");
  $(".visually-hidden", cowCard).append(herdSaid);
  let result = null;
  /* The nearest herd is one that only this page has, by the tagged tree. Its cows have no collar to be called by (`made-0`, places-map/src/story/story.js), so they are named as the app names
     a cow with none: by where she stands. No two of the cows that are listed have one name, so one that would is given the next in the app's list */
  const madeUp = ({ serial }) => /^made-\d+$/.test(serial);
  function madeName({ at }, taken) {
    let i = HERD_NAMES.indexOf(herdName(undefined, at[1], at[0]));
    while (taken.has(HERD_NAMES[i % HERD_NAMES.length])) i += 1;
    const name = HERD_NAMES[i % HERD_NAMES.length];
    taken.add(name);
    return name;
  }
  function finds() {
    const herds = api?.herds?.() || [];
    if (result && result.cows === cows && result.herds.length === herds.length && herds.every((herd, i) => herd === result.herds[i])) return result;
    /* The made-up herd is there whatever the collars say, so its cows come first and say nothing of the others. Then come the cows that were reported, as the app has them and by its name
       for each, the nearest first: those on the map's pastures, or with no way to any of them all that there are. With no answer of the collars it is their pastures that are found */
    const isMade = (herd) => !!herd.cows?.some(madeUp);
    const cowsOf = (list) => list.flatMap(({ cows: own, ...herd }) => (own || []).map((cow) => ({ ...herd, ...cow })));
    const made = cowsOf(herds.filter(isMade));
    const others = herds.filter((herd) => !isMade(herd));
    const known = cowsOf(others);
    const real = known.length || (others.length && !others.some(({ seen }) => seen)) ? known : [...cows];
    const near = ({ metres }) => (Number.isFinite(metres) ? metres : Infinity);
    const rest = real.length ? real : herds.length ? others : [{}];
    rest.sort((a, b) => (near(a) === near(b) ? 0 : near(a) - near(b)));
    const taken = new Set(real.map((cow) => called.get(cow.serial)));
    /* the last row that there is room for is the nearest that is really there */
    const rows = [...made.slice(0, ROWS.length - Math.min(1, rest.length)), ...rest].slice(0, ROWS.length).map(({ metres, ...cow }) => {
      const far = Number.isFinite(metres);
      const own = madeUp(cow);
      const name = own ? madeName(cow, taken) : (real.length ? called.get(cow.serial) || "Cow" : herds.length ? "Cow pasture" : "English longhorns");
      return { ...cow, far, name, says: far ? onFoot(metres) : real.length && !own ? "Last reported near here" : "Grazing in the forest" };
    });
    /* each of those counts, as in the app, though the card has room for only so many */
    const many = made.length + rest.length;
    const [one, next] = herds.filter(({ metres }) => Number.isFinite(metres)).map((herd) => [herd, ...onFoot(herd.metres).split(" · ")]);
    const further = next && (next[0].seen ? "Others are" : "The longhorns’ own pasture is");
    herdSaid.textContent = (one ? ` In this example the nearest are ${one[1]} from ${one[0].from}, ${one[2]} on foot.` : "") + (next ? ` ${further} ${next[1]} from there, ${next[2]} on foot.` : "");
    return (result = { herds, cows, rows, spare: ROWS[ROWS.length - (made.length && rest.length ? 2 : 1)], tally: `${made.length ? "Example: " : ""}${many === 1 ? "1 match" : `${many} matches`}` });
  }
  /* a row as the app has it: the distance and the time on foot with the walker beside them, and an arrow the way that it lies on the map */
  function row(el, { start, at, name, far, says }) {
    $("strong", el).textContent = name;
    el.classList.toggle("has-way", far);
    if (!far) return void ($(".far", el).textContent = says);
    const walker = Object.assign(new Image(50, 60), { src: `${BASE}walker.webp`, alt: "" });
    $(".far", el).replaceChildren(put("span", says, walker));
    el.style.setProperty("--turn", `${Math.round((Math.atan2((at[0] - start[0]) * 0.62, at[1] - start[1]) + STOPS.cows.seek.yaw) * (180 / Math.PI))}deg`);
  }
  const ROWS = $$(".find", cowCard);
  let hunted = {};
  let shown = ROWS.length;
  let spare = null;
  function hunt(u) {
    const typed = Math.min(HUNT.word.length, Math.max(0, Math.ceil((u - HUNT.types) / HUNT.letter)));
    const [known, picked, there] = [u >= HUNT.known, u >= HUNT.picked, u >= HUNT.found];
    const found = finds();
    if (hunted.typed === typed && hunted.known === known && hunted.picked === picked && hunted.there === there && hunted.found === found) return;
    hunted = { typed, known, picked, there, found };
    const word = HUNT.word.slice(0, typed);
    const [nearest] = found.rows;
    /* the rows have their words from before they are to be seen, and there are as many as there are cows, so that the card stays as high */
    found.rows.forEach((cow, i) => row(ROWS[i], cow));
    const [many, whence] = $(".tally", cowCard).children;
    many.textContent = found.tally;
    whence.replaceChildren(...(nearest.far ? [`from ${nearest.from.replace(/ station$/, "")}`, piece("span", "station", " station")] : []));
    if (found.rows.length !== shown || found.spare !== spare) {
      shown = found.rows.length;
      /* the one that a small screen has no room for */
      spare = found.spare;
      ROWS.forEach((el, i) => {
        el.classList.toggle("none", i >= shown);
        el.classList.toggle("spare", el === spare);
      });
      settle();
    }
    $(".typed", cowCard).textContent = word || "Search the forest";
    $(".ask", cowCard).classList.toggle("some", !!word);
    cowCard.classList.add("is-driven");
    for (const [name, on] of [["asked", !!word], ["known", known], ["picked", picked && nearest.far], ["found", there]]) cowCard.classList.toggle(name, on);
  }
  /* the walk to Woodford's landmarks, for the forest, and its rows, each of which can be pressed for its own part of that */
  const wantSights = () => want("sights.json", (walk) => {
    api?.sights?.(walk);
    looked = "";
    wake();
  });
  /* and that round the veteran trees, in its colour */
  const wantRound = () => want("veteran-walk.json", ({ line }) => {
    api?.veterans?.({ line, colour: treeWalk.style.getPropertyValue("--walk").trim() });
    looked = "";
    wake();
  });
  const rows = $$("[data-sight]").map((item) => Object.assign(document.createElement("button"), { type: "button", className: "walk-to", textContent: $(".walk-to", item).textContent }));
  function pressRow(n) {
    part = n;
    rows.forEach((row, i) => row.setAttribute("aria-pressed", String(i === n)));
  }
  rows.forEach((row, n) => row.addEventListener("click", () => {
    if (beats[step] !== journey) return goFirst(journey, () => row.click());
    if (journey.on !== WOODFORD) turnTo(journey, WOODFORD);
    const [from, shown] = [view(step, done), sight()];
    pressRow(part === n ? null : n);
    if (sight() !== shown) [left, flown, leant] = [from, calm.matches ? 1 : 0, 0];
    wake();
  }));
  const wantWays = () => want("cow-routes.json", (list) => {
    api?.ways?.(list);
    looked = "";
    wake();
  });

  /* ---------- a tree is checked, as in the app: the check is pressed and ticked, the tree shakes itself, its tag turns into a coin that leaps out of it, and that flies into the score.
     Its shapes, tones and beats are the app's own, and so is what it says ---------- */
  const SAYS = { ask: $(".said", check).textContent, won: "Verified. 1 coin for you", all: `All ${VETERANS.length} verified. ${VETERANS.length} coins for you` };
  const treeCheck = $(".check", treeCard);
  const eachTree = $(".said", treeCheck).textContent;
  const COIN = `<div class="story-coin"><img src="${BASE}coin-front.webp" alt=""><img src="${BASE}coin-back.webp" alt=""></div>`;
  for (const row of [check, treeCheck]) $(".slot", row).insertAdjacentHTML("beforeend", '<b class="tick" aria-hidden="true"><i><svg viewBox="0 0 24 24"><path d="m6.5 12.5 4 4 7.5-9"/></svg></i></b>');
  const purse = document.createElement("div");
  purse.className = "story-purse";
  purse.setAttribute("aria-hidden", "true");
  document.body.append(purse);
  let won = false;
  /* The score: one coin for each tree that has been checked, the tagged one, the veteran trees and those by a walk, once each (`earned`), beside the journey's buttons from the first of them
     until the walk round the veteran trees is over. `aloft`: those on their way to it, each with all that flies for it. A reader who goes on, or stops the movement, has them at once */
  const count = put("b", "0");
  const score = piece("p", "score", Object.assign(new Image(), { src: `${BASE}coin-front.webp`, alt: "" }), put("span", count), put("i"));
  score.setAttribute("aria-hidden", "true");
  const earned = new Set();
  const aloft = new Map();
  /* The camera has been at the tagged tree with the reader, who was not on their way to another stop already, and pays only from then on: its record is whole before that for a reader who stops the movement, or goes on, on the way there */
  let metTag = false;
  const calmly = () => calm.matches || stopped;
  /* it is there from the first tree that pays until the camera leaves the last of them, also in between */
  function keepScore() {
    if (step < 0) return;
    if (metTag && check.matches(".won")) earned.add("tag");
    score.classList.toggle("is-on", earned.size + aloft.size > 0 && step >= beats.indexOf(journey) && step <= beats.findIndex(({ el }) => el === stopOf("trees")));
    const [had, has] = [count.textContent, String(earned.size)];
    if (had === has) return;
    count.textContent = has;
    if (calmly()) return;
    /* the coin lands in it: it gives, a ring goes out from it, and the number rolls over */
    count.dataset.was = had;
    count.animate([{ transform: "translateY(100%)" }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(.2, 1.5, .4, 1)" });
    score.animate([{ scale: 1 }, { scale: "1.3 .84" }, { scale: ".92 1.16" }, { scale: "1.07 .96" }, { scale: 1 }], { duration: 480, easing: "ease-out" });
    score.lastChild.animate([{ opacity: 0.9, transform: "none" }, { opacity: 0, transform: "scale(1.5, 1.9)" }], { duration: 520, easing: "ease-out" });
  }
  function bank(key) {
    aloft.get(key)?.remove();
    aloft.delete(key);
    earned.add(key);
    keepScore();
    prove();
  }
  /* what is said of a check, and how it is drawn. `at`: 0 while it is still to come, 1 once it is pressed, with its coin on the way, and 2 with that won */
  function marks(row, at, thanks = SAYS.won) {
    row.classList.toggle("pressed", at > 0);
    row.classList.toggle("won", at > 1);
    const says = at > 1 ? thanks : SAYS.ask;
    if ($(".said", row).textContent !== says) $(".said", row).textContent = says;
  }
  /* The checks of the veteran trees, each with a coin that comes up from it. That of the one that is told of is pressed on the card as well. With the last all eight of them answer */
  const treeKey = (n) => `tree:${VETERANS[n].tag}`;
  function prove() {
    if (!live || !grown || now() !== STOPS.trees) return;
    const n = AT_REST[telling()];
    const free = (i) => !earned.has(treeKey(i)) && !aloft.has(treeKey(i));
    for (let i = 0; i <= checked(); i++) {
      if (!free(i)) continue;
      if (calmly()) bank(treeKey(i));
      else cheer(treeKey(i), { how: i === VETERANS.length - 1 ? FINAL : SMALL, ...(i === n && { row: treeCheck }), shakes: i, spot: () => {
        const it = api?.met?.(i);
        return it && { at: [it.foot[0], it.foot[1] + (it.top[1] - it.foot[1]) * 0.6], foot: it.foot };
      } });
    }
    const all = VETERANS.every((_, i) => earned.has(treeKey(i))) && checked() === VETERANS.length - 1;
    marks(treeCheck, all || earned.has(treeKey(n)) ? 2 : aloft.get(treeKey(n))?.pressed ? 1 : 0, all ? SAYS.all : SAYS.won);
  }
  function paid(yes) {
    if (yes) {
      aloft.get("tag")?.remove();
      aloft.delete("tag");
    }
    marks(check, yes ? 2 : 0);
    keepScore();
  }
  /* what is in the air is gone, as when the reader has left the tree or gone on to the map, and is in the card and the score as they come back */
  function hush() {
    [...aloft.keys()].forEach(bank);
    purse.replaceChildren();
    if (won) paid(true);
  }
  function win(yes) {
    if (yes === won) return;
    hush();
    won = yes;
    if (!yes || calmly() || !api || earned.has("tag")) return paid(yes);
    paid(false);
    cheer("tag", { row: check, shakes: "tag", spot: () => {
      const it = api?.tag();
      return it;
    } });
  }
  const go = (el, frames, options) => el.animate(frames, { fill: "both", easing: "linear", ...options }).finished.catch(() => {});
  /* No more than 36 pieces of the page for one. The beats of it, in milliseconds from the press: the tag spins round from `spins`, is a coin by `leaps`, which has thrown its leaves and sparks by `bursts` and flies off at `flies`, for `lands`
     long. A veteran tree's, which is seen from above, comes up out of its crown with no tag, and that of the last of them, which has nothing after it, takes its time */
  const BIG = { tin: true, spins: 260, leaps: 540, bursts: 760, flies: 1560, lands: 560, size: [84, 116], leaves: 10, sparks: 7, trail: 3, reach: [250, 330], falls: [1500, 950] };
  const SMALL = { leaps: 0, bursts: 170, flies: 640, lands: 520, size: [54, 70], leaves: 5, sparks: 4, trail: 1, reach: [140, 180], falls: [850, 640] };
  const FINAL = { ...SMALL, flies: 1000, size: [72, 96], leaves: 10, sparks: 8, trail: 3, reach: [220, 300], falls: [1400, 950] };
  /* thrown out from a place, held back by the air and sinking in it, each turning as it goes. Where each goes is told by its number, so that it always looks the same */
  function strew(into, kind, n, [x, y], { reach, spread, sinks, ms, delay }) {
    const TONES = ["gold", "tree", "leaf"];
    for (let i = 0; i < n; i++) {
      const el = put("i");
      el.className = kind;
      el.dataset.tone = TONES[i % TONES.length];
      into.append(el);
      const [odd, u] = [i % 2 ? 1 : -1, (i * 0.618) % 1];
      const a = ((i + 0.5) / n - 0.5) * spread;
      const out = reach * (0.62 + 0.38 * u);
      const drag = 4.2;
      const frames = Array.from({ length: 11 }, (_, k) => {
        const s = ((k / 10) * ms) / 1000;
        const e = 1 - Math.exp(-drag * s);
        const at = [x + Math.sin(a) * out * e + (kind === "leaf" ? odd * 9 * Math.sin(s * 5 + i) : 0), y - Math.cos(a) * out * e + sinks * (s - e / drag)];
        const flip = kind === "leaf" ? Math.cos(s * (6 + 3 * u) + i) : 1;
        return { transform: `translate(${at[0].toFixed(1)}px, ${at[1].toFixed(1)}px) rotate(${Math.round(odd * s * (200 + 160 * u) + i * 40)}deg) scale(${flip.toFixed(2)}, 1)`, opacity: k === 0 || k === 10 ? 0 : k > 7 ? (10 - k) / 3 : 1 };
      });
      frames.splice(1, 0, { ...frames[0], opacity: 1, offset: 0.01 });
      go(el, frames, { duration: ms, delay: delay + i * 9 });
    }
  }
  async function cheer(key, { how = BIG, row, shakes, spot }) {
    const all = Object.assign(put("div"), { className: "cheer" });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const still = () => aloft.get(key) === all;
    const add = (into, kind, inside = "") => {
      const el = Object.assign(put("div"), { className: kind, innerHTML: inside });
      into.append(el);
      return el;
    };
    aloft.set(key, all);
    keepScore();
    try {
      /* the tag shows a moment after the camera gets here */
      let from = still() && spot();
      for (let i = 0; how.tin && !from && i < 25 && still(); i++) {
        await wait(120);
        from = still() && spot();
      }
      if (!still()) return;
      if (!from) return key === "tag" ? paid(true) : bank(key);
      const small = Math.min(innerWidth, innerHeight) < 600 ? 0 : 1;
      const [size, reach] = [how.size[small], how.reach[small]];
      const box = back.getBoundingClientRect();
      const [at, foot] = [from.at, from.foot || from.at].map(([x, y]) => [x + box.left, y + box.top]);
      const up = [Math.min(innerWidth - size * 0.7, Math.max(size * 0.7, at[0])), Math.max(size * 0.8, at[1] - size * 1.12)];
      const chip = score.firstChild.getBoundingClientRect();
      const end = [chip.left + chip.width / 2, chip.top + chip.height / 2];
      purse.append(all);
      if (!how.tin) api?.cheer?.(shakes);
      /* from the last of them it goes round to all the others */
      if (how === FINAL) VETERANS.forEach((_, i) => { if (i !== shakes) wait(how.bursts + i * 70).then(() => { if (still()) api?.cheer?.(i); }); });
      if (row) {
        all.pressed = true;
        marks(row, 1);
      }
      /* what is strewn is seen over the map only, and never over the words of the card */
      const field = add(all, "airy");
      const { left, right, bottom } = clear(step);
      Object.assign(field.style, { left: `${box.left + left}px`, right: `${innerWidth - box.right + right}px`, bottom: `${innerHeight - box.bottom + Math.max(0, bottom - 12)}px` });
      const on = ([x, y]) => [x - box.left - left, y];
      const place = ([x, y], s = 1) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${typeof s === "number" ? s.toFixed(3) : s})`;
      if (how.tin) {
        wait(how.spins).then(() => { if (still()) api?.cheer?.(shakes); });
        const tag = add(all, "tagcopy");
        tag.style.setProperty("--size", `${from.wide}px`);
        if (typeof from.face === "string") tag.append(Object.assign(new Image(), { src: from.face, alt: "" }));
        else if (from.face) {
          const face = Object.assign(document.createElement("canvas"), { width: from.face.width, height: from.face.height });
          face.getContext("2d").drawImage(from.face, 0, 0);
          tag.append(face);
        }
        const turn = (y, s) => `${place(at)} perspective(600px) rotateY(${y}deg) scale(${s})`;
        go(tag, [{ transform: turn(0, 1), opacity: 0 }, { transform: turn(0, 1), opacity: 1, offset: 0.04 }, { transform: turn(-14, 1.3), opacity: 1, offset: 0.5 }, { transform: turn(90, 1.45), opacity: 1 }], { duration: how.leaps - how.spins, delay: how.spins, easing: "ease-in-out" });
        const ground = add(field, "ring ground");
        go(ground, [{ transform: `${place(on(foot))} scale(.08, .034)`, opacity: 0 }, { transform: `${place(on(foot))} scale(.2, .084)`, opacity: 1, offset: 0.12 }, { transform: `${place(on(foot))} scale(1, .42)`, opacity: 0 }], { duration: 900, delay: how.leaps, easing: "cubic-bezier(.2, .7, .2, 1)" });
        /* the first leaves come loose from the crown as it shakes */
        strew(field, "leaf", 3, on([foot[0], up[1]]), { reach: size * 0.8, spread: 4.4, sinks: 90, ms: 1500, delay: how.spins + 120 });
      }
      const glow = add(field, "glow");
      glow.style.setProperty("--size", `${size * 2.6}px`);
      go(glow, [{ transform: place(on(up), 0.3), opacity: 0 }, { transform: place(on(up)), opacity: 1, offset: 0.3 }, { transform: place(on(up), 0.95), opacity: 0.8, offset: 0.7 }, { transform: place(on(up), 0.6), opacity: 0 }], { duration: how.flies - how.leaps, delay: how.leaps });
      const ring = add(field, "ring");
      ring.style.setProperty("--size", `${size * 2.7}px`);
      go(ring, [{ transform: place(on(up), 0.25), opacity: 0 }, { transform: place(on(up), 0.4), opacity: 1, offset: 0.1 }, { transform: place(on(up)), opacity: 0 }], { duration: 640, delay: how.bursts, easing: "cubic-bezier(.2, .7, .2, 1)" });
      strew(field, "leaf", how.leaves, on(up), { reach, spread: 5, sinks: 150, ms: how.falls[0], delay: how.bursts });
      strew(field, "spark", how.sparks, on(up), { reach: reach * 0.86, spread: 5.6, sinks: 260, ms: how.falls[1], delay: how.bursts });
      /* All of the coin's way is one movement: it leaps up past its place, settles there, and goes in a bow to the score */
      const whole = how.flies + how.lands - how.leaps;
      const over = [up[0], up[1] - size * 0.24];
      const bow = [(up[0] + end[0]) / 2, Math.max(12, Math.min(up[1], end[1]) - 90)];
      const flown = (t) => [0, 1].map((k) => (1 - t) ** 2 * up[k] + 2 * t * (1 - t) * bow[k] + t * t * end[k]);
      const [leap, hover] = [(how.flies - how.leaps) * 0.4, (how.flies - how.leaps) * 0.62];
      const last = (chip.width || 28) / size;
      const fly = Array.from({ length: 9 }, (_, k) => {
        const t = ((k / 8) ** 2 + k / 8) / 2;
        return { transform: place(flown(t), 1 + (last - 1) * t), offset: (how.flies - how.leaps + (how.lands * k) / 8) / whole };
      });
      const springs = "cubic-bezier(.2, .8, .3, 1)";
      const mover = add(all, "mover", `${COIN}<span class="shine"><i></i></span>`);
      mover.style.setProperty("--size", `${size}px`);
      go(mover, [{ transform: place(at, 0), offset: 0 }, { transform: place(at, how.tin ? 0.55 : 0.4), offset: 0.0001, easing: springs }, { transform: place(over, "1.06, 1.2"), offset: leap / whole, easing: "ease-in-out" }, { transform: place([up[0], up[1] + size * 0.06], "1.07, .94"), offset: hover / whole, easing: "ease-in-out" }, { transform: place(up), offset: (hover / whole + fly[0].offset) / 2 }, ...fly], { duration: whole, delay: how.leaps });
      go(mover.firstChild, [{ transform: "rotateY(-90deg)", easing: "cubic-bezier(.2, .7, .3, 1)" }, { transform: "rotateY(720deg)", offset: hover / whole }, { transform: "rotateY(720deg)", offset: fly[0].offset }, { transform: "rotateY(1080deg)" }], { duration: whole, delay: how.leaps });
      go($(".shine i", mover), [{ transform: "translateX(-130%) rotate(20deg)" }, { transform: "translateX(130%) rotate(20deg)" }], { duration: 420, delay: how.leaps + hover - 60, easing: "ease-in-out" });
      if (how.tin) {
        const plus = add(field, "plus", "+1");
        const by = on([up[0] + size * 0.82, up[1] - size * 0.3]);
        go(plus, [{ transform: place(on(up), 0.2), opacity: 0 }, { transform: place(by, 1.35), opacity: 1, offset: 0.22, easing: "ease-in-out" }, { transform: place(by, 0.94), offset: 0.36 }, { transform: place(by), offset: 0.46 }, { transform: place(by), opacity: 1, offset: 0.82 }, { transform: place([by[0], by[1] - 16], 0.9), opacity: 0 }], { duration: 1150, delay: how.bursts + 40, easing: springs });
      }
      for (let i = 1; i <= how.trail; i++) {
        const spark = put("i");
        spark.className = "spark";
        all.append(spark);
        go(spark, [{ transform: fly[0].transform, opacity: 0 }, ...fly.slice(1, 8).map((_, k) => ({ transform: `${place(flown((k + 1) / 8), 1.5 - i * 0.22)} rotate(${k * 45}deg)`, opacity: 0.95 - i * 0.12 })), { transform: place(end, 0), opacity: 0 }], { duration: how.lands, delay: how.flies + i * 45 });
      }
      await wait(0);
      await Promise.all(mover.getAnimations().map((a) => a.finished)).catch(() => {});
      if (!still()) return;
      /* it is in, and what is still sinking goes when it is done */
      mover.remove();
      aloft.delete(key);
      if (key === "tag") paid(true);
      else bank(key);
      setTimeout(() => all.remove(), 750);
    } catch {
      if (!still()) return;
      if (key === "tag") paid(true);
      else bank(key);
    }
  }

  /* ---------- the turns and the beats. The turns rest where the reader has picked something, until they go to another beat, and
     everywhere once the movement has been stopped ---------- */
  /* the line of the stop that is on. The journey's has the train on it instead (`track`), and the walks have a mark for each */
  const fill = (beat, u) => { if (beat !== journey && beat !== walkBeat) beat.tabs[beat.on]?.style.setProperty("--done", u); };
  function rests(beat) {
    return calm.matches || stopped || beat.picked;
  }
  /* What the reader picks holds the journey. The button says what it would do now: in the opening there is no journey yet, only what moves in the forest */
  function signal() {
    calls();
    if (!pilot) return;
    const [go, stop] = step > 0 ? ["go", "stop"] : ["move", "freeze"];
    mark(pilot.halt, stopped || beats[step]?.picked ? go : stop);
    pilot.on.setAttribute("aria-disabled", String(step === beats.length - 1));
  }
  function letOn(beat) {
    beat.picked = false;
    spent = 0;
    signal();
    wake();
  }
  function rest(beat) {
    beat.picked = true;
    handle(beat);
    signal();
    wake();
  }
  /* stops all that moves by itself, here and in the forest, or sets it going again */
  function halt() {
    const beat = beats[step];
    off = true;
    /* what is picked in the filters is put away */
    if ((beat.picked || stopped) && now().free && (over || lit)) {
      over = lit = zoom = null;
      api.point(null);
      words();
      signs();
    }
    if (beat.picked && !stopped) return letOn(beat);
    stopped = !stopped;
    /* The page was going on by itself: before half of the way it goes back to the card that was being read, and after that it comes to the next and
       stays there. On the way back already it goes no further back */
    if (stopped && bound?.auto && !bound.back && performance.now() - setOut < GLIDE_MS / 2) {
      goTo(bound.was, null, true);
      if (bound) bound.back = true;
    }
    beat.picked = false;
    if (now() === STOPS.tag) blank = true;
    signal();
    /* What is shown at Woodford stays, and goes on from there, and so does all else. The record of the tagged tree is filled in and paid at once, so
       that nobody is left with half of it. What was come to while all was stopped is at its end, and plays from its beginning */
    if (beat === journey) braked = stopped;
    if (stopped) {
      if (now() === STOPS.tag) done = 1;
      hush();
    } else if (!spent && done === 1 && now().ms && lit === (now().light || null) && sub === due()) arrive(view(step, done));
    wake();
    if (beat !== journey || !stopped) return;
    /* Woodford's card has both rows now. On a low screen it is then taller than the screen, and not held in view any more: the page goes along, so
       that its head stays where it is */
    const { top } = beat.card.getBoundingClientRect();
    caption();
    settle();
    if (tall()) scrollBy({ top: beat.card.getBoundingClientRect().top - top, behavior: "instant" });
    reaim();
  }
  /* The words go out sideways and the next come in after them, the way that the reader is going, and the card stands still. So does the picture on its
     edge, which fades: it would come down over the tabs with a stop that is moved as a whole */
  function slide(from, to, by) {
    if (!from || from === to || calm.matches) return;
    for (const el of [from, to]) el.getAnimations({ subtree: true }).forEach((a) => { if (a.id === "slide") a.cancel(); });
    const styles = getComputedStyle(html);
    const how = { id: "slide", duration: parseFloat(styles.getPropertyValue("--motion-slow")), easing: styles.getPropertyValue("--ease-in-out").trim() };
    const far = from.offsetWidth * 1.04;
    /* Each part is cut at the sides of the card as it goes: that stands still, so the cut moves against the part. All is
       measured before anything moves. What only a screen reader has is cut already, and stays where it is */
    const parts = (el) => {
      const box = el.parentElement.getBoundingClientRect();
      return [...$(".stop-card", el).children].filter((part) => !part.matches(".stand") && getComputedStyle(part).clipPath === "none").map((part) => {
        const at = part.getBoundingClientRect();
        return [part, at.left - box.left, box.right - at.right];
      });
    };
    const both = [[from, parts(from), [0, -by * far]], [to, parts(to), [by * far, 0]]];
    for (const [el, all, way] of both) {
      el.animate({ opacity: [1, 1] }, how);
      for (const [part, l, r] of all) part.animate({ transform: way.map((d) => `translateX(${d}px)`), clipPath: way.map((d) => `inset(-100vh ${d - r}px -100vh ${-d - l}px)`) }, how);
    }
  }
  /* gives stop `n` of a beat its turn */
  function turnTo(beat, n, picked = false, from = beat === beats[step] && view(step, done)) {
    const [was, last] = [beat.stops[beat.on], beat.on];
    beat.on = n;
    beat.picked = picked;
    /* the foot of a card taller than the screen is still to be seen with these words */
    if (n !== last) {
      read = null;
      stand();
    }
    braked = false;
    aboard = !!from && ["mark", "herd"].some((key) => key in from.mix[0]);
    for (const tab of beat.tabs) tab.setAttribute("aria-pressed", String(tab === beat.tabs[n]));
    beat.stops.forEach((s, i) => s.classList.toggle("here", i === n));
    trim(beat, beat === beats[step] && !!from);
    if (beat === beats[step] && !bound?.auto) carry(beat.stops[n], beat.el);
    if (beat === beats[step]) slide(was, beat.stops[n], Math.sign(n - last));
    signal();
    if (from) arrive(from);
  }
  /* how many stops the reader has come to, each time anew. The walks are one stop, whichever is on */
  let visits = 0;
  let visited = null;
  /* another stop is on: the camera leaves the view `from` for it, and it plays from its beginning. With reduced motion both are at
     their end at once */
  function arrive(from, lean = 0) {
    const beat = beats[step];
    const s = now();
    const at = beat.stops[beat.on] || beat.el;
    if (at !== visited) visits += 1;
    visited = at;
    /* before the forest is there the train has come along unseen */
    if (calm.matches || stopped || !live) rode = HALTS[journey.on];
    if (!riding()) leg = null;
    if (part !== null) pressRow(null);
    lit = s.light || null;
    [left, leant, hops] = [from, lean, false];
    spent = late = 0;
    handled = false;
    /* a reader who has stopped the movement, or wants none, has all of the veteran trees checked, and has the train half out from behind London */
    const rested = calm.matches || (!s.sights && rests(beat));
    /* `#cows` is the search at Loughton, without the station before it */
    const begins = s === STOPS.cows && location.hash === "#cows" ? s.calls / s.ms : 0;
    done = !s.ms || (!s.even && rested) ? 1 : (rested && s.look?.london) || (railed() ? railTime() : begins);
    toured = !rested;
    leaf = "kind";
    sub = due();
    const [was, is] = [from.mix, view(step, 0).mix];
    const alike = (all) => JSON.stringify(was.slice(0, all)) === JSON.stringify(is.slice(0, all));
    const stays = alike(3);
    flown = !grown || calm.matches || stays ? 1 : 0;
    /* the town pointed at is let go only as the camera leaves: from nature to food it stays, but for the room that a lower card gives it, and so does the name */
    /* but for one chosen from the filters' list, whose view of it is what has changed */
    if (!alike(2) && !(zoom && zoom === over && now().free)) {
      over = zoom = null;
      api?.point(null);
    }
    stroll();
    keepScore();
    words();
    signs();
    ahead();
    if (live && grown && step) headStart();
    if (idled) {
      wantWays();
      wantSights();
      wantRound();
    }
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
    complete();
    beats.forEach((beat, i) => {
      beat.el.classList.toggle("here", i === at);
      beat.el.classList.toggle("past", i < at);
      if (i !== at) beat.picked = false;
    });
    const down = at > step;
    /* the rail is there again for whoever comes back, once the card is out of sight */
    if (beats[step] === walkBeat) setTimeout(() => { if (!railed()) toMiddle(0); }, 600);
    /* a coin in the air is in the card that the reader leaves */
    hush();
    step = at;
    if (at) setsOff();
    read = null;
    off ||= grown && !first;
    hush();
    leaveOpening();
    /* in the opening the buttons for the stops are gone, and the keyboard is on the way down again, or at the title where there is no room for that */
    if (!at && pilot?.contains(document.activeElement) && document.activeElement !== pilot.halt) focusOn(story.classList.contains("no-cue") ? titleOf(steps[0]) : cue);
    /* a card that is scrolled down to begins with its first, and one that is scrolled up to with its last */
    const beat = beats[at];
    if (!first && !bound && shares(beat) && !keyed(beat)) turnTo(beat, down ? 0 : beat.stops.length - 1, false, null);
    signal();
    /* The train is at Leytonstone for whoever comes from above, and at Loughton for whoever comes from below. Who comes to another of its screens is
       taken there by it. A tall card stays as it is: turning it would take away the button that the keyboard has just scrolled to */
    const here = beats[at] === journey;
    side = here || tall() ? half() : beats.indexOf(journey) < at ? LAST : 0;
    if (journey.on !== side) turnTo(journey, side, false, null);
    if (!here || first) [rode, pace] = [HALTS[side], 0];
    arrive(from, LEAN);
  }

  /* ---------- the clock: one for the camera's way to a stop and for what plays there. It runs only while there is more to come ---------- */
  let frame = 0;
  let last = 0;
  /* something has changed: the page has moved, or what is asked of it */
  let stirred = false;
  const again = () => { frame ||= requestAnimationFrame(tick); };
  /* the lines that show the time move evenly over this long (story.css), so where only they change they need no more than this */
  const LOOKS_MS = 100;
  let resting = 0;
  function wake() {
    stirred = true;
    clearTimeout(resting);
    again();
  }
  /* the camera stands and only the time of a turn runs. The page is not measured then, nor the camera asked where it is to be */
  const stands = () => flown === 1 && (done === 1 || (beats[step].tabs.length > 0 && now() !== STOPS.cows)) && !riding() && !(strides() && walked() % 1);
  function tick(time) {
    /* the page does without the forest (`doWithout`) */
    if (step < 0) return;
    const ms = last && Math.min(time - last, 250);
    frame = last = 0;
    if (!inView || story.classList.contains("is-leaving")) return;
    const moved = stirred;
    if (moved) {
      reach();
      leaveOpening();
      fadeUp();
      raiseStill();
      clean();
    }
    const stood = !moved && stands();
    stirred = false;
    const on = live && grown && play(ms);
    if (!metTag && live && grown && now() === STOPS.tag && flown >= NEARLY && !(bound && bound.i !== stageOn())) {
      metTag = true;
      keepScore();
    }
    const only = stood && stands() && !stirred;
    if (on) {
      last = time;
      if (only) resting = setTimeout(again, LOOKS_MS);
      else again();
    }
    if (only) return;
    caption();
    arrivals();
    introduce(moved);
    prove();
    steer();
    track();
  }
  /* ---------- the journey goes on by itself, stop after stop, to the sign-up. There is time to read first: as many words as a card has, at an easy pace ---------- */
  const lengths = new Map();
  function time(s, el) {
    if (s.alone && !handled) return s.alone;
    /* its walks are what there is to read */
    if (s.short) return s.ms + (s.more || 0);
    if (!lengths.has(el)) lengths.set(el, $$("h2, .lead, .facts li, .check, .reign p", el).reduce((n, { textContent }) => n + textContent.trim().split(/\s+/).length, 0));
    return Math.max((s.ms || 0) + (s.more || 0), 1500 + 240 * lengths.get(el));
  }
  /* what the map does in its own time has been done, or has been waited for long enough */
  function seenAll(s) {
    if (late > 4000) return true;
    return done === 1 && !aloft.size && (s !== STOPS.tag || (won && check.matches(".won")));
  }
  /* the keyboard is at something on this card. A heading is where the page itself has put it, and holds nothing */
  function keyed({ card }) {
    const at = document.activeElement;
    return card.contains(at) && at.matches(":focus-visible:not(h1, h2)");
  }
  /* the reader is at this card, or at something that lies over the page */
  const dialogs = document.getElementsByTagName("dialog");
  function attends(beat) {
    if (beat === held || (beat === walkBeat && pulled) || keyed(beat) || [...dialogs].some((d) => d.open)) return true;
    const banner = document.getElementById("cookieConsentBanner");
    return !!banner && ((banner.contains(document.activeElement) && document.activeElement.matches(":focus-visible")) || (mouse.matches && banner.matches(":hover")));
  }
  const holds = (beat) => !off || !step || step === beats.length - 1 || !!bound || !placed || fingers > 0 || document.hidden || visualViewport?.scale > 1.01 || !!(over && now().free) || rests(beat) || attends(beat);
  /* The page stands: whether the card is whole in view, or has been read to its foot where it is taller than the screen. It is asked once the page has
     stood for a moment */
  let standing = 0;
  function stand() {
    placed = still = false;
    clearTimeout(standing);
    standing = setTimeout(() => {
      still = true;
      if (step < 0) return;
      const { top, height } = beats[step].card.getBoundingClientRect();
      const end = innerHeight - asked;
      const foot = footOf(beats[step]) <= end + 1;
      if (foot) read = beats[step];
      placed = height + 16 > end ? read === beats[step] : top >= -1 && foot;
      note();
      arrivals();
      wake();
    }, 400);
  }
  /* what goes by itself is not announced, but that it does so is, once, with the way to stop it */
  let warned = false;
  function onward() {
    if (!warned) say("This page moves on by itself. Use the Pause button to stop it.");
    warned = true;
    goTo(stageOn() + 1, null, true);
  }

  /* another `ms` have gone by. True while there is more to come */
  function play(ms) {
    const beat = beats[step];
    const s = now();
    flown = Math.min(1, flown + ms / (railed() ? TO_WALK.ms : FLY_MS));
    if (riding()) ride(ms / 1000);
    calls();
    /* a stop starts once the camera is nearly there, and those that share a card wait for a reader who is on it. The rail's own time has the way from walk to walk in it */
    const [shown, there] = [sight(), alights()];
    const comes = (flown < NEARLY && !shown && !strides() && !hops) || (beat === journey && riding());
    const waits = comes || rests(beat) || (beat.tabs.length > 0 && s !== STOPS.cows && attends(beat));
    if (done < 1 && !waits) {
      const from = beat === journey && view(step, done);
      done = Math.min(1, done + ms / s.ms);
      if (sub !== due()) {
        sub = due();
        words();
        signs();
      }
      /* from one thing to see to the next the camera goes as it does from stop to stop */
      if (sight() !== shown || alights() !== there) [left, flown, leant] = [from, 0, 0];
      stroll();
      if (railed()) goBy();
    }
    const all = time(s, beat.stops[beat.on] || beat.el);
    const going = !comes && !holds(beat);
    /* from a card that the reader has brought to the middle there is only so much left */
    if (railed()) spent = Math.max(spent, done * all);
    if (going) {
      const most = all - (s.rest || 0);
      const ready = seenAll(s);
      if (!ready && spent >= most) late += ms;
      spent = Math.min(all, Math.max(spent + ms, ready && s.rest ? most : 0));
      if (!ready) spent = Math.min(spent, most);
      else if (spent === all) onward();
    }
    if (beat === beats[step]) fill(beat, rests(beat) && !stopped ? 1 : spent / all);
    pilot.style.setProperty("--gone", spent / all);
    return flown < 1 || (done < 1 && !waits) || going || (beat === journey && riding() && (!braked || pace !== 0));
  }

  /* ---------- the line across the top of the journey's card: that of the train's own stop, as large and with the same stations, which goes along with the train. Those that
     are passed go off to the left, and Buckhurst Hill, which it does not stop at, and Loughton come in from the right (story.css). The three that the journey stops at are buttons in the place of tabs, and the
     roundel is where the train is on the map ---------- */
  const rails = put("div");
  const names = [...$$("li", trainLine).map((li) => li.dataset.station), "Buckhurst Hill", "Loughton"];
  const PASSED = names.indexOf("Buckhurst Hill");
  /* where the train stops, and which of the line's stations it is */
  const CALLS = ["leytonstone", "woodford", "cows"].map((name) => ({ n: journey.stops.indexOf(stopOf(name)), i: names.indexOf((STOPS[name].at || STOPS[name].look).train[1]) }));
  function layLine() {
    rails.className = "turn-tabs line";
    rails.setAttribute("role", "group");
    rails.setAttribute("aria-label", journey.card.dataset.label);
    const next = $(".next-stop").cloneNode(true);
    const list = piece("ol", "rail-line", ...names.map((name, i) => {
      const n = CALLS.find((call) => call.i === i)?.n;
      const li = put("li", ...(n === undefined ? [put("i"), name] : [Object.assign(put("button", put("i"), name), { type: "button" })]));
      if (n === undefined) li.setAttribute("aria-hidden", "true");
      else $("button", li).addEventListener("click", () => {
        off = true;
        if (live && journey !== beats[step]) goTo(stages.findIndex((stage) => stage.beat === journey && stage.n === n));
        else {
          reach();
          turnTo(journey, n);
        }
      });
      return li;
    }));
    const at = piece("b", "train-at");
    at.setAttribute("aria-hidden", "true");
    const room = piece("div", "line-window", piece("div", "line-moves", list, at));
    room.addEventListener("scroll", () => { room.scrollLeft = 0; });
    /* the line moves as far as it takes to have the one that the keyboard comes to on the card */
    list.addEventListener("focusin", ({ target }) => rails.style.setProperty("--focus", [...list.children].indexOf(target.closest("li"))));
    rails.append(next, room);
    const buttons = $$("button", list);
    journey.tabs = journey.stops.map((_, n) => buttons[CALLS.findLastIndex((call) => call.n <= n)]);
    journey.card.prepend(rails);
    track();
  }
  let tracked = "";
  function track() {
    const on = CALLS.findLastIndex(({ n }) => HALTS[n] <= rode);
    const [from, to = from] = CALLS.slice(on);
    const place = Number((from.i + ((to.i - from.i) * (rode - HALTS[from.n])) / (HALTS[to.n] - HALTS[from.n] || 1)).toFixed(3));
    const key = `${place} ${leg?.to}`;
    if (tracked === key) return;
    tracked = key;
    rails.style.setProperty("--place", place);
    $(".train-at", rails).style.transform = `translateX(${(place * 100).toFixed(1)}%)`;
    $$("li", rails).forEach((li, i) => li.classList.toggle("at", i === Math.round(place)));
    /* the one that it goes to, or that it stands at with no other to come */
    const back = riding() && HALTS[journey.on] < rode;
    const near = Math.min(names.length - 1, back ? Math.ceil(place) - 1 : Math.floor(place) + 1);
    const next = names[near === PASSED ? near + (back ? -1 : 1) : near];
    $(".next-stop", rails).firstChild.textContent = place === names.length - 1 && !back ? "This stop: " : "Next stop: ";
    $(".next-stop strong", rails).textContent = next;
  }

  /* with the forest's room made, stops that share a beat are on one card, with a tab for each */
  function deal() {
    back.append(exhibits);
    $(".lead", timed).append(timedLead);
    $(".times", timed).append(timesBoard);
    $(".tree-figures", natureCard).before(leaves);
    pressRow(null);
    $$(".sights .walk-to").forEach((words, i) => words.replaceWith(rows[i]));
    for (const beat of beats.filter((one) => one.stops.length > 1 && one !== journey)) {
      beat.tabs = beat.stops.map(({ dataset }, i) => {
        const tab = document.createElement("button");
        tab.type = "button";
        tab.dataset.to = dataset.stop;
        tab.textContent = dataset.tab || dataset.stop[0].toUpperCase() + dataset.stop.slice(1);
        tab.addEventListener("click", () => {
          off = true;
          if (live && beat !== beats[step]) goTo(stages.findIndex((stage) => stage.beat === beat && stage.n === i));
          else {
            reach();
            turnTo(beat, i);
          }
        });
        return tab;
      });
      const row = document.createElement("div");
      row.className = "turn-tabs";
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", beat.card.dataset.label);
      row.append(...beat.tabs);
      beat.card.prepend(row);
    }
    layLine();
    toMiddle(0);
    /* one set of buttons for the whole journey, always in the same place, of which the opening has the one in the middle (story.css). The line round the one in the middle fills with the time until the next stop */
    pilot = document.createElement("div");
    pilot.className = "pilot";
    pilot.setAttribute("role", "group");
    pilot.setAttribute("aria-label", "The journey");
    pilot.halt = knob("stop", halt, '<svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16"/><circle cx="18" cy="18" r="16" pathLength="100"/></svg>');
    pilot.halt.classList.add("halt");
    pilot.on = knob("on", () => byStage(1));
    pilot.append(knob("back", () => byStage(-1)), pilot.halt, pilot.on, score);
    story.prepend(pilot);
    /* and the opening has one more, that sets the journey going */
    const go = document.createElement("button");
    go.type = "button";
    go.className = "play";
    go.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>Play';
    go.addEventListener("click", () => {
      stopped = false;
      signal();
      goTo(1);
    });
    foot = document.createElement("div");
    foot.className = "set-off";
    /* what is moved in the page loses the focus */
    const had = document.activeElement === cue;
    cue.replaceWith(foot);
    foot.append(cue, go);
    if (had) focusOn(cue);
    for (const beat of beats) {
      if (beat.tabs.length && beat !== walkBeat) turnTo(beat, 0);
      /* a page that is scrolled under a mouse lying still does not count, and one left lying there only for so long */
      let lying = 0;
      const letGo = () => {
        clearTimeout(lying);
        held = null;
        wake();
      };
      beat.card.addEventListener("pointermove", (event) => {
        if (event.pointerType !== "mouse" || (!event.movementX && !event.movementY)) return;
        letGo();
        handle(beat);
        held = beat;
        lying = setTimeout(letGo, HELD_MS);
      });
      beat.card.addEventListener("pointerleave", letGo);
      for (const name of ["pointerdown", "scroll"]) beat.card.addEventListener(name, () => handle(beat), { capture: true, passive: true });
      beat.card.addEventListener("focusin", (event) => {
        /* a heading has the focus from the page itself */
        if (!event.target.matches("h1, h2")) handle(beat);
        const n = beat === walkBeat ? -1 : beat.stops.findIndex((s) => s.contains(event.target));
        if (!beat.tabs.length || n < 0 || n === beat.on) return;
        turnTo(beat, n, beat.picked);
        /* a card taller than the screen may be lower with this stop, and what has the focus is no longer where the browser has brought it into view */
        if (beat.el.matches(".is-tall")) requestAnimationFrame(() => {
          const { top, bottom } = event.target.getBoundingClientRect();
          if (event.target === document.activeElement && (top < 0 || bottom > innerHeight)) event.target.scrollIntoView({ block: "center", behavior: "instant" });
        });
      });
    }
    /* whatever has held the journey, it goes on from here */
    document.addEventListener("focusout", wake);
    document.addEventListener("close", wake, true);
    document.addEventListener("visibilitychange", wake);
    document.addEventListener("pointerout", ({ target }) => { if (target.closest?.("#cookieConsentBanner")) wake(); });
    visualViewport?.addEventListener("resize", wake);
    for (const name of ["touchstart", "touchend", "touchcancel"]) {
      addEventListener(name, (event) => {
        fingers = event.touches.length;
        wake();
      }, { passive: true });
    }
  }

  /* ---------- a head start: the app draws its map with an engine of its own, and a reader who has gone on from the opening may
     well go there. It is put in the browser's cache, at the address the app will ask for, and nothing of it runs here. One that
     does not come is left to the app ---------- */
  let sent = false;
  const pictured = new Map();
  let stills = null;
  const spares = () => {
    const { saveData, effectiveType = "4g" } = navigator.connection || {};
    return !saveData && effectiveType === "4g" && !(navigator.deviceMemory < 4);
  };
  const get = (address, as, priority = "low") => fetch(address, { priority }).then((answer) => answer[as]());
  /* what the reader has chosen in the app's own Settings, which it keeps on this device */
  const setting = (key) => {
    try { return localStorage.getItem(key); } catch { return null; }
  };
  /* the still picture that the app has of a town, for this screen and in the app's own colours, until its 3D one is made */
  const pictureOf = (slug) => {
    const night = { light: false, dark: true }[setting("ff-theme")] ?? dark.matches;
    return `${PAINTINGS}still/town-${slug}-${innerWidth < 800 ? "phone" : "wide"}-${night ? "dark" : "light"}.webp`;
  };
  /* It is fetched once, and kept as the text that the next page can be handed (`tellPicture`). `come` is that text, or null if it does not come */
  async function pictureAhead(slug, priority) {
    const src = pictureOf(slug);
    if (spares()) want("stills.json", (list) => { stills = list; }, true);
    if (!pictured.has(src) && spares()) {
      const its = { data: null };
      pictured.set(src, its);
      its.come = fetch(src, { priority }).then((answer) => (answer.ok ? answer.blob() : null)).then((blob) => blob && new Promise((done) => {
        const reader = new FileReader();
        reader.onloadend = () => done(its.data = reader.result);
        reader.readAsDataURL(blob);
      })).catch(() => null);
    }
    return pictured.get(src)?.come;
  }
  /* The app has the town's picture with it as it opens, where it is here by then and there is room to keep it: it need not even ask the browser's cache */
  function tellPicture(href) {
    const src = pictureOf(townOf(href));
    const data = pictured.get(src)?.data;
    try {
      sessionStorage.removeItem("ff-from-forest-still");
      if (data) sessionStorage.setItem("ff-from-forest-still", JSON.stringify({ src: src.slice(1), data }));
    } catch { /* the app asks for it itself */ }
  }
  /* Where the app begins with that picture, in what its panel leaves clear: its own sums (`placesTownStillBox`) with its own
     numbers (stills.json), so that nothing moves as the page changes. The story's tests measure it in the app */
  function pictureBox(slug, { right = 0, bottom = 0 }) {
    const { fills, pins, phone, towns: { [slug]: town } } = stills;
    const [w, h, x0, , x1, y1, land, light, night, ...buildings] = town[innerWidth < 800 ? "phone" : "wide"];
    const { width, height } = back.getBoundingClientRect();
    const area = { w: Math.max(80, width - right - 16), h: Math.max(80, height - bottom - 16) };
    /* a phone has the town closer, at the top of the part, with its painted buildings kept in: left, top, right and foot */
    const near = width < phone.under;
    const room = Math.min(near ? phone.pins : pins[0], area.h * pins[1]);
    const rows = near ? town.lean : town[mouse.matches ? "mouse" : "finger"];
    const painted = near && buildings.length ? buildings : null;
    const [across, tall] = [[area.w, 0], [area.h, 1]].map(([px, i]) => px * (near ? phone.fills : fills)[i]);
    let most = across;
    if (painted) most = Math.min(most, (area.w * phone.painted[0] * (x1 - x0)) / (painted[2] - painted[0]));
    let [wide, deep, over, low] = [most, 0, 0];
    for (let i = 0; i < 4; i += 1) {
      const at = near ? height : wide / height;
      const next = Math.max(1, rows.findIndex(([of], n) => of >= at || n === rows.length - 1));
      const [[a, ...from], [b, ...to]] = [rows[next - 1], rows[next]];
      [deep, over, low] = from.map((v, n) => v + ((to[n] - v) * (at - a)) / (b - a || 1));
      wide = Math.min(most, tall / (deep + over), (tall - room) / deep);
      if (painted) wide = Math.min(wide, (area.h * phone.painted[1]) / (low + over), (area.h * phone.painted[1] - room) / low);
    }
    const k = wide / (x1 - x0);
    const d = (wide * deep) / (y1 - land);
    const head = land * d - Math.max(over * wide, room);
    let left = 8 + area.w / 2 - ((x0 + x1) / 2) * k;
    const top = near ? 8 - head : 8 + area.h / 2 - (head + y1 * d) / 2;
    if (painted) {
      /* moved across as far as it takes to have them all in */
      const spare = (area.w * (1 - phone.painted[0])) / 2;
      const [least, high] = [8 + spare - painted[0] * k, 8 + area.w - spare - painted[2] * k];
      left = least > high ? (least + high) / 2 : Math.min(high, Math.max(least, left));
    }
    return { left, top, width: w * k, height: h * d, tone: pictureOf(slug).includes("-dark") ? night : light };
  }
  /* The town by itself, ready to come up over the forest, or null where there is no picture of it or the app is not going to begin with one */
  async function townAlone(slug, clear) {
    const src = await pictureAhead(slug, "high");
    await wanted["stills.json"];
    if (!src || !stills?.towns[slug] || setting("ff-3d-off-v1") === "1") return null;
    const { tone, ...box } = pictureBox(slug, clear);
    const image = Object.assign(new Image(), { alt: "", src });
    const frame = document.createElement("div");
    for (const [side, px] of Object.entries(box)) frame.style[side] = `${px}px`;
    frame.append(image);
    const alone = Object.assign(document.createElement("div"), { className: "town-alone" });
    alone.style.backgroundColor = tone;
    alone.append(frame);
    await image.decode();
    return alone;
  }
  function headStart() {
    if (!spares()) return;
    const next = $$('a[href^="/places/"]', beats[step].card).map((link) => townOf(link.pathname)).filter(Boolean);
    if (next.length) idle(() => next.forEach((slug) => pictureAhead(slug)));
    if (sent) return;
    sent = true;
    idle(() => get("/js/app-cache-version.js", "text")
      .then((source) => get(`/js/places-map-3d.js?v=${/v\d+/.exec(source.slice(source.indexOf("APP_CACHE_VERSION")))[0]}`, "blob"))
      .catch(() => {}));
  }

  /* ---------- the next trains and buses from Leytonstone station, on the card of that stop. The forest asks for them and puts the real buses on its streets
     (places-map/src/story/station.js). While there is nothing true to show the card has its own words and figures, in the same room ---------- */
  const STALE_MS = 120000;
  const timed = stopOf("leytonstone").firstElementChild;
  const departures = piece("ol", "departures");
  const timesBoard = piece("div", "board", piece("p", "board-head", put("strong", "Leytonstone station"), piece("span", "live-now", put("i"), "Live")), departures);
  /* the words are there from the start, so that the card has the room for them */
  const REAL = { bus: "These buses and times are real, live from TfL. All except this train, which is just for you.", tube: "These times are real, live from TfL. Only this train is made up, just for you." };
  const timedLead = piece("span", "is-real", REAL.bus);
  let times = null;
  let shownTimes = null;
  let asking = null;
  let counts = 0;
  const minutes = (seconds) => (seconds < 30 ? "Due" : `${Math.max(1, Math.round(seconds / 60))} min`);
  function departure({ kind, line, to }) {
    const said = piece("span", "visually-hidden", kind === "bus" ? "Bus " : `${line} line`);
    const sign = kind === "bus" ? piece("b", "plate-no", said, line) : piece("b", "roundel", said, Object.assign(new Image(24, 20), { src: `${BASE}roundel.svg`, alt: "" }));
    return put("li", sign, " ", put("span", to), " ", piece("span", "due", ""));
  }
  function tellTimes() {
    const gone = times ? (Date.now() - times.at) / 1000 : 0;
    /* two may leave for one place at the same moment: each is counted, so that it has a row of its own */
    const alike = {};
    const keyed = ({ line, to, seconds }) => {
      const said = `${line} ${to} ${seconds}`;
      alike[said] = (alike[said] || 0) + 1;
      return `${said} ${alike[said]}`;
    };
    const left = times && gone * 1000 < STALE_MS ? times.rows.map((row) => ({ ...row, key: keyed(row), seconds: row.seconds - gone })).filter(({ seconds }) => seconds > -5) : [];
    /* the soonest, as many as there is room for (story.css), with a train and a bus among them where there are both */
    const room = Number(getComputedStyle(departures).getPropertyValue("--rows"));
    const next = left.slice(0, room);
    for (const kind of ["tube", "bus"]) {
      const other = !next.some((row) => row.kind === kind) && left.find((row) => row.kind === kind);
      if (other) next[room - 1] = other;
    }
    timesBoard.classList.toggle("is-still", stopped);
    /* figures that the keyboard is at stay until it goes on */
    const real = next.length > 0 && !$(".facts", timed).contains(document.activeElement);
    timed.classList.toggle("is-timed", real);
    if (!real) return;
    const words = REAL[left.some(({ kind }) => kind === "bus") ? "bus" : "tube"];
    if (timedLead.textContent !== words) timedLead.textContent = words;
    const was = [...departures.children];
    const lis = next.map((row) => {
      const li = was.find(({ dataset }) => dataset.key === row.key) || departure(row);
      li.dataset.key = row.key;
      const text = minutes(row.seconds);
      if (li.lastChild.textContent !== text) li.lastChild.textContent = text;
      return li;
    });
    if (lis.length !== was.length || lis.some((li, i) => li !== was[i])) {
      departures.replaceChildren(...lis);
      /* one that has left makes way, and the next comes in at the foot. A new answer is there at once */
      if (shownTimes === times && !stopped) {
        const styles = getComputedStyle(html);
        const how = { duration: 2 * parseFloat(styles.getPropertyValue("--motion-slow")), easing: styles.getPropertyValue("--ease-in-out").trim() };
        lis.forEach((li, i) => {
          const from = was.includes(li) ? was.indexOf(li) : room;
          if (from !== i) li.animate([{ transform: `translateY(${(from - i) * 100}%)` }, { transform: "none" }], how);
        });
      }
    }
    shownTimes = times;
  }
  /* it is asked while the train is at the station, or still near it on its way */
  function calls() {
    const near = idled && inView && !calm.matches && beats[step] === journey && rode < HALTS[WOODFORD] / 2 && (!journey.on || riding());
    timesBoard.classList.toggle("is-still", stopped);
    if (near === !!counts) return;
    if (near) {
      asking ||= api.station?.({ onBoard: (board) => { times = board; tellTimes(); }, good: spares });
      counts = setInterval(tellTimes, 1000);
      asking?.start();
      return;
    }
    clearInterval(counts);
    counts = 0;
    asking?.stop();
    /* the card is on its way off with what it had */
    setTimeout(() => {
      if (counts) return;
      times = null;
      tellTimes();
    }, 600);
  }

  /* ---------- off into the map: the camera starts its move in and the cards fade, then the page changes ---------- */
  let going = 0;
  /* the town that an address is the page of, "" for the page of all of them, and null for any other */
  const townOf = (href) => {
    const to = /^\/places\/(?:([a-z-]+)\/)?(?=$|[?#])/.exec(href);
    return to && (to[1] || "");
  };
  /* The app is told that its reader comes from the forest, and to which town ("" for all of them), so that it begins with its
     own 3D and not with the flat map */
  function tellApp(href) {
    const to = townOf(href);
    try {
      if (to !== null) sessionStorage.setItem("ff-from-forest", to);
      else sessionStorage.removeItem("ff-from-forest");
    } catch { /* with nowhere to put it the app begins as it does for anyone */ }
  }
  /* What the camera ends on: the view that the app begins with, in what its panel leaves clear, so that the land is in its place as the page
     changes. Every other page begins with the flat map, and the camera only starts on its way down to that */
  function lands(href) {
    const slug = townOf(href);
    if (slug === null) return [{ towns: [/^\/places\/([a-z-]+)\//.exec(href)?.[1] || "loughton"], yaw: 0, pitch: 1.15, share: [1.5, 1.5] }, 0, insets];
    /* the app has no scroll bar beside its map */
    const panel = innerWidth >= 768 ? { right: 404 - (innerWidth - back.clientWidth) } : { bottom: slug ? back.clientHeight / 2 + 96 : 217 };
    return [{ app: slug }, 0, { left: 0, top: 0, right: 0, bottom: 0, ...panel }];
  }
  /* The camera goes gently at first, from wherever it was, and then faster and faster after its goal, so that it is there as the page changes */
  let went = 0;
  const hurry = () => 1.9 + (24 * Math.min(performance.now() - went, LEAVE_MS)) / LEAVE_MS;
  function leave(href) {
    note();
    if (live) tellApp(href);
    if (!live || calm.matches) {
      tellPicture(href);
      return location.assign(href);
    }
    story.classList.add("is-leaving");
    hush();
    let alone = null;
    try {
      const slug = townOf(href);
      const end = lands(href);
      if (slug) townAlone(slug, end[2]).then((ready) => { alone = ready; }).catch(() => {});
      insets = end[2];
      went = performance.now();
      /* a town's page has no names of towns */
      api.look({ mix: [end, end, 0], names: slug ? 0 : 1 });
    } catch (error) {
      console.error(error);
    }
    /* by the clock, so a forest that has stalled never holds the reader back. Where no page comes, as with a poor signal or a press on the
       browser's own stop, they have the cards again */
    clearTimeout(going);
    const go = () => {
      /* on a slow device it began late, and what stays on the screen until the next page is there is to be all of it */
      alone?.getAnimations().forEach((rise) => rise.finish());
      tellPicture(href);
      location.assign(href);
      going = setTimeout(stay, STAY_MS);
    };
    /* The last that is seen here is the first that is seen there: the town by itself, as the rest of the forest goes. Without its picture, or where
       that is not here in time, the page changes as the camera comes to its place */
    going = setTimeout(() => {
      if (alone) back.append(alone);
      going = setTimeout(go, alone ? RAISE.ms : LEAVE_MS - RAISE.at);
    }, RAISE.at);
  }
  function stay() {
    clearTimeout(going);
    $$(".town-alone", back).forEach((el) => el.remove());
    story.classList.remove("is-leaving");
    looked = "";
    /* the journey waits until the reader does something, as on a page that is loaded anew */
    bound = null;
    off = false;
    spent = 0;
    if (live) wake();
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
  addEventListener("pageshow", (event) => { if (event.persisted) stay(); });

  /* ---------- the keyboard: with the forest up, down, space and page down go on to the next stage, and up, shift with space and page up to the
     one before. The stages are the stops in their order, and the walks are one together ---------- */
  const many = (beat) => beat.stops.length;
  const stages = beats.flatMap((beat) => Array.from({ length: many(beat) }, (_, n) => ({ el: beat.stops[n] || beat.el, beat, n })));
  const KEYS = { ArrowDown: 1, PageDown: 1, " ": 1, ArrowUp: -1, PageUp: -1 };
  /* what keeps a key for itself: any of them, the space bar, or the arrows, of which a list that goes across has only the other two. The cue does what the space bar does */
  const KEEPS = "input, select, textarea, [contenteditable], dialog, [role='dialog'], #cookieConsentBanner";
  const PRESSED = "button, a[href]:not(.cue), summary, [role='button'], audio, video";
  const ARROWED = "[role='toolbar'], [role='listbox']:not([aria-orientation='horizontal']), [role='menu'], [role='radiogroup'], [role='slider'], [role='tablist'], audio, video";
  /* a key that is held down goes on a stage each time this many ms have gone by, and the one before has been come to */
  const HELD_PACE = 700;
  let setOut = 0;
  /* where the page is when the card of a stage waits in view. One with little room waits higher up than its beat begins, and one that is
     taller than the screen has its head in view first. Stops with a screen each (data-each) are one below the other, but a card taller than the screen has
     no second one: all of its stops begin at its head */
  function placeOf({ beat: { el, card, stops }, n }) {
    if (el === steps[0]) return 0;
    const air = stacked || beats.at(-1).el === el ? 0 : parseFloat(getComputedStyle(el).paddingTop);
    const room = back.clientHeight - card.offsetHeight - asked - 16;
    const on = "each" in el.dataset && !el.matches(".is-tall") ? (n * el.offsetHeight) / stops.length : 0;
    return Math.min(Math.ceil(el.getBoundingClientRect().top + scrollY + on + Math.max(0, air - Math.max(room, 8))), html.scrollHeight - innerHeight);
  }
  const scrollOn = (to) => scrollTo({ top: to, behavior: calm.matches ? "instant" : "smooth" });
  const shares = ({ el, stops }) => stops.length > 1 && !("each" in el.dataset);
  /* which of them the page is at */
  const stageOn = () => stages.findIndex(({ beat, n }) => beat === beats[step] && (n === beat.on || many(beat) === 1));
  /* `auto`: the journey goes on by itself, which moves no focus and is not announced. `was`: the stage that it set out from */
  function goTo(i, then, auto = false) {
    const { beat, n } = stages[i];
    off = true;
    bound = { i, then, auto, was: bound?.was ?? stageOn(), top: placeOf(stages[i]), from: bound?.from || beats[step].el, pace: bound?.pace || 0 };
    setOut = performance.now();
    if (shares(beat) && beat.on !== n) turnTo(beat, n);
    glide(bound, scrollY, setOut);
  }
  /* The page's own way there, gentle at both ends, where a browser's is over in a moment. One that sets out in the middle of another goes on at the pace
     that it had. It ends as soon as the reader does anything */
  function glide(to, from, since) {
    /* a page that has become shorter meanwhile ends as near as it can */
    const end = () => {
      come();
      if (bound === to) bound = null;
    };
    if (calm.matches || Math.abs(from - to.top) < 1) {
      scrollOn(to.top);
      return end();
    }
    const [far, pull] = [to.top - from, to.pace * GLIDE_MS];
    const go = () => {
      if (bound !== to) return;
      const u = Math.min(1, (performance.now() - since) / GLIDE_MS);
      to.pace = (6 * u * (1 - u) * far + (1 - u) * (1 - 3 * u) * pull) / GLIDE_MS;
      scrollTo({ top: from + ease(u) * far + u * (1 - u) ** 2 * pull, behavior: "instant" });
      if (u < 1) return requestAnimationFrame(go);
      end();
    };
    requestAnimationFrame(go);
  }
  /* a phone that is turned, a window or a card that changes: the page is on its way to where the stage is now */
  function reaim() {
    hold();
    const top = bound && placeOf(stages[bound.i]);
    if (!bound || Math.abs(top - bound.top) <= 1) return;
    bound = { ...bound, top };
    glide(bound, scrollY, performance.now());
  }
  /* The buttons go by stage, as the arrow keys do. One that is pressed as the page has just set out by itself means where it is going */
  function towards(by) {
    if (!bound) return stageOn() + by;
    const early = bound.auto && !bound.back && performance.now() - setOut < GLIDE_MS / 2;
    return early ? (by > 0 ? bound.i : bound.was - 1) : bound.i + by;
  }
  function byStage(by) {
    if (!bound) reach();
    /* on the way out of the opening the button back is there already */
    const to = Math.max(0, towards(by));
    if (stages[to]) goTo(to);
  }
  /* What is pressed on a card that is still coming up is for its own stop, and not for the map of the one before: the page goes there, and `then` it counts */
  const goFirst = (beat, then) => goTo(stages.findIndex((stage) => stage.beat === beat && (stage.n === beat.on || many(beat) === 1)), then);
  const titleOf = (el) => $("h1, h2", el);
  /* a heading as a screen reader has it */
  const spoken = (el) => [...el.childNodes].filter((n) => n.nodeName !== "BR" && n.getAttribute?.("aria-hidden") !== "true").map((n) => n.textContent).join(" ").replace(/\s+/g, " ").trim();
  function focusOn(el) {
    if (el.tabIndex < 0) el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }
  /* The keyboard's focus goes along with the reader where it was in what they leave (`from`), or it would be in a card that is out of sight: to the
     heading of the stage `el`. Anywhere else, as in the sign-up's field, it stays */
  function carry(el, from) {
    const at = document.activeElement;
    if (!from.contains(at) || at.closest(".stop, .stop-turns").contains(el)) return;
    focusOn(titleOf(el));
    if (bound) bound.told = el;
  }
  /* once it is there its stop is the one that is on, and a screen reader is told which that is, by the focus or by the status line */
  function come() {
    if (!bound || Math.abs(scrollY - bound.top) > 1) return;
    const { el, beat, n } = stages[bound.i];
    reach();
    if (many(beat) > 1 && beat.on !== n) turnTo(beat, n);
    if (!bound.auto) {
      carry(el, bound.from);
      if (bound.told !== el) say(spoken(titleOf(el)));
    }
    const { then } = bound;
    bound = null;
    then?.();
  }
  /* the reader takes over, but one more press on the journey's buttons is one more stage */
  for (const name of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    addEventListener(name, ({ target, key }) => {
      if (!KEYS[key] && !(pilot?.contains(target) && (!key || key === "Enter"))) bound = null;
      if (name !== "keydown" || KEYS[key]) off = true;
    }, { passive: true });
  }
  /* What a key that goes `by` does: the number of the stage to go to, how far to go down the card that is being read, or nothing where that is
     left to the browser */
  function onFrom(by, arrow) {
    const last = stages.length - 1;
    if (bound) return { to: Math.min(last, Math.max(0, towards(by))) };
    reach();
    const i = stageOn();
    const past = scrollY - placeOf(stages[i]);
    const { top, height } = stages[i].beat.card.getBoundingClientRect();
    const [foot, more] = [innerHeight - asked, by > 0 ? footOf(stages[i].beat) - innerHeight + asked : -top];
    /* the sign-up is read on, and back up to its head, as in any page */
    if (i === last && (by > 0 ? past > -2 : past > 1)) return by > 0 || (height + 16 > foot && more > 1) ? null : { to: last };
    if (!i) return by > 0 ? { to: 1 } : null;
    if (more < 2) return { to: i + by };
    /* some of its card is out of sight that way: it comes into its place, or is read on where it is taller than the screen */
    if (past * by < -1 || height + 16 < foot) return { to: i };
    return arrow ? null : { on: by * Math.min(innerHeight * 0.85, more + 16) };
  }
  addEventListener("keydown", (event) => {
    const { key, target, shiftKey: shift } = event;
    /* on a page that is pinched larger they go over what is in view, a little at a time */
    if (!KEYS[key] || !live || visualViewport?.scale > 1.01 || story.getBoundingClientRect().bottom <= 0 || story.classList.contains("is-leaving")) return;
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || (shift && key !== " ")) return;
    const arrow = key.startsWith("Arrow");
    if (target.closest?.([KEEPS, key === " " ? PRESSED : "", arrow ? ARROWED : ""].filter(Boolean).join())) return;
    /* the list of the veteran trees is read to its end first */
    const [by, list] = [shift ? -1 : KEYS[key], target.closest?.(".veterans")];
    if (list && (by > 0 ? list.scrollHeight - list.clientHeight - list.scrollTop : list.scrollTop) > 1) return;
    if (event.repeat && (bound || performance.now() - setOut < HELD_PACE)) return event.preventDefault();
    const next = onFrom(by, arrow);
    if (!next) return;
    event.preventDefault();
    if (next.on) scrollOn(scrollY + next.on);
    else goTo(next.to);
  });
  /* the heading that has the focus may be of a stop that the journey has left meanwhile: Tab goes on from the one that is on */
  addEventListener("keydown", ({ key }) => {
    const at = document.activeElement;
    if (key === "Tab" && live && at.matches("h1, h2") && stages.some(({ el }) => titleOf(el) === at)) focusOn(titleOf(stages[stageOn()].el));
  });
  /* the cue goes to the first stage too. Without the forest's room it is the plain link that it looks like */
  cue.addEventListener("click", (event) => {
    if (!html.classList.contains("story-3d") || event.button || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    goTo(1);
  });

  /* ---------- the address says where the reader is, and nothing else does: it has the name of the stop that is on (`#loughton`), none at the opening, and
     below the story that of the card there. It is written in place, once the page stands, so Back leaves the page as ever. A load, a refresh, Back and a
     changed address all put the page there at once ---------- */
  const below = $$(".rest-card[id]", document);
  /* The stops' names are kept here and not on the page: a browser that went to one itself would run after a card that is held in view */
  const places = new Map();
  const meant = () => places.get(location.hash.slice(1)) || document.getElementById(location.hash.slice(1));
  const stageOf = (el) => stages.findIndex((stage) => stage.el.contains(el));
  /* what the address has brought the page to, and where that was, for as long as the reader is still there */
  let landed = null;
  /* a browser that keeps what is in view in its place as a card above it grows has gone along with it */
  const there = () => landed && !bound && (landed.i < 0 || landed.i === stageOn()) && (Math.abs(scrollY - landed.top) <= 2 || (landed.i >= 0 && Math.abs(scrollY - placeOf(stages[landed.i])) <= 2));
  function note() {
    if (step < 0 || there()) return;
    /* the last card on a wide screen never gets to the top of it */
    const foot = scrollY + innerHeight > html.scrollHeight - 2;
    const under = below.findLast((el) => foot || el.getBoundingClientRect().top < innerHeight / 4);
    /* a question that was linked to stays so while it is to be seen, or the reader is at the questions: on a wide screen another card is beside them */
    const asked = meant()?.matches(".question") && (under?.contains(meant()) || onScreen(meant())) ? meant() : null;
    const id = under ? (asked || under).id : [...places].find(([, el]) => el === stages[stageOn()].el)?.[0];
    const name = id ? `#${id}` : "";
    if (name !== location.hash) history.replaceState(history.state, "", name || location.pathname + location.search);
  }
  function land(el) {
    const i = stageOf(el);
    if (i < 0) el.scrollIntoView({ behavior: "instant" });
    else scrollTo({ top: placeOf(stages[i]), behavior: "instant" });
    landed = { el, i, top: scrollY };
  }
  /* cards that are still finding their height do not move the page off it */
  function hold() {
    if (there()) land(landed.el);
  }
  function arrived() {
    history.scrollRestoration = "manual";
    for (const { el } of stages.slice(1)) {
      places.set(el.id || "signup", el);
      el.removeAttribute("id");
    }
    /* the other addresses of a stop: the cow search at Loughton's, and at the tagged tree's a stop that the page once had */
    for (const other of $$(".stop span[id]")) {
      places.set(other.id, other.closest(".stop"));
      other.removeAttribute("id");
    }
    /* and so are those of the walks that once had a stop of their own */
    for (const way of lists.filter(({ id }) => id)) {
      places.set(way.id, way);
      way.removeAttribute("id");
    }
    /* One who has scrolled while this script was still on its way stays there (index.html). The address goes before the browser jumps to it, as Chrome does once
       the page is whole, and has the reader's own stop once the page stands (`note`) */
    if (window.__homeScrolled) history.replaceState(history.state, "", location.pathname + location.search);
    const el = meant();
    const { beat, n } = stages[stageOf(el)] || {};
    if (n) turnTo(beat, n);
    if (lists.includes(el)) keepAt(lists.indexOf(el));
    if (el) land(el);
    addEventListener("load", hold);
    if ("ResizeObserver" in window) new ResizeObserver(hold).observe($(".home-rest", document));
  }
  addEventListener("hashchange", () => {
    if (!html.classList.contains("story-3d")) return;
    const el = location.hash ? meant() : steps[0];
    if (!el) return note();
    const i = stageOf(el);
    if (i < 0) return land(el);
    const { beat, n } = stages[i];
    /* the train is where the address says, unless the reader is with it already */
    if (beat === journey && beats[step] !== journey) {
      turnTo(journey, n, false, null);
      [rode, pace, side] = [HALTS[n], 0, n];
    }
    const from = beats[step].el;
    bound = null;
    land(el);
    bound = { i, top: scrollY, from };
    come();
    if (lists.includes(el)) keepAt(lists.indexOf(el));
  });
  /* the first Tab goes on from there, as it does from any place in a page that is linked to */
  addEventListener("keydown", ({ key }) => {
    if (key === "Tab" && document.activeElement === document.body && landed?.i > 0 && there()) focusOn(titleOf(stages[landed.i].el));
  });
  /* a link that is pressed right after the page has come to a stop */
  addEventListener("click", ({ target }) => { if (html.classList.contains("story-3d") && target.closest?.("a[href]")) note(); }, true);

  /* ---------- where the reader is, on the map. The answer is the app's own, under its key, so nobody is asked twice, and its rules are kept
     (`bootMayRequestLocation`, spec.md "Permissions and Consent"): the browser's question comes only after a press on "Show me", or for one who has said yes
     before. The place itself is kept nowhere but here, and goes nowhere ---------- */
  const WHERE_KEY = "ff-location-v1";
  /* how long it may take, each time that it is asked for, how long the line for one who is far off stays, and how rough a place is too rough to be shown, in metres */
  const [SLOW_MS, FAR_MS, ROUGH] = [[10000, 20000, 30000], 6000, 5000];
  /* it is asked for again so long after it did not come, and one that the browser has known for no longer than this will do */
  const [AGAIN_MS, KNOWN_MS] = [1500, 600000];
  let you = null;
  /* the question is still to be asked, in this opening */
  let asks = false;
  /* what stands at the opening's foot, in the place of the cookie banner: the question, or the line for one who is far off */
  let strip = null;
  const answered = (is) => { try { localStorage.setItem(WHERE_KEY, is); } catch { /* it is asked again next time */ } };
  const opening = () => live && grown && !step && !bound && !document.getElementById("cookieConsentBanner");
  /* the size of the screen that had no room for it: it is not put up there again, but on another it may be, as once a phone has been turned */
  let cramped = "";
  let questioned = false;
  const screenIs = () => `${back.clientWidth}x${back.clientHeight}`;
  /* It has its room as the banner has. `spare` is what is free under the cue as it is. Where that would leave no room for the cue and Play it goes */
  function makeRoom() {
    if (!strip) return;
    const { el, spare } = strip;
    const px = Math.max(0, Math.ceil(el.offsetHeight + parseFloat(getComputedStyle(el).bottom)) + 1 - spare);
    if (px !== strip.px) {
      strip.px = px;
      if (px) html.style.setProperty("--consent-space", `${px}px`);
      else html.style.removeProperty("--consent-space");
      settle();
    }
    if (!story.classList.contains("no-cue")) return;
    cramped = screenIs();
    clearAway();
  }
  function putUp(el, spare = 0) {
    clearAway();
    foot.after(el);
    strip = { el, spare, px: 0, sizes: "ResizeObserver" in window ? new ResizeObserver(makeRoom) : null };
    strip.sizes?.observe(el);
    makeRoom();
  }
  function clearAway() {
    if (!strip) return;
    const { el, px, sizes } = strip;
    strip = null;
    sizes?.disconnect();
    const had = el.contains(document.activeElement);
    el.remove();
    if (px && !document.getElementById("cookieConsentBanner")) html.style.removeProperty("--consent-space");
    if (had) focusOn(story.classList.contains("no-cue") ? titleOf(steps[0]) : cue);
  }
  /* a reader who goes on without an answer is asked no more, until they come another time */
  function setsOff() {
    asks = false;
    clearAway();
  }
  function ask() {
    if (!asks || strip || cramped === screenIs() || !opening()) return;
    const el = document.createElement("div");
    el.className = "where";
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", "Your location");
    el.innerHTML = '<p><strong>Show where you are on the map?</strong> Your position stays on this device.</p><button type="button" class="no">Not now</button><button type="button">Show me</button>';
    const [no, yes] = $$("button", el);
    const answer = (is) => {
      answered(is);
      setsOff();
      say("");
    };
    no.addEventListener("click", () => answer("declined"));
    yes.addEventListener("click", () => {
      answer("granted");
      locate();
    });
    putUp(el);
    /* where it has its room it is said, once */
    if (strip && !questioned) say($("p", el).textContent);
    questioned ||= !!strip;
  }

  function tellFar(metres) {
    if (!opening()) return;
    const el = document.createElement("p");
    el.className = "where far";
    el.setAttribute("aria-hidden", "true");
    el.textContent = `You’re ${milesOff(metres)} from the forest`;
    say(el.textContent);
    /* on a wide screen it has room enough under the cue as that is */
    putUp(el, steps[0].offsetHeight - foot.offsetTop - foot.offsetHeight - 6);
    setTimeout(() => { if (strip?.el === el) clearAway(); }, FAR_MS);
  }
  /* The place, as soon as it is known, and it has been asked for: with leave given already that is while the forest is still on its way */
  let found = null;
  let sought = false;
  /* it has been asked for and may still come: neither refused nor failed so far */
  let maybe = false;
  /* The reader is at the opening and is not on the way on. Only then does "You" have the forest shake as it lands, and only then does the forest wait for that before it wakes up */
  const atStart = () => !step && !bound && performance.now() - scrolled > 300;
  const mayLand = () => maybe && atStart() && !(found && api.far(found));
  const failed = () => story.matches(".is-plain");
  /* once the forest stands */
  function showPlace() {
    if (!found || !grown) return;
    const metres = api.far(found);
    if (metres) return tellFar(metres);
    you = found;
    api.resize();
    wake();
    say("You are on the map.");
  }
  /* One place is enough. A slow or a failed answer, and one that is too rough, is asked for again, and of none of them is anything said. A refusal is the end of it */
  function locate(nth = 0, rough = false) {
    if (failed()) return;
    sought = maybe = true;
    navigator.geolocation.getCurrentPosition(({ coords: { longitude: lon, latitude: lat, accuracy } }) => {
      if (failed()) return;
      if (accuracy > ROUGH) return void (rough || locate(nth, true));
      found = { lon, lat };
      showPlace();
    }, ({ code }) => {
      maybe = false;
      if (code === 1) answered("declined");
      else if (nth + 1 < SLOW_MS.length) setTimeout(() => locate(nth + 1, rough), AGAIN_MS);
    }, { timeout: SLOW_MS[nth], maximumAge: rough ? 0 : KNOWN_MS });
  }
  /* `early`: the forest is not there yet. Only a browser that will not ask the reader is asked then */
  async function whereabouts(early = false) {
    if (!navigator.geolocation || sought) return;
    let allowed = null;
    try { allowed = (await navigator.permissions.query({ name: "geolocation" })).state; } catch { /* as if it would ask */ }
    /* the app's older answer is one too */
    const said = setting(WHERE_KEY) || (setting("ff-track-v1") === "1" ? "granted" : null);
    if (sought || failed() || allowed === "denied" || said === "declined") return;
    if (allowed === "granted" || (said === "granted" && !early)) return locate();
    if (early) return;
    asks = !step && !bound;
    ask();
  }
  /* once the cookie banner has been answered it is this one's turn, in the same moment */
  new MutationObserver(ask).observe(html, { attributes: true, attributeFilter: ["style"] });
  addEventListener("scroll", () => { if (bound?.i > 0) setsOff(); }, { passive: true });

  /* ---------- the forest itself ---------- */
  let stage = null;
  const picture = $(".story-still img");
  function fail(error) {
    /* what was still on its way then fails too */
    if (failed()) return;
    console.error(error);
    const at = document.activeElement;
    const link = tiles.get(at);
    const its = beats.find(({ el }) => el.contains(at));
    live = grown = made = idled = false;
    you = null;
    setsOff();
    calls();
    times = null;
    tellTimes();
    timedLead.remove();
    timesBoard.remove();
    flown = 1;
    clearTimeout(soon);
    press(false);
    /* and no coin or leaf goes on over the plain page */
    hush();
    win(false);
    for (const beat of beats) for (const tab of beat.tabs) tab.style.removeProperty("--done");
    const piloting = pilot.contains(at);
    pilot.remove();
    leaves.remove();
    rows.forEach((row) => row.isConnected && row.replaceWith(Object.assign(document.createElement("span"), { className: "walk-to", textContent: row.textContent })));
    $(".play")?.remove();
    try { api?.destroy(); } catch (e) { console.error(e); }
    api = null;
    stage?.remove();
    story.classList.remove("is-live", "is-covered", "is-showing");
    story.classList.add("is-plain");
    tagCard.classList.remove("is-driven", "known", "reigned", "checked");
    treeCard.classList.remove("is-met");
    treeWalk.classList.remove("is-whole");
    marks(treeCheck, 0);
    $(".said", treeCheck).textContent = eachTree;
    cowCard.classList.remove("is-driven", "asked", "known", "picked", "found", "nears");
    herdSaid.textContent = "";
    $(".typed", tagCard).textContent = TAG;
    $(".ask", tagCard).classList.add("some");
    over = lit = sub = null;
    whose.remove();
    words();
    /* the keyboard's focus is not lost with what goes: the link that takes a button's place has it then, or else the heading of its stop */
    if (piloting) focusOn(titleOf(beats[step].stops[beats[step].on] || beats[step].el));
    else if (its && !at.getClientRects().length) focusOn(link?.matches("a") ? link : titleOf(its.stops[its.on] || its.el));
  }
  /* ---------- a slow line: the 3D is waited for only so long, and then this is the homepage without it ---------- */
  /* Only the time counts in which something that the forest needs is on its way. It is told in beats, of which a busy page has none: a slow device that has it all
     and is still drawing is not on a slow line */
  const [SLOW_LINE_MS, BEAT_MS] = [8000, 250];
  const noLonger = new AbortController();
  const coming = new Set();
  function onItsWay(what) {
    const came = () => coming.delete(what);
    coming.add(what);
    what.then(came, came);
    return what;
  }
  let beating = 0;
  function keepTime() {
    let waited = 0;
    beating = setInterval(() => {
      if (made || failed()) return clearInterval(beating);
      if (coming.size && (waited += BEAT_MS) >= SLOW_LINE_MS) doWithout();
    }, BEAT_MS);
  }
  /* What each part of the story has in it, and its attributes, from before room was made for the 3D. The sign-up is not the 3D's, and may have been filled in meanwhile */
  let asItWas = [];
  const record = () => [story, ...$$(":not(.join-stop *)")].map((el) => [el, [...el.childNodes], new Map([...el.attributes].map(({ name, value }) => [name, value]))]);
  function putBack() {
    for (const [el, parts, attributes] of asItWas) {
      if (parts.length !== el.childNodes.length || parts.some((part, i) => part !== el.childNodes[i])) el.replaceChildren(...parts);
      /* a stop whose pictures have been let come keeps them */
      const seen = el.classList.contains("seen");
      for (const { name } of [...el.attributes]) if (!attributes.has(name)) el.removeAttribute(name);
      for (const [name, value] of attributes) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
      if (seen) el.classList.add("seen");
    }
    asItWas = [];
  }
  /* What the reader has before them stays where it is, and the 3D does not come any more on this visit. Who is on the way to a stop is at its heading, as with any link:
     the page's own way there ends here, with all that was to come after it, or it would go on over the plain page and make it the story's again */
  function doWithout() {
    const going = bound;
    bound = null;
    clearInterval(beating);
    noLonger.abort();
    $('link[href$="forest-3d.js"]', document)?.remove();
    const stop = going ? stages[going.i].el : beats[step].stops[beats[step].on] || beats[step].el;
    const had = document.activeElement;
    const along = !!going && going.from.contains(had);
    const texts = scrollY > 0 && !going ? [...$$("h1, h2, h3, p, li, a", stop), ...$$(".home-rest :is(h2, h3, p, summary, a)", document)] : [];
    const inSight = texts.map((el) => [el, el.getBoundingClientRect()])
      .filter(([el, { top, bottom, height }]) => height > 2 && top >= 0 && bottom <= innerHeight && getComputedStyle(el).visibility === "visible");
    fail(new Error("The 3D forest is too slow to come"));
    for (const beat of beats) beat.tabs = [];
    landed = null;
    step = -1;
    foot = cue;
    putBack();
    story.classList.add("is-plain");
    html.classList.remove("story-3d");
    history.scrollRestoration = "auto";
    settle();
    const [el, was] = inSight.find(([one]) => one.getBoundingClientRect().height > 2) || [];
    if (going) stop.scrollIntoView({ behavior: "instant" });
    else if (el) scrollBy({ top: el.getBoundingClientRect().top - was.top, behavior: "instant" });
    if (along) focusOn(titleOf(stop));
    else if (going) say(spoken(titleOf(stop)));
    else if (had !== document.body && document.activeElement !== had) focusOn(had.getClientRects().length ? had : titleOf(stop));
  }
  const script = (src) => new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error(`${src} did not load`));
    /* a script cannot be called back, but one that belongs to another document by the time it comes is not run */
    noLonger.signal.addEventListener("abort", () => document.implementation.createHTMLDocument("").adoptNode(el));
    document.head.append(el);
  });
  const json = async (name) => {
    const response = await fetch(BASE + name);
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    return response.json();
  };
  /* The lists of the later stops come once all of the opening is there, or as soon as one is wanted. One that does not come is asked for
     again at the next stop that wants it (`visits`), and until then its stop has no signs or figures of its own. A stop wants its list in every frame, so with no
     signal it would be asked for without end. What the reader does (`deed`) asks each time */
  const wanted = {};
  const missed = {};
  function want(name, use, deed = false) {
    const at = visits;
    if (missed[name] === at && !deed) return;
    wanted[name] ||= json(name).then(use).catch(() => {
      wanted[name] = null;
      missed[name] = at;
    });
  }
  const wantGrid = () => want("grid.json", (list) => { grid = list; signs(); });
  const wantTowns = () => want("towns.json", (list) => { towns = list.towns; words(); });
  /* What the forest begins on is asked for while its script is still on its way, and the engine takes it from here: the painted ground, the
     trees and the cows */
  const PAINTINGS = "/data/places-map/";
  const early = new Map();
  const painting = async (url, how = {}) => {
    const answer = await fetch(url, { ...how, signal: noLonger.signal });
    if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
    return answer.blob();
  };
  function askEarly() {
    for (const name of [`ground/${back.clientWidth < 800 ? "phone" : "wide"}`, "trees", "cows"]) {
      const url = `${PAINTINGS}${name}.webp`;
      early.set(url, onItsWay(painting(url, { priority: "low" })).catch(() => null));
    }
  }
  /* The engine asks here for each of its pictures. Until the forest is made they are all fetched here, so that it is known whether any is still to come (`coming`) */
  async function takeEarly(url) {
    const file = early.get(url);
    early.delete(url);
    return await file || (made ? null : onItsWay(painting(url)));
  }
  /* where the longhorns were last reported; with no answer the forest keeps its own pastures */
  async function herd() {
    const response = await fetch(COWS_URL, { signal: noLonger.signal });
    if (!response.ok) return;
    const { collars = [] } = await response.json();
    cows = collars.flatMap((c, i) => {
      const [lon, lat] = (c?.position?.coordinates || []).map(Number);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) return [];
      const serial = c.serialNo || i + 1;
      called.set(serial, herdName(c.serialNo, lat, lon));
      return [{ lon, lat, serial }];
    });
    api?.resize();
  }

  const idle = (f) => (window.requestIdleCallback || setTimeout)(f, { timeout: 3000 });
  let scrolled = -1e9;
  async function start() {
    keepTime();
    herd().catch(() => {});
    askEarly();
    whereabouts(true);
    await onItsWay(script("/assets/home/forest-3d.js"));
    stage = document.createElement("div");
    stage.className = "story-forest";
    back.append(stage);
    const forest = await window.HomeForest3d.create({
      stage,
      /* the app's own 2D map, which this page has none of */
      mapCanvas: Object.assign(document.createElement("canvas"), { width: 1, height: 1 }),
      assetBase: PAINTINGS,
      storyBase: BASE,
      ahead: takeEarly,
      /* there is only a still picture to see yet, so it is made in longer pieces, but not under a finger that scrolls the page */
      waiting: () => performance.now() - scrolled > 300,
      /* asked as the towns' names are given their places: the words and the still picture have moved since the forest was first told of its view, and a
         view that differs at all by the time that it opens gives the names new places, which they would go from and come back to */
      settled: steer,
      insets: () => insets,
      room: () => (stacked && !step && !mouse.matches ? (roomy ||= roomForNames()) : null),
      viewport: () => ({ scale: 1000, tx: 0, ty: 0 }),
      pins: () => [],
      /* the painted London is only there with the train from it (places-map/src/story/) */
      london: false,
      dark: () => dark.matches,
      still: () => zoomed,
      calm: () => calm.matches,
      you: () => you,
      busy: () => false,
      cows: () => cows,
      /* what the sign over a herd says, which is what its row says */
      herdSign: (metres) => ({ icon: "/assets/home/cow.png", text: metres === null ? "" : onFoot(metres) }),
      veterans: VETERANS,
      /* those that Woodford's card tells of are there in 3D as soon as the stop is, as its pictures have them */
      told: SEEN_THERE,
      onTown: (slug) => leave(`/places/${slug}/`),
      onOpen: () => {},
      onError: fail,
      free: () => false,
      rest: () => clear(0),
      /* no part of the story is on the screen, so nothing need be drawn */
      unseen: () => !inView,
      stirs: atStart,
      stopped: () => stopped,
      /* closely while it turns from the still picture's view, so that it is at rest as soon as the forest is awake. On the journey it keeps
         close to the train, and has come to rest by the time there is something to read. It is closer still on the walk to the herd, and at the walks */
      follow: () => (story.classList.contains("is-leaving") ? hurry() : performance.now() - rose < 300 ? closely() : flown < 1 && left?.still ? 14 : (beats[step] === journey && now() === STOPS.cows && trod() > 0) || railed() ? 5 : beats[step] === journey ? 3.4 : 1.9),
      onPoint: (slug) => {
        if (slug) pictureAhead(slug);
        if (slug === over || !now().free) return;
        over = slug;
        zoom = null;
        handle(beats[step]);
        words();
      },
    });
    if (failed()) return void forest.destroy();
    insets = clear(0);
    api = forest;
    steer();
    /* all of it, with every building: nothing that stands in the still picture may be missing */
    await forest.prepare("forest");
    if (api !== forest) return;
    wantGrid();
    wantTowns();
    wantWalks();
    /* and that has come to rest by now */
    if (picture.naturalWidth) await Promise.all(picture.getAnimations().map((a) => a.finished)).catch(() => {});
    if (api !== forest) return;
    made = true;
    asItWas = [];
    steer();
    /* a reader who has scrolled on already is taken to where they are, with no wave going over the forest first. Where "You" may still come that sets the wave off as it lands */
    const opened = forest.open({ wakes: !step && !calm.matches, until: mayLand });
    live = true;
    treeCard.classList.add("is-met");
    kept = story.matches(".is-told") && onScreen($(".sights"));
    story.classList.add("is-live");
    clean();
    /* the line of a card that is still coming up stays whole too, until its own time begins */
    for (const beat of beats) if (beat === beats[step] || !onScreen(beat.card)) fill(beat, calm.matches || beat.picked ? 1 : 0);
    press(true);
    await opened;
    if (api !== forest) return;
    story.classList.add("is-covered");
    const from = stacked && step > 0 && risen(0) === 1 ? view(1, 0) : asStill();
    grown = true;
    raiseStill();
    arrive(from);
    stand();
    showPlace();
    whereabouts();
    await new Promise((resolve) => idle(resolve));
    if (api !== forest) return;
    idled = true;
    hand();
    calls();
    wantWays();
    wantSights();
    wantRound();
  }

  /* whether this device draws the forest is asked in the page's head, which has made room for it and asked for its script */
  if (html.classList.contains("story-3d")) {
    asItWas = record();
    deal();
    settle();
    arrived();
    reach();
    await3d();
    addEventListener("scroll", () => {
      scrolled = performance.now();
      /* after a scroll by hand the stop has all of its time again */
      if (!bound) spent = 0;
      /* and moving a page that stood is something done with the card */
      if (!bound && placed) handle(beats[step]);
      stand();
      wake();
    }, { passive: true, signal: noLonger.signal });
    new IntersectionObserver(([entry]) => {
      const was = inView;
      inView = entry.isIntersecting;
      if (inView && !was && live) api.resize();
      calls();
      if (inView) wake();
      else hush();
      /* a little before it is seen, so that it is there by then */
    }, { rootMargin: "25% 0px" }).observe(story);
    const refit = () => {
      if (!live) return;
      looked = "";
      api.resize();
      wake();
    };
    if ("ResizeObserver" in window) {
      const cards = new ResizeObserver(resettle);
      beats.forEach(({ card }) => cards.observe(card));
      cards.observe(foot);
      new ResizeObserver(() => {
        settle();
        reaim();
        refit();
        makeRoom();
        ask();
      }).observe(back);
    }
    dark.addEventListener?.("change", refit);
    /* with an own list: Chrome does not tell one that has been read since of the change */
    matchMedia(calm.media).addEventListener?.("change", () => {
      calls();
      signal();
      settle();
      wake();
    });
    /* as soon as the page is there to be seen */
    requestAnimationFrame(() => setTimeout(() => start().catch(fail)));
  }
  removeEventListener("error", plain);
})();
