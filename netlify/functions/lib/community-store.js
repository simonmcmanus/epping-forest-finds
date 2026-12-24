// Report ledger storage: Netlify Blobs when deployed, NDJSON-ish files under data/tracking/
// when running locally (same split as track.js). Store names are branch-scoped so preview
// deploys never mix with production.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { connectLambda, getStore } = require("@netlify/blobs");
const { isProductionDeploy } = require("./deploy-context");

const LOCAL_ROOT = path.join(__dirname, "..", "..", "..", "data", "tracking", "community");

function branchName(env = process.env) {
  return (env.BRANCH || "dev").toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 48) || "dev";
}

function communityStoreName(env = process.env) {
  if (isProductionDeploy(env)) return "community";
  return `community-${branchName(env)}`;
}

function communityLocalDir(env = process.env) {
  // Keep local development on the same branch boundary as deploy previews. In particular, do not
  // let a feature branch reuse the old shared `data/tracking/community` directory.
  const scope = isProductionDeploy(env) ? "production" : branchName(env);
  return path.join(LOCAL_ROOT, scope);
}

function useBlobs(event) {
  if (event && event.blobs) {
    const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    connectLambda({ ...event, headers });
    return true;
  }
  return Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY);
}

const decodeJson = (encoded) => {
  try { return JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) || {}; } catch { return {}; }
};

// A store whose reads are never stale, for read-modify-write and reads that must see a write just made. Strong reads need the uncached address (in the event
// for Lambda-compat functions, else in the environment) and throw without it, so otherwise the given store is used.
function strongStore(event, fallback) {
  const fromEvent = event && event.blobs ? decodeJson(event.blobs).url_uncached : undefined;
  const uncachedEdgeURL = fromEvent || decodeJson(process.env.NETLIFY_BLOBS_CONTEXT || "").uncachedEdgeURL;
  return uncachedEdgeURL ? getStore({ name: communityStoreName(), consistency: "strong", uncachedEdgeURL }) : fallback;
}

// Trailing JSON whitespace that differs per write. The etag comes from the content, so two writers saving the same
// value at once could otherwise both pass their condition.
const uniquePadding = () => Array.from(crypto.randomBytes(32), (byte) => (byte & 1 ? " " : "\t")).join("");

const backoff = (attempt, baseMs) => new Promise((resolve) => {
  setTimeout(resolve, Math.min(baseMs * 2 ** attempt, baseMs * 16) * (0.5 + Math.random() / 2));
});

