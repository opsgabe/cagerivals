// The rules of a private room, as plain functions on a Room object. Only the
// tab that holds the room's authority (the host's tab) runs them; every other
// tab sends it commands and shows the snapshots it hands back. Nothing here
// touches storage, channels or timers, so the rules can be read and tested on
// their own and the real backend can copy them.
//
// Each change goes through `transact`: it works on a copy, and only when the
// copy really differs does it get a new revision and count as activity. A
// command that changes nothing returns `room: null`, so the caller sends no
// snapshot and nobody's ready flag is touched for nothing.
//
// Finished matches come back as `records` ({ memberId, record }) for the
// caller to save in each player's history.

import {
  RECONNECT_GRACE_SECONDS, ROOM_CODE_TTL_MINUTES, ROOM_SIZE,
} from '../config.js';
import {
  CORNERS, applyRules, checkDisplayName, checkFighter, fail, ok,
} from '../contract.js';
import { checkShape, cleanShape } from '../../shell/fight-contract.js';

// How long after both players report loaded the fight starts, so both tabs
// have a moment to hear the news and count down together.
export const MATCH_START_DELAY_MS = 1500;

// A Quick Match room (mode 'casual') starts by itself: this long after the second fighter joined, which is how long the
// "Match found" panel shows, and then every CASUAL_RETRY_MS until both fighters are set. A room that has still not
// started CASUAL_GIVE_UP_MS after the second fighter joined is abandoned (the fake's authority leaves it).
export const CASUAL_START_DELAY_MS = 2000;
export const CASUAL_RETRY_MS = 500;
export const CASUAL_GIVE_UP_MS = 8000;

const GRACE_MS = RECONNECT_GRACE_SECONDS * 1000;
const TTL_MS = ROOM_CODE_TTL_MINUTES * 60 * 1000;
const PICK_KEYS = ['model', 'height', 'weight', 'skin', 'shorts', 'gloves'];
const METHODS = ['ko', 'tko', 'countout', 'submission', 'decision', 'forfeit', 'no-contest'];
const CORNER_NAMES = { red: 'red', blue: 'blue' };
export const PRACTICE_NAME = 'Practice Partner';

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Only the known picker keys, as strings, always in the same order, so two
// equal choices compare equal however they were built. The body sliders come
// last, in their clean form, and only when they are not the stock body.
function cleanChoice(choice) {
  if (!choice || typeof choice !== 'object') return null;
  const out = {};
  for (const key of PICK_KEYS) if (typeof choice[key] === 'string') out[key] = choice[key];
  const shape = cleanShape(choice.shape);
  if (shape) out.shape = shape;
  return out;
}

const findMember = (room, id) => room.members.find((m) => m.id === id) ?? null;
const opponentOf = (room, id) => room.members.find((m) => m.id !== id) ?? null;
const isPresent = (m) => m.connection !== 'disconnected';
const humans = (room) => room.members.filter((m) => !m.isPractice && isPresent(m));
const practiceOf = (room) => room.members.find((m) => m.isPractice) ?? null;
const freeCorner = (room) => CORNERS.find((corner) => !room.members.some((m) => m.corner === corner)) ?? null;

function sortMembers(room) {
  room.members.sort((a, b) => CORNERS.indexOf(a.corner) - CORNERS.indexOf(b.corner));
}

function newMember({ id, displayName, corner, fighter = null, isPractice = false }) {
  return {
    id,
    displayName,
    corner,
    fighter,
    ready: false,
    loaded: false,
    connection: 'connected',
    graceEndsAt: null,
    pingMs: null,
    isPractice,
  };
}

function clearReady(room) {
  for (const m of room.members) m.ready = false;
}

// The problems with one member's fighter, judged against the other member's.
function fighterProblems(room, member, roster) {
  const other = opponentOf(room, member.id);
  return checkFighter(member.fighter, room.rules, roster, other?.fighter ?? null);
}

/**
 * A new room with its host in the red corner. `mode` 'casual' is a Quick Match room; anything else is a private room.
 * @param {{ code: string, host: { id: string, displayName: string }, rules: object, now: number, gameVersion: string, mode?: 'private'|'casual' }} options
 */
