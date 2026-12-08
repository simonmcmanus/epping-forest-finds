// First-visit onboarding: a short guided filter setup.
// The same guided filter steps can also be opened later from Nearby in `filters` mode.
// Runs while map data loads in the background.

const ONBOARDING_KEY = "forest-finds-onboarding-v1";

const ONBOARDING_STEPS = [
  { type: "welcome" },
  ...FILTER_GROUPS.map((g) => ({ type: "group", group: g })),
];

if (typeof globalThis !== "undefined") {
  globalThis.ONBOARDING_STEPS = ONBOARDING_STEPS;
}

function compassStepMarkup({ blocked = false }) {
  if (blocked) {
    return {
      subtitle: "No compass access. The map works fine without it.",
      actionsHtml: `<button class="button ob-compass-finish" type="button">Continue</button>`,
    };
  }
  return {
    subtitle: "Turn on the compass and the map will rotate to match the way you're facing.",
    actionsHtml: `
      <button class="button ob-compass-enable" type="button">Enable compass</button>
      <button class="onboarding-skip-btn ob-compass-skip" type="button">Continue without compass</button>
    `,
  };
}

function hasCompletedOnboarding() {
  // Safari private browsing and browsers with storage blocked can throw even for a read.
  // Treat that the same as a first visit so storage policy never aborts app boot before the
  // map has had a chance to render. The completion write below is guarded for the same reason.
  try {
    return !!localStorage.getItem(ONBOARDING_KEY);
  } catch {
    return false;
  }
}

function mapSetupIconMarkup() {
  return `<span class="onboarding-step-icon onboarding-map-setup-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 7 8.5-3.5L20.5 7 12 10.5 3.5 7Z"/><path d="m3.5 12 8.5 3.5 8.5-3.5"/><path d="m3.5 17 8.5 3.5 8.5-3.5"/></svg></span>`;
}

function mapSetupSelectionPreviewMarkup(selected) {
  const groups = FILTER_GROUPS.map((group) => {
    const shown = group.subfilters.filter((subfilter) => selected.has(subfilter.key)).length;
    return { ...group, shown, total: group.subfilters.length };
  });
  return `
    <div class="onboarding-selection-card">
      <div class="onboarding-selection-preview" aria-label="Currently shown category groups">
      ${groups.map((group) => `
        <button class="onboarding-selection-item${group.shown ? "" : " is-empty"}"
          type="button"
          data-group-key="${group.key}"
          aria-label="${group.label}: ${group.shown} of ${group.total} categories shown. Open category settings."
          title="${group.label}: ${group.shown} of ${group.total} shown">
          <span class="onboarding-selection-item-top">
            <span class="onboarding-selection-icon"><img src="data/icons/${group.icon}.png" alt=""></span>
          </span>
          <span class="onboarding-selection-item-label">${group.label}</span>
          <span class="onboarding-selection-item-group">${group.shown} of ${group.total} shown</span>
        </button>
      `).join("")}
      </div>
    </div>
  `;
}

function mapSetupShownCategoryCopy(selected) {
  const total = FILTER_GROUPS.reduce((count, group) => count + group.subfilters.length, 0);
  const shown = Math.min(total, selected.size);
  return `Showing ${shown} of ${total}. Tap a group to change it.`;
}

