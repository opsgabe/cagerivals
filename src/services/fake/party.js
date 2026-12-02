// The local fake's party: the host and one friend, two slots (spec 8.3). It follows PartyApi in src/services/contract.js:
// every call resolves to a Result and never rejects, `current()` is synchronous, `subscribe(cb)` calls back at once and
// then on each change, and a party's `revision` only goes up.
//
//   const party = createParty({ presence, social, identity, roster, now, random, setTimer, clearTimer, ownPresence });
//   await party.invite('mara');           // starts a party if there is none; Mara's tab shows "Kai invited you"
//   await party.accept(inviteId);         // on Mara's tab: she joins Kai's party
//   party.current();                      // { party: Party|null, incoming: PartyInvite[] }
//
// How the tabs agree (a small copy of the fake rooms): the host's tab holds the party and is the only tab that changes
// it. A guest asks over the presence channel (`request`, see presence.js) and waits for the answer; after every change the
// host sends the whole party, with a higher revision, to the tabs of its members, and a tab ignores a snapshot that is not
// newer than the one it shows. An invite lives PARTY_INVITE_TTL_SECONDS on both tabs, in memory, so a reload loses it (the
// screen then sees it expire). When the host leaves the other member takes the party over. A member whose tab has been
// quiet for RECONNECT_GRACE_SECONDS is let go, the same grace the rooms give. Nothing in a message from another tab is
// trusted: a snapshot is rebuilt field by field, and a fighter's look is checked with checkFighter before it is kept.
//
// The room: when the host makes a private room the fake's room code is copied into the party (`attachRoom`, called by
// fake-service.js), so the other member's page can join it by itself. `rooms` stays the one place a match is arranged.

import {
  PARTY_INVITE_TTL_SECONDS, PARTY_SIZE, RECONNECT_GRACE_SECONDS, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, STALE_AFTER_MS,
} from '../config.js';
import { checkFighter, fail, ok } from '../contract.js';
import { makeId } from './identity.js';
import { personIdOf } from './social.js';

const GRACE_MS = RECONNECT_GRACE_SECONDS * 1000;
const TTL_MS = PARTY_INVITE_TTL_SECONDS * 1000;
const EMOTE_GAP_MS = 1000;
export const EMOTE_IDS = Object.freeze(['taunt', 'pump', 'thump', 'battlecry']);
const STATUSES = ['open', 'room', 'match'];

const str = (value, max = 40) => (typeof value === 'string' ? value.slice(0, max) : '');

function cleanPerson(value) {
  if (!value || typeof value !== 'object') return null;
  const id = str(value.id, 32);
  return id ? { id, displayName: str(value.displayName, 32) || id } : null;
}

function cleanRoomCode(value) {
  const code = str(value, ROOM_CODE_LENGTH + 1);
  return code.length === ROOM_CODE_LENGTH && [...code].every((c) => ROOM_CODE_ALPHABET.includes(c)) ? code : null;
}

// A party from another tab, rebuilt field by field; null when it is not one.
function cleanParty(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = str(raw.id);
  const hostId = str(raw.hostId, 32);
  if (!id || !hostId || !Number.isInteger(raw.revision) || !Array.isArray(raw.members)) return null;
  const members = [];
  for (const m of raw.members.slice(0, PARTY_SIZE)) {
    const person = cleanPerson(m?.person);
    if (!person || members.some((x) => x.person.id === person.id)) continue;
    members.push({
      person, slot: members.length === 0 ? 0 : 1, ready: m.ready === true, fighter: m.fighter && typeof m.fighter === 'object' ? m.fighter : null,
    });
  }
  if (members.length === 0 || members[0].person.id !== hostId) return null;
  const invites = [];
  for (const i of Array.isArray(raw.invites) ? raw.invites.slice(0, PARTY_SIZE) : []) {
    const person = cleanPerson(i?.person);
    if (person && str(i.id) && Number.isFinite(i.expiresAt)) invites.push({ id: str(i.id), partyId: id, person, expiresAt: i.expiresAt });
  }
  const e = raw.emote;
  const emote = e && typeof e === 'object' && Number.isInteger(e.seq) && EMOTE_IDS.includes(e.emote) && str(e.from)
    ? { seq: e.seq, from: str(e.from, 32), emote: e.emote } : null;
  return {
    id,
    revision: raw.revision,
    hostId,
    members,
    status: STATUSES.includes(raw.status) ? raw.status : 'open',
    roomCode: cleanRoomCode(raw.roomCode),
    invites,
    emote,
  };
}