export function createRoom({
  code, host, rules, now, gameVersion, mode = 'private',
}) {
  return {
    code,
    mode: mode === 'casual' ? 'casual' : 'private',
    revision: 1,
    // Which tab's reign this is: a takeover starts a new term. A snapshot
    // from an older term is ignored whatever its revision, so a host tab that
    // froze and comes back cannot overrule the tab that took the room over.
    term: 1,
    status: 'lobby',
    hostId: host.id,
    gameVersion,
    rules: clone(rules),
    members: [newMember({ id: host.id, displayName: host.displayName, corner: 'red' })],
    match: null,
    rematchVotes: [],
    expiresAt: now + TTL_MS,
    notice: null,
  };
}

/**
 * Runs `change(draft, records)` on a copy of the room.
 * @returns {{ result: object, room: object|null, records: object[] }}
 *   room is null when the command failed or changed nothing
 */
export function transact(room, ctx, change, { activity = true } = {}) {
  const draft = clone(room);
  draft.notice = null;
  const records = [];
  const result = change(draft, records) ?? ok();
  if (!result.ok) return { result, room: null, records: [] };
  const changed = draft.notice !== null || !same({ ...draft, notice: null }, { ...room, notice: null });
  if (!changed) return { result, room: null, records };
  sortMembers(draft);
  draft.revision = room.revision + 1;
  if (activity) draft.expiresAt = Math.max(draft.expiresAt, ctx.now + TTL_MS);
  return { result, room: draft, records };
}

// --- match lifecycle ------------------------------------------------------

function createMatch(room, ctx, loadout, rules) {
  room.match = {
    id: ctx.makeId('m-'),
    status: 'loading',
    loadout: clone(loadout),
    rules: clone(rules),
    startAt: null,
    result: null,
  };
  room.status = 'match';
  room.rematchVotes = [];
  for (const m of room.members) {
    m.ready = false;
    // The practice partner lives in the host's tab, so it is loaded as soon as the host is.
    m.loaded = m.isPractice;
  }
}

// Back to the lobby after a match: anyone who is gone for good leaves their
// seat now, and everyone readies again. Fighters are kept.
function toLobby(room) {
  room.status = 'lobby';
  room.members = room.members.filter(isPresent);
  room.rematchVotes = [];
  for (const m of room.members) {
    m.ready = false;
    m.loaded = false;
  }
}

function finish(room, records, result, ctx) {
  const match = room.match;
  match.status = 'completed';
  match.result = result;
  room.rematchVotes = [];
  for (const m of room.members) {
    m.ready = false;
    if (m.isPractice) continue;
    const other = opponentOf(room, m.id);
    records.push({
      memberId: m.id,
      record: {
        matchId: match.id,
        mode: room.mode === 'casual' ? 'casual' : 'private',
        endedAt: ctx.now,
        myCorner: m.corner,
        opponentName: other?.displayName ?? 'Opponent',
        result: clone(result),
      },
    });
  }
}

// A result as the host's fight reported it, or null when it is not usable.
function cleanResult(raw, reportedBy) {
  if (!raw || typeof raw !== 'object') return null;
  if (!(raw.winner === null || CORNERS.includes(raw.winner))) return null;
  if (!METHODS.includes(raw.method)) return null;
  const round = raw.round ?? 1;
  const timeSeconds = raw.timeSeconds ?? 0;
  if (!Number.isInteger(round) || round < 1) return null;
  if (typeof timeSeconds !== 'number' || !Number.isFinite(timeSeconds) || timeSeconds < 0) return null;
  const result = { winner: raw.winner, method: raw.method, round, timeSeconds, reportedBy };
  if (raw.stats && typeof raw.stats === 'object') {
    try {
      result.stats = clone(raw.stats);
    } catch {
      // Stats are extra; a result without them is still a result.
    }
  }
  if (typeof raw.roundTimeSeconds === 'number' && Number.isFinite(raw.roundTimeSeconds) && raw.roundTimeSeconds >= 0) {
    result.roundTimeSeconds = raw.roundTimeSeconds;
  }
  const decision = cleanDecision(raw.decision);
  if (raw.method === 'decision' && decision) result.decision = decision;
  return result;
}