function openStore(event) {
  if (useBlobs(event)) {
    const store = getStore(communityStoreName());
    const latest = strongStore(event, store);
    return {
      async get(key) { return store.get(key, { type: "json" }).catch(() => null); },
      // Unlike get, a storage failure throws instead of reading as "nothing there" (used by data deletion).
      async getStrict(key) { return store.get(key, { type: "json" }); },
      // Optional on a store: a strict read and a listing that include a write just made.
      async getLatest(key) { return latest.get(key, { type: "json" }); },
      async listLatest(prefix) { return (await latest.list({ prefix })).blobs.map((b) => b.key); },
      async put(key, value) { await store.setJSON(key, value); },
      async delete(key) { await store.delete(key); },
      // Atomic create: true if this call created the key, false if it already existed.
      async putIfNew(key, value) {
        // set, not setJSON: the client's setJSON drops the condition, so it would overwrite and report success.
        const result = await store.set(key, JSON.stringify(value), { onlyIfNew: true });
        // With a condition the client reads every non-412 answer, a failure included, as modified; only a write that
        // happened carries an etag.
        if (result && result.modified && !result.etag) throw new Error(`could not create ${key}`);
        return Boolean(result && result.modified);
      },
      // Compare-and-swap read-modify-write: fn gets the current value (or null) and returns the next one.
      // A concurrent writer makes the conditional write fail, so fn is re-run on the fresh value. It can also
      // be re-run on its own result (a write that landed unacknowledged), so it must tolerate that. Any other
      // failed write is not retried again here once the client gives up.
      async update(key, fn, { attempts = 10, baseDelayMs = 50 } = {}) {
        for (let i = 0; i < attempts; i++) {
          if (i) await backoff(i - 1, baseDelayMs);
          const current = await latest.getWithMetadata(key, { type: "json" });
          const next = await fn(current ? current.data : null);
          // `set`, because `setJSON` does not send the condition. Only a 412 answers not modified; any other
          // failure (already retried by the client where that helps) says modified but carries no etag.
          const result = await latest.set(key, JSON.stringify(next) + uniquePadding(), current && current.etag ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
          if (result && result.modified) {
            if (result.etag) return next;
            throw new Error(`could not update ${key}: the write failed`);
          }
        }
        throw new Error(`could not update ${key}: too much contention`);
      },
      async list(prefix) {
        const keys = [];
        let cursor;
        do {
          const page = await store.list({ prefix, ...(cursor ? { cursor } : {}) });
          keys.push(...page.blobs.map((b) => b.key));
          cursor = page.cursor;
        } while (cursor);
        return keys;
      },
      // The same keys one page at a time, so a caller that stops early never pulls the rest.
      async *pages(prefix) {
        for await (const page of store.list({ prefix, paginate: true })) yield page.blobs.map((b) => b.key);
      },
    };
  }
  const localDir = communityLocalDir();
  const file = (key) => path.join(localDir, key.replace(/[^A-Za-z0-9._-]/g, "_") + ".json");
  return {
    async get(key) {
      try { return JSON.parse(fs.readFileSync(file(key), "utf8")); } catch { return null; }
    },
    // A missing file is "nothing there"; an unreadable or corrupt one is a failure (used by data deletion).
    async getStrict(key) {
      try { return JSON.parse(fs.readFileSync(file(key), "utf8")); } catch (error) {
        if (error && error.code === "ENOENT") return null;
        throw error;
      }
    },
    async put(key, value) {
      fs.mkdirSync(localDir, { recursive: true });
      fs.writeFileSync(file(key), JSON.stringify(value));
    },
    async delete(key) {
      try { fs.unlinkSync(file(key)); } catch { /* already gone */ }
    },
    async putIfNew(key, value) {
      fs.mkdirSync(localDir, { recursive: true });
      try { fs.writeFileSync(file(key), JSON.stringify(value), { flag: "wx" }); return true; } catch (error) {
        if (error && error.code === "EEXIST") return false;
        throw error;
      }
    },
    // Local development is a single process and this body has no await, so read-modify-write is atomic.
    async update(key, fn) {
      let current = null;
      try { current = JSON.parse(fs.readFileSync(file(key), "utf8")); } catch { /* absent */ }
      const next = await fn(current);
      fs.mkdirSync(localDir, { recursive: true });
      fs.writeFileSync(file(key), JSON.stringify(next));
      return next;
    },
    async list(prefix) {
      const p = prefix.replace(/[^A-Za-z0-9._-]/g, "_");
      let names;
      try { names = fs.readdirSync(localDir); } catch (error) {
        if (error && error.code === "ENOENT") return []; // nothing written yet
        throw error;
      }
      return names.filter((n) => n.startsWith(p)).map((n) => n.replace(/\.json$/, ""));
    },
    async *pages(prefix) { yield await this.list(prefix); },
  };
}

// How many of a device's own reports `mine/<deviceId>` keeps for "My reports". Scores are counted from
// the ledger, not from this log, so the cap only limits how far back the list goes. Every report rewrites
// the whole log, so it stays bounded (about 250 KB at the cap).
const MINE_LOG_MAX = 1000;

// A read where a storage failure throws instead of reading as "nothing there". Anything that decides what a person
// has earned (the reward records, the paid-coin ledger, the register snapshot) reads through it: an empty answer
// that was really a failed read would be written back over their rewards. A store without getStrict is a test fake.
function readStrict(store, key) {
  return store.getStrict ? store.getStrict(key) : store.get(key);
}

// A strict read that includes a write just made, where the store offers one (`getLatest`). For re-reading a key
// that was read as missing earlier in the request, which an ordinary read can still serve as missing.
function readLatest(store, key) {
  return store.getLatest ? store.getLatest(key) : readStrict(store, key);
}

// Atomic helpers that use the store's own primitives and, for a store without them (older test fakes),
// fall back to read-then-write.
async function putIfNew(store, key, value) {
  if (typeof store.putIfNew === "function") return store.putIfNew(key, value);
  if (await store.get(key)) return false;
  await store.put(key, value);
  return true;
}

async function updateKey(store, key, fn, options) {
  if (typeof store.update === "function") return store.update(key, fn, options);
  const next = await fn(await store.get(key));
  await store.put(key, next);
  return next;
}

module.exports = { readStrict, readLatest, putIfNew, updateKey, openStore, MINE_LOG_MAX, branchName, communityStoreName, communityLocalDir };
