// The sandboxed half of the design-system guide (design-system/stage.html, after design-system/stage-sandbox.js). It runs
// the app's real render functions and celebrations with sample data:
//   ?demo=<name>[&id=…&index=…]  plays one celebration in this window (shown in a frame by design-system/gamification.js)
//   no demo                      offers window.DsStage.render(name) and .data() to the guide
(function () {
  "use strict";
  const params = new URLSearchParams(location.search);
  const root = document.getElementById("dsStageRoot");
  const SAMPLE_TREE = { id: "1", recordNumber: "1", tagNumber: "4215", latitude: 51.66, longitude: 0.05, species: "English Oak", name: "English Oak" };
  const TARGET = "tree:1";
  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // A function that only exists inside a script that boots the whole app (js/app.js, js/nav.js) is read from that file's
  // own source and run here, so the demo is the shipped code, never a copy.
  const sources = {};
  async function appFunction(file, name) {
    sources[file] = sources[file] || (await (await fetch(file)).text());
    const source = sources[file];
    const start = source.indexOf(`\nfunction ${name}(`);
    const end = start < 0 ? -1 : source.indexOf("\n}\n", start);
    if (end < 0) throw new Error(`${name} was not found in ${file}`);
    const script = document.createElement("script");
    script.textContent = source.slice(start, end + 3);
    document.head.appendChild(script);
    return window[name];
  }

  // The app's own main navigation (app.html), needed by the points pill and as the backdrop of a celebration.
  async function appMarkup(selector) {
    sources["app.html"] = sources["app.html"] || (await (await fetch("app.html")).text());
    const node = new DOMParser().parseFromString(sources["app.html"], "text/html").querySelector(selector);
    return node ? document.importNode(node, true) : null;
  }

  // Globals the render functions read from scripts that are not loaded here; sample values only.
  function sampleApp() {
    window.state = {
      selected: null, landmarks: [], trees: [SAMPLE_TREE, { ...SAMPLE_TREE, id: "2", recordNumber: "2", tagNumber: "88", species: "Beech", name: "Beech" }, { ...SAMPLE_TREE, id: "3", recordNumber: "3", tagNumber: "910", species: "Hornbeam", name: "Hornbeam" }], cows: [], paths: [], waterFeatures: [], userLocation: null,
      walkingDistanceMinutes: 10, searchQuery: "", swVersion: "sample", compassPermission: "unknown", dataUpdateAvailable: false,
    };
    const stubs = {
      WALKING_RADIUS_MAX_MINUTES: 60, WALKING_RADIUS_STEP_MINUTES: 1, WALKING_RADIUS_FINE_STEP_MINUTES: 0.25,
      APP_VERSION: "sample", OFFLINE_SAVED_TOAST_KEY: "ff-offline-saved-toast-v1", REPORT_DRAFT_KEY: "ff-report-draft-v1", MOTION_CHOICE_KEY: "ff-motion-choice-v1",
      formatWalkingRadius: (m) => `${m} min`, hasRealLocation: () => false, compassPermissionCanBeRequested: () => false,
      map3dPreferenceOn: () => true, offlineSaveStatusHtml: () => "", appUpdateStatusHtml: () => "",
      analyticsChoice: () => "", trackerExistingUserId: () => "",
      prefersReducedMotion: reducedMotion,
      findTreeByHashKey: (key) => window.state.trees.find((tree) => `r${tree.recordNumber}` === key), treeDisplayName: (tree) => tree.species, requestDraw: () => {}, treesOrPlacesLoading: () => false, pathsOrRoadsLoading: () => false,
    };
    for (const [name, value] of Object.entries(stubs)) if (typeof window[name] === "undefined") window[name] = value;
    window.settingsFloorMinutes = () => 1;
  }

  function seed({ points = 0, verified = points, confirmed = 0 } = {}) {
    localStorage.setItem("ff-features-v1", JSON.stringify({ community: true, at: Date.now(), v: 2 }));
    localStorage.setItem(communityScoped("ff-community-score-v1"), JSON.stringify({ points, verified, confirmed, generatedAt: Date.now() }));
  }

  /** A real panel (the sheet) holding `html`, as the app's screens are built. */
  function panel(html) {
    root.innerHTML = `<aside class="inspector ds-inspector nearby-overview"><div class="inspector-scroll"><div class="inspector-screen"><div id="inspectorBody" class="inspector-body">${html}</div></div></div></aside>`;
    return document.getElementById("inspectorBody");
  }

  async function navBar() {
    const nav = await appMarkup(".inspector-actions");
    // Inert: the tabs keep their look but lead nowhere (stage-sandbox.js also cancels navigation).
    nav.querySelectorAll("a[href]").forEach((link) => link.removeAttribute("href"));
    const holder = document.createElement("div");
    holder.className = "ds-stage-nav";
    holder.appendChild(nav);
    document.body.appendChild(holder);
    return nav;
  }

  const rows = (tiles) => `<ul class="nearest-list">${tiles.map((tile) => `<li>${nearestTileHtml(tile)}</li>`).join("")}</ul>`;
  function sampleList() {
    panel(rows([
      { iconHtml: treeSpeciesIconHtml("English Oak", "Quercus robur"), name: "English Oak", metaParts: ["Tree · #4215"], nameExtraHtml: communityNearestClueSlotHtml("tree", SAMPLE_TREE) },
      { iconHtml: appIconHtml("beer"), name: "The Crown", metaParts: ["Pub"] },
    ]));
  }

  // ---- Celebrations ------------------------------------------------------------------------------------------------

  async function card(moment) {
    await navBar();
    sampleList();
    badgeMomentState.queue = [moment];
    badgeMomentOpenNext(null);
  }

  // The points celebration: paint the old total, raise the stored score, then celebrate exactly as a report does.
  async function coins(n, before, sourceEl) {
    seed({ points: before });
    // pointsHudInit() (not run here: it also asks the server who is signed in) puts the coin in the pill.
    document.querySelector("#navPoints .nav-points-coin-slot").innerHTML = pointsCurrencyIconHtml("nav-points-coin", 14);
    pointsHudSync();
    seed({ points: before + n });
    pointsHudCelebrate({ points: n, sourceEl });
  }

  function sourceButton(label) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button ds-stage-source";
    button.textContent = label;
    document.getElementById("inspectorBody").appendChild(button);
    return button;
  }

  async function sampleWalk() {
    const doc = await (await fetch("data/walks.json")).json();
    return doc.walks.filter(isUsableWalk)[0];
  }

  const demos = {
    badge: () => card({ kind: "badge", id: params.get("id") || COMMUNITY_BADGES[0].id }),
    rank: () => {
      const index = Math.min(COMMUNITY_RANKS.length - 1, Math.max(1, Number(params.get("index")) || 1));
      return card({ kind: "rank", index, points: COMMUNITY_RANKS[index].min });
    },
    patch: () => card({ kind: "patch", tree: "1", records: ["1"] }),
    async coins() {
      await navBar();
      sampleList();
      await coins(COMMUNITY_POINTS.verify, 12, sourceButton("Verify (sample)"));
    },
    async adventure() {
      await navBar();
      sampleList();
      await coins(COMMUNITY_POINTS.adventure, 3, sourceButton("Verify (sample)"));
    },
    async "row-reward"() {
      await navBar();
      sampleList();
      communityWriteLocal({ [TARGET]: { id: "sample", status: "VERIFIED", ts: Date.now() } });
      document.querySelector(".nearest-community-slot").innerHTML = communityNearestClueInnerHtml(TARGET);
      communityPlayRowReward(TARGET, true, communityThanksText(TARGET, true));
    },
    async "walk-stop"() {
      const burst = await appFunction("js/app.js", "walkConfettiBurst");
      await navBar();
      const walk = await sampleWalk();
      panel(`<div class="ds-row">${walk.stops.slice(0, 3).map((stop, i) => walkStopBadgeMarkup(i + 1, i < 2, escapeHtml, "walk-stop-num", "eager", i === 1)).join("")}</div>`);
      appHaptic("reward");
      burst(null);
    },
    async "walk-complete"() {
      const burst = await appFunction("js/app.js", "walkConfettiBurst");
      await navBar();
      const walk = await sampleWalk();
      const done = { status: "complete", count: walk.stops.length, total: walk.stops.length, reached: walk.stops.map((s, i) => i) };
      panel(walkCompleteMarkup({ walk, progress: done, summary: walkSummaryText(walk, undefined, 80), next: null, iconHtml: appIconHtml(walk.icon, "app-icon"), checkpointCoins: 2 }, escapeHtml));
      appHaptic("reward");
      burst(null);
    },
    async arrival() {
      await navBar();
      panel(`${rows([{ iconHtml: treeSpeciesIconHtml("English Oak", "Quercus robur"), name: "English Oak", metaParts: ["Tree · #4215"] }])}<div class="ds-stage-map"><canvas width="240" height="160" aria-hidden="true"></canvas></div><div id="dsArrival"></div>`);
      state.selected = { type: "tree", item: SAMPLE_TREE };
      state.arrival = { item: SAMPLE_TREE, step: { here: true, how: "crossed" } };
      document.getElementById("dsArrival").innerHTML = arrivalSlotHtml();
      const canvas = root.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      window.drawOverlay = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); drawArrivalPulse(ctx, { x: canvas.width / 2, y: canvas.height / 2 }, SAMPLE_TREE); };
      window.requestDraw = () => window.drawOverlay();
      appHaptic("arrive");
      arrivalPulseStart(SAMPLE_TREE);
    },
    async "badge-look"() {
      await navBar();
      const id = params.get("id") || COMMUNITY_BADGES[0].id;
      seed({ points: 60, verified: 60, confirmed: 1 });
      panel(communityBadgeChipsHtml(communityReadScore(), {}));
      const chip = root.querySelector(`[data-badge="${CSS.escape(id)}"]`) || root.querySelector("[data-badge]");
      communityOpenBadgeLook(chip);
    },
  };

  // ---- Renders for the guide ---------------------------------------------------------------------------------------

  const SAMPLE_REPORTS = () => ({
    [TARGET]: { id: "r1", status: "VERIFIED", ts: Date.now() - 1000 },
    "tree:2": { id: "r2", status: "NOT_HERE", ts: Date.now() - 2000 },
    "tree:3": { id: "r3", status: "VERIFIED", ts: Date.now() - 3000, far: true },
  });

  const renders = {
    "community-screen"() {
      seed({ points: 27, verified: 21, confirmed: 4 });
      communityWriteLocal(SAMPLE_REPORTS());
      panel(`${communityContributionsHtml()}${communityActionsHtml()}${communityLogSectionHtml()}`);
      communityPaintContributions(new Set());
      return document.getElementById("inspectorBody").innerHTML;
    },
    "community-account"() {
      seed();
      panel(communityAccountHtml());
      communityRenderAccount(null);
      return document.getElementById("inspectorBody").innerHTML;
    },
    "check-card"() { seed(); communityWriteLocal({}); return communitySectionHtml(SAMPLE_TREE); },
    settings() { seed(); return settingsFormHtml(); },
    report() { seed(); return reportFormHtml(); },
    "location-issue": () => locationIssueFormHtml(),
    "location-issue-toggle": () => `<div class="report-issue"><button class="report-issue-toggle" type="button">Noticed a problem with this location?</button></div>`,
    "search-empty": () => searchScreenHtml(),
    async "walks-loading"() { return (await appFunction("js/app.js", "walksSkeletonHtml"))(); },
    async "walks-failed"() { return (await appFunction("js/app.js", "walksUnavailableHtml"))(); },
    async "walk-share"() {
      const walk = await sampleWalk();
      return walkShareCardMarkup({ walk, summary: walkSummaryText(walk, undefined, 80) }, escapeHtml);
    },
    "signin-failed"() { showSigninFailedNotice(); return document.getElementById("signinFailedNotice").outerHTML; },
    async "offline-saved"() {
      (await appFunction("js/nav.js", "showOfflineSavedToastOnce"))();
      return document.querySelector(".update-banner").outerHTML;
    },
  };

  window.DsStage = {
    async render(name) { seed(); return renders[name](); },
    data: () => ({
      ranks: COMMUNITY_RANKS, badges: COMMUNITY_BADGES, points: COMMUNITY_POINTS,
      collections: COLLECTIONS, patch: { radius: PATCH_RADIUS_METRES, min: PATCH_MIN_TREES },
      walkRange: WALK_STOP_RANGE_METRES, verifyRange: COMMUNITY_NEAR_METRES,
    }),
  };

  async function boot() {
    const root_ = document.documentElement;
    try {
      if (!window.DsSandboxOk) throw new Error("This browser would not isolate storage, so no demo is run.");
      sampleApp();
      seed();
      const demo = params.get("demo");
      if (demo) await demos[demo]();
      root_.dataset.stage = "ready";
    } catch (error) {
      console.error(error);
      root.innerHTML = `<p class="ds-placeholder" role="alert">This demo could not run here: ${escapeHtml(String(error.message || error))}</p>`;
      root_.dataset.stage = "error";
    }
  }
  boot();
})();