/**
 * @param {object} options
 * @param {ReturnType<import('./presence.js').createPresence>} options.presence
 * @param {ReturnType<import('./social.js').createSocial>} options.social
 * @param {{ get(): { id: string, displayName: string } }} options.identity
 * @param {object} options.roster
 * @param {() => number} options.now
 * @param {() => number} options.random
 * @param {(fn: () => void, ms: number) => any} options.setTimer
 * @param {(id: any) => void} options.clearTimer
 * @param {() => string} options.ownPresence  the word for what this tab is doing: online, lobby, match or away
 * @returns {import('../contract.js').PartyApi & { attachRoom(room: object|null): void, handleBlock(personId: string): void, openInfo(): { id: string, open: boolean, members: string[] }|null, dispose(): void }}
 */
export function createParty({
  presence, social, identity, roster, now, random, setTimer, clearTimer, ownPresence,
}) {
  const subscribers = new Set();
  let party = null; // stored form; the host's tab owns it
  let tabs = {}; // personId -> tab id, so a tab knows where to send what
  let incoming = []; // { id, partyId, person, expiresAt, hostTab }
  let lastSignature = '';
  const timers = new Map(); // invite id -> timer
  const missing = new Map(); // person id -> when their tab was last missed
  const emoteAt = new Map();

  const meId = () => personIdOf(identity.get().displayName);
  const mePerson = () => ({ id: meId(), displayName: identity.get().displayName });
  const myTab = () => identity.get().id;
  const isHost = () => Boolean(party) && party.hostId === meId();

  // ---- The view ----
  function presenceOf(personId) {
    if (personId === meId()) return { presence: ownPresence(), connection: 'connected' };
    const live = presence.find(personId);
    if (live) return { presence: live.presence, connection: 'connected' };
    const since = missing.get(personId);
    return { presence: 'offline', connection: since !== undefined && now() - since < GRACE_MS ? 'reconnecting' : 'disconnected' };
  }

  function partyView() {
    if (!party) return null;
    return {
      id: party.id,
      revision: party.revision,
      hostId: party.hostId,
      members: party.members.map((m) => ({
        person: { ...m.person }, slot: m.slot, ready: m.ready, fighter: m.fighter ? structuredClone(m.fighter) : null, ...presenceOf(m.person.id),
      })),
      status: party.status,
      roomCode: party.roomCode,
      invites: isHost() ? party.invites.map((i) => ({ ...i, person: { ...i.person } })) : [],
      emote: party.emote ? { ...party.emote } : null,
    };
  }

  function stateView() {
    return {
      party: partyView(),
      selfId: meId(),
      incoming: incoming.map((i) => ({ id: i.id, partyId: i.partyId, person: { ...i.person }, expiresAt: i.expiresAt })),
    };
  }

  const current = () => stateView();

  function notify({ force = false } = {}) {
    const state = stateView();
    const signature = JSON.stringify(state);
    if (!force && signature === lastSignature) return;
    lastSignature = signature;
    for (const cb of [...subscribers]) {
      try {
        cb(structuredClone(state));
      } catch (error) {
        console.error('[services] party subscriber failed', error);
      }
    }
  }

  // ---- Timers for invites ----
  function arm(inviteId, expiresAt, onExpire) {
    clearTimer(timers.get(inviteId));
    timers.set(inviteId, setTimer(() => {
      timers.delete(inviteId);
      onExpire();
    }, Math.max(0, expiresAt - now())));
  }

  function disarm(inviteId) {
    if (!timers.has(inviteId)) return;
    clearTimer(timers.get(inviteId));
    timers.delete(inviteId);
  }

  // The host's invites each expire on their own time.
  function armInvites() {
    const mine = new Set(party && isHost() ? party.invites.map((i) => i.id) : []);
    for (const invite of party && isHost() ? party.invites : []) {
      if (!timers.has(invite.id)) {
        arm(invite.id, invite.expiresAt, () => {
          if (!party) return;
          const had = party.invites.length;
          party.invites = party.invites.filter((i) => i.id !== invite.id);
          if (party.invites.length !== had) commit();
        });
      }
    }
    for (const id of [...timers.keys()]) if (!mine.has(id) && !incoming.some((i) => i.id === id)) disarm(id);
  }

  // ---- Changing the party (host only) ----
  const audience = () => party.members.map((m) => tabs[m.person.id]).filter((tab) => tab && tab !== myTab());

  function broadcast() {
    const to = audience();
    if (to.length > 0) presence.post({ type: 'party', party, tabs }, { toTabs: to });
  }

  // The host settles a change: a higher revision, to every member's tab, to the screen, and to the others as presence.
  function commit() {
    party.revision += 1;
    tabs[meId()] = myTab();
    armInvites();
    broadcast();
    notify();
    presence.publish();
  }

  function newParty(id = makeId(random, 'pt-', 10)) {
    tabs = { [meId()]: myTab() };
    return {
      id,
      revision: 0,
      hostId: meId(),
      members: [{ person: mePerson(), slot: 0, ready: false, fighter: null }],
      status: 'open',
      roomCode: null,
      invites: [],
      emote: null,
    };
  }

  // This tab is out of the party.
  function clearParty() {
    party = null;
    tabs = {};
    missing.clear();
    for (const id of [...timers.keys()]) if (!incoming.some((i) => i.id === id)) disarm(id);
    notify();
    presence.publish();
  }

  function tellInvitee(invite, type) {
    const live = presence.find(invite.person.id);
    if (live) presence.post({ type, inviteId: invite.id }, { toTabs: [live.tabId] });
  }

  // Removes a member and tells their tab (the host does this for a kick, a leave and a member that went quiet).
  function removeMember(personId, reason) {
    const gone = party.members.find((m) => m.person.id === personId);
    if (!gone) return;
    const tab = tabs[personId];
    party.members = party.members.filter((m) => m.person.id !== personId).map((m, index) => ({ ...m, slot: index }));
    delete tabs[personId];
    missing.delete(personId);
    // Whoever joins next starts not ready: a Ready flag belongs to a pair that no longer exists.
    for (const m of party.members) m.ready = false;
    commit();
    if (tab && reason) presence.post({ type: 'party-gone', partyId: party.id, reason }, { toTabs: [tab] });
  }

  // ---- A snapshot from the host, or the answer to our own join ----
  function adopt(message) {
    const next = cleanParty(message.party);
    if (!next) return;
    const me = meId();
    const inIt = next.members.some((m) => m.person.id === me);
    if (!party || party.id !== next.id) {
      if (!inIt || party) return;
    } else if (next.revision <= party.revision) {
      return;
    }
    if (!inIt) {
      clearParty();
      return;
    }
    const nextTabs = {};
    if (message.tabs && typeof message.tabs === 'object') {
      for (const [key, value] of Object.entries(message.tabs).slice(0, PARTY_SIZE)) if (typeof value === 'string') nextTabs[str(key, 32)] = str(value, 40);
    }
    party = next;
    tabs = nextTabs;
    // Any invite that brought us here is used up.
    incoming = incoming.filter((i) => i.partyId !== next.id);
    armInvites();
    notify();
    presence.publish();
  }

  presence.on('party', adopt);
  presence.on('party-gone', (message) => {
    if (party && party.id === message.partyId) clearParty();
  });
  presence.on('invite-cancel', (message) => {
    const had = incoming.length;
    incoming = incoming.filter((i) => i.id !== message.inviteId);
    disarm(message.inviteId);
    if (incoming.length !== had) notify();
  });

  // ---- Requests from other tabs ----
  // A person who is not your friend, or who you blocked, is dropped without a word: nothing tells them why.
  presence.handle('party-invite', (args, from) => {
    const inviter = from.personId;
    if (!social.isFriend(inviter) || social.isBlocked(inviter) || !str(args?.inviteId) || !str(args?.partyId)) return ok();
    if (party && party.members.length >= PARTY_SIZE) return fail('ALREADY_IN_PARTY');
    const person = social.personFor(inviter) ?? { id: inviter, displayName: presence.find(inviter)?.displayName ?? inviter };
    const invite = {
      id: str(args.inviteId),
      partyId: str(args.partyId),
      person,
      expiresAt: Math.min(Number(args.expiresAt) || Infinity, now() + TTL_MS),
      hostTab: from.tabId,
    };
    incoming = [...incoming.filter((i) => i.partyId !== invite.partyId && i.id !== invite.id), invite];
    arm(invite.id, invite.expiresAt, () => {
      const had = incoming.length;
      incoming = incoming.filter((i) => i.id !== invite.id);
      if (incoming.length !== had) notify();
    });
    notify();
    return ok();
  });

  presence.handle('party-join', (args, from) => {
    const joiner = from.personId;
    if (!party || !isHost() || party.id !== str(args?.partyId)) return fail('INVITE_NOT_FOUND');
    if (social.isBlocked(joiner) || !social.isFriend(joiner)) return fail('INVITE_NOT_FOUND');
    if (party.members.some((m) => m.person.id === joiner)) return ok({ party: { ...party }, tabs: { ...tabs } });
    if (party.members.length >= PARTY_SIZE) return fail('PARTY_FULL');
    const inviteId = str(args?.inviteId);
    if (inviteId) {
      const invite = party.invites.find((i) => i.id === inviteId && i.person.id === joiner);
      if (!invite) return fail('INVITE_NOT_FOUND');
      if (invite.expiresAt <= now()) return fail('INVITE_EXPIRED');
    }
    const person = social.personFor(joiner) ?? { id: joiner, displayName: presence.find(joiner)?.displayName ?? joiner };
    party.members.push({ person, slot: 1, ready: false, fighter: null });
    tabs[joiner] = from.tabId;
    // The party is full: any other invite that was waiting is used up.
    for (const invite of party.invites) {
      disarm(invite.id);
      if (invite.person.id !== joiner) tellInvitee(invite, 'invite-cancel');
    }
    party.invites = [];
    commit();
    return ok({ party: { ...party }, tabs: { ...tabs } });
  });

  const asMember = (from) => (party && isHost() ? party.members.find((m) => m.person.id === from.personId) : null);

  presence.handle('party-leave', (args, from) => {
    if (asMember(from)) removeMember(from.personId, null);
    return ok();
  });

  presence.handle('party-ready', (args, from) => {
    const member = asMember(from);
    if (!member) return fail('NOT_IN_PARTY');
    member.ready = Boolean(args?.ready);
    commit();
    return ok();
  });

  presence.handle('party-fighter', (args, from) => {
    const member = asMember(from);
    if (!member) return fail('NOT_IN_PARTY');
    const problems = checkFighter(args?.choice, null, roster);
    if (problems.length > 0) return fail('INVALID_FIGHTER', problems[0]);
    member.fighter = structuredClone(args.choice);
    commit();
    return ok();
  });

  presence.handle('party-emote', (args, from) => {
    const member = asMember(from);
    if (!member) return fail('NOT_IN_PARTY');
    return applyEmote(member.person, args?.emote);
  });

  function applyEmote(person, emote) {
    if (!EMOTE_IDS.includes(emote)) return fail('WRONG_STATE');
    const last = emoteAt.get(person.id);
    if (last !== undefined && now() - last < EMOTE_GAP_MS) return fail('RATE_LIMITED');
    emoteAt.set(person.id, now());
    party.emote = { seq: (party.emote?.seq ?? 0) + 1, from: person.id, emote };
    commit();
    return ok();
  }

  // ---- What the screens call ----
  const hostTab = () => (party ? tabs[party.hostId] : null);

  // A second press on the same friend while the first is on its way shares it.
  const inviting = new Map();
  function invite(friendId) {
    const id = personIdOf(friendId);
    if (inviting.has(id)) return inviting.get(id);
    const running = sendInvite(id).finally(() => inviting.delete(id));
    inviting.set(id, running);
    return running;
  }

  async function sendInvite(friendId) {
    const id = personIdOf(friendId);
    if (!social.isFriend(id)) return fail('FRIEND_NOT_FOUND');
    if (party && !isHost()) return fail('NOT_PARTY_HOST');
    if (party && party.members.length >= PARTY_SIZE) return fail('PARTY_FULL');
    const live = presence.find(id);
    if (!live) return fail('FRIEND_OFFLINE');
    if (live.party && !live.party.open) return fail('ALREADY_IN_PARTY');
    const waiting = party?.invites.find((i) => i.person.id === id);
    if (waiting) return ok({ invite: { ...waiting, person: { ...waiting.person } } });
    // One waiting invite at a time: asking someone else takes the first one back.
    for (const old of party?.invites ?? []) await api.cancelInvite(old.id);
    const base = party ?? null;
    const partyId = base?.id ?? makeId(random, 'pt-', 10);
    const person = social.personFor(id) ?? { id, displayName: live.displayName };
    const sent = { id: makeId(random, 'iv-', 10), partyId, person, expiresAt: now() + TTL_MS };
    const result = await presence.request(live.tabId, 'party-invite', {
      inviteId: sent.id, partyId, expiresAt: sent.expiresAt, hostName: identity.get().displayName,
    });
    if (!result.ok) return result;
    if (party && !isHost()) return fail('NOT_PARTY_HOST');
    if (!party) party = newParty(partyId);
    party.invites.push(sent);
    commit();
    return ok({ invite: { ...sent, person: { ...sent.person } } });
  }

  async function cancelInvite(inviteId) {
    if (!party || !isHost()) return fail(party ? 'NOT_PARTY_HOST' : 'INVITE_NOT_FOUND');
    const found = party.invites.find((i) => i.id === inviteId);
    if (!found) return fail('INVITE_NOT_FOUND');
    party.invites = party.invites.filter((i) => i.id !== inviteId);
    disarm(inviteId);
    tellInvitee(found, 'invite-cancel');
    commit();
    return ok();
  }

  // Joining a party from here ends a party of one with nobody in it; a party with a partner has to be left first.
  async function joinHost(tab, args) {
    if (party && party.members.length >= PARTY_SIZE) return fail('ALREADY_IN_PARTY');
    const previous = party?.id ?? null;
    const result = await presence.request(tab, 'party-join', args);
    if (!result.ok) return result;
    const message = { party: result.value?.party, tabs: result.value?.tabs };
    const next = cleanParty(message.party);
    if (!next || !next.members.some((m) => m.person.id === meId())) return fail('INVITE_NOT_FOUND');
    // The host's snapshot may already have been taken (it is sent before the answer); a party of one of our own is let go first.
    if (previous && party?.id === previous) await api.leave();
    adopt(message);
    return ok({ party: partyView() });
  }

  async function accept(inviteId) {
    const found = incoming.find((i) => i.id === inviteId);
    if (!found) return fail('INVITE_NOT_FOUND');
    if (found.expiresAt <= now()) {
      incoming = incoming.filter((i) => i.id !== inviteId);
      disarm(inviteId);
      notify();
      return fail('INVITE_EXPIRED');
    }
    const result = await joinHost(found.hostTab, { partyId: found.partyId, inviteId });
    if (!result.ok && ['INVITE_NOT_FOUND', 'INVITE_EXPIRED', 'PARTY_FULL'].includes(result.error?.code)) {
      incoming = incoming.filter((i) => i.id !== inviteId);
      disarm(inviteId);
      notify();
    }
    return result;
  }

  async function decline(inviteId) {
    const found = incoming.find((i) => i.id === inviteId);
    if (!found) return fail('INVITE_NOT_FOUND');
    incoming = incoming.filter((i) => i.id !== inviteId);
    disarm(inviteId);
    presence.post({ type: 'invite-declined', inviteId, partyId: found.partyId }, { toTabs: [found.hostTab] });
    notify();
    return ok();
  }

  presence.on('invite-declined', (message) => {
    if (!party || !isHost() || !party.invites.some((i) => i.id === message.inviteId)) return;
    party.invites = party.invites.filter((i) => i.id !== message.inviteId);
    disarm(message.inviteId);
    commit();
  });

  // The Join button on a friend whose party is open.
  async function join(partyId) {
    const id = str(partyId);
    const entry = presence.peers().find((p) => p.party?.id === id);
    if (!entry) return fail('INVITE_NOT_FOUND');
    if (party && party.id === id) return fail('ALREADY_IN_PARTY');
    return joinHost(entry.tabId, { partyId: id, inviteId: null });
  }

  async function leave() {
    if (!party) return fail('NOT_IN_PARTY');
    if (isHost()) {
      for (const waiting of party.invites) {
        disarm(waiting.id);
        tellInvitee(waiting, 'invite-cancel');
      }
      const other = party.members.find((m) => m.person.id !== meId());
      if (other) {
        // The other member takes the party over and is its host from the next snapshot on.
        const next = {
          ...party,
          hostId: other.person.id,
          members: [{ ...other, slot: 0 }],
          invites: [],
          revision: party.revision + 1,
        };
        const nextTabs = { [other.person.id]: tabs[other.person.id] };
        if (nextTabs[other.person.id]) presence.post({ type: 'party', party: next, tabs: nextTabs }, { toTabs: [nextTabs[other.person.id]] });
      }
    } else if (hostTab()) {
      await presence.request(hostTab(), 'party-leave', {});
    }
    clearParty();
    return ok();
  }

  async function kick(personId) {
    if (!party) return fail('NOT_IN_PARTY');
    if (!isHost()) return fail('NOT_PARTY_HOST');
    const id = personIdOf(personId);
    if (id === meId() || !party.members.some((m) => m.person.id === id)) return fail('NOT_IN_PARTY');
    removeMember(id, 'kicked');
    return ok();
  }

  async function setReady(ready) {
    if (!party) return fail('NOT_IN_PARTY');
    if (isHost()) {
      party.members.find((m) => m.person.id === meId()).ready = Boolean(ready);
      commit();
      return ok();
    }
    return presence.request(hostTab(), 'party-ready', { ready: Boolean(ready) });
  }

  async function setFighter(choice) {
    if (!party) return fail('NOT_IN_PARTY');
    const problems = checkFighter(choice, null, roster);
    if (problems.length > 0) return fail('INVALID_FIGHTER', problems[0]);
    if (isHost()) {
      const me = party.members.find((m) => m.person.id === meId());
      if (JSON.stringify(me.fighter) === JSON.stringify(choice)) return ok();
      me.fighter = structuredClone(choice);
      commit();
      return ok();
    }
    const mine = party.members.find((m) => m.person.id === meId());
    if (mine && JSON.stringify(mine.fighter) === JSON.stringify(choice)) return ok();
    return presence.request(hostTab(), 'party-fighter', { choice });
  }

  async function emote(emoteId) {
    if (!party) return fail('NOT_IN_PARTY');
    if (isHost()) return applyEmote(mePerson(), emoteId);
    if (!EMOTE_IDS.includes(emoteId)) return fail('WRONG_STATE');
    return presence.request(hostTab(), 'party-emote', { emote: emoteId });
  }

  // ---- Others coming and going ----
  // Called on every presence change and every heartbeat: a member whose tab has been quiet for the grace time is let go.
  let outSince = null; // since when the host's own word has not listed us
  function sweep() {
    if (!party) {
      outSince = null;
      return;
    }
    // A member the host let go while this tab was away is told by the host's own word: its party no longer lists us.
    if (!isHost()) {
      const word = presence.find(party.hostId)?.party;
      if (!presence.find(party.hostId) || (word?.id === party.id && word.members.includes(meId()))) {
        outSince = null;
      } else if (outSince === null) {
        outSince = now();
      } else if (now() - outSince >= STALE_AFTER_MS) {
        outSince = null;
        clearParty();
        return;
      }
    }
    for (const m of [...party.members]) {
      const id = m.person.id;
      if (id === meId()) continue;
      if (presence.find(id)) {
        missing.delete(id);
      } else if (!missing.has(id)) {
        missing.set(id, now());
        notify();
      } else if (now() - missing.get(id) >= GRACE_MS) {
        if (isHost()) {
          removeMember(id, null);
        } else if (id === party.hostId) {
          // The host's tab is gone: the party is ours now, with ourselves in it.
          missing.delete(id);
          party.members = party.members.filter((x) => x.person.id !== id).map((x, index) => ({ ...x, slot: index }));
          party.hostId = meId();
          party.invites = [];
          tabs = { [meId()]: myTab() };
          commit();
        }
      }
    }
    notify();
  }
  const offChange = presence.onChange(sweep);
  const offTick = presence.onTick(sweep);

  const api = {
    current,
    subscribe(cb) {
      if (typeof cb !== 'function') return () => {};
      subscribers.add(cb);
      try {
        cb(current());
      } catch (error) {
        console.error('[services] party subscriber failed', error);
      }
      return () => subscribers.delete(cb);
    },
    invite,
    cancelInvite,
    accept,
    decline,
    join,
    leave,
    kick,
    setReady,
    setFighter,
    emote,

    /** The host's room changed (made, in a match, closed): its code and stage go into the party so the other member can join. */
    attachRoom(room) {
      if (!party || !isHost()) return;
      const roomCode = room && room.status !== 'closed' ? room.code : null;
      const status = !roomCode ? 'open' : room.status === 'match' ? 'match' : 'room';
      if (party.roomCode === roomCode && party.status === status) return;
      party.roomCode = roomCode;
      party.status = status;
      commit();
    },

    /** A person was blocked: invites from them go, and so does a partner. */
    handleBlock(personId) {
      const id = personIdOf(personId);
      const before = incoming.length;
      incoming = incoming.filter((i) => i.person.id !== id);
      for (const waiting of party && isHost() ? party.invites.filter((i) => i.person.id === id) : []) api.cancelInvite(waiting.id);
      if (party && party.members.some((m) => m.person.id === id)) {
        if (isHost()) removeMember(id, 'blocked');
        else api.leave();
      } else if (incoming.length !== before) {
        notify();
      }
    },

    /** What the other tabs see of this one: the party's id and whether a friend may still join it. */
    openInfo() {
      if (!party) return null;
      return { id: party.id, open: isHost() && party.members.length < PARTY_SIZE, members: party.members.map((m) => m.person.id) };
    },

    dispose() {
      offChange();
      offTick();
      for (const id of [...timers.keys()]) disarm(id);
      subscribers.clear();
    },
  };
  return api;
}
