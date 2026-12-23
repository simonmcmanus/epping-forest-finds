// Map setup: the dialog opened by the Settings "Map setup" row and by /nearby/filter, one list of every
// category with Done, over Nearby or Settings. This file also holds the first-visit flag; the first-run ask
// itself is the floating card in js/permission-asks.js, which opens no category setup.

const ONBOARDING_KEY = "forest-finds-onboarding-v1";

// The Walks chip lists walks rather than choosing map pins, so map setup leaves it out of its group: no chip, and the
// "Showing N of total" counts are of the place categories only.
// Map setup offers place categories only, so the merged "Events & walks" group reads "Events" here.
const ONBOARDING_FILTER_GROUPS = FILTER_GROUPS.map((group) => {
  const subfilters = group.subfilters.filter((subfilter) => !WALK_FILTER_KEYS.has(subfilter.key));
  return { ...group, label: subfilters.length < group.subfilters.length && group.key === "events" ? "Events" : group.label, subfilters };
});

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

// Every category at once, under its group's heading, as the rail's own chips.
function mapSetupCategoryListMarkup(selected) {
  const groups = ONBOARDING_FILTER_GROUPS.map((group) => {
    const chips = group.subfilters.map((sf) => {
      const on = selected.has(sf.key);
      return `<button class="rail-chip${on ? " is-on" : ""}" type="button" data-key="${sf.key}" aria-pressed="${on}">${appIconHtml(sf.icon)}<span>${escapeHtml(sf.label)}</span>${RAIL_CHIP_CHECK}</button>`;
    }).join("");
    return `<div class="category-list-group" role="group" aria-labelledby="categoryList-${group.key}">
      <h3 class="detail-section-heading" id="categoryList-${group.key}">${escapeHtml(group.label)}</h3>
      <div class="category-list-chips">${chips}</div>
    </div>`;
  }).join("");
  return `<div class="category-list">${groups}</div>`;
}

function onboardingReducedMotion() {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Returns a Promise resolving to { filters: string[] }. Every exit path resolves with the current
// staged selection, including Done, the close button, Escape and backdrop dismissal; the caller decides
// whether that selection changed anything worth saving.
function showOnboarding() {
  return new Promise((resolve) => {
    const overlay = document.getElementById("onboardingOverlay");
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
    if (overlay._onboardingCloseHandler && closeButton) {
      closeButton.removeEventListener("click", overlay._onboardingCloseHandler);
      overlay._onboardingCloseHandler = null;
    }
    overlay.classList.remove("fading-out", "opening");

    // Map setup edits the saved set, never a landing's or other view's own set on screen.
    const selected = new Set(sanitizeOverviewFilters(loadStoredOverviewFilters()));
    let finished = false;

    const onOverlayClick = (event) => {
      if (event.target === overlay) finish();
    };
    overlay.addEventListener("click", onOverlayClick);
    overlay.hidden = false;
    overlay.classList.add("filter-setup");
    if (closeButton) closeButton.hidden = false;
    overlay.classList.remove("opening");
    void overlay.offsetWidth;
    overlay.classList.add("opening");
    overlay._onboardingActive = true;
    const deactivateFocus = typeof activateModalFocus === "function"
      ? activateModalFocus(overlay, { onEscape: () => finish() })
      : null;

    function render() {
      contentEl.classList.remove("entering");
      void contentEl.offsetWidth;
      contentEl.classList.add("entering");
      contentEl.innerHTML = `
        <div class="onboarding-step-heading">
          ${mapSetupIconMarkup()}
          <h2 class="onboarding-step-title">What would you like to see?</h2>
        </div>
        <p class="onboarding-step-subtitle">Choose what appears on the map and in your Nearby list.</p>
        ${mapSetupCategoryListMarkup(selected)}
      `;
      // .onboarding-content outlives each opening and scrolls on a short screen: start it at the heading.
      contentEl.scrollTop = 0;
      actionsEl.innerHTML = `<button class="button ob-primary" type="button">Done</button>`;

      contentEl.querySelectorAll(".rail-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          const key = chip.dataset.key;
          const on = !selected.has(key);
          if (on) selected.add(key);
          else selected.delete(key);
          chip.classList.toggle("is-on", on);
          chip.setAttribute("aria-pressed", String(on));
        });
      });
      actionsEl.querySelector(".ob-primary")?.addEventListener("click", () => finish());
      // Open on the heading, so screen readers announce the question and Tab moves on into the list.
      const heading = contentEl.querySelector("h2");
      if (heading) {
        heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
    }

    function finish() {
      if (finished) return;
      finished = true;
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
        overlay.classList.remove("opening");
        overlay.classList.remove("fading-out");
        // A beta welcome or card held back while this dialog was open (a cold /nearby/filter load) shows now.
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

    overlay._onboardingCancel = () => finish();
    if (closeButton) {
      const onClose = () => finish();
      closeButton.addEventListener("click", onClose);
      overlay._onboardingCloseHandler = onClose;
    }
    render();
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
