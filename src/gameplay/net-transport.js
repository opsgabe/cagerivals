// The wire for online fights: a direct WebRTC link between the two browsers. The signalling relay (api/signal.js)
// only carries the handshake; once the link is up, fight traffic never touches a server.
//
//   const net = createPeerTransport({ signalUrl: '/api/signal', room: 'ABC346', role: 'host' });
//   await net.ready;                       // resolves when the link is open, rejects on timeout
//   net.send('snap', {...});               // 'snap': newest wins, may drop. 'evt': reliable and in order
//   net.onMessage((kind, msg) => ...);
//   net.onClose(() => ...); net.close();
//
// iceServers: [] works on one machine or one network. Across the internet browsers need a STUN server to learn their
// public address, and a TURN server behind strict firewalls. loadIceServers asks the deployed relay (api/ice.js) for them:
// Google's public STUN always, plus a TURN relay when its address and key are set in the host's environment settings (never in
// the repository). If the relay cannot be reached it falls back to the public STUN alone.
import { RECONNECT_GRACE_SECONDS } from '../services/config.js';

export const PUBLIC_STUN = [{ urls: 'stun:stun.l.google.com:19302' }];
export async function loadIceServers(url = '/api/ice', fetchImpl = fetch) {
  try {
    const res = await fetchImpl(url, { cache: 'no-store' });
    const { iceServers } = await res.json();
    return Array.isArray(iceServers) && iceServers.length ? iceServers : PUBLIC_STUN;
  } catch { return PUBLIC_STUN; }
}

const POLL_MS = 350, CONNECT_TIMEOUT_MS = 30000;
// A slow uplink queues snapshots in the channel and every queued one adds delay: past about 3 snapshots (3.4 KB each) the newest
// replaces the backlog, so the link carries what it can and the delay stays bounded. 'evt' is reliable and is never dropped.
export const SNAP_BACKLOG_BYTES = 12000;

// ready rejects with err.code 'timeout' (nobody came in time) or 'failed' (the two found each other but no route between their
// networks worked, which a TURN relay fixes). An open link that drops ('disconnected') is given graceMs to come back by itself
// before it closes: a short network blip no longer ends the fight.
export function createPeerTransport({ signalUrl, room, role, iceServers = [], fetchImpl = fetch, RTC = globalThis.RTCPeerConnection, timeoutMs = CONNECT_TIMEOUT_MS, graceMs = RECONNECT_GRACE_SECONDS * 1000 }) {
  if (!RTC) throw new Error('This browser has no WebRTC');
  const pc = new RTC({ iceServers });
  const handlers = new Set(), closers = new Set();
  const chans = {};
  let closed = false, opened = false, outbox = [], pollTimer = null, haveRemote = false, graceTimer = null;
  const pendingIce = [];

  let markOpen, fail;
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail('timeout'), timeoutMs);
    markOpen = () => { opened = true; clearTimeout(timer); resolve(transport); };
    fail = (code) => { if (opened) return; clearTimeout(timer); close(); reject(Object.assign(new Error('Could not connect to the other player'), { code })); };
  });
  ready.catch(() => {});

  const wire = (channel, kind) => {
    chans[kind] = channel;
    channel.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } for (const h of handlers) h(kind, m); };
    channel.onopen = () => { if (chans.snap?.readyState === 'open' && chans.evt?.readyState === 'open') { stopPolling(); markOpen(); } };
    channel.onclose = () => close();
  };

  pc.onicecandidate = e => { if (e.candidate) outbox.push({ t: 'ice', c: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    const state = pc.connectionState;
    if (state === 'connected') { clearTimeout(graceTimer); graceTimer = null; } // back after a blip
    else if (state === 'failed' || state === 'closed') { if (opened) close(); else fail('failed'); }
    else if (state === 'disconnected' && opened && !graceTimer) graceTimer = setTimeout(close, graceMs);
  };

  if (role === 'host') {
    wire(pc.createDataChannel('evt', { ordered: true }), 'evt');
    wire(pc.createDataChannel('snap', { ordered: false, maxRetransmits: 0 }), 'snap');
    pc.createOffer().then(o => pc.setLocalDescription(o)).then(() => outbox.push({ t: 'offer', d: pc.localDescription.toJSON() }));
  } else {
    pc.ondatachannel = e => wire(e.channel, e.channel.label);
  }

  async function onSignal(m) {
    if (m.t === 'offer' && role === 'guest') {
      await pc.setRemoteDescription(m.d); haveRemote = true;
      await pc.setLocalDescription(await pc.createAnswer());
      outbox.push({ t: 'answer', d: pc.localDescription.toJSON() });
    } else if (m.t === 'answer' && role === 'host') {
      await pc.setRemoteDescription(m.d); haveRemote = true;
    } else if (m.t === 'ice') {
      if (haveRemote) await pc.addIceCandidate(m.c).catch(() => {}); else pendingIce.push(m.c);
      return;
    }
    while (haveRemote && pendingIce.length) await pc.addIceCandidate(pendingIce.shift()).catch(() => {});
  }

  async function poll() {
    if (closed || opened) return;
    const send = outbox; outbox = [];
    try {
      const res = await fetchImpl(signalUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room, role, send }) });
      const body = await res.json();
      if (!body.ok) throw new Error(body.error || 'signal failed');
      for (const m of body.msgs) await onSignal(m);
    } catch (e) {
      outbox = send.concat(outbox); // keep them for the next round
    }
    if (!closed && !opened) pollTimer = setTimeout(poll, POLL_MS);
  }
  const stopPolling = () => clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, 0);

  function close() {
    if (closed) return;
    closed = true; stopPolling(); clearTimeout(graceTimer);
    try { pc.close(); } catch { /* already closed */ }
    for (const f of closers) f();
  }

  const transport = {
    role, ready,
    send(kind, msg) {
      const ch = chans[kind];
      if (!ch || ch.readyState !== 'open') return false;
      if (kind === 'snap' && ch.bufferedAmount > SNAP_BACKLOG_BYTES) return false;
      ch.send(JSON.stringify(msg)); return true;
    },
    onMessage(fn) { handlers.add(fn); return () => handlers.delete(fn); },
    onClose(fn) { closers.add(fn); return () => closers.delete(fn); },
    close,
    get open() { return opened && !closed; },
  };
  return transport;
}
