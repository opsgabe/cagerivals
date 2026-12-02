// A direct connection between two players' browsers (WebRTC data channel, through PeerJS).
//
// The players' browsers talk straight to each other; a free public PeerJS server only introduces them
// (it passes the room code and connection details, no game data). The host picks a four-letter room code
// and the guest types it in.
//
//   const link = await hostRoom({ onStatus });     // link.code is the room code to share
//   const link = await joinRoom(code, { onStatus });
//   link.send(msg); link.onMessage(cb); link.onClose(cb); link.rtt(); link.close();
//
// For testing: ?signal=host:port uses a local PeerJS server instead of the public one, and ?lag=ms delays
// every message this browser receives by that many milliseconds.

const PEERJS_URL = new URL('../vendor/peerjs/peerjs.min.js', import.meta.url).href;
const ROOM_PREFIX = 'cagerivals-';
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I to mix up
const CONNECT_TIMEOUT = 20000;
const PING_EVERY = 1000;

let peerjsLoad = null;
function loadPeerJs() {
  if (window.Peer) return Promise.resolve(window.Peer);
  peerjsLoad ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = PEERJS_URL;
    script.onload = () => resolve(window.Peer);
    script.onerror = () => { peerjsLoad = null; reject(new Error('Could not load the networking library')); };
    document.head.append(script);
  });
  return peerjsLoad;
}

const params = new URLSearchParams(location.search);
function peerOptions() {
  const signal = params.get('signal');
  const options = { debug: 0 }; // errors are shown in the panel instead
  if (signal) {
    const [host, port] = signal.split(':');
    Object.assign(options, { host, port: Number(port) || 9000, path: '/', secure: location.protocol === 'https:' });
  }
  return options;
}
const LAG = Number(params.get('lag')) || 0;

export const normalizeCode = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
const randomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => CODE_LETTERS[b % CODE_LETTERS.length]).join('');

const ERRORS = {
  'peer-unavailable': 'No game with that code. Check the code, and that the host is still waiting.',
  'network': 'Could not reach the matchmaking server. Check the internet connection.',
  'server-error': 'The matchmaking server had a problem. Try again in a moment.',
  'socket-error': 'Lost the connection to the matchmaking server.',
  'browser-incompatible': 'This browser cannot make direct connections (WebRTC).',
  'webrtc': 'The direct connection failed. Some school or work networks block it.',
};
const explain = (err) => new Error(ERRORS[err?.type] ?? err?.message ?? String(err));

// Wraps an open PeerJS DataConnection: ordered, reliable messages, a ping every second, and clean shutdown.
function wrap(peer, conn, code, role) {
  const messageHandlers = new Set();
  const closeHandlers = new Set();
  let rtt = 0;
  let closed = false;

  const deliver = (msg) => {
    if (msg?.t === 'ping') { conn.send({ t: 'pong', s: msg.s }); return; }
    if (msg?.t === 'pong') { const sample = performance.now() - msg.s; rtt = rtt ? rtt * 0.8 + sample * 0.2 : sample; return; }
    if (msg?.t === 'bye') { finish('The other player left.'); return; }
    for (const cb of messageHandlers) cb(msg);
  };
  conn.on('data', (msg) => (LAG ? setTimeout(() => deliver(msg), LAG) : deliver(msg)));

  const pinger = setInterval(() => { if (conn.open) conn.send({ t: 'ping', s: performance.now() }); }, PING_EVERY);
  conn.send({ t: 'ping', s: performance.now() });

  function finish(reason) {
    if (closed) return;
    closed = true;
    clearInterval(pinger);
    removeEventListener('pagehide', onLeave);
    try { conn.close(); } catch { /* already closed */ }
    try { peer.destroy(); } catch { /* already gone */ }
    for (const cb of closeHandlers) cb(reason);
  }
  conn.on('close', () => finish('The connection closed.'));
  conn.on('error', (err) => finish(explain(err).message));
  peer.on('error', (err) => finish(explain(err).message));
  // Closing the tab: tell the other player straight away instead of letting the connection time out.
  const onLeave = () => { try { conn.send({ t: 'bye' }); } catch { /* closing anyway */ } };
  addEventListener('pagehide', onLeave);

  return {
    code,
    role,
    send(msg) { if (!closed && conn.open) conn.send(msg); },
    onMessage(cb) { messageHandlers.add(cb); return () => messageHandlers.delete(cb); },
    onClose(cb) { closeHandlers.add(cb); return () => closeHandlers.delete(cb); },
    rtt: () => rtt + LAG * 2,
    get open() { return !closed; },
    close() { onLeave(); setTimeout(() => finish('You left the game.'), 50); },
  };
}

// Waits for `promise`, giving up after CONNECT_TIMEOUT; `cancel` is called on failure.
function withTimeout(promise, cancel, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), CONNECT_TIMEOUT); }),
  ]).finally(() => clearTimeout(timer)).catch((err) => { cancel(); throw err; });
}

// Host: claim a free room code, then wait (as long as it takes) for one guest.
// Returns { code, ready }: show the code at once; `ready` resolves to the link when a guest has joined.
export async function hostRoom({ onStatus = () => {} } = {}) {
  const Peer = await loadPeerJs();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    onStatus('Creating a game...');
    const peer = new Peer(ROOM_PREFIX + code, peerOptions());
    const opened = await withTimeout(new Promise((resolve, reject) => {
      peer.on('open', () => resolve(true));
      peer.on('error', (err) => (err.type === 'unavailable-id' ? resolve(false) : reject(explain(err))));
    }), () => peer.destroy(), 'The matchmaking server did not answer. Try again.');
    if (!opened) { peer.destroy(); continue; } // that code is taken: pick another
    const ready = new Promise((resolve, reject) => {
      // The first guest gets 'hello' and the game; anyone after that gets 'full'.
      peer.on('connection', (conn) => {
        if (peer.__taken) { conn.on('open', () => { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 500); }); return; }
        peer.__taken = true;
        conn.on('open', () => { conn.send({ t: 'hello' }); resolve(wrap(peer, conn, code, 'host')); });
      });
      peer.on('error', (err) => reject(explain(err)));
      peer.on('disconnected', () => { if (!peer.__taken) peer.reconnect(); }); // keep the code while waiting
    });
    ready.cancel = () => peer.destroy();
    return { code, ready };
  }
  throw new Error('Could not get a room code. Try again.');
}

// Guest: connect to the host with this room code.
export async function joinRoom(rawCode, { onStatus = () => {} } = {}) {
  const code = normalizeCode(rawCode);
  if (code.length !== 4) throw new Error('Room codes are 4 letters or numbers.');
  const Peer = await loadPeerJs();
  onStatus('Connecting...');
  const peer = new Peer(peerOptions());
  return withTimeout(new Promise((resolve, reject) => {
    peer.on('error', (err) => reject(explain(err)));
    peer.on('open', () => {
      const conn = peer.connect(ROOM_PREFIX + code, { reliable: true, serialization: 'json' });
      // Joined only once the host says hello; a full room says so instead.
      const answer = (msg) => {
        if (msg?.t === 'hello') { conn.off('data', answer); resolve(wrap(peer, conn, code, 'guest')); }
        if (msg?.t === 'full') { conn.off('data', answer); reject(new Error('That game already has two players.')); }
      };
      conn.on('data', answer);
      conn.on('error', (err) => reject(explain(err)));
    });
  }), () => peer.destroy(), 'Could not connect. The other player may be on a network that blocks direct connections.');
}
