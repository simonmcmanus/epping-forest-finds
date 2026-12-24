// Run by the App Clip's web view before the page's own scripts (WalkWebView.swift), only after the Clip has
// confirmed natively that the signed-in person is a beta member. The page has no session of its own here, so
// without this its /api/features request would say "no" and close the walk. It carries no credential.
(function () {
  try {
    localStorage.setItem("ff-features-v1", JSON.stringify({ community: true, at: Date.now(), v: 2 }));
  } catch (error) {}
  var realFetch = window.fetch;
  window.fetch = function (input) {
    var target;
    try { target = new URL(input && input.url ? input.url : String(input), window.location.href); } catch (error) {}
    if (target && target.origin === window.location.origin && target.pathname === "/api/features") {
      return Promise.resolve(new Response('{"community":true}', { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    return realFetch.apply(window, arguments);
  };
})();