// The judges' cards by corner, or null when they are missing or not usable.
// Like stats they are extra: the winner and method above are the result.
const DECISION_KINDS = ['unanimous', 'split', 'majority', 'draw'];
function cleanDecision(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!(raw.winner === null || CORNERS.includes(raw.winner))) return null;
  if (!DECISION_KINDS.includes(raw.kind)) return null;
  const card = (pair) => Array.isArray(pair) && pair.length === 2 && pair.every((n) => Number.isInteger(n) && n >= 0);
  if (!Array.isArray(raw.cards) || raw.cards.length !== 3 || !raw.cards.every(card)) return null;
  return { winner: raw.winner, kind: raw.kind, cards: raw.cards.map(([red, blue]) => [red, blue]) };
}

// --- leaving, going quiet, coming back ----------------------------------

/**
 * Someone is gone: they left on purpose (`how` 'left') or did not come back
 * within the grace time ('timeout'). In a lobby they lose their seat; while
 * loading the match is cancelled; in a running fight the other corner wins
 * by forfeit. After a fight they stay listed as disconnected, so the result
 * screen still has both names, until the room goes back to the lobby.
 */
function removeMember(room, records, id, how, ctx) {
  const m = findMember(room, id);
  if (!m) return;
  const name = m.displayName;
  const verb = how === 'left' ? 'left' : 'did not come back';
  const other = opponentOf(room, id);
  const match = room.match;
  let line = `${name} ${verb}.`;

  if (room.status === 'match' && match?.status === 'loading') {
    match.status = 'cancelled';
    room.members = room.members.filter((x) => x.id !== id);
    toLobby(room);
    line = `${name} ${verb}. The match was cancelled.`;
  } else if (room.status === 'match' && match?.status === 'active') {
    m.connection = 'disconnected';
    m.graceEndsAt = null;
    const started = match.startAt ?? ctx.now;
    finish(room, records, {
      winner: other?.corner ?? null,
      method: other ? 'forfeit' : 'no-contest',
      round: 1,
      timeSeconds: Math.max(0, (ctx.now - started) / 1000),
      reportedBy: other?.id ?? id,
    }, ctx);
    if (other) line = `${name} ${verb}. ${other.displayName} wins by forfeit.`;
  } else if (room.status === 'match') {
    m.connection = 'disconnected';
    m.graceEndsAt = null;
    m.ready = false;
    room.rematchVotes = [];
  } else {
    room.members = room.members.filter((x) => x.id !== id);
  }

  if (room.hostId === id) {
    const next = humans(room).find((x) => x.id !== id);
    if (next) {
      room.hostId = next.id;
      line += ` ${next.displayName} is now the host.`;
    }
  }
  // A room with no real player left is over, practice partner or not.
  if (humans(room).length === 0) room.status = 'closed';
  room.notice = line;
}

// True when `next` is a later version of the room than `room`: a later term,
// or the same term and a higher revision. Rooms saved before terms existed
// count as term 1.
export function isNewer(next, room) {
  const term = (r) => (Number.isInteger(r?.term) ? r.term : 1);
  if (term(next) !== term(room)) return term(next) > term(room);
  return next.revision > room.revision;
}

export function memberLeft(room, id, ctx) {
  return transact(room, ctx, (draft, records) => removeMember(draft, records, id, 'left', ctx));
}

// Silence ran past the grace time.
export function memberTimedOut(room, id, ctx) {
  return transact(room, ctx, (draft, records) => removeMember(draft, records, id, 'timeout', ctx), { activity: false });
}

export function markReconnecting(room, id, ctx) {
  return transact(room, ctx, (draft) => {
    const m = findMember(draft, id);
    if (!m || m.connection !== 'connected') return;
    m.connection = 'reconnecting';
    m.graceEndsAt = ctx.now + GRACE_MS;
    draft.notice = `${m.displayName} lost connection. Waiting ${RECONNECT_GRACE_SECONDS} seconds for them.`;
  }, { activity: false });
}

