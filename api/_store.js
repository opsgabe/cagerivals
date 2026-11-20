// Where the relay keeps the few signalling messages of a room. Two backends behind one shape:
//   push(key, items, ttlSeconds)   append JSON strings to a list
//   drain(key)                     take every item out of the list, oldest first
// Memory is for local tests; Upstash Redis (REST) is for the deployed relay. The credentials come from the
// host's environment settings and are never in the repository.
'use strict';

function memoryStore(now = () => Date.now()) {
  const lists = new Map(); // key -> { items, expires }
  const live = key => {
    const e = lists.get(key);
    if (e && e.expires < now()) { lists.delete(key); return null; }
    return e ?? null;
  };
  return {
    async push(key, items, ttl) {
      const e = live(key) ?? { items: [], expires: 0 };
      e.items.push(...items); e.expires = now() + ttl * 1000; lists.set(key, e);
    },
    async drain(key) {
      const e = live(key); lists.delete(key);
      return e ? e.items : [];
    },
  };
}

function upstashStore(url, token, fetchImpl = fetch) {
  const run = async commands => {
    const res = await fetchImpl(`${url}/multi-exec`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(commands),
    });
    if (!res.ok) throw new Error(`store ${res.status}`);
    return res.json();
  };
  return {
    async push(key, items, ttl) { await run([['RPUSH', key, ...items], ['EXPIRE', key, String(ttl)]]); },
    async drain(key) {
      const out = await run([['LRANGE', key, '0', '-1'], ['DEL', key]]);
      return out?.[0]?.result ?? [];
    },
  };
}

function storeFromEnv(env = process.env) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL, token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  return url && token ? upstashStore(url, token) : null;
}

module.exports = { memoryStore, upstashStore, storeFromEnv };
