// Epping Forest Finds — one spelling for a station's name, ours or TfL's: how a station's live board asks for its stops
// (spec/spec-data-rendering.md, "Station card"). A classic script loaded before js/app.js; the function, the script that
// lists the stops and the tests require the same file.
(function (root) {
  // One spelling for a station's name, ours or TfL's.
  const key = (name) => String(name || "")
    .replace(/\s*\((?:London|Central)\)/gi, "")
    .replace(/\s+via\s+.*$/i, "")
    .replace(/\s+(?:Underground|Rail|Bus)?\s*Station$/i, "")
    .replace(/^London (?=Liverpool)/i, "")
    .toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  const api = { key };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.StationLines = api;
})(typeof window !== "undefined" ? window : globalThis);
