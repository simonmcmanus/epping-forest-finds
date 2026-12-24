/**
 * A fake of the deployed community store (Netlify Blobs), which is eventually consistent: a new key is readable at
 * once, but once a key has been read, an update to it keeps returning the old value (here: for the rest of the test).
 * putIfNew is atomic. `getLatest` is the deployed store's uncached read, which is never stale.
 *
 * `cachedMisses` lists key prefixes for which a read that found nothing is cached too: `get` keeps answering
 * "nothing there" after the key is written. Only the named prefixes, as most flows rely on a new key being readable.
 */

"use strict";

function staleStore(initial = {}, { cachedMisses = [] } = {}) {
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const data = new Map(Object.entries(initial));
  const read = new Set();
  const stale = new Map();
  const missed = new Set();
  return {
    async get(key) {
      if (missed.has(key)) return null;
      const value = stale.has(key) ? stale.get(key) : data.get(key);
      if (value === undefined) {
        if (cachedMisses.some((prefix) => key.startsWith(prefix))) missed.add(key);
        return null;
      }
      read.add(key);
      return copy(value);
    },
    async getStrict(key) { return this.get(key); },
    async getLatest(key) { return data.has(key) ? copy(data.get(key)) : null; },
    async put(key, value) {
      if (data.has(key) && read.has(key) && !stale.has(key)) stale.set(key, data.get(key));
      data.set(key, copy(value));
    },
    async delete(key) { data.delete(key); read.delete(key); stale.delete(key); missed.delete(key); },
    async putIfNew(key, value) {
      if (data.has(key)) return false;
      data.set(key, copy(value));
      return true;
    },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

module.exports = { staleStore };
