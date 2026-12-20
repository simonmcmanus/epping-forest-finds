// POST /api/auth/native-token {code, verifier} — the native app trades the one-time code from its custom-scheme
// redirect, plus the secret verifier whose SHA-256 it sent at login, for a bearer token. See spec/spec-native.md
// "Native sign-in (server)". Every failure is the same generic 400 so the endpoint is no oracle.
const crypto = require("crypto");
const auth = require("./lib/auth-session");
const { openStore, putIfNew } = require("./lib/community-store");
const { accountOf, accountKey } = require("./lib/community-account");
const { checkRateLimit, clientIp } = require("./lib/report-rate-limit");

let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
// Per client IP (set by Netlify, never by the caller), per hour, in the same store document style as the report
// limiter. A real sign-in makes exactly one exchange, so even a few retries after a flaky connection, or a whole
// household or volunteer group behind one address signing in together, stay far below 30; a loop guessing codes
// or verifiers hits the cap within seconds. Wrong guesses count too (the check runs before any verification).
// No per-device or site-wide scope: nothing the caller sends can be trusted as an identity, and a global cap would
// let one attacker lock every real sign-in out. If the limit store is unreachable the check is skipped: the
// single-use record below already fails closed on the same store.
const EXCHANGES_PER_IP_PER_HOUR = 30;
const RATE_KEY = "native-token-rate";
const refuse = () => reply(400, { error: "invalid_request" });

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return reply(405, { error: "POST only" });
  const config = auth.authConfig();
  if (!config) return refuse();
  try {
    const ip = clientIp(event);
    if (ip) {
      const limited = await checkRateLimit(getStore(event), { ip, limits: { perIp: EXCHANGES_PER_IP_PER_HOUR, perDevice: Number.MAX_SAFE_INTEGER, global: Number.MAX_SAFE_INTEGER }, key: RATE_KEY, failOpen: true });
      if (!limited.ok) return { ...reply(429, { error: "rate_limited" }), headers: { ...headers, "Retry-After": String(limited.retryAfter) } };
    }
    let input;
    try { input = JSON.parse(event.body || "{}"); } catch { return refuse(); }
    if (!input || typeof input.code !== "string" || typeof input.verifier !== "string") return refuse();
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(input.verifier)) return refuse();
    const payload = auth.verify(input.code, config.secret);
    if (!payload || payload.kind !== auth.NATIVE_CODE_KIND || typeof payload.sub !== "string" || !payload.sub
      || typeof payload.jti !== "string" || !payload.jti || typeof payload.challenge !== "string") return refuse();
    const expected = Buffer.from(payload.challenge);
    const given = Buffer.from(crypto.createHash("sha256").update(input.verifier).digest("base64url"));
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return refuse();
    // Burned only after the verifier checks out, so a wrong guess does not cost the real app its code. Unavailable store: fail closed.
    if (!(await putIfNew(getStore(event), auth.usedCodeKey(payload.jti), { exp: payload.exp }))) return refuse();
    const picture = auth.safePicture(payload.picture);
    const expiresAt = Date.now() + auth.SESSION_MS;
    const token = auth.sign({ kind: auth.NATIVE_KIND, sub: payload.sub, name: payload.name, ...(picture ? { picture } : {}), jti: crypto.randomBytes(16).toString("base64url"), exp: expiresAt }, config.secret);
    let accountId;
    try { accountId = await accountOf(getStore(event), { sub: payload.sub }); } catch { accountId = accountKey(payload.sub); }
    return reply(200, { token, name: payload.name, ...(picture ? { picture } : {}), account: accountId, expiresAt });
  } catch {
    return refuse();
  }
};
