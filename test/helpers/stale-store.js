/**
 * A fake of the deployed community store (Netlify Blobs), which is eventually consistent: a new key is readable at
 * once, but once a key has been read, an update to it keeps returning the old value (here: for the rest of the test).
 * putIfNew is atomic.
 */

"use strict";

function staleStore(initial = {}) {
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const data = new Map(Object.entries(initial));
  const read = new Set();
  const stale = new Map();
  return {
    async get(key) {
      const value = stale.has(key) ? stale.get(key) : data.get(key);
      if (value === undefined) return null;
      read.add(key);
      return copy(value);
    },
    async getStrict(key) { return this.get(key); },
    async put(key, value) {
      if (data.has(key) && read.has(key) && !stale.has(key)) stale.set(key, data.get(key));
      data.set(key, copy(value));
    },
    async delete(key) { data.delete(key); read.delete(key); stale.delete(key); },
    async putIfNew(key, value) {
      if (data.has(key)) return false;
      data.set(key, copy(value));
      return true;
    },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

module.exports = { staleStore };