export function markConnected(room, id, ctx) {
  return transact(room, ctx, (draft) => {
    const m = findMember(draft, id);
    if (!m || m.connection !== 'reconnecting') return;
    m.connection = 'connected';
    m.graceEndsAt = null;
    draft.notice = `${m.displayName} is back.`;
  }, { activity: false });
}

/**
 * The host's tab went quiet past the grace time and `newHostId` takes the
 * room over. The old host is then treated like any member who did not come
 * back, and the new host's tab holds the room from here on.
 */
export function takeOver(room, newHostId, ctx) {
  return transact(room, ctx, (draft, records) => {
    const oldHostId = draft.hostId;
    const me = findMember(draft, newHostId);
    draft.hostId = newHostId;
    draft.term = (Number.isInteger(draft.term) ? draft.term : 1) + 1;
    removeMember(draft, records, oldHostId, 'timeout', ctx);
    if (me && draft.status !== 'closed') draft.notice = `${draft.notice} ${me.displayName} is now the host.`;
  }, { activity: false });
}

// --- the practice partner ---------------------------------------------

// The roster's default fighter for that corner, moved to the opponent's
// weight class when the rules ask both to match.
function practiceFighter(room, corner, roster) {
  const base = cleanChoice(roster?.defaults?.[CORNERS.indexOf(corner)]) ?? {};
  const other = room.members.find((m) => !m.isPractice);
  if (room.rules.weightClass === 'matched' && other?.fighter?.weight) base.weight = other.fighter.weight;
  return base;
}

// Keeps the practice partner's fighter valid after the rules or the
// opponent's fighter changed.
function syncPractice(room, roster) {
  const p = practiceOf(room);
  if (!p) return;
  if (fighterProblems(room, p, roster).length > 0) p.fighter = practiceFighter(room, p.corner, roster);
}

// True when the practice partner should ready up soon: in the lobby, every
// real player ready, and it is not yet.
export function practiceWantsReady(room, roster) {
  const p = room ? practiceOf(room) : null;
  if (!p || room.status !== 'lobby' || p.ready) return false;
  const players = humans(room);
  return players.length > 0 && players.every((m) => m.ready) && fighterProblems(room, p, roster).length === 0;
}

export function practiceReady(room, ctx) {
  return transact(room, ctx, (draft) => {
    if (!practiceWantsReady(draft, ctx.roster)) return;
    practiceOf(draft).ready = true;
  });
}

// --- a Quick Match room ----------------------------------------------------

/**
 * True when a casual room that has not had a match yet has both fighters present and is waiting for the authority to
 * start it. (A room that went back to its lobby after a match that failed or was called off does not start again by itself.)
 */
export function casualWantsStart(room) {
  return Boolean(room) && room.mode === 'casual' && room.status === 'lobby' && room.match === null
    && room.members.length === ROOM_SIZE && room.members.every((m) => m.connection === 'connected' && !m.isPractice);
}

/**
 * Starts a casual room: nobody confirms anything in a Quick Match, so readiness is implied and `start`'s own checks (two
 * members, both fighters valid under the rules) are the only ones. A failure changes nothing (room: null).
 */
export function casualStart(room, ctx) {
  return transact(room, ctx, (draft, records) => {
    if (!casualWantsStart(draft)) return fail('WRONG_STATE');
    for (const m of draft.members) m.ready = true;
    return COMMANDS.start(draft, records, draft.hostId, {}, ctx);
  });
}

// --- commands ---------------------------------------------------------

const lobbyOnly = (room) => (room.status === 'lobby' ? null : fail('WRONG_STATE', 'That can only be changed in the lobby.'));
const hostOnly = (room, from) => (room.hostId === from ? null : fail('NOT_HOST'));

// The current match when `matchId` names it, else a STALE failure.
function currentMatch(room, matchId) {
  const match = room.match;
  if (!match || match.id !== matchId) return { error: fail('STALE') };
  return { match };
}

