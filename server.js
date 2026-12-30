const http = require("http");
const fs = require("fs");
const path = require("path");

// Load .env if present (no dotenv dependency needed)
try {
  const envFile = path.join(__dirname, ".env");
  if (fs.existsSync(envFile)) {
    fs.readFileSync(envFile, "utf8").split("\n").forEach((line) => {
      const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !Object.prototype.hasOwnProperty.call(process.env, m[1])) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
      }
    });
  }
} catch {}

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ENABLE_LOCAL_SERVICE_WORKER = process.env.ENABLE_LOCAL_SERVICE_WORKER === "1";

const PORT = Number(process.env.PORT || 8080);
const ROOT = process.cwd();
const COW_SOURCE_BASE = "https://account.nofence.no/api/open/data/?center=";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".geojson": "application/geo+json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
};

function send(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
  });
  res.end(body);
}

// Like Netlify, every static file carries a validator and a matching If-None-Match gets a bodyless 304,
// so the service worker's background data sync (conditional requests, sw.js syncData) costs locally
// what it costs in production instead of re-downloading every dataset in full. Cache-Control stays
// no-store, so the browser itself never sends one.
function streamFile(res, filePath, type, req = null, stats = null) {
  const etag = stats ? `W/"${stats.size.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"` : null;
  if (etag && req && req.headers["if-none-match"] === etag) {
    res.writeHead(304, { ETag: etag, "Cache-Control": "no-store" });
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  res.writeHead(200, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    ...(etag ? { ETag: etag } : {}),
  });
  stream.pipe(res);
}

// True when `candidate` is `base` or something inside it. The separator matters: "/site-private" starts with
// "/site" but is a different folder.
function isInside(base, candidate) {
  return candidate === base || candidate.startsWith(base + path.sep);
}

// Never serve dotfiles, anything inside a dot-folder (.env, .git, .claude, .well-known: nothing local uses
// it) or node_modules. Checked on the resolved path relative to ROOT, so encoded or ".." tricks cannot dodge it.
function isHiddenPath(resolved) {
  return path.relative(ROOT, resolved).split(path.sep).some((seg) => seg.startsWith(".") || seg === "node_modules");
}

function safeResolve(filePath) {
  const resolved = path.resolve(ROOT, filePath);
  return isInside(ROOT, resolved) ? resolved : null;
}

