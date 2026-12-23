// Map setup: the dialog opened by the Settings "Map setup" row and by /nearby/filter, a switch for each category
// group (its types behind an expander) with Done, over Nearby or Settings. This file also holds the first-visit flag; the first-run ask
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

// One compact row per group, its types closed underneath. A group with a single type has nothing to open.
function mapSetupCategoryListMarkup(selected) {
  const groups = ONBOARDING_FILTER_GROUPS.map((group) => {
    const label = escapeHtml(group.label);
    const single = group.subfilters.length < 2;
    const chipsId = `categoryChips-${group.key}`;
    const summary = `<span class="category-list-icon">${appIconHtml(group.icon)}</span><span class="category-list-text"><span class="category-list-name">${label}</span><span class="category-list-count">${mapSetupGroupCount(group, selected)}</span></span>`;
    const head = single
      ? `<div class="category-list-summary">${summary}</div>`
      : `<button class="category-list-summary category-list-toggle" type="button" aria-expanded="false" aria-controls="${chipsId}">${summary}${RAIL_CHEVRON}</button>`;
    const chips = single ? "" : group.subfilters.map((sf) => {
      const on = selected.has(sf.key);
      return `<button class="rail-chip${on ? " is-on" : ""}" type="button" data-key="${sf.key}" aria-pressed="${on}">${appIconHtml(sf.icon)}<span>${escapeHtml(sf.label)}</span>${RAIL_CHIP_CHECK}</button>`;
    }).join("");
    const checked = group.subfilters.some((sf) => selected.has(sf.key)) ? " checked" : "";
    return `<div class="category-list-group" role="group" aria-label="${label}" data-group="${group.key}">
      <div class="category-list-row">${head}<label class="settings-switch"><input type="checkbox" aria-label="Show ${label}"${checked}></label></div>
      ${single ? "" : `<div class="category-list-chips" id="${chipsId}" hidden>${chips}</div>`}
    </div>`;
  }).join("");
  return `<div class="category-list">${groups}</div>`;
}

function mapSetupGroupCount(group, selected) {
  const on = group.subfilters.filter((sf) => selected.has(sf.key)).length;
  return on ? `${on} of ${group.subfilters.length}` : "Off";
}

// Wires the rows onto the dialog's staged set. A group's switch is on while any of its types is chosen; turning it on
// again brings back its last choice from this opening, else its default types, else (no defaults) all of them.
function bindMapSetupCategoryList(root, selected, onChange) {
  const lastChoice = new Map();
  root.querySelectorAll(".category-list-group").forEach((groupEl) => {
    const group = ONBOARDING_FILTER_GROUPS.find((g) => g.key === groupEl.dataset.group);
    const keys = group.subfilters.map((sf) => sf.key);
    const count = groupEl.querySelector(".category-list-count");
    const input = groupEl.querySelector("input");
    const toggle = groupEl.querySelector(".category-list-toggle");
    const chips = groupEl.querySelectorAll(".rail-chip");

    function sync() {
      const chosen = keys.filter((key) => selected.has(key));
      if (chosen.length) lastChoice.set(group.key, chosen);
      input.checked = chosen.length > 0;
      count.textContent = mapSetupGroupCount(group, selected);
      chips.forEach((chip) => {
        const on = selected.has(chip.dataset.key);
        chip.classList.toggle("is-on", on);
        chip.setAttribute("aria-pressed", String(on));
      });
    }

    sync();
    input.addEventListener("change", () => {
      if (input.checked) {
        const usual = keys.filter((key) => DEFAULT_OVERVIEW_FILTER_KEYS.includes(key));
        (lastChoice.get(group.key) || (usual.length ? usual : keys)).forEach((key) => selected.add(key));
      } else {
        keys.forEach((key) => selected.delete(key));
      }
      sync();
      onChange();
    });
    chips.forEach((chip) => {
      chip.addEventListener("click", () => {
        const key = chip.dataset.key;
        if (selected.has(key)) selected.delete(key);
        else selected.add(key);
        sync();
        onChange();
      });
    });
    toggle?.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      groupEl.querySelector(".category-list-chips").hidden = !open;
      // A group low in the list opens below the fold: bring as much of it into view as fits.
      if (open) groupEl.scrollIntoView({ block: "nearest" });
    });
  });
}

function onboardingReducedMotion() {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Only the types the list offers count: a saved Walks choice has no row here, so it is not a pick.
function mapSetupHasChoice(selected) {
  return ONBOARDING_FILTER_GROUPS.some((group) => group.subfilters.some((sf) => selected.has(sf.key)));
}

// Returns a Promise resolving to { filters: string[] }. Every exit path resolves with the current
// staged selection, including Done, the close button, Escape and backdrop dismissal; the caller decides
// whether that selection changed anything worth saving. With nothing picked, Done is disabled and the other
// exits resolve with no filters, so the saved set stays as it was.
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
      // The hint is a live region that stays in the dialog, empty, so screen readers hear it being filled.
      actionsEl.innerHTML = `<p class="onboarding-hint" id="onboardingHint" role="status"></p><button class="button ob-primary" type="button" aria-describedby="onboardingHint">Done</button>`;
      const done = actionsEl.querySelector(".ob-primary");
      const hint = actionsEl.querySelector(".onboarding-hint");

      bindMapSetupCategoryList(contentEl, selected, () => {
        const empty = !mapSetupHasChoice(selected);
        done.disabled = empty;
        hint.textContent = empty ? "Pick at least one" : "";
      });
      done?.addEventListener("click", () => finish());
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
      resolve({ filters: mapSetupHasChoice(selected) ? Array.from(selected) : [] });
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
