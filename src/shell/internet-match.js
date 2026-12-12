// Online fights between two computers, with no room service: Quick Play and join-by-code.
//
// Two players meet through the relay (api/match.js pairs Quick Play searchers; a code needs no pairing), connect directly
// with WebRTC (src/gameplay/net-transport.js), swap their fighters, and fight. The host's page runs the real fight and the
// guest's page draws it (src/gameplay/fight.js, docs/online-play.md). There are no rooms, rematch votes or records here.
//
//   const internet = createInternetMatch({ flow, hud, pauseMenu, resultPanel, getChoice, exit });
//   const search = internet.quick();          // { cancel(), found: Promise<{ room, role, quick: true } | null> }
//   internet.play({ room, role, name, quick });  // after a pairing (pass its quick along), or a code both players know
//   internet.newCode();                       // a fresh code for "Host a match"
//   internet.active                           // true from play() until the player is back at the Gym
//
// The fight's index 0 is always the host's fighter and index 1 the guest's, so the guest plays the blue corner, as in
// docs/online-play.md. The HUD and the result are turned around for the guest, so each player reads "You" for their own.

import { createPeerTransport, loadIceServers } from '../gameplay/net-transport.js';
import { ROOM_CODE_ALPHABET as ALPHABET } from '../services/config.js';

// A host waits for a friend to type the code; a guest, and both sides of a Quick Play pairing, only for the link.
const POLL_MS = 1000, JOIN_MS = 30000, HOST_WAIT_MS = 300000;
const NO_LINK = {
  failed: 'Your opponent was found, but your two networks could not connect. Try again, or from another network.',
  host: 'Nobody joined with your code in time. Host again and send the new code.',
  guest: 'Could not connect to the other player. Check the code, make sure they are still waiting, and try again.',
  quick: 'Could not connect to the opponent Quick Play found. Search again.',
};

const makeId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => ALPHABET[b % ALPHABET.length]).join('');

export function createInternetMatch({
  flow, hud, pauseMenu, resultPanel, getChoice, exit,
  matchUrl = '/api/match', signalUrl = '/api/signal', fetchImpl = (...a) => fetch(...a),
}) {
  let net = null, pending = null, mine = null, role = null, names = ['You', 'Opponent'], ended = false;

  const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPHABET[b % ALPHABET.length]).join('');

  // Looks for an opponent until `seconds` pass. found resolves to { room, role } or null (nobody, cancelled, or the relay is down).
  function quick(seconds = 8) {
    const id = makeId();
    let stop = false, timer = null, finish;
    const found = new Promise((resolve) => { finish = resolve; });
    const ask = async (until) => {
      if (stop) return finish(null);
      try {
        const res = await fetchImpl(matchUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }), cache: 'no-store' });
        const body = await res.json();
        if (body.ok && body.paired) return finish({ room: body.room, role: body.role, quick: true });
        if (!body.ok) return finish(null);
      } catch { return finish(null); }
      if (Date.now() >= until) return finish(null);
      timer = setTimeout(() => ask(until), POLL_MS);
    };
    ask(Date.now() + seconds * 1000);
    return { found, cancel() { stop = true; clearTimeout(timer); finish(null); } };
  }

  const once = (kind, match, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error('The other player did not answer.')); }, ms);
    const off = net.onMessage((k, m) => { if (k === kind && match(m)) { clearTimeout(timer); off(); resolve(m); } });
  });

  // Connects, swaps fighters, and starts the fight. Resolves false if it could not start (the page is back at the Gym).
  async function play({ room, role: myRole, name = 'You', quick = false }) {
    role = myRole; ended = false; mine = getChoice();
    const attempt = {};
    pending = attempt;
    try {
      const iceServers = await loadIceServers();
      if (pending !== attempt) return false; // left while the relay list loaded
      attempt.transport = createPeerTransport({ signalUrl, room, role, iceServers, timeoutMs: role === 'host' && !quick ? HOST_WAIT_MS : JOIN_MS });
      net = await attempt.transport.ready;
    } catch (e) {
      net = null;
      if (pending !== attempt) return false; // the player backed out: nothing to report
      pending = null;
      exit('gym', NO_LINK[e?.code === 'failed' ? 'failed' : quick ? 'quick' : role]);
      return false;
    }
    if (pending !== attempt) { close(); return false; }
    pending = null;
    const theirs = once('evt', (m) => m.t === 'pick', 15000);
    net.send('evt', { t: 'pick', choice: mine, name });
    let them;
    try { them = await theirs; } catch (e) { close(); exit('gym', e.message); return false; }
    const host = role === 'host';
    names = host ? [name, them.name || 'Opponent'] : [them.name || 'Opponent', name];
    const order = host ? [mine, them.choice] : [them.choice, mine];
    // The guest plays the blue corner and sees the fight from the host's side; the HUD names each player's own side.
    hud.setCorners(['red', 'blue']);
    hud.setFighterNames(names);
    pauseMenu.setMode('online');
    let iAmReady = false, theyAreReady = false, released = false;
    const release = () => { if (iAmReady && theyAreReady && !released) { released = true; flow.releaseOnlineStart(); } };
    net.onMessage((k, m) => { if (k === 'evt' && m.t === 'ready') { theyAreReady = true; release(); } });
    net.onClose(() => { if (!ended) over(null, 'Your opponent disconnected.'); });
    flow.startFight(order, {
      net,
      online: {
        opponentName: host ? names[1] : names[0],
        loadingText: 'Loading fighters...',
        onLoaded: () => { iAmReady = true; net?.send('evt', { t: 'ready' }); release(); },
        onFailed: () => { close(); exit('gym', 'The fight could not be loaded.'); },
        onOver: (info) => over(info),
      },
    });
    return true;
  }

  // The host's fight decides the result; the guest's own copy only draws it, so both read the host's state.
  function over(info, note = '') {
    if (ended) return;
    ended = true;
    const host = role === 'host';
    const state = info?.state, summary = info?.summary;
    const winner = summary?.winner ?? null;
    const mineIndex = host ? 0 : 1;
    const youWon = winner === mineIndex;
    hud.hide();
    if (!info) flow.endOnline?.();
    resultPanel.show({
      winner: winner,
      headline: winner === null ? (note ? 'OPPONENT LEFT' : (summary?.headline ?? 'NO CONTEST')) : youWon ? 'YOU WIN' : 'YOU LOSE',
      method: summary?.method ?? 'forfeit',
      time: summary?.time ?? '0:00',
      note: note || (host ? '' : "Played from the host's fight."),
      fighters: summary?.fighters ?? names.map((n, i) => ({ corner: i ? 'blue' : 'red', name: n, model: '', health: 0, knockdowns: 0 })),
      online: { rematch: 'none', canRematch: false, reason: 'Start a new match from the Gym.', opponent: host ? names[1] : names[0], casual: true },
    });
  }

  function close() { try { net?.close(); } catch { /* already closed */ } net = null; }

  return {
    quick, play, newCode,
    get active() { return Boolean(net); },
    get names() { return names; }, // [red corner (the host), blue corner (the guest)]
    // Leaving the match (Leave, Main menu): the other player sees the link drop.
    leave() { ended = true; const p = pending; pending = null; try { p?.transport?.close(); } catch { /* not open yet */ } close(); hud.setFighterNames(null); pauseMenu.setMode('offline'); },
  };
}
