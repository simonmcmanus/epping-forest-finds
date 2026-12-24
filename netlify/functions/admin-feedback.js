// GET /api/admin/feedback   The open feedback and place reports (GitHub issues labelled user-report) for the admin
// dashboard's Feedback page. Admin only (Bearer password, or the signed-in dashboard's cookie with
// X-Requested-With: admin); 401 otherwise.
//
// 200 { items: [{ number, title, kind, createdAt, comments, url }], capped }, newest first. Fields are copied by
// name: an issue's body can hold the reporter's position, so it is never returned, and neither is the token or
// anything GitHub said when a request fails. `capped` is true when there are more issues than were read.
const { isAdminRequest } = require("./lib/admin-auth");

const DEFAULT_REPO = "simonmcmanus/epping-forest-finds";
const PER_PAGE = 100;
const MAX_PAGES = 3;
const TIMEOUT_MS = 8000;
const KIND_LABELS = ["place-check", "feature-request", "location-issue", "missing-data", "feedback"];

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const respond = (statusCode, body) => ({ statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) });

// The same settings report-missing-data.js files issues with.
function githubToken(env) {
  const token = env.GITHUB_TOKEN || env.GH_TOKEN || env.GITHUB_FINE_GRAINED_TOKEN || env.GITHUB_PAT;
  return typeof token === "string" ? token.trim().replace(/^['"]|['"]$/g, "") : "";
}

function itemOf(issue) {
  const labels = (Array.isArray(issue.labels) ? issue.labels : []).map((l) => (typeof l === "string" ? l : l && l.name));
  return {
    number: Number(issue.number),
    title: String(issue.title || ""),
    kind: KIND_LABELS.find((k) => labels.includes(k)) || "other",
    createdAt: String(issue.created_at || ""),
    comments: Number(issue.comments) || 0,
    url: String(issue.html_url || ""),
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "GET") return { statusCode: 405, headers: { ...JSON_HEADERS, Allow: "GET" }, body: JSON.stringify({ error: "Method not allowed" }) };
  if (!isAdminRequest(event, process.env.ADMIN_PASSWORD || "")) return respond(401, { error: "Unauthorized" });
  const token = githubToken(process.env);
  if (!token) {
    console.error("admin-feedback: no GitHub token is configured (GITHUB_TOKEN)");
    return respond(503, { error: "Could not load the feedback" });
  }
  const repo = process.env.GITHUB_REPO || DEFAULT_REPO;
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "forest-finds-admin" };
  try {
    const items = [];
    let capped = false;
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const answer = await fetch(`https://api.github.com/repos/${repo}/issues?labels=user-report&state=open&sort=created&direction=desc&per_page=${PER_PAGE}&page=${page}`, { headers, signal });
      if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
      const list = await answer.json();
      if (!Array.isArray(list)) throw new Error("GitHub sent no list");
      // The issues endpoint also lists pull requests.
      items.push(...list.filter((issue) => issue && !issue.pull_request).map(itemOf));
      if (list.length < PER_PAGE) break;
      capped = page === MAX_PAGES;
    }
    return respond(200, { items, capped });
  } catch (error) {
    console.error(`admin-feedback: ${error && error.message}`);
    return respond(502, { error: "Could not load the feedback" });
  }
};
