// The Gamification sections of the design-system guide: the journey a walker goes through and every celebration. The
// ranks, badges, coin values and collections are read from the app's own constants inside the sandboxed stage
// (design-system/stage.js), so they cannot drift; each Play button runs the app's real celebration code in that sandbox,
// shown in a dialog. Loaded after design-system.js, which calls window.DsGamification.
(function () {
  "use strict";
  const esc = escapeHtml;
  const themeChoice = () => (window.ForestFindsTheme ? window.ForestFindsTheme.choice() : "auto");
  const stageUrl = (query = {}) => `/design-system/stage.html?${new URLSearchParams({ ...query, theme: themeChoice() })}`;

  // ---- The sandbox the guide asks for real markup and constants ----------------------------------------------------

  /** A stage frame: no popups, form posts or navigation of the guide (stage-sandbox.js keeps the frame itself put). */
  function stageFrame() {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    return frame;
  }

  let harvest = null;
  function stage() {
    if (harvest) return harvest;
    harvest = new Promise((resolve) => {
      const frame = stageFrame();
      frame.className = "ds-harvest";
      frame.title = "Sandbox the guide draws app screens in";
      frame.tabIndex = -1;
      frame.setAttribute("aria-hidden", "true");
      const started = Date.now();
      const wait = () => {
        const doc = frame.contentDocument;
        const state = doc && doc.documentElement.dataset.stage;
        if (state === "ready") resolve(frame.contentWindow.DsStage);
        else if (state === "error" || Date.now() - started > 15000) resolve(null);
        else setTimeout(wait, 50);
      };
      frame.addEventListener("load", wait, { once: true });
      frame.src = stageUrl();
      document.body.appendChild(frame);
    });
    return harvest;
  }

  /** The real markup a named app screen renders (see `renders` in design-system/stage.js), or a note saying why not. */
  async function render(name) {
    const api = await stage();
    try {
      if (!api) throw new Error("the sandbox did not start");
      return await api.render(name);
    } catch (error) {
      console.error(error);
      return `<p class="ds-placeholder" data-ds-failed="${esc(name)}">${esc(name)} could not be drawn here: ${esc(String(error.message || error))}</p>`;
    }
  }

  // ---- The dialog a celebration plays in ----------------------------------------------------------------------------

  let dialog = null;
  let current = null;
  function buildDialog() {
    if (dialog) return dialog;
    dialog = document.createElement("dialog");
    dialog.className = "ds-player";
    dialog.setAttribute("aria-labelledby", "dsPlayerTitle");
    dialog.innerHTML = `<div class="ds-player-head"><h2 id="dsPlayerTitle"></h2><button type="button" class="ds-play" data-player="replay">Replay</button><button type="button" class="ds-play" data-player="close">Close</button></div><div class="ds-player-body"></div>`;
    dialog.addEventListener("click", (event) => {
      const action = event.target.closest("[data-player]");
      if (event.target === dialog || (action && action.dataset.player === "close")) dialog.close();
      else if (action && action.dataset.player === "replay") load();
    });
    dialog.addEventListener("close", () => { dialog.querySelector(".ds-player-body").replaceChildren(); });
    document.body.appendChild(dialog);
    return dialog;
  }
  // A fresh frame every time: each play starts from empty storage, and replaying never stacks.
  function load() {
    const frame = stageFrame();
    frame.title = `Demo: ${current.title}`;
    frame.src = stageUrl(current.query);
    dialog.querySelector(".ds-player-body").replaceChildren(frame);
  }
  function play(title, query) {
    buildDialog();
    current = { title, query };
    dialog.querySelector("#dsPlayerTitle").textContent = title;
    if (!dialog.open) dialog.showModal();
    load();
  }

  const playButton = (title, query, label = "Play") =>
    `<button type="button" class="ds-play" data-celebrate="${esc(JSON.stringify(query))}" data-title="${esc(title)}" aria-label="${esc(`${label}: ${title}`)}">${esc(label)}</button>`;
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-celebrate]");
    if (button) play(button.dataset.title, JSON.parse(button.dataset.celebrate));
  });

  // ---- The journey --------------------------------------------------------------------------------------------------

  // Words for each COMMUNITY_POINTS key. A key with no words here still shows, under its own name.
  const POINT_WORDS = {
    verify: "Verify a tree you are standing next to",
    adventure: "Complete the first nearby-tree adventure",
    verifyConfirmed: "Someone else confirms the same tree (extra)",
    firstCheck: "First ever check of a tree (extra)",
    newTree: "Add a missing tree",
    newTreeSecondFinder: "A second person finds the same new tree (extra)",
    correction: "A \"this is wrong\" report others agree with",
    movedConfirm: "Confirm a moved tree at its reported spot",
    register: "Later: the City of London register agrees with your report",
    fix: "Later: your feedback or bug report is fixed",
    placeConfirmed: "Later: your \"this place is wrong\" report is confirmed",
  };

  const step = (title, text, extra = "") => `<li class="ds-step"><h3>${esc(title)}</h3><p>${text}</p>${extra}</li>`;
  const item = (art, name, text, action = "") => `<li class="ds-award">${art}<span class="ds-award-text"><strong>${esc(name)}</strong><span>${text}</span></span>${action}</li>`;
  const badgeArt = (badge) => `<img src="/data/icons/badges/${esc(badge.id)}-96.png" alt="" width="48" height="48">`;

  function journeyHtml(data, { walkStages, account }) {
    const earn = Object.entries(data.points).map(([key, n]) => `<li><span>${esc(POINT_WORDS[key] || key)}</span>${pointsCurrencyEarnHtml(n, { size: "sm" })}</li>`).join("");
    const ranks = data.ranks.map((rank, index) => item(
      `<img src="/data/icons/coin/levels/${esc(rank.coin)}-front-64.png" alt="" width="48" height="48">`, rank.name,
      index ? `From ${rank.min} total` : "Where everyone starts",
      index ? playButton(`Rank up: ${rank.name}`, { demo: "rank", index }) : "")).join("");
    const badges = data.badges.map((badge) => item(badgeArt(badge), badge.name, `${esc(badge.how)} Goal: ${badge.goal}.`, playButton(`New badge: ${badge.name}`, { demo: "badge", id: badge.id }))).join("");
    const sets = data.collections.map((set) => item(badgeArt(set), set.name, esc(set.how), playButton(`Collection: ${set.name}`, { demo: "badge", id: set.id }))).join("");
    const steps = [
      step("Signed out, first visit", "No account is needed. Coins and progress are kept on this device; signing in carries them to another one.", `<div class="ds-journey-screen">${account}</div>`),
      step("First check", `Within ${data.verifyRange}m of a tree, Verify it. A large coin springs up from the button and flies into the total, then the first badge card follows.`, playButton("Coins landing", { demo: "coins" }, "Play the coin landing")),
      step("Earning coins", "What each action is worth.", `<ul class="ds-points">${earn}</ul>`),
      step("Ranks", "The total climbs the ladder; reaching a rank shows its card and changes the level coin.", `<ul class="ds-awards">${ranks}</ul>`),
      step("Badges", "Earned on this device from what the walker has checked and reported.", `<ul class="ds-awards">${badges}</ul>`),
      step("Plaque collections", "Verify every plaque in a set. Each completed set is a badge.", `<ul class="ds-awards">${sets}</ul>`),
      step("Patch cleared", `Every tree within ${data.patch.radius}m verified, with at least ${data.patch.min} there. A quiet card, not a badge.`, playButton("Patch cleared", { demo: "patch" }, "Play patch cleared")),
      step("Walk progress and completion", `"I'm here" within ${data.walkRange}m marks a stop. Reaching every stop completes the walk; walking itself pays no coins, verified checkpoint trees do.`, `<div class="ds-row">${walkStages}</div><div class="ds-row">${playButton("Walk stop reached", { demo: "walk-stop" }, "Play stop reached")}${playButton("Walk complete", { demo: "walk-complete" }, "Play walk complete")}</div>`),
      step("Adventure reward", "The first nearby-tree adventure pays the big reward, with the bigger burst and a coin flip.", `<div class="ds-row">${pointsCurrencyEarnHtml(data.points.adventure, { size: "md" })}${playButton("Big adventure reward", { demo: "adventure" }, "Play the big reward")}</div>`),
    ];
    return `<ol class="ds-journey">${steps.join("")}</ol>`;
  }

  const CELEBRATIONS = [
    { title: "New badge card", when: "The first time a badge is earned: card, glint, confetti and a haptic tap.", query: { demo: "badge" }, source: "js/badge-moment.js" },
    { title: "Rank-up card", when: "The total reaches a new rank, after any new badge card.", query: { demo: "rank", index: 2 }, source: "js/badge-moment.js" },
    { title: "Plaque collection card", when: "The last plaque of a set is verified.", query: { demo: "badge", id: "loughton-plaque-hunter" }, source: "js/collections.js, js/badge-moment.js" },
    { title: "Patch cleared card", when: "A verify completes every tree around the walker. No confetti.", query: { demo: "patch" }, source: "js/collections.js" },
    { title: "Coin chip flying to the nav pill", when: "A report raises the total: leaf pop. A large level coin springs from the button with leaves, a ring and a +N chip, flies into the pill, which squashes and counts up.", query: { demo: "coins" }, source: "js/points-hud.js pointsHudCelebrate()" },
    { title: "Big adventure reward", when: "A reward of ten or more: treasure. A soft dim veil, a large coin drops and bounces with rays, rings and leaves, then small coins stream into the pill as it counts up, with a coin flip and sparks.", query: { demo: "adventure" }, source: "js/points-hud.js" },
    { title: "Row reward on Nearby", when: "After Verify returns to Nearby, the tree's row washes and a thanks line shows.", query: { demo: "row-reward" }, source: "js/community.js communityPlayRowReward()" },
    { title: "Walk stop reached", when: "\"I'm here\" is tapped in range: the plaque is stamped and confetti bursts from the tap.", query: { demo: "walk-stop" }, source: "js/ui.js walkConfettiBurst(), js/walks.js walkStopBadgeMarkup()" },
    { title: "Walk complete", when: "The last stop is reached: the finish card and confetti.", query: { demo: "walk-complete" }, source: "js/walks.js walkCompleteMarkup(), js/ui.js walkConfettiBurst()" },
    { title: "You've arrived", when: "The walker reaches the tree or place they selected: a line, the pin hops, two ripples spread from the spot, leaves come off it, and a haptic.", query: { demo: "arrival" }, source: "js/arrival.js" },
    { title: "Badge close look", when: "An earned badge is tapped on the Community screen.", query: { demo: "badge-look" }, source: "js/community.js communityOpenBadgeLook()" },
  ];

  function celebrationsHtml() {
    return `<ul class="ds-celebrations">${CELEBRATIONS.map((c) => `<li class="ds-celebration"><span class="ds-award-text"><strong>${esc(c.title)}</strong><span>${esc(c.when)}</span><code>${esc(c.source)}</code></span>${playButton(c.title, c.query)}</li>`).join("")}</ul>` +
      `<p class="ds-cap">Each demo runs the app's own code in a throwaway sandbox: nothing is saved, sent or added to your coins. Reduced motion is respected as in the app. The badge card confetti is <code>confettiPieceEl()</code>, the walk burst is <code>walkConfettiBurst()</code> (both <code>js/ui.js</code>), sharing the tones <code>--c-reward</code>, <code>--forest</code> and <code>--verified-green</code>. The pale piece is <code>--c-reward-tint</code> on the pill and cards, and <code>--on-fill</code> in the walk burst. The arrival demo draws a sample pin on a small canvas, not the live map.</p>`;
  }

  async function data() {
    const api = await stage();
    return api ? api.data() : null;
  }

  window.DsGamification = { render, data, journeyHtml, celebrationsHtml };
})();
