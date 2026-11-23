// The local fake GameService: private rooms between tabs of one browser, with
// no server. It keeps the promises of src/services/contract.js so the screens
// cannot tell it from the real backend, apart from `kind: 'local'`.
//
// How the tabs agree:
// - The host's tab holds the room's authority. It is the only tab that runs
//   the room rules (room-authority.js); it applies its own commands directly.
// - Every other tab sends commands over a BroadcastChannel for that room, each
//   with a requestId, and waits for the matching reply (REQUEST_TIMEOUT_MS).
// - After every change the authority sends the whole room with a higher
//   revision. A tab ignores any snapshot older than the one it shows. It also
//   resends the room on every heartbeat, which doubles as "the host is here".
// - A small registry entry per code in localStorage lets a joiner fail fast
//   (no such room, expired, full, wrong version) before asking the host.
// - Every member sends a heartbeat each HEARTBEAT_MS. After STALE_AFTER_MS of
//   silence the authority marks that member reconnecting for the grace time;
//   past it the room rules decide (removed, cancelled or forfeit). When the
//   host's tab itself goes quiet, the guest shows the host as reconnecting
//   and, past the grace time, takes the room over and applies the same rules.
// - The authority's tab keeps its copy of the room in sessionStorage, so a
//   host who reloads picks the room back up; a guest who reloads rejoins with
//   the same id.
//
// There is no netcode: each tab runs its own fight against the CPU, and only
// the host's result counts. The screens say so.
//
// A Quick Match (matchmaking.js) is a room of mode 'casual' that two searching tabs are put in together. It has no lobby: once the
// second fighter has joined, the authority waits CASUAL_START_DELAY_MS (the "Match found" panel), readies both and starts it
// (room-authority.js casualStart), and a room that cannot start in CASUAL_GIVE_UP_MS is let go. A casual room is never offered
// to friends and never joins a party's room.
//
// Friends and parties (presence.js, social.js, party.js) ride a second channel
// shared by every tab: who is here, friend requests, party invites. They are
// real between tabs of one browser and nothing else; there are no invented
// friends.

import {
  GAME_VERSION, HEARTBEAT_MS, RECONNECT_GRACE_SECONDS, REQUEST_TIMEOUT_MS, ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH, ROOM_SIZE, STALE_AFTER_MS,
} from '../config.js';
import {
  applyRules, checkDisplayName, defaultRules, fail, ok, parseRoomCode,
} from '../contract.js';
import { KEYS, createStore } from './store.js';
import { createIdentity, makeId } from './identity.js';
import { createInventory } from './inventory.js';
import { createWallet } from './wallet.js';
import { createMatchmaking } from './matchmaking.js';
import { createParty } from './party.js';
import { createPresence } from './presence.js';
import { createSocial, personIdOf } from './social.js';
import {
  CASUAL_GIVE_UP_MS, CASUAL_RETRY_MS, CASUAL_START_DELAY_MS, applyCommand, casualStart, casualWantsStart, createRoom, isNewer,
  markConnected, markReconnecting, memberTimedOut, practiceReady, practiceWantsReady, takeOver,
} from './room-authority.js';

const CHANNEL_PREFIX = 'cage-rivals-room-v1:';
const GRACE_MS = RECONNECT_GRACE_SECONDS * 1000;
// A registry entry nobody has refreshed for this long belongs to a host tab
// that closed without saying so, and nobody took the room over.
const ABANDONED_AFTER_MS = STALE_AFTER_MS + GRACE_MS + HEARTBEAT_MS * 2;
// The practice partner readies a moment after the host, like a person would.
const PRACTICE_READY_MS = 700;
// Ping changes smaller than this are not worth redrawing the lobby for.
const PING_STEP_MS = 10;
const HISTORY_LIMIT = 50;

const clone = (value) => (value == null ? value : JSON.parse(JSON.stringify(value)));

// A channel that goes nowhere, for browsers without BroadcastChannel.
function deadChannel() {
  return { postMessage() {}, close() {}, onmessage: null };
}