const COMMANDS = {
  join(draft, records, from, args, ctx) {
    if (args.gameVersion !== draft.gameVersion) return fail('VERSION_MISMATCH');
    const name = checkDisplayName(args.displayName) ?? 'Fighter';
    const existing = findMember(draft, from);
    if (existing) {
      // The same player coming back, for example after a reload.
      if (existing.connection === 'disconnected') {
        return fail('WRONG_STATE', 'You were away too long and lost your place in this room.');
      }
      existing.connection = 'connected';
      existing.graceEndsAt = null;
      existing.displayName = name;
      return ok();
    }
    if (draft.status === 'closed') return fail('ROOM_NOT_FOUND');
    if (ctx.now > draft.expiresAt) return fail('ROOM_EXPIRED');
    const corner = freeCorner(draft);
    if (draft.members.length >= ROOM_SIZE || !corner) return fail('ROOM_FULL');
    if (draft.status !== 'lobby') return fail('WRONG_STATE', 'That room is in a match. Try again when it ends.');
    draft.members.push(newMember({ id: from, displayName: name, corner }));
    draft.notice = `${name} joined the ${CORNER_NAMES[corner]} corner.`;
    return ok();
  },

  setName(draft, records, from, args) {
    const name = checkDisplayName(args.displayName);
    if (!name) return fail('INVALID_NAME');
    findMember(draft, from).displayName = name;
    return ok();
  },

  setFighter(draft, records, from, args, ctx) {
    const wrong = lobbyOnly(draft);
    if (wrong) return wrong;
    const me = findMember(draft, from);
    // cleanChoice quietly drops bad slider values, so they are refused on
    // the raw input first.
    const shapeProblems = checkShape(args.choice?.shape);
    if (shapeProblems.length > 0) return fail('INVALID_FIGHTER', shapeProblems[0]);
    const choice = cleanChoice(args.choice);
    // Checked against the roster and rules only. Rules that compare the two
    // fighters (the same weight class) are checked when readying and at the
    // start: checking them here would lock both players into whatever weight
    // was picked first, with no way for either to move.
    const problems = checkFighter(choice, draft.rules, ctx.roster, null);
    if (problems.length > 0) return fail('INVALID_FIGHTER', problems[0]);
    if (same(me.fighter, choice)) return ok();
    me.fighter = choice;
    clearReady(draft);
    syncPractice(draft, ctx.roster);
    return ok();
  },

  setReady(draft, records, from, args, ctx) {
    const wrong = lobbyOnly(draft);
    if (wrong) return wrong;
    const me = findMember(draft, from);
    const ready = Boolean(args.ready);
    if (ready) {
      const problems = fighterProblems(draft, me, ctx.roster);
      if (problems.length > 0) return fail('INVALID_FIGHTER', problems[0]);
    }
    me.ready = ready;
    return ok();
  },

  updateRules(draft, records, from, args, ctx) {
    const wrong = hostOnly(draft, from) ?? lobbyOnly(draft);
    if (wrong) return wrong;
    const patch = args.patch;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return fail('INVALID_RULES');
    const next = applyRules(draft.rules, patch);
    if (!next) return fail('INVALID_RULES');
    if (same(next, draft.rules)) return ok();
    draft.rules = next;
    clearReady(draft);
    syncPractice(draft, ctx.roster);
    return ok();
  },

  start(draft, records, from, args, ctx) {
    const wrong = hostOnly(draft, from) ?? lobbyOnly(draft);
    if (wrong) return wrong;
    if (draft.members.length < ROOM_SIZE) return fail('NEED_OPPONENT');
    const away = draft.members.find((m) => m.connection !== 'connected');
    if (away) return fail('WRONG_STATE', `Waiting for ${away.displayName} to reconnect.`);
    if (!draft.members.every((m) => m.ready)) return fail('NOT_READY');
    for (const m of draft.members) {
      const problems = fighterProblems(draft, m, ctx.roster);
      if (problems.length > 0) return fail('INVALID_FIGHTER', `${m.displayName} (${CORNER_NAMES[m.corner]} corner): ${problems[0]}`);
    }
    const loadout = CORNERS.map((corner) => draft.members.find((m) => m.corner === corner).fighter);
    createMatch(draft, ctx, loadout, draft.rules);
    return ok();
  },

  reportLoaded(draft, records, from, args, ctx) {
    const { match, error } = currentMatch(draft, args.matchId);
    if (error) return error;
    if (match.status === 'active') return ok();
    if (match.status !== 'loading') return fail('STALE');
    findMember(draft, from).loaded = true;
    if (draft.members.every((m) => m.loaded)) {
      match.status = 'active';
      match.startAt = ctx.now + MATCH_START_DELAY_MS;
    }
    return ok();
  },

  reportFailed(draft, records, from, args) {
    const { match, error } = currentMatch(draft, args.matchId);
    if (error) return error;
    if (match.status === 'failed') return ok();
    if (match.status !== 'loading' && match.status !== 'active') return fail('STALE');
    match.status = 'failed';
    toLobby(draft);
    const name = findMember(draft, from)?.displayName ?? 'A player';
    draft.notice = `The fight could not run on ${name}'s screen. Back to the lobby.`;
    return ok();
  },

  reportResult(draft, records, from, args, ctx) {
    const { match, error } = currentMatch(draft, args.matchId);
    if (error) return error;
    // The host's fight is the one that counts; the guest's copy is only shown.
    if (draft.hostId !== from) return fail('NOT_HOST');
    if (match.status === 'completed') return ok();
    if (match.status === 'loading') return fail('WRONG_STATE', 'The fight has not started yet.');
    if (match.status !== 'active') return fail('STALE');
    const result = cleanResult(args.result, from);
    if (!result) return fail('WRONG_STATE', 'That result is not valid.');
    finish(draft, records, result, ctx);
    return ok();
  },

  requestRematch(draft, records, from, args, ctx) {
    const { match, error } = currentMatch(draft, args.matchId);
    if (error) return error;
    if (draft.status !== 'match' || match.status !== 'completed') return fail('WRONG_STATE');
    const other = opponentOf(draft, from);
    if (!other || !isPresent(other)) return fail('OPPONENT_LEFT');
    if (!draft.rematchVotes.includes(from)) draft.rematchVotes.push(from);
    // The practice partner always wants another go.
    const p = practiceOf(draft);
    if (p && !draft.rematchVotes.includes(p.id)) draft.rematchVotes.push(p.id);
    if (draft.members.every((m) => draft.rematchVotes.includes(m.id))) createMatch(draft, ctx, match.loadout, match.rules);
    return ok();
  },

  backToLobby(draft) {
    if (draft.status === 'lobby') return ok();
    const status = draft.match?.status;
    if (status === 'loading' || status === 'active') return fail('WRONG_STATE', 'The match is still on.');
    toLobby(draft);
    return ok();
  },

  addPracticeGuest(draft, records, from, args, ctx) {
    const wrong = hostOnly(draft, from) ?? lobbyOnly(draft);
    if (wrong) return wrong;
    const corner = freeCorner(draft);
    if (draft.members.length >= ROOM_SIZE || !corner) return fail('ROOM_FULL');
    draft.members.push(newMember({
      id: ctx.makeId('practice-'),
      displayName: PRACTICE_NAME,
      corner,
      fighter: practiceFighter(draft, corner, ctx.roster),
      isPractice: true,
    }));
    draft.notice = `${PRACTICE_NAME} took the ${CORNER_NAMES[corner]} corner. The CPU plays it.`;
    return ok();
  },

  leave(draft, records, from, args, ctx) {
    removeMember(draft, records, from, 'left', ctx);
    return ok();
  },
};

/**
 * Applies one player's command to the room.
 * @param {object} room
 * @param {string} from    the member id sending it
 * @param {string} op      a key of COMMANDS
 * @param {object} args
 * @param {{ now: number, roster: object, makeId: (prefix: string) => string }} ctx
 */
export function applyCommand(room, from, op, args, ctx) {
  const command = Object.prototype.hasOwnProperty.call(COMMANDS, op) ? COMMANDS[op] : null;
  if (!command) return { result: fail('UNSUPPORTED'), room: null, records: [] };
  const member = findMember(room, from);
  if (op !== 'join' && (!member || !isPresent(member))) return { result: fail('NOT_IN_ROOM'), room: null, records: [] };
  return transact(room, ctx, (draft, records) => command(draft, records, from, args ?? {}, ctx));
}