function onboardingReducedMotion() {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Returns a Promise resolving to { filters: string[] }. Every exit path resolves with the current
// staged selection, including the close button, Escape, and backdrop dismissal; the caller decides
// whether that selection changed anything worth saving.
// mode "category" is a held rail pill: one group's chips and Done, nothing else. It uses the
// filter-setup behaviour (Done, close, backdrop and Escape all apply the staged set) but skips the
// intro, the other groups and the progress dots.
function showOnboarding({ mode = "first-run", groupKey = null } = {}) {
  return new Promise((resolve) => {
    const categoryOnly = mode === "category";
    const filterSetupMode = mode === "filters" || categoryOnly;
    const overlay = document.getElementById("onboardingOverlay");
    const progressEl = overlay.querySelector(".onboarding-progress");
    const contentEl = overlay.querySelector(".onboarding-content");
    const actionsEl = overlay.querySelector(".onboarding-actions");
    const cardEl = overlay.querySelector(".onboarding-card");
    const closeButton = overlay.querySelector(".onboarding-close");
    if (overlay._onboardingHideHandler) {
      overlay.removeEventListener("transitionend", overlay._onboardingHideHandler);
      overlay._onboardingHideHandler = null;
    }
    if (overlay._onboardingHideAnimationHandler && cardEl) {
      cardEl.removeEventListener("transitionend", overlay._onboardingHideAnimationHandler);
      overlay._onboardingHideAnimationHandler = null;
    }
    if (overlay._onboardingHideTimer) {
      clearTimeout(overlay._onboardingHideTimer);
      overlay._onboardingHideTimer = null;
    }
    if (typeof overlay._onboardingResizeCleanup === "function") {
      overlay._onboardingResizeCleanup();
      overlay._onboardingResizeCleanup = null;
    }
    if (overlay._onboardingCloseHandler && closeButton) {
      closeButton.removeEventListener("click", overlay._onboardingCloseHandler);
      overlay._onboardingCloseHandler = null;
    }
    overlay.classList.remove("fading-out", "opening", "filter-intro");

    const steps = categoryOnly
      ? FILTER_GROUPS.filter((g) => g.key === groupKey).map((g) => ({ type: "group", group: g }))
      : filterSetupMode
        ? [{ type: "filter-intro" }, ...FILTER_GROUPS.map((g) => ({ type: "group", group: g }))]
        : ONBOARDING_STEPS;
    let stepIndex = 0;
    const total = steps.length;
    let hasRenderedStep = false;
    let cardResizeFrame = null;
    let cardResizeEnd = null;
    // Map setup and a held pill edit the saved set, never a landing's or other view's own set on screen.
    const startingFilters = filterSetupMode ? loadStoredOverviewFilters() : DEFAULT_OVERVIEW_FILTER_KEYS;
    const selected = new Set(sanitizeOverviewFilters(startingFilters));
    let finished = false;
    let returnToIntroOnBack = false;

    function clearCardResize() {
      if (!cardEl) return;
      if (cardResizeFrame !== null) {
        cancelAnimationFrame(cardResizeFrame);
        cardResizeFrame = null;
      }
      if (cardResizeEnd) {
        cardEl.removeEventListener("transitionend", cardResizeEnd);
        cardResizeEnd = null;
      }
      cardEl.style.removeProperty("height");
    }

    function animateCardResize(previousHeight) {
      if (!cardEl) {
        hasRenderedStep = true;
        return;
      }
      const targetHeight = cardEl.getBoundingClientRect().height;
      if (!hasRenderedStep || onboardingReducedMotion() || Math.abs(targetHeight - previousHeight) < 1) {
        cardEl.style.removeProperty("height");
        hasRenderedStep = true;
        return;
      }

      cardEl.style.height = `${previousHeight}px`;
      cardResizeFrame = requestAnimationFrame(() => {
        cardResizeFrame = null;
        cardResizeEnd = (event) => {
          if (event.target !== cardEl || event.propertyName !== "height") return;
          cardEl.removeEventListener("transitionend", cardResizeEnd);
          cardResizeEnd = null;
          cardEl.style.removeProperty("height");
        };
        cardEl.addEventListener("transitionend", cardResizeEnd);
        cardEl.style.height = `${targetHeight}px`;
      });
      hasRenderedStep = true;
    }
    overlay._onboardingResizeCleanup = clearCardResize;

    const onOverlayClick = (event) => {
      if (filterSetupMode && event.target === overlay) finish();
    };
    overlay.addEventListener("click", onOverlayClick);
    overlay.hidden = false;
    overlay.classList.toggle("filter-setup", filterSetupMode);
    if (closeButton) closeButton.hidden = !filterSetupMode;
    overlay.classList.remove("opening");
    void overlay.offsetWidth;
    overlay.classList.add("opening");
    overlay._onboardingActive = true;
    const deactivateFocus = typeof activateModalFocus === "function"
      ? activateModalFocus(overlay, filterSetupMode
        ? { onEscape: () => finish() }
        : {})
      : null;

    function renderProgress() {
      if (categoryOnly) {
        progressEl.innerHTML = "";
        return;
      }
      progressEl.innerHTML = steps.map((_, i) => {
        const cls = i === stepIndex ? "active" : i < stepIndex ? "done" : "";
        return `<span class="onboarding-dot ${cls}"></span>`;
      }).join("");
    }

    function preloadStepImages(idx) {
      if (idx < 0 || idx >= steps.length) return;
      const s = steps[idx];
      const srcs = [];
      if (s.type === "welcome") srcs.push("data/icons/trees/logo.png");
      if (s.type === "group") {
        srcs.push(`data/icons/${s.group.icon}.png`);
        s.group.subfilters.forEach((sf) => srcs.push(`data/icons/${sf.icon}.png`));
      }
      srcs.forEach((src) => { const img = new Image(); img.src = src; });
    }

    function renderStep(direction) {
      const step = steps[stepIndex];
      const previousCardHeight = hasRenderedStep && cardEl ? cardEl.getBoundingClientRect().height : null;
      overlay.classList.toggle("filter-intro", filterSetupMode && step.type === "filter-intro");
      preloadStepImages(stepIndex + 1);

      contentEl.classList.remove("entering-forward", "entering-backward");
      void contentEl.offsetWidth;
      contentEl.classList.add(direction === "back" ? "entering-backward" : "entering-forward");

      if (step.type === "filter-intro") {
        contentEl.innerHTML = `
          <div class="onboarding-step-heading">
            ${mapSetupIconMarkup()}
            <h2 class="onboarding-step-title">What would you like to see?</h2>
          </div>
          <p class="onboarding-step-subtitle">Choose what appears on the map and in your Nearby list. ${mapSetupShownCategoryCopy(selected)}</p>
          ${mapSetupSelectionPreviewMarkup(selected)}
        `;
        actionsEl.innerHTML = `
          <button class="button ob-primary" type="button">Review each category</button>
        `;
      } else if (step.type === "welcome") {
        contentEl.innerHTML = `
          <img class="onboarding-step-icon" src="data/icons/trees/logo.png" alt="">
          <h2 class="onboarding-step-title">Choose what you see</h2>
          <p class="onboarding-step-subtitle">Pick the kinds of places you want to see. It takes about 20 seconds, and you can change it anytime.</p>
        `;
        actionsEl.innerHTML = `
          <button class="button ob-primary">Choose what I see</button>
          <button class="onboarding-skip-btn ob-skip">Explore first</button>
        `;
      } else if (step.type === "group") {
        const { group } = step;
        const chips = group.subfilters.map((sf) => {
          const on = selected.has(sf.key);
          return `<button class="onboarding-chip${on ? "" : " off"}" data-key="${sf.key}" type="button" aria-pressed="${on}">
            <img src="data/icons/${sf.icon}.png" alt="" onerror="this.style.display='none'">
            <span>${sf.label}</span>
            <span class="chip-tick" aria-hidden="true">✓</span>
          </button>`;
        }).join("");
        const isLast = stepIndex === total - 1;
        const secondaryAction = !filterSetupMode && !isLast
          ? `<button class="onboarding-skip-btn ob-skip" type="button">Skip the rest</button>`
          : "";
        contentEl.innerHTML = `
          <div class="onboarding-step-heading">
            <img class="onboarding-step-icon" src="data/icons/${group.icon}.png" alt="">
            <h2 class="onboarding-step-title">${group.label}</h2>
          </div>
          <p class="onboarding-step-subtitle">Tap to show or hide on the map and in Nearby.</p>
          <div class="onboarding-chips">${chips}</div>
        `;
        actionsEl.innerHTML = categoryOnly
          ? `<button class="button ob-next" type="button">Done</button>`
          : `
          <div class="onboarding-nav">
            <button class="button ob-back" type="button">← Back</button>
            <button class="button ob-next" type="button">${isLast ? "Done" : "Next"}</button>
          </div>
          ${secondaryAction}
        `;
      }

      contentEl.querySelectorAll(".onboarding-selection-item").forEach((item) => {
        item.addEventListener("click", () => {
          const nextIndex = steps.findIndex((candidate) =>
            candidate.type === "group" && candidate.group.key === item.dataset.groupKey
          );
          if (nextIndex < 0) return;
          const direction = nextIndex >= stepIndex ? "forward" : "back";
          returnToIntroOnBack = true;
          stepIndex = nextIndex;
          renderProgress();
          renderStep(direction);
        });
      });

      // Chip toggles
      contentEl.querySelectorAll(".onboarding-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          const key = chip.dataset.key;
          if (selected.has(key)) {
            selected.delete(key);
            chip.classList.add("off");
            chip.setAttribute("aria-pressed", "false");
          } else {
            selected.add(key);
            chip.classList.remove("off");
            chip.setAttribute("aria-pressed", "true");
          }
        });
      });

      actionsEl.querySelector(".ob-primary")?.addEventListener("click", goNext);
      actionsEl.querySelector(".ob-next")?.addEventListener("click", () => {
        if (stepIndex >= total - 1) finish();
        else goNext();
      });
      actionsEl.querySelector(".ob-back")?.addEventListener("click", goBack);
      actionsEl.querySelector(".ob-skip")?.addEventListener("click", () => finish());
      // Each step replaces contentEl/actionsEl wholesale, which drops focus back to <body> for
      // a keyboard user — move it to the step's heading so screen readers announce the new step
      // and Tab resumes from a sane place, without stealing focus on the very first render
      // (activateModalFocus already placed it on the first control that time).
      if (direction) {
        const heading = contentEl.querySelector("h2");
        if (heading) {
          heading.setAttribute("tabindex", "-1");
          heading.focus({ preventScroll: true });
        }
      }
      if (previousCardHeight !== null) animateCardResize(previousCardHeight);
      else hasRenderedStep = true;
    }

    function goNext() {
      if (stepIndex >= total - 1) {
        finish();
        return;
      }
      returnToIntroOnBack = false;
      stepIndex++;
      renderProgress();
      renderStep("forward");
    }

    function goBack() {
      if (stepIndex <= 0) return;
      if (returnToIntroOnBack) {
        returnToIntroOnBack = false;
        stepIndex = 0;
      } else {
        stepIndex--;
      }
      renderProgress();
      renderStep("back");
    }

    function finish() {
      if (finished) return;
      finished = true;
      if (!filterSetupMode) {
        try { localStorage.setItem(ONBOARDING_KEY, "1"); } catch {}
      }
      if (deactivateFocus) deactivateFocus();
      overlay.removeEventListener("click", onOverlayClick);
      if (closeButton && overlay._onboardingCloseHandler) {
        closeButton.removeEventListener("click", overlay._onboardingCloseHandler);
        overlay._onboardingCloseHandler = null;
      }
      // Release the guard immediately so a keyboard activation or a route-driven reopen during
      // the fade can start a fresh modal. The next show clears the stale fade/mode classes first.
      overlay._onboardingActive = false;
      overlay.classList.remove("opening");
      // Commit the card's resting transform before applying the exit target so the transform
      // transition has a definite start point instead of being collapsed into the class change.
      void overlay.offsetWidth;
      overlay.classList.add("fading-out");
      let hideTimer = null;
      let overlayFaded = false;
      let cardFaded = !cardEl;
      const maybeHide = () => {
        if (overlayFaded && cardFaded) hide();
      };
      const onTransitionEnd = (event) => {
        if (event.target === overlay && event.propertyName === "opacity") {
          overlayFaded = true;
          maybeHide();
        }
      };
      const onCardTransitionEnd = (event) => {
        if (event.target === cardEl && (event.propertyName === "transform" || event.propertyName === "opacity")) {
          cardFaded = true;
          maybeHide();
        }
      };
      const hide = () => {
        if (hideTimer) clearTimeout(hideTimer);
        clearCardResize();
        overlay._onboardingResizeCleanup = null;
        overlay.removeEventListener("transitionend", onTransitionEnd);
        if (cardEl) cardEl.removeEventListener("transitionend", onCardTransitionEnd);
        overlay.hidden = true;
        overlay._onboardingActive = false;
        overlay._onboardingCancel = null;
        if (closeButton) closeButton.hidden = true;
        overlay._onboardingCloseHandler = null;
        overlay._onboardingHideHandler = null;
        overlay._onboardingHideAnimationHandler = null;
        overlay._onboardingHideTimer = null;
        overlay.classList.remove("filter-setup");
        overlay.classList.remove("filter-intro");
        overlay.classList.remove("opening");
        overlay.classList.remove("fading-out");
        // A beta welcome held back while first-run onboarding ran shows now, once the card is gone.
        if (typeof betaWelcomeAfterFirstRun === "function") betaWelcomeAfterFirstRun();
      };
      overlay._onboardingHideHandler = onTransitionEnd;
      if (onboardingReducedMotion()) {
        hide();
      } else {
        overlay.addEventListener("transitionend", onTransitionEnd);
        if (cardEl) {
          cardEl.addEventListener("transitionend", onCardTransitionEnd);
          overlay._onboardingHideAnimationHandler = onCardTransitionEnd;
        }
        hideTimer = setTimeout(hide, 620);
        overlay._onboardingHideTimer = hideTimer;
      }
      resolve({ filters: Array.from(selected) });
    }

    overlay._onboardingCancel = filterSetupMode ? () => finish() : null;
    if (closeButton) {
      const onClose = () => finish();
      closeButton.addEventListener("click", onClose);
      overlay._onboardingCloseHandler = onClose;
    }
    renderProgress();
    renderStep("forward");
  });
}

function dismissOnboarding() {
  const overlay = document.getElementById("onboardingOverlay");
  if (!overlay?.classList.contains("filter-setup")) return;
  if (typeof overlay._onboardingCancel === "function") {
    overlay._onboardingCancel();
    overlay._onboardingActive = false;
  }
}