export function createFakeService({
  roster,
  storage,
  session,
  channelFactory,
  now,
  random,
  setTimer,
  clearTimer,
  gameVersion = GAME_VERSION,
  pageEvents = null,
  hidden = () => false,
}) {
  const local = createStore(storage);
  const tab = createStore(session);
  const identity = createIdentity({ local, session: tab, random });
  const wallet = createWallet({ store: local, now });
  const inventory = createInventory({ store: local, roster, wallet });
  const myId = () => identity.get().id;
  const ctx = () => ({ now: now(), roster, makeId: (prefix) => makeId(random, prefix) });

  let room = null;            // the latest accepted snapshot; the real room when this tab is the authority
  let isAuthority = false;
  let channel = null;
  let joiningCode = null;     // set while a join waits for its reply
  let tickTimer = null;
  let lastTickAt = null;      // when tick() last ran, to notice this tab was frozen
  let practiceTimer = null;
  let casualTimer = null;     // authority only: starts a Quick Match room by itself
  let casualSince = null;     // when that room first had both fighters
  let disposed = false;

  // Authority only: when each member was last heard from, and the round trip they report.
  const lastHeard = new Map();
  const reportedPing = new Map();
  // Guest only: when the host's tab was last heard from, and whether it is overdue.
  let lastAuthorityAt = 0;
  let hostAway = null;        // { graceEndsAt } while the host's tab is quiet
  let myPing = null;

  const pending = new Map();  // requestId -> { resolve, timer, sentAt }
  const inflight = new Map(); // command key -> the promise already running for it
  const subscribers = new Set();

  // --- friends, presence and party ---------------------------------------

  // What this tab is doing, in the words the friends list shows (Online, In lobby, In match, Away).
  function ownPresence() {
    // A Quick Match room has no lobby: whoever is in one is "In match".
    if (room && room.status !== 'closed') return room.status === 'match' || room.mode === 'casual' ? 'match' : 'lobby';
    return hidden() ? 'away' : 'online';
  }
  let party = null; // made below, once presence and social exist; the first presence message already asks it a question
  let matchmaking = null; // made below, after the party
  const me = () => ({ tabId: myId(), personId: personIdOf(identity.get().displayName), displayName: identity.get().displayName });
  const presence = createPresence({
    channelFactory,
    now,
    random,
    setTimer,
    clearTimer,
    self: me,
    state: () => ({
      presence: ownPresence(),
      // A lobby with a free seat is one a friend may join (a Quick Match room is not).
      room: room && room.status === 'lobby' && room.mode !== 'casual' && room.members.length < ROOM_SIZE ? { code: room.code, open: true } : null,
      party: party?.openInfo() ?? null,
      queue: matchmaking?.queueInfo() ?? null,
    }),
  });
  const social = createSocial({ store: local, presence, identity, now, random, onBlocked: (id) => party.handleBlock(id) });
  party = createParty({
    presence, social, identity, roster, now, random, setTimer, clearTimer, ownPresence,
  });
  matchmaking = createMatchmaking({
    presence,
    social,
    party,
    identity,
    gameVersion,
    now,
    setTimer,
    clearTimer,
    // What a search may do with rooms. These skip the guard of the public `rooms` calls, which refuses while a pairing runs.
    rooms: {
      busy: () => Boolean(room) || joiningCode !== null,
      current: () => room,
      createCasual: (rules) => makeRoom(rules, 'casual'),
      join: (code) => joinRoom(code),
      leave,
    },
  });

  // --- what the screens see -------------------------------------------

  function current() {
    if (!room) return null;
    const view = clone(room);
    const me = myId();
    if (isAuthority) {
      // Two players share one link, so both see the same round trip.
      const guest = view.members.find((m) => m.id !== me && !m.isPractice);
      const ping = guest ? reportedPing.get(guest.id) ?? null : null;
      for (const m of view.members) if (!m.isPractice) m.pingMs = ping;
    } else {
      for (const m of view.members) if (!m.isPractice) m.pingMs = myPing;
      const host = view.members.find((m) => m.id === view.hostId);
      if (host && hostAway && host.connection === 'connected') {
        host.connection = 'reconnecting';
        host.graceEndsAt = hostAway.graceEndsAt;
      }
    }
    return view;
  }

  function notify() {
    // A room made, started or closed changes what friends see and what the party carries (a Quick Match room is the party's business never).
    party?.attachRoom(room?.mode === 'casual' ? null : room);
    matchmaking?.roomChanged(room);
    presence.publish();
    const view = current();
    for (const cb of [...subscribers]) {
      try {
        cb(view === null ? null : clone(view));
      } catch (error) {
        // One broken screen must not stop the others from hearing about it.
        console.error('[services] room subscriber failed', error);
      }
    }
  }

  // --- saved data -----------------------------------------------------

  function writeRegistry() {
    if (!room) return;
    if (room.status === 'closed') {
      local.remove(KEYS.registry(room.code));
      return;
    }
    local.write(KEYS.registry(room.code), {
      code: room.code,
      gameVersion: room.gameVersion,
      hostId: room.hostId,
      memberCount: room.members.length,
      memberIds: room.members.map((m) => m.id),
      expiresAt: room.expiresAt,
      updatedAt: now(),
    });
  }

  function saveCurrentRoom() {
    if (!room) {
      tab.remove(KEYS.currentRoom);
      return;
    }
    tab.write(KEYS.currentRoom, { code: room.code, state: isAuthority ? room : null });
  }

  function saveHistory(records) {
    for (const { memberId, record } of records) {
      const key = KEYS.history(memberId);
      const list = local.read(key);
      const kept = Array.isArray(list) ? list.filter((r) => r && typeof r === 'object') : [];
      if (kept.some((r) => r.matchId === record.matchId)) continue;
      kept.unshift(record);
      local.write(key, kept.slice(0, HISTORY_LIMIT));
    }
  }

  // --- the room channel -------------------------------------------------

  function post(message) {
    try {
      channel?.postMessage(message);
    } catch {
      // A closed or broken channel: the heartbeat checks notice the silence.
    }
  }

  function openChannel(code) {
    closeChannel();
    try {
      channel = (channelFactory ? channelFactory(CHANNEL_PREFIX + code) : null) ?? deadChannel();
    } catch {
      channel = deadChannel();
    }
    channel.onmessage = (event) => onMessage(event?.data);
  }

  function closeChannel() {
    if (!channel) return;
    channel.onmessage = null;
    try {
      channel.close();
    } catch {
      // Already closed.
    }
    channel = null;
  }

  function startTicking() {
    if (tickTimer === null) {
      if (lastTickAt === null) lastTickAt = now();
      tickTimer = setTimer(tick, HEARTBEAT_MS);
    }
  }

  function stopTimers() {
    if (tickTimer !== null) clearTimer(tickTimer);
    if (practiceTimer !== null) clearTimer(practiceTimer);
    if (casualTimer !== null) clearTimer(casualTimer);
    tickTimer = null;
    practiceTimer = null;
    casualTimer = null;
    casualSince = null;
    lastTickAt = null;
  }

  // This tab is out of the room: forget it and tell the screens.
  function dropRoom({ silent = false } = {}) {
    room = null;
    isAuthority = false;
    hostAway = null;
    joiningCode = null;
    lastHeard.clear();
    reportedPing.clear();
    stopTimers();
    closeChannel();
    saveCurrentRoom();
    for (const [, request] of pending) {
      clearTimer(request.timer);
      request.resolve(fail('NOT_IN_ROOM'));
    }
    pending.clear();
    if (!silent) notify();
  }

  function becomeAuthority() {
    isAuthority = true;
    hostAway = null;
    const t = now();
    lastHeard.clear();
    for (const m of room.members) lastHeard.set(m.id, t);
  }

  // Authority: a new version of the room is settled. Save it, tell every tab
  // and every screen, and hand the authority over when the host changed.
  function commit(next, records = []) {
    room = next;
    saveHistory(records);
    writeRegistry();
    post({ type: 'snapshot', from: myId(), room });
    const me = room.members.find((m) => m.id === myId());
    if (room.status === 'closed' || !me) {
      dropRoom();
      return;
    }
    if (room.hostId !== myId()) isAuthority = false;
    saveCurrentRoom();
    schedulePractice();
    scheduleCasual();
    notify();
  }

  // Guest: a snapshot newer than the one shown.
  function adopt(next) {
    room = next;
    hostAway = null;
    lastAuthorityAt = now();
    const me = room.members.find((m) => m.id === myId());
    if (room.status === 'closed' || !me) {
      dropRoom();
      return;
    }
    if (room.hostId === myId()) becomeAuthority();
    else isAuthority = false;
    saveCurrentRoom();
    startTicking();
    schedulePractice();
    notify();
  }

  // Authority: a member said something, so they are still there.
  function heard(id) {
    if (!room) return;
    lastHeard.set(id, now());
    const member = room.members.find((m) => m.id === id);
    if (member?.connection === 'reconnecting') {
      const out = markConnected(room, id, ctx());
      if (out.room) commit(out.room, out.records);
    }
  }

  function applyLocal(from, op, args) {
    const out = applyCommand(room, from, op, args, ctx());
    if (out.room) commit(out.room, out.records);
    return out.result;
  }

  function onMessage(message) {
    if (disposed || !message || typeof message !== 'object') return;
    const me = myId();
    switch (message.type) {
      case 'cmd': {
        if (!isAuthority || !room) return;
        if (message.op !== 'join') heard(message.from);
        const result = applyLocal(message.from, message.op, message.args);
        if (message.op === 'join' && result.ok) lastHeard.set(message.from, now());
        post({ type: 'reply', requestId: message.requestId, to: message.from, result, room });
        break;
      }
      case 'reply': {
        if (message.to !== me) return;
        const request = pending.get(message.requestId);
        if (!request) return;
        pending.delete(message.requestId);
        clearTimer(request.timer);
        setPing(now() - request.sentAt);
        const next = message.room;
        if (next && typeof next === 'object') {
          if (!room && joiningCode === next.code && message.result?.ok) adopt(next);
          else if (room && next.code === room.code && isNewer(next, room)) adopt(next);
        }
        request.resolve(message.result ?? fail('TIMEOUT'));
        break;
      }
      case 'snapshot': {
        const next = message.room;
        if (!room || !next || next.code !== room.code) return;
        if (isNewer(next, room)) {
          adopt(next);
        } else if (!isAuthority && message.from === room.hostId) {
          lastAuthorityAt = now();
          if (hostAway) {
            hostAway = null;
            notify();
          }
        }
        break;
      }
      case 'hb': {
        if (!isAuthority || !room || message.from === me) return;
        heard(message.from);
        if (typeof message.pingMs === 'number') reportedPing.set(message.from, message.pingMs);
        post({ type: 'hbAck', from: me, to: message.from, sentAt: message.sentAt });
        // Answering is proof of life too: a hidden tab's timers can be slowed
        // to once a minute, but its channel still answers, so the registry
        // stays fresh for invite links.
        writeRegistry();
        break;
      }
      case 'hbAck': {
        if (message.to !== me) return;
        if (typeof message.sentAt === 'number') setPing(now() - message.sentAt);
        // The host answered, so it is still there even if its own timers
        // (and with them its snapshots) are being held back.
        if (room && !isAuthority && message.from === room.hostId) {
          lastAuthorityAt = now();
          if (hostAway) {
            hostAway = null;
            notify();
          }
        }
        break;
      }
      case 'leave': {
        if (!isAuthority || !room || message.from === me) return;
        applyLocal(message.from, 'leave', {});
        break;
      }
      case 'away': {
        // The tab is being hidden or reloaded. Start the grace time now
        // instead of waiting for the silence to show.
        if (!room || message.from === me) return;
        if (isAuthority) {
          const out = markReconnecting(room, message.from, ctx());
          lastHeard.set(message.from, now() - STALE_AFTER_MS);
          if (out.room) commit(out.room, out.records);
        } else if (message.from === room.hostId && !hostAway) {
          hostAway = { graceEndsAt: now() + GRACE_MS };
          notify();
        }
        break;
      }
      default:
        break;
    }
  }

  function setPing(ms) {
    const value = Math.max(0, Math.round(ms));
    const changed = myPing === null || Math.abs(value - myPing) >= PING_STEP_MS;
    myPing = value;
    if (changed && room) notify();
  }

  // --- the heartbeat ------------------------------------------------------

  function tick() {
    tickTimer = null;
    if (disposed || !room) return;
    const t = now();
    const me = myId();
    // A long gap since the last tick means this tab itself was frozen (a busy
    // machine, a closed lid). Its silence was not the others' fault, so they
    // get a fresh start instead of being marked reconnecting; and if another
    // tab took the room over meanwhile, its newer term arrives within a beat.
    const frozen = lastTickAt !== null && t - lastTickAt > STALE_AFTER_MS;
    lastTickAt = t;
    if (frozen) {
      for (const id of lastHeard.keys()) lastHeard.set(id, t);
      lastAuthorityAt = Math.max(lastAuthorityAt, t);
    }
    if (isAuthority) {
      for (const member of [...room.members]) {
        if (!room) return;
        if (member.id === me || member.isPractice || member.connection === 'disconnected') continue;
        const current = room.members.find((m) => m.id === member.id);
        if (!current) continue;
        if (!lastHeard.has(current.id)) lastHeard.set(current.id, t);
        let out = null;
        if (current.connection === 'connected' && t - lastHeard.get(current.id) > STALE_AFTER_MS) {
          out = markReconnecting(room, current.id, ctx());
        } else if (current.connection === 'reconnecting' && t >= current.graceEndsAt) {
          out = memberTimedOut(room, current.id, ctx());
        }
        if (out?.room) commit(out.room, out.records);
      }
      if (!room) return;
      // The resent room is also how guests know the host is still here.
      post({ type: 'snapshot', from: me, room });
      writeRegistry();
    } else {
      post({ type: 'hb', from: me, sentAt: t, pingMs: myPing });
      if (!hostAway && t - lastAuthorityAt > STALE_AFTER_MS) {
        hostAway = { graceEndsAt: t + GRACE_MS };
        notify();
      } else if (hostAway && t >= hostAway.graceEndsAt) {
        const out = takeOver(room, me, ctx());
        becomeAuthority();
        if (out.room) commit(out.room, out.records);
      }
    }
    if (room) startTicking();
  }

  // The practice partner readies itself a moment after the host does.
  function schedulePractice() {
    if (!isAuthority || practiceTimer !== null || !practiceWantsReady(room, roster)) return;
    practiceTimer = setTimer(() => {
      practiceTimer = null;
      if (!isAuthority || !room) return;
      const out = practiceReady(room, ctx());
      if (out.room) commit(out.room, out.records);
    }, PRACTICE_READY_MS);
  }

  // A Quick Match room starts by itself: CASUAL_START_DELAY_MS after both fighters are in (the "Match found" panel), then every
  // CASUAL_RETRY_MS until both have set their look; a room that cannot start in CASUAL_GIVE_UP_MS is left.
  function scheduleCasual() {
    const wanted = isAuthority && casualWantsStart(room);
    if (!wanted) {
      if (casualTimer !== null) clearTimer(casualTimer);
      casualTimer = null;
      casualSince = null;
      return;
    }
    if (casualTimer !== null) return;
    const first = casualSince === null;
    if (first) casualSince = now();
    casualTimer = setTimer(() => {
      casualTimer = null;
      if (!isAuthority || !casualWantsStart(room)) return;
      const out = casualStart(room, ctx());
      if (out.room) {
        commit(out.room, out.records);
      } else if (now() - casualSince >= CASUAL_GIVE_UP_MS) {
        casualSince = null;
        applyLocal(myId(), 'leave', {});
      } else {
        scheduleCasual();
      }
    }, first ? CASUAL_START_DELAY_MS : CASUAL_RETRY_MS);
  }

  // --- talking to the host --------------------------------------------

  function request(op, args) {
    const requestId = makeId(random, 'r-', 12);
    const sentAt = now();
    return new Promise((resolve) => {
      const timer = setTimer(() => {
        pending.delete(requestId);
        resolve(fail('TIMEOUT'));
      }, REQUEST_TIMEOUT_MS);
      pending.set(requestId, { resolve, timer, sentAt });
      post({ type: 'cmd', requestId, from: myId(), op, args });
    });
  }

  // Repeated clicks on the same button share one request.
  function once(key, run) {
    if (inflight.has(key)) return inflight.get(key);
    const promise = Promise.resolve().then(run).finally(() => inflight.delete(key));
    inflight.set(key, promise);
    return promise;
  }

  // A room command from the screens. Resolves to ok(room) or a failure.
  function command(op, args = {}) {
    return once(`${op}:${JSON.stringify(args)}`, async () => {
      if (disposed) return fail('WRONG_STATE');
      if (!room) return fail('NOT_IN_ROOM');
      const result = isAuthority ? applyLocal(myId(), op, args) : await request(op, args);
      return result.ok ? ok(current()) : result;
    });
  }

  // --- the operations -----------------------------------------------------

  function newCode() {
    for (let tries = 0; tries < 50; tries += 1) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) code += ROOM_CODE_ALPHABET[Math.floor(random() * ROOM_CODE_ALPHABET.length)];
      const taken = local.read(KEYS.registry(code));
      if (!taken || typeof taken !== 'object' || isAbandoned(taken) || now() > taken.expiresAt) return code;
    }
    return null;
  }

  function isAbandoned(entry) {
    return typeof entry.updatedAt !== 'number' || now() - entry.updatedAt > ABANDONED_AFTER_MS;
  }

  // A search for a Quick Match ends when the player makes or joins a room for something else; one that is already pairing is not interrupted.
  const searchBusy = (line) => (matchmaking && !matchmaking.interrupt(line) ? fail('WRONG_STATE', 'Finding an opponent. Cancel the search first.') : null);

  function create(rulesPatch) {
    return searchBusy('Search ended: you made a room.') ?? makeRoom(rulesPatch, 'private');
  }

  function makeRoom(rulesPatch, mode) {
    return once(`create:${mode}`, () => {
      if (disposed) return fail('WRONG_STATE');
      if (room || joiningCode) return fail('ALREADY_IN_ROOM');
      const rules = applyRules(defaultRules(), rulesPatch ?? {});
      if (!rules) return fail('INVALID_RULES');
      const code = newCode();
      if (!code) return fail('UNSUPPORTED', 'No free room code was found. Try again.');
      room = createRoom({
        code, host: identity.get(), rules, now: now(), gameVersion, mode,
      });
      openChannel(code);
      becomeAuthority();
      writeRegistry();
      saveCurrentRoom();
      startTicking();
      notify();
      return ok(current());
    });
  }

  function join(codeOrLink) {
    return (room ? null : searchBusy('Search ended: you joined a room.')) ?? joinRoom(codeOrLink);
  }

  function joinRoom(codeOrLink) {
    const code = parseRoomCode(codeOrLink);
    return once(`join:${code}`, async () => {
      if (disposed) return fail('WRONG_STATE');
      if (!code) return fail('BAD_CODE');
      if (room) return room.code === code ? ok(current()) : fail('ALREADY_IN_ROOM');
      if (joiningCode) return fail('ALREADY_IN_ROOM');
      const entry = local.read(KEYS.registry(code));
      if (!entry || typeof entry !== 'object' || entry.code !== code) return fail('ROOM_NOT_FOUND');
      if (entry.gameVersion !== gameVersion) return fail('VERSION_MISMATCH');
      const returning = Array.isArray(entry.memberIds) && entry.memberIds.includes(myId());
      if (!returning && now() > entry.expiresAt) return fail('ROOM_EXPIRED');
      // A full room is full whether or not its host is answering right now.
      if (!returning && entry.memberCount >= ROOM_SIZE) return fail('ROOM_FULL');
      if (!isAbandoned(entry)) return askToJoin(code);
      // Nobody refreshed the entry for a while. That can be a closed host tab,
      // or only one whose timers a busy machine held back, so the host is
      // asked anyway and the room only counts as gone when it does not answer.
      const result = await askToJoin(code);
      return !result.ok && result.error?.code === 'TIMEOUT' ? fail('ROOM_NOT_FOUND', 'That room is no longer open.') : result;
    });
  }

  // Sends the join to the host and waits. On success the reply's room is
  // already shown (see 'reply' in onMessage).
  async function askToJoin(code) {
    joiningCode = code;
    openChannel(code);
    const result = await request('join', { displayName: identity.get().displayName, gameVersion });
    joiningCode = null;
    if (!result.ok || !room) {
      if (!room) closeChannel();
      return result.ok ? fail('TIMEOUT') : result;
    }
    return ok(current());
  }

  async function leave() {
    if (!room) return ok(null);
    if (isAuthority) applyLocal(myId(), 'leave', {});
    else post({ type: 'leave', from: myId() });
    if (room) dropRoom();
    return ok(null);
  }

  // After a reload: the host takes its saved room back, a guest rejoins.
  async function resume() {
    const saved = tab.read(KEYS.currentRoom);
    if (!saved || typeof saved !== 'object' || typeof saved.code !== 'string') return;
    const entry = local.read(KEYS.registry(saved.code));
    if (!entry || typeof entry !== 'object' || isAbandoned(entry) || entry.gameVersion !== gameVersion) {
      tab.remove(KEYS.currentRoom);
      return;
    }
    const state = saved.state;
    if (state && typeof state === 'object' && state.code === saved.code && entry.hostId === myId() && state.hostId === myId()) {
      room = { ...state, revision: state.revision + 1 };
      const me = room.members.find((m) => m.id === myId());
      if (me) {
        me.connection = 'connected';
        me.graceEndsAt = null;
      }
      openChannel(saved.code);
      becomeAuthority();
      startTicking();
      commit(room);
    } else {
      const result = await askToJoin(saved.code);
      if (!result.ok) tab.remove(KEYS.currentRoom);
    }
    // The search that made a Quick Match room was lost with the page; one that has not started has nothing to go back to.
    if (room && room.mode === 'casual' && room.status === 'lobby') await leave();
  }

  function onPageHide() {
    if (room) post({ type: 'away', from: myId() });
    presence.bye();
  }
  // A page that goes to the background says so at once, so friends see Away without waiting for the next heartbeat.
  const onVisibility = () => presence.publish();
  pageEvents?.addEventListener?.('pagehide', onPageHide);
  pageEvents?.addEventListener?.('visibilitychange', onVisibility);
  // Another tab of this browser bought something or was paid: this one reads it, so a stale tab never writes over it.
  const onStorage = () => { wallet.sync(); inventory.sync(); };
  pageEvents?.addEventListener?.('storage', onStorage);

  Promise.resolve().then(() => {
    if (!disposed && !room && !joiningCode) return resume();
    return undefined;
  }).catch((error) => console.error('[services] could not resume the room', error));

  return {
    kind: 'local',
    capabilities: {
      practiceGuest: true, quickMatch: true, inventory: true, wallet: true, social: 'local', party: true,
    },
    identity: {
      get: () => ({ ...identity.get() }),
      async setDisplayName(name) {
        const before = identity.get().displayName;
        const clean = checkDisplayName(name);
        // A party and a friends list know a person by name, so a new name steps out of the party first (a name that only
        // changes in capitals is still the same person).
        if (clean && personIdOf(clean) !== personIdOf(before) && party.current().party) await party.leave();
        const result = identity.set(name);
        if (result.ok) {
          // Another tab that still uses the old name keeps the friends: the new name is a new person.
          social.rename(before, result.value.displayName, { carry: !presence.find(personIdOf(before)) });
          presence.publish();
        }
        if (result.ok && room) await command('setName', { displayName: result.value.displayName });
        return result;
      },
    },
    rooms: {
      current,
      subscribe(cb) {
        if (typeof cb !== 'function') return () => {};
        subscribers.add(cb);
        try {
          cb(current());
        } catch (error) {
          console.error('[services] room subscriber failed', error);
        }
        return () => subscribers.delete(cb);
      },
      create,
      join,
      leave,
      setFighter: (choice) => command('setFighter', { choice }),
      setReady: (ready) => command('setReady', { ready: Boolean(ready) }),
      updateRules: (patch) => command('updateRules', { patch }),
      start: () => command('start'),
      reportLoaded: (matchId) => command('reportLoaded', { matchId }),
      reportFailed: (matchId, reason) => command('reportFailed', { matchId, reason: String(reason ?? '') }),
      reportResult: (matchId, result) => command('reportResult', { matchId, result }),
      requestRematch: (matchId) => command('requestRematch', { matchId }),
      backToLobby: () => command('backToLobby'),
      addPracticeGuest: () => command('addPracticeGuest'),
    },
    inventory,
    // The page gets the contract's four calls only; the charge half stays with the inventory.
    wallet: {
      current: wallet.current, subscribe: wallet.subscribe, earn: wallet.earn, history: wallet.history,
    },
    social,
    party,
    matchmaking: {
      current: matchmaking.current, subscribe: matchmaking.subscribe, find: matchmaking.find, cancel: matchmaking.cancel,
    },
    history: {
      async list() {
        const list = local.read(KEYS.history(myId()));
        return ok(Array.isArray(list) ? list.filter((r) => r && typeof r === 'object' && typeof r.matchId === 'string') : []);
      },
    },
    dispose() {
      if (disposed) return;
      party.leave();
      if (room) {
        if (isAuthority) applyLocal(myId(), 'leave', {});
        else post({ type: 'leave', from: myId() });
      }
      if (room) dropRoom({ silent: true });
      stopTimers();
      closeChannel();
      for (const [, request] of pending) {
        clearTimer(request.timer);
        request.resolve(fail('WRONG_STATE'));
      }
      pending.clear();
      subscribers.clear();
      pageEvents?.removeEventListener?.('pagehide', onPageHide);
      pageEvents?.removeEventListener?.('visibilitychange', onVisibility);
      pageEvents?.removeEventListener?.('storage', onStorage);
      matchmaking.dispose();
      party.dispose();
      social.dispose();
      presence.dispose();
      disposed = true;
    },
  };
}
