// The /walks page's own walk list (scripts/generate-walks-page.js) ships hidden. This runs as soon as the list is parsed, before
// the app, and shows it only to a device whose saved answer (/api/features, js/community.js communityFeatureCache) is yes to the
// beta. No saved answer, an answer saved before v: 2, or storage that cannot be read: it stays hidden.
(() => {
  try {
    const saved = JSON.parse(localStorage.getItem("ff-features-v1"));
    if (!saved || (saved.at && saved.v !== 2) || !saved.community) return;
    const list = document.querySelector("[data-server-rendered-walks]");
    if (list) list.hidden = false;
  } catch {}
})();
