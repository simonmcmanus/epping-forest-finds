"use strict";

// Google Analytics (gtag.js) consent banner for the site's public pages. This is the PECR/UK GDPR
// cookie consent gate that must run before GA's non-essential cookies (_ga, _ga_*) are set, on
// every page that loads the tag -- including the homepage, which has no other consent UI. Inside
// the app the same cookies are part of one usage-analytics question (js/tracker.js
// setAnalyticsConsent), which writes this file's key too, so a choice made either way carries over.
//
// Every page's <head> defines the gtag() queue with all four Consent Mode v2 signals denied and
// Google Signals off (see the snippet in each page / generator), but does not load Google's
// script: this file loads it once the visitor agrees, and relays the choice to gtag.
(function () {
  const CONSENT_KEY = "ff-cookie-consent";
  // The oak-leaf logo. The homepage keeps its own copy of the same file because marketing never
  // loads app assets; every other page takes the app's. Absolute, so /reports/ and /find/<slug>/
  // resolve it too.
  const IS_HOMEPAGE = location.pathname === "/" || location.pathname === "/index.html";
  const LOGO_SRC = IS_HOMEPAGE ? "/assets/home/map-icons/oak.png" : "/data/icons/trees/logo.png";

  function getStoredConsent() {
    try {
      return localStorage.getItem(CONSENT_KEY);
    } catch {
      return null;
    }
  }

  const GA_SCRIPT_SRC = "https://www.googletagmanager.com/gtag/js?id=G-M9NL06G2JB";

  // Google's own script is loaded only once analytics is agreed to. Each page's <head> defines the
  // gtag() queue and denies every consent signal, but no longer loads the script itself: in
  // Google's "advanced" consent mode a loaded tag still sends cookieless pings (IP address, page,
  // browser) before anyone has answered, which needs consent just as the cookies do.
  function loadGoogleAnalytics() {
    if (document.querySelector(`script[src="${GA_SCRIPT_SRC}"]`)) return;
    const script = document.createElement("script");
    script.async = true;
    script.src = GA_SCRIPT_SRC;
    document.head.appendChild(script);
  }

  // Withdrawal stops collection and removes what was stored for it: Google Analytics' own cookies
  // (_ga, _ga_<id>), on this host and on the parent domain it may have set them for.
  function clearGoogleAnalyticsCookies() {
    const names = document.cookie.split(";").map((part) => part.split("=")[0].trim()).filter((name) => /^_ga(_|$)/.test(name));
    const host = location.hostname;
    const domains = ["", host, `.${host}`, `.${host.split(".").slice(-2).join(".")}`];
    for (const name of names) {
      for (const domain of domains) {
        document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ""}`;
      }
    }
  }

  function updateGtagConsent(granted) {
    if (typeof window.gtag === "function") {
      window.gtag("consent", "update", { analytics_storage: granted ? "granted" : "denied" });
    }
    if (granted) loadGoogleAnalytics();
    else clearGoogleAnalyticsCookies();
  }

  function setConsent(granted) {
    try {
      localStorage.setItem(CONSENT_KEY, granted ? "granted" : "denied");
    } catch {}
    updateGtagConsent(granted);
    const banner = document.getElementById("cookieConsentBanner");
    if (banner) {
      // Focus on the banner's own button would be lost with it (and drop to the top of the page),
      // so it goes back to where the person was before it opened.
      const hadFocus = banner.contains(document.activeElement);
      banner.remove();
      releaseBannerScrollSpace();
      if (hadFocus) restoreFocusAfterBanner();
    }
  }

  // The control that reopened the banner (terms.html "Manage cookie preferences"), if any.
  let bannerOpener = null;
  function restoreFocusAfterBanner() {
    const opener = bannerOpener;
    bannerOpener = null;
    if (opener && opener.isConnected) {
      opener.focus();
      return;
    }
    // First-load display has no opener: land on the page's main content, which is also where the
    // skip link goes. tabindex=-1 only when the page has not already made it focusable.
    // Pages without a <main> (admin) fall back to their first visible heading.
    let target = document.querySelector("main");
    if (!target) target = [...document.querySelectorAll("h1")].find((h) => h.getClientRects().length) || null;
    if (!target) return;
    if (!target.hasAttribute("tabindex")) {
      target.setAttribute("tabindex", "-1");
      // Programmatic focus only: keep the page's own focus styling out of it (a ring around the whole
      // content area), but only on a target this file made focusable.
      target.setAttribute("data-cookie-focus-return", "");
    }
    target.focus({ preventScroll: true });
  }

  // The banner is fixed to the bottom of the viewport, so a focused control could scroll in
  // underneath it. While it is showing, its height plus its bottom offset is reserved as scroll
  // padding so the browser scrolls focused elements clear of it, and as bottom padding on the root
  // so the end of the page can scroll up past it too (scroll padding alone cannot extend the
  // scrollable range). The same height is there for a page's own styles as --consent-space, so that
  // what it holds at the foot of the screen can sit above the banner (the homepage's cards).
  let previousRootPaddingBottom = "";
  let previousRootScrollPaddingBottom = "";
  let bannerResizeObserver = null;
  let bannerResizeListener = null;
  let reservesScrollSpace = false;
  function reserveBannerScrollSpace(banner) {
    previousRootPaddingBottom = document.documentElement.style.paddingBottom;
    previousRootScrollPaddingBottom = document.documentElement.style.scrollPaddingBottom;
    reservesScrollSpace = true;
    const update = () => {
      // Own height plus its offset from the bottom edge (not window.innerHeight, which differs
      // from the visible area on some phones).
      const reserved = banner.getBoundingClientRect().height + (parseFloat(getComputedStyle(banner).bottom) || 0);
      // One extra pixel absorbs sub-pixel rounding when the browser snaps the scroll position.
      const space = `${Math.ceil(reserved) + 1}px`;
      document.documentElement.style.scrollPaddingBottom = space;
      document.documentElement.style.paddingBottom = space;
      document.documentElement.style.setProperty("--consent-space", space);
    };
    update();
    bannerResizeListener = update;
    window.addEventListener("resize", update);
    if (typeof ResizeObserver === "function") {
      bannerResizeObserver = new ResizeObserver(update);
      bannerResizeObserver.observe(banner);
    }
  }
  function releaseBannerScrollSpace() {
    // Nothing to give back when this page never reserved anything: the root's own padding stays.
    if (!reservesScrollSpace) return;
    reservesScrollSpace = false;
    if (bannerResizeObserver) bannerResizeObserver.disconnect();
    bannerResizeObserver = null;
    if (bannerResizeListener) window.removeEventListener("resize", bannerResizeListener);
    bannerResizeListener = null;
    document.documentElement.style.scrollPaddingBottom = previousRootScrollPaddingBottom;
    document.documentElement.style.paddingBottom = previousRootPaddingBottom;
    document.documentElement.style.removeProperty("--consent-space");
  }

  // Colours and shapes borrowed from the rest of the site's shared visual language rather than
  // invented fresh: the card look of css/loading.css's .location-gate-card (white surface, a
  // similar border, the app's own --shadow value), the pill buttons used by both
  // assets/home/home.css's .cta-btn and css/inspector.css's .settings-refresh-btn (rounded,
  // bold, tree-green primary), and the tree-green left accent border used by the reports-index
  // generator's "note" callout -- a plain white card nearly vanished against the site's own
  // off-white page backgrounds (--paper is #eef2ea/#f4f4ec, not far from this card's #fff), so
  // the stronger border/shadow and the accent stripe are what actually separate it from the page
  // underneath, not the card colour alone. This file can't reference either stylesheet's custom
  // properties directly -- it runs on pages that load neither -- so the values are inlined here.
  //
  // The one exception is --nav-bar-h: on narrow/landscape viewports the app pins its own tab bar
  // (.inspector-actions, css/map-ui.css) to the bottom of the screen at the same offset this
  // banner would otherwise use, so the two would overlap. var(..., 0px) reads that custom
  // property where css/base.css defines it (the app) and is simply absent -- falling back to
  // 0px -- on every page that doesn't (homepage, terms, admin, reports).
  function injectStyle() {
    if (document.getElementById("cookieConsentStyle")) return;
    const style = document.createElement("style");
    style.id = "cookieConsentStyle";
    style.textContent = `
#cookieConsentBanner{position:fixed;left:16px;right:16px;
bottom:calc(16px + var(--nav-bar-h, 0px) + env(safe-area-inset-bottom, 0px));
z-index:2147483000;max-width:960px;box-sizing:border-box;
max-height:calc(60vh - var(--nav-bar-h, 0px));max-height:calc(60dvh - var(--nav-bar-h, 0px));overflow-y:auto;
overscroll-behavior:contain;
margin:0 auto;padding:10px 20px 10px 18px;border-radius:16px;background:#fff;color:#17221e;
border:1px solid rgba(23,34,30,.18);border-left:5px solid #2f6f4e;
box-shadow:0 22px 50px rgba(19,31,25,.3),0 2px 10px rgba(19,31,25,.14);
font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,ui-sans-serif,system-ui,sans-serif;
display:flex;flex-wrap:wrap;gap:8px 24px;align-items:center;justify-content:space-between}
[data-cookie-focus-return]:focus{outline:none}
#cookieConsentBanner:focus{outline:none}
#cookieConsentBanner:focus-visible{outline:2px solid #2f6f4e;outline-offset:2px}
#cookieConsentBanner .cookie-consent-lead{display:flex;flex:1 1 320px;gap:12px;align-items:flex-start;min-width:0}
#cookieConsentBanner .cookie-consent-logo{flex:0 0 auto;width:36px;height:36px}
#cookieConsentBanner .cookie-consent-copy{flex:1 1 auto;min-width:0}
#cookieConsentBanner strong{display:block;margin:0 0 1px;font-size:.95rem;font-weight:800}
#cookieConsentBanner p{margin:0;color:#5d6a62}
#cookieConsentBanner a{color:#2f6f4e;font-weight:700;text-decoration:underline}
#cookieConsentBanner .cookie-consent-actions{display:flex;gap:12px;flex:0 0 auto;margin-left:auto}
#cookieConsentBanner button{min-height:44px;border-radius:9px;padding:10px 18px;font:inherit;font-size:.88rem;
font-weight:700;cursor:pointer;transition:transform .12s ease,background-color .15s ease}
#cookieConsentBanner button:active{transform:scale(.97)}
#cookieConsentBanner button[data-action="accept"]{border:0;background:#2f6f4e;color:#fff}
#cookieConsentBanner button[data-action="accept"]:hover{background:#1d4a2f}
#cookieConsentBanner button[data-action="decline"]{border:1px solid #2f6f4e;
background:#fff;color:#2f6f4e}
#cookieConsentBanner button[data-action="decline"]:hover{background:#f1f5ee}
@media (max-width:480px){#cookieConsentBanner{flex-direction:column;align-items:stretch;justify-content:flex-start;
left:8px;right:8px;bottom:calc(8px + var(--nav-bar-h, 0px) + env(safe-area-inset-bottom, 0px));
padding:10px 12px;gap:8px;border-radius:14px;font-size:.75rem;line-height:1.35}
#cookieConsentBanner .cookie-consent-lead{flex:0 0 auto}
#cookieConsentBanner .cookie-consent-logo{display:none}
#cookieConsentBanner strong{margin:0 0 1px;font-size:.85rem}
#cookieConsentBanner .cookie-consent-actions{margin-left:0;flex:0 0 auto;gap:12px}
#cookieConsentBanner .cookie-consent-actions button{flex:1;min-height:44px;padding:6px 12px}}
`;
    document.head.appendChild(style);
  }

  // userAction: shown because someone asked (the "Manage cookie preferences" control), so focus
  // moves to it and returns to that control afterwards. The first-load display never takes focus.
  function renderBanner(userAction) {
    const existing = document.getElementById("cookieConsentBanner");
    if (existing) {
      if (userAction === true) {
        // Opened over the first-load banner: dismissing it returns to the control that asked.
        if (!bannerOpener && document.activeElement && document.activeElement !== document.body && !existing.contains(document.activeElement)) {
          bannerOpener = document.activeElement;
        }
        existing.focus();
      }
      return;
    }
    // The app shell (app.html, and every page generated from it -- the only pages with a
    // #consentBanner) asks this itself, as part of one usage-analytics question that also covers
    // the app's own usage data: onboarding's analytics step, or showConsentBanner in js/app.js.
    // Showing this banner there as well would ask the same person the same thing twice.
    if (document.getElementById("consentBanner")) return;
    injectStyle();
    const banner = document.createElement("div");
    banner.id = "cookieConsentBanner";
    banner.setAttribute("role", "region");
    banner.setAttribute("aria-label", "Cookie consent");
    banner.tabIndex = -1;
    banner.innerHTML =
      '<div class="cookie-consent-lead">' +
      `<img class="cookie-consent-logo" src="${LOGO_SRC}" alt="" width="36" height="36">` +
      '<div class="cookie-consent-copy">' +
      "<strong>We use analytics cookies</strong>" +
      '<p>To see how people use this website. If you accept, the map will still ask you separately. ' +
      '<a href="/terms.html" target="_blank" rel="noopener">Privacy &amp; terms</a></p>' +
      "</div>" +
      "</div>" +
      '<div class="cookie-consent-actions">' +
      '<button type="button" data-action="decline">Decline</button>' +
      '<button type="button" data-action="accept">Accept</button>' +
      "</div>";
    // Early in the body so keyboard users reach it near the start of the tab order, but after a
    // leading skip link so "Skip to content" stays the first tab stop; it never takes focus (not modal).
    const first = document.body.firstElementChild;
    const skipLink = first && first.matches("a.skip-link") ? first : null;
    document.body.insertBefore(banner, skipLink ? skipLink.nextSibling : document.body.firstChild);
    reserveBannerScrollSpace(banner);
    if (userAction === true) {
      bannerOpener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      banner.focus();
    } else {
      bannerOpener = null;
    }
    banner.querySelector('[data-action="accept"]').addEventListener("click", () => setConsent(true));
    banner.querySelector('[data-action="decline"]').addEventListener("click", () => setConsent(false));
  }

  function appUsageDataOn() {
    try {
      return localStorage.getItem("ff-track-v1") !== "0";
    } catch {
      return false;
    }
  }

  function init() {
    const stored = getStoredConsent();
    if (stored === "granted") {
      updateGtagConsent(true);
      return;
    }
    if (stored === "denied") return;
    // Inside the app usage data is on until turned off in Settings (js/tracker.js analyticsChoice), so the
    // Google Analytics half loads without an answer. Nothing is stored, so the public pages still ask.
    if (document.getElementById("consentBanner")) {
      if (appUsageDataOn()) updateGtagConsent(true);
      return;
    }
    renderBanner();
  }

  if (document.body) {
    init();
  } else {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  }

  // Exposed so a page can offer a "manage cookie preferences" control (see terms.html) and the app
  // can record its own analytics answer (js/tracker.js) without duplicating the consent logic.
  window.ForestFindsCookieConsent = {
    get: getStoredConsent,
    set: setConsent,
    showBanner: () => renderBanner(true),
  };
})();