async function handleCowProxy(req, res, url) {
  const center = url.searchParams.get("center");
  if (!center) {
    send(res, 400, JSON.stringify({ error: "Missing center query param" }), "application/json; charset=utf-8");
    return;
  }

  try {
    const upstream = await fetch(`${COW_SOURCE_BASE}${encodeURIComponent(center)}`);
    const text = await upstream.text();
    res.writeHead(upstream.status, {
      "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(text);
  } catch (error) {
    send(res, 502, JSON.stringify({ error: "Cow data proxy failed" }), "application/json; charset=utf-8");
  }
}

// Flags the service worker as running under this dev server, so sw.js can switch
// to a network-first fetch strategy instead of its production cache-first one. Local edits
// to cached files (JS, CSS, data) then show up on refresh without needing a CACHE_NAME
// bump — that bump only ever happens in CI (see cache-version-bump.yml), so it never
// fires while iterating locally before a commit/push. A
// production deploy (Netlify) serves sw.js as a static file, untouched by this function. Ordinary
// loopback development does not register a worker at all; this path remains for tunnelled dev
// sessions and the explicit service-worker opt-in used by browser tests.
//
// The imported version markers prefix cache names with "dev-" here so the About screen's app-version display — and any bug
// report submitted while testing locally, see appVersion in js/app.js — reads e.g.
// "dev-v274" instead of a bare version number that never changes between local edits.
function injectDevFlag(source) {
  // Anchored on the IS_DEV declaration, not on APP_CACHE_NAME below it: sw.js reads
  // `self.__DEV__` once, at the top, into `const IS_DEV`. Injecting after that line set the flag
  // too late to be seen, so IS_DEV was false even locally and the dev server's whole
  // network-first path never ran -- local edits were served from the production cache-first
  // strategy until the cache happened to be cleared by hand.
  return source.replace(/^const IS_DEV/m, "self.__DEV__ = true;\nconst IS_DEV");
}

function injectLocalServiceWorkerOptIn(source) {
  return `window.__ENABLE_LOCAL_SERVICE_WORKER__ = true;\n${source}`;
}

// Dev-only fake tree (dev/fake-tree.js, spec/spec-community.md "Dev fake tree"). This local server adds it to the
// app's own pages with the helper the build shares (scripts/strip-dev-tools.js, which does the same on deploy
// previews and deletes the file on production). No committed page carries either tag.
const { injectDevTools } = require("./scripts/strip-dev-tools");
const { readReleaseVersion, stampAssetUrls } = require("./scripts/release-version");

// Serves one of the app's HTML shells (app.html, or the generated Nearby index) with the dev tools injected.
function sendAppHtml(res, file) {
  fs.readFile(file, "utf8", (err, html) => {
    if (err) { send(res, 404, "App not found"); return; }
    send(res, 200, stampAssetUrls(injectDevTools(html), readReleaseVersion(ROOT)), MIME[".html"]);
  });
}

function handleStatic(req, res, url) {
  let requested;
  try {
    requested = decodeURIComponent(url.pathname);
  } catch {
    send(res, 400, "Bad request");
    return;
  }
  if (requested === "/") requested = "/index.html";

  const resolved = safeResolve(path.join(ROOT, requested));
  if (!resolved) {
    send(res, 403, "Forbidden");
    return;
  }
  if (isHiddenPath(resolved)) {
    send(res, 404, "Not found");
    return;
  }

  // The page loads the data version marker the worker imports. Flag it as local for the page too, so
  // both name the data cache identically ("forest-finds-data-dev-vN"): a first visit hands its map
  // downloads to the worker's data cache by that name (js/loader.js), and a mismatch would put them
  // where the worker never looks. The app marker is left alone: the page only displays it.
  if (requested === "/js/data-cache-version.js") {
    fs.readFile(resolved, "utf8", (err, source) => {
      if (err) {
        send(res, 404, "Not found");
        return;
      }
      send(res, 200, `globalThis.__DEV__ = true;\n${source}`, MIME[".js"]);
    });
    return;
  }

  if (requested === "/app.html" || requested === "/nearby-index.html" || requested === "/walks-index.html") {
    sendAppHtml(res, resolved);
    return;
  }

  if (requested === "/sw.js") {
    fs.readFile(resolved, "utf8", (err, source) => {
      if (err) {
        send(res, 404, "Not found");
        return;
      }
      send(res, 200, injectDevFlag(source), MIME[".js"]);
    });
    return;
  }

  if (requested === "/js/nav.js" && ENABLE_LOCAL_SERVICE_WORKER) {
    fs.readFile(resolved, "utf8", (err, source) => {
      if (err) {
        send(res, 404, "Not found");
        return;
      }
      send(res, 200, injectLocalServiceWorkerOptIn(source), MIME[".js"]);
    });
    return;
  }

  fs.stat(resolved, (err, stats) => {
    if (err) {
      send(res, 404, "Not found");
      return;
    }

    if (stats.isDirectory()) {
      // Mirror Netlify's static-hosting behaviour in production: a directory request
      // (e.g. /reports or /reports/) serves that directory's index.html if present, so
      // local dev matches what's actually deployed instead of 404ing.
      const indexPath = path.join(resolved, "index.html");
      fs.stat(indexPath, (indexErr, indexStats) => {
        if (indexErr || !indexStats.isFile()) {
          send(res, 404, "Not found");
          return;
        }
        streamFile(res, indexPath, MIME[".html"]);
      });
      return;
    }

    if (!stats.isFile()) {
      send(res, 404, "Not found");
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const type = MIME[ext] || "application/octet-stream";
    streamFile(res, resolved, type, req, stats);
  });
}

const server = http.createServer((req, res) => {
  try {
    handleRequest(req, res);
  } catch (err) {
    if (res.headersSent) { res.destroy(); return; }
    send(res, err instanceof URIError || err instanceof TypeError ? 400 : 500, "Bad request");
  }
});

function handleRequest(req, res) {
  const host = req.headers.host || `localhost:${PORT}`;
  const url = new URL(req.url, `http://${host}`);

  if (req.method === "OPTIONS" && (url.pathname === "/api/cows" || url.pathname === "/api/track")) {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "no-store",
    });
    res.end();
    return;
  }

  if (url.pathname === "/api/cows") {
    handleCowProxy(req, res, url);
    return;
  }

  // Mirrors the /app -> /nearby redirect in netlify.toml. /app carries no content of its
  // own any more, so this is an ordinary redirect, not a rewrite.
  if (url.pathname === "/app") {
    res.writeHead(301, { Location: `/nearby${url.search}`, "Cache-Control": "no-store" });
    res.end();
    return;
  }

  if (url.pathname === "/report") {
    res.writeHead(301, { Location: "/feedback" + url.search, "Cache-Control": "no-store" });
    res.end();
    return;
  }

  // Mirrors the screen-path -> app.html rewrites in netlify.toml (bare /nearby is handled above). The alpha gate is NOT
  // mirrored: it is a Netlify edge function, so local dev and the e2e suite always reach the
  // app. See spec/spec-alpha-access.md section 3.4.
  // Bare /nearby mirrors netlify.toml's rewrite to the generated static index, falling back to
  // app.html until `npm run build` has written it.
  if (url.pathname === "/nearby") {
    const indexFile = path.join(ROOT, "nearby-index.html");
    const file = fs.existsSync(indexFile) ? indexFile : path.join(ROOT, "app.html");
    if (!fs.existsSync(file)) { send(res, 404, "App not found"); return; }
    sendAppHtml(res, file);
    return;
  }

  // Old /towns URLs are permanently /places (netlify.toml redirects them the same way).
  if (url.pathname === "/towns" || url.pathname.startsWith("/towns/")) {
    res.writeHead(301, { Location: "/places" + url.pathname.slice("/towns".length) + url.search });
    res.end();
    return;
  }

  // /places is the generated towns page (netlify.toml rewrites it the same way).
  if (url.pathname === "/places") {
    const townsFile = path.join(ROOT, "places", "index.html");
    const file = fs.existsSync(townsFile) ? townsFile : path.join(ROOT, "app.html");
    if (!fs.existsSync(file)) { send(res, 404, "App not found"); return; }
    sendAppHtml(res, file);
    return;
  }

  // Mirrors netlify.toml's /places/:town/<category>/ rewrites: a town category with no generated page (the town has
  // no place in it) is still the app, which shows its empty state. A page that exists is served as a file.
  if (/^\/places\/[a-z0-9-]+\/(pubs|cafes|restaurants|shops|history|walks|nearby)\/?$/.test(url.pathname)
    && !fs.existsSync(path.join(ROOT, url.pathname, "index.html"))) {
    const appFile = path.join(ROOT, "app.html");
    if (!fs.existsSync(appFile)) { send(res, 404, "App not found"); return; }
    sendAppHtml(res, appFile);
    return;
  }

  // Mirrors netlify.toml's /sign/:id redirects: a trail sign's address leads to its walk as a sign arrival.
  const sign = /^\/sign\/([a-z0-9-]+)\/?$/.exec(url.pathname);
  if (sign) {
    res.writeHead(302, { Location: `/walks/${sign[1]}?from=sign`, "Cache-Control": "no-store" });
    res.end();
    return;
  }

  // Mirrors netlify.toml's redirect of a renamed walk.
  if (/^\/walks\/pollard-trees-trail\/?$/.test(url.pathname)) {
    res.writeHead(301, { Location: `/walks/veteran-tree-walk${url.search}`, "Cache-Control": "no-store" });
    res.end();
    return;
  }

  // Mirrors netlify.toml's /walks/:id rewrites: a walk's generated page is served as the file; a walk with no page is the app shell.
  if (/^\/walks\/[^/]+\/?$/.test(url.pathname)) {
    const walkFile = path.join(ROOT, "walks", url.pathname.split("/")[2], "index.html");
    if (/^[a-z0-9-]+$/.test(url.pathname.split("/")[2]) && fs.existsSync(walkFile)) { sendAppHtml(res, walkFile); return; }
    const appFile = path.join(ROOT, "app.html");
    if (!fs.existsSync(appFile)) { send(res, 404, "App not found"); return; }
    sendAppHtml(res, appFile);
    return;
  }

  // Mirrors netlify.toml: bare /plaques is the Nearby plaques list, and /plaques/<slug>/ is the generated page (the app shell when it has none).
  if (url.pathname === "/plaques" || url.pathname === "/plaques/") {
    res.writeHead(301, { Location: `/nearby/plaques/${url.search}`, "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (/^\/plaques\/[^/]+\/?$/.test(url.pathname)) {
    const plaqueSlug = url.pathname.split("/")[2];
    const plaqueFile = path.join(ROOT, "plaques", plaqueSlug, "index.html");
    if (/^[a-z0-9-]+$/.test(plaqueSlug) && fs.existsSync(plaqueFile)) { sendAppHtml(res, plaqueFile); return; }
    const appFile = path.join(ROOT, "app.html");
    if (!fs.existsSync(appFile)) { send(res, 404, "App not found"); return; }
    sendAppHtml(res, appFile);
    return;
  }

  // Mirrors netlify.toml's /walks -> the generated page with the walk list, falling back to app.html until it is built.
  if (url.pathname === "/walks" || url.pathname === "/walks/") {
    const walksFile = path.join(ROOT, "walks-index.html");
    const file = fs.existsSync(walksFile) ? walksFile : path.join(ROOT, "app.html");
    if (!fs.existsSync(file)) { send(res, 404, "App not found"); return; }
    sendAppHtml(res, file);
    return;
  }

  if (["/nearby/search", "/nearby/filter", "/settings", "/feedback", "/community"].includes(url.pathname)) {
    const appFile = path.join(ROOT, "app.html");
    if (!fs.existsSync(appFile)) { send(res, 404, "App not found"); return; }
    sendAppHtml(res, appFile);
    return;
  }

  // Mirrors netlify.toml's /beta/* -> /beta.html rewrite: the standalone beta sign-in page (ungated).
  if (url.pathname.startsWith("/beta/")) {
    const betaFile = path.join(ROOT, "beta.html");
    if (!fs.existsSync(betaFile)) { send(res, 404, "Beta page not found"); return; }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    fs.createReadStream(betaFile).pipe(res);
    return;
  }

  if (url.pathname === "/admin") {
    const adminFile = path.join(ROOT, "admin.html");
    if (!fs.existsSync(adminFile)) { send(res, 404, "Admin not found"); return; }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    fs.createReadStream(adminFile).pipe(res);
    return;
  }

  // Community reports/overlay: same function modules Netlify runs, with the request body passed
  // through (the generic proxy below only forwards the query string).
  const COMMUNITY_FUNCTION_ROUTES = {
    "/api/community/report": "community-report",
    "/api/community/overlay": "community-overlay",
    "/api/community/leaderboard": "community-leaderboard",
    "/api/community/name": "community-name",
    "/api/community/validate": "community-validate",
    "/api/community/rebuild": "community-rebuild",
    "/api/community/delete": "community-delete",
    "/reports/tree-report": "tree-report",
    "/reports/tree-report/": "tree-report",
    "/api/auth/login": "auth-login",
    "/api/auth/callback": "auth-callback",
    "/api/auth/me": "auth-me",
    "/api/auth/link": "auth-link",
    "/api/auth/delete-account": "auth-delete-account",
    "/api/auth/logout": "auth-logout",
    "/api/features": "features",
    "/api/beta/codes": "beta-codes",
    "/api/beta/redeem": "beta-redeem",
    // Tracking runs the real function too; with no Blobs context it falls back to data/tracking/*.ndjson.
    "/api/track": "track",
    "/api/admin/tracks": "track",
    "/api/admin/me": "admin-me",
    "/api/admin/reports": "admin-reports",
    "/api/admin/feedback": "admin-feedback",
    "/api/admin/logout": "admin-logout",
  };
  // E2E only (set by playwright.config.js, never deployed): the real function answers "off" to everyone but a signed-in
  // beta member, so specs that do not mock /api/features would lose Community. A spec that needs it off must mock the endpoint; a stored seed is overwritten by this answer.
  if (process.env.E2E_COMMUNITY_OPEN === "1" && url.pathname === "/api/features" && req.method === "GET") {
    send(res, 200, JSON.stringify({ community: true }), "application/json; charset=utf-8");
    return;
  }
  if (COMMUNITY_FUNCTION_ROUTES[url.pathname]) {
    const fnName = COMMUNITY_FUNCTION_ROUTES[url.pathname];
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const fn = require(path.join(ROOT, "netlify", "functions", fnName + ".js"));
      fn.handler({ httpMethod: req.method, headers: req.headers, queryStringParameters: Object.fromEntries(url.searchParams), body })
        .then((result) => {
          // Redirects set cookies through multiValueHeaders, which the headers object alone would drop.
          const headers = { ...(result.headers || { "Content-Type": "application/json" }) };
          for (const [name, values] of Object.entries(result.multiValueHeaders || {})) headers[name] = values;
          res.writeHead(result.statusCode, headers);
          res.end(result.body || "");
        })
        .catch((err) => send(res, 500, JSON.stringify({ error: String(err.message) }), "application/json; charset=utf-8"));
    });
    return;
  }

  // Proxy Netlify functions locally
  if (url.pathname.startsWith("/.netlify/functions/")) {
    const fnName = url.pathname.replace("/.netlify/functions/", "");
    const fnPath = path.join(ROOT, "netlify", "functions", fnName + ".js");
    const resolved = path.resolve(fnPath);
    if (!isInside(path.join(ROOT, "netlify", "functions"), resolved)) {
      send(res, 403, "Forbidden");
      return;
    }
    // Forward the request body and headers like Netlify does (a POST function such as
    // report-missing-data reads both), once the whole body has arrived.
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      try {
        // Clear require cache so changes are picked up on restart
        delete require.cache[require.resolve(resolved)];
        const fn = require(resolved);
        const qs = Object.fromEntries(url.searchParams.entries());
        fn.handler({ httpMethod: req.method, headers: req.headers, queryStringParameters: qs, body })
          .then((result) => {
            res.writeHead(result.statusCode, result.headers || { "Content-Type": "application/json" });
            res.end(result.body || "");
          })
          .catch((err) => {
            send(res, 500, JSON.stringify({ error: String(err.message) }), "application/json; charset=utf-8");
          });
      } catch (err) {
        send(res, 500, JSON.stringify({ error: String(err.message) }), "application/json; charset=utf-8");
      }
    });
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, "Method not allowed");
    return;
  }

  handleStatic(req, res, url);
}

if (require.main === module) {
  // Deliberately all interfaces: phone testing over the LAN relies on it; the dotfile denylist removes the exposure.
  server.listen(PORT, () => {
    // PORT=0 asks the system for a free port (the unit tests do), so say which one it gave.
    console.log(`Forest Finds server running at http://localhost:${server.address().port}`);
    if (process.env.ADMIN_SUBJECTS) {
      console.log(`Admin dashboard: http://localhost:${server.address().port}/admin  (Auth0 sign-in for ADMIN_SUBJECTS ✓)`);
    } else if (ADMIN_PASSWORD) {
      console.log(`Admin dashboard: Auth0 sign-in disabled (set ADMIN_SUBJECTS); admin API open to scripts with the password`);
    } else {
      console.log(`Admin dashboard: disabled — set ADMIN_SUBJECTS (and the AUTH0_* vars) in .env to enable`);
    }
  });
}

module.exports = { _private: { injectDevTools, injectDevFlag, injectLocalServiceWorkerOptIn }, server };
