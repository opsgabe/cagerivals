// Quick Play pairing: two players who press Quick Play at about the same time get the same room code and opposite roles.
//
//   POST /api/match   { id }   (id: a random string the browser made, 8 to 40 characters)
//   -> { ok: true, paired: false }                       keep asking, about once a second
//   -> { ok: true, paired: true, room, role }            connect to /api/signal with this room and role
//
// A waiting player stays in the queue for WAIT_SECONDS; a player who stops asking drops out by itself.
'use strict';
const { memoryStore, storeFromEnv } = require('./_store.js');

const WAIT_SECONDS = 10, ALPHABET = 'ABCDEFGHJKMNPQRTUVWXY346789'; // ROOM_CODE_ALPHABET in src/services/config.js (tools/tests/net.test.mjs checks)
const ID = /^[A-Za-z0-9_-]{8,40}$/;
const shared = { store: null };

const newRoom = () => Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');

function handle(store, now = () => Date.now()) {
  return async (req, res) => {
    const send = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
    if (req.method !== 'POST') return send(405, { ok: false, error: 'POST only' });
    let body = req.body;
    if (body === undefined) {
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > 4096) return send(413, { ok: false, error: 'too large' }); chunks.push(c); }
      try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { return send(400, { ok: false, error: 'bad json' }); }
    }
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return send(400, { ok: false, error: 'bad json' }); } }
    const id = body?.id;
    if (!ID.test(String(id))) return send(400, { ok: false, error: 'bad id' });
    try {
      // Someone paired with us since the last ask?
      const told = await store.drain(`mm:to:${id}`);
      if (told.length) {
        // An ask that crossed the pairing (it found neither the news nor the queue) put this player back in the queue: take that
        // entry out, or a third player is paired with someone who has already gone and waits for nobody.
        const queue = await store.drain('mm:queue'), keep = queue.filter(s => JSON.parse(s).id !== id);
        if (keep.length) await store.push('mm:queue', keep, WAIT_SECONDS * 2);
        return send(200, { ok: true, paired: true, ...JSON.parse(told[told.length - 1]) });
      }
      // Take the whole queue (one atomic step), pair with the first other player still asking, put the rest back.
      const queue = (await store.drain('mm:queue')).map(s => JSON.parse(s)).filter(e => now() - e.at < WAIT_SECONDS * 1000);
      const other = queue.find(e => e.id !== id);
      const keep = queue.filter(e => e !== other && e.id !== id);
      let paired = null;
      if (other) {
        const room = newRoom();
        await store.push(`mm:to:${other.id}`, [JSON.stringify({ room, role: 'host' })], WAIT_SECONDS * 2);
        paired = { room, role: 'guest' };
      } else keep.push({ id, at: now() });
      if (keep.length) await store.push('mm:queue', keep.map(e => JSON.stringify(e)), WAIT_SECONDS * 2);
      send(200, paired ? { ok: true, paired: true, ...paired } : { ok: true, paired: false });
    } catch {
      send(503, { ok: false, error: 'store unavailable' });
    }
  };
}

module.exports = async (req, res) => {
  shared.store ??= storeFromEnv() ?? memoryStore();
  return handle(shared.store)(req, res);
};
module.exports.handle = handle;
module.exports.ALPHABET = ALPHABET;
