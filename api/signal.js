// Signalling relay for online fights. The two browsers use it only to find each other (offer, answer, network
// candidates): a few requests per match. The fight itself then flows directly between them over WebRTC.
//
//   POST /api/signal   { room, role: 'host'|'guest', send: [message, ...] }
//   -> { ok: true, msgs: [message, ...] }   everything the other side sent since the last call
//
// Rooms are the 6-character codes from src/services/config.js; nothing is kept longer than TTL seconds.
'use strict';
const { memoryStore, storeFromEnv } = require('./_store.js');

const TTL = 600, MAX_MSGS = 40, MAX_BYTES = 8000;
const CODE = /^[A-HJKMNP-RT-Y346789]{6}$/; // ROOM_CODE_ALPHABET
const shared = { store: null };

function handle(store) {
  return async (req, res) => {
    const send = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
    if (req.method !== 'POST') return send(405, { ok: false, error: 'POST only' });
    let body = req.body;
    if (body === undefined) { // plain node server: read the stream
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > 65536) return send(413, { ok: false, error: 'too large' }); chunks.push(c); }
      try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { return send(400, { ok: false, error: 'bad json' }); }
    }
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return send(400, { ok: false, error: 'bad json' }); } }
    const { room, role, send: out = [] } = body ?? {};
    if (!CODE.test(String(room))) return send(400, { ok: false, error: 'bad room' });
    if (role !== 'host' && role !== 'guest') return send(400, { ok: false, error: 'bad role' });
    if (!Array.isArray(out) || out.length > MAX_MSGS) return send(400, { ok: false, error: 'bad messages' });
    const items = out.map(m => JSON.stringify(m));
    if (items.some(s => s.length > MAX_BYTES)) return send(400, { ok: false, error: 'message too large' });
    const other = role === 'host' ? 'guest' : 'host';
    try {
      if (items.length) await store.push(`sig:${room}:${other}`, items, TTL);
      const msgs = (await store.drain(`sig:${room}:${role}`)).map(s => JSON.parse(s));
      send(200, { ok: true, msgs });
    } catch (e) {
      send(503, { ok: false, error: 'store unavailable' });
    }
  };
}

module.exports = async (req, res) => {
  shared.store ??= storeFromEnv() ?? memoryStore(); // without credentials (local runs) it keeps messages in memory
  return handle(shared.store)(req, res);
};
module.exports.handle = handle;
