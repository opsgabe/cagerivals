// The agreement between the screens and the game service. Screens never talk
// to storage, BroadcastChannel or a server directly: they call the operations
// below and render the state they are handed. Today a local fake implements
// them (src/services/fake/); the real backend replaces it later without the
// screens changing.
//
// Every operation is async and resolves to a Result, never rejects:
//   { ok: true, value }   or   { ok: false, error: { code, message } }
// `message` is plain words a player can read; `code` is one of ERRORS.
//
// Ownership (see issue #11):
//   match simulation   gameplay's fight module: fighter state, rules, outcome
//   this service       identity, rooms, readiness, match lifecycle, results,
//                      rematch agreement and match history
//   screens            show service state, send player commands
//
// The pure helpers at the bottom (validation, codes, links) are shared by the
// fake and the screens, so both judge input the same way.

import {
  GAME_VERSION, NAME_MAX, NAME_MIN, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, RULE_OPTIONS,
} from './config.js';
import { checkShape } from '../shell/fight-contract.js';

/**
 * The player on this device. Until accounts exist the id is made locally and
 * kept per browser tab, so two tabs are two players.
 * @typedef {object} Identity
 * @property {string} id
 * @property {string} displayName   checked with checkDisplayName
 */

/**
 * A fighter as chosen in the menu: src/shell/fight-contract.js FighterChoice.
 * @typedef {import('../shell/fight-contract.js').FighterChoice} FighterChoice
 */

/**
 * @typedef {object} RoomRules
 * @property {string} arena        an id from RULE_OPTIONS.arena
 * @property {string} ruleset      an id from RULE_OPTIONS.ruleset
 * @property {1|3|5} rounds         rounds of ROUND_SECONDS, from RULE_OPTIONS.rounds
 * @property {'open'|'matched'} weightClass
 * @property {boolean} walkouts
 */

/**
 * @typedef {'connected'|'reconnecting'|'disconnected'} Connection
 */

/**
 * One player in a room.
 * @typedef {object} Member
 * @property {string} id
 * @property {string} displayName
 * @property {'red'|'blue'} corner        fixed from joining to the result
 * @property {FighterChoice|null} fighter
 * @property {boolean} ready
 * @property {boolean} loaded             has the fight loaded for the current match
 * @property {Connection} connection
 * @property {number|null} graceEndsAt    epoch ms when a reconnecting player is given up on
 * @property {number|null} pingMs         round trip, null when unknown
 * @property {boolean} isPractice         a stand-in the local fake controls
 */

/**
 * The validated outcome of one match.
 * @typedef {object} MatchResult
 * @property {'red'|'blue'|null} winner   null is a draw or no contest
 * @property {string} method              'ko' | 'tko' | 'countout' | 'submission' | 'decision' | 'forfeit' | 'no-contest'
 * @property {number} round
 * @property {number} timeSeconds         fight time when it ended
 * @property {number} [roundTimeSeconds]  seconds into `round` when it ended, for a fight with rounds
 * @property {object} [stats]             whatever the fight tracked, by corner: { red: {...}, blue: {...} }
 * @property {MatchDecision} [decision]    the judges' cards, only when method is 'decision'
 * @property {string} reportedBy          member id
 */

/**
 * The judges' verdict as the room keeps it: by corner, not by fight index.
 * A decision with winner null is a draw.
 * @typedef {object} MatchDecision
 * @property {'red'|'blue'|null} winner
 * @property {'unanimous'|'split'|'majority'|'draw'} kind
 * @property {[number, number][]} cards   three judges' totals, each [red, blue]
 */

/**
 * @typedef {'loading'|'active'|'completed'|'cancelled'|'failed'} MatchStatus
 *   loading    both players are loading the fight; it starts when both report loaded
 *   active     the fight is running; startAt is the shared start time
 *   completed  a result was accepted
 *   cancelled  a player left before the fight started, or loading was abandoned
 *   failed     the fight could not be loaded or run
 */

/**
 * @typedef {object} Match
 * @property {string} id
 * @property {MatchStatus} status
 * @property {FighterChoice[]} loadout     [red, blue], frozen when the match was created
 * @property {RoomRules} rules             frozen with the loadout
 * @property {number|null} startAt         epoch ms both clients start the fight at
 * @property {MatchResult|null} result
 */

/**
 * The shared state of a private room, as every member and screen sees it.
 * `revision` goes up on every change; a snapshot with a lower revision than
 * one already shown is stale and must be ignored.
 * @typedef {object} Room
 * @property {string} code
 * @property {number} revision
 * @property {'lobby'|'match'|'closed'} status
 * @property {string} hostId
 * @property {string} gameVersion
 * @property {RoomRules} rules
 * @property {Member[]} members           at most ROOM_SIZE, red first
 * @property {Match|null} match           the current or latest match
 * @property {string[]} rematchVotes      member ids that asked for a rematch of `match`
 * @property {number} expiresAt           epoch ms when the code stops working
 * @property {string|null} notice         a one-off line for every member, e.g. 'Kai left. You are now the host.'
 */

/**
 * What a match history entry keeps.
 * @typedef {object} MatchRecord
 * @property {string} matchId
 * @property {'private'|'casual'|'ranked'} mode
 * @property {number} endedAt
 * @property {'red'|'blue'} myCorner
 * @property {string} opponentName
 * @property {MatchResult} result
 */

/**
 * The service as the screens use it.
 * @typedef {object} GameService
 * @property {'local'|'online'} kind        'local' is the fake: rooms only reach tabs on this device
 * @property {{ practiceGuest: boolean }} capabilities
 * @property {{
 *   get(): Identity,
 *   setDisplayName(name: string): Promise<Result>,
 * }} identity
 * @property {{
 *   current(): Room|null,
 *   subscribe(cb: (room: Room|null) => void): () => void,
 *   create(rules?: Partial<RoomRules>): Promise<Result>,
 *   join(codeOrLink: string): Promise<Result>,
 *   leave(): Promise<Result>,
 *   setFighter(choice: FighterChoice): Promise<Result>,
 *   setReady(ready: boolean): Promise<Result>,
 *   updateRules(patch: Partial<RoomRules>): Promise<Result>,
 *   start(): Promise<Result>,
 *   reportLoaded(matchId: string): Promise<Result>,
 *   reportFailed(matchId: string, reason: string): Promise<Result>,
 *   reportResult(matchId: string, result: Omit<MatchResult, 'reportedBy'>): Promise<Result>,
 *   requestRematch(matchId: string): Promise<Result>,
 *   backToLobby(): Promise<Result>,
 *   addPracticeGuest(): Promise<Result>,
 * }} rooms
 * @property {{ list(): Promise<Result> }} history
 * @property {() => void} dispose
 *
 * Rules every implementation keeps:
 * - Room membership, readiness, rules and results change only through the
 *   service; a screen never edits a Room it was given.
 * - updateRules (host only) and setFighter clear every member's ready flag
 *   when they change anything, and the change is visible to all members.
 * - start (host only) needs two members, both ready, both fighters valid under
 *   the rules. It freezes [red, blue] fighters and the rules into a new Match.
 * - A match becomes 'active' only when every member reported loaded; both
 *   clients then begin the fight at match.startAt.
 * - reportResult and requestRematch are safe to repeat: the same report for
 *   the same matchId is accepted once and later copies return the stored
 *   outcome. A report for an old matchId fails with STALE.
 * - A rematch begins when both members voted for the same matchId.
 * - In a lobby, if the host leaves, the other member becomes host.
 * - A member who stops answering is 'reconnecting' for RECONNECT_GRACE_SECONDS
 *   (graceEndsAt says until when). Back in time: nothing is lost. Too late:
 *   in a lobby they are removed; in an active match the other member wins by
 *   'forfeit'; while loading, the match is cancelled.
 */

/** @typedef {{ ok: true, value?: any } | { ok: false, error: { code: string, message: string } }} Result */

// Error codes and the words players see for them. A service may give a more
// specific message; screens fall back to these.
export const ERRORS = {
  ROOM_NOT_FOUND: 'No room uses that code. Check it and try again.',
  ROOM_EXPIRED: 'That invite has expired. Ask for a new code.',
  ROOM_FULL: 'That room already has two fighters.',
  VERSION_MISMATCH: 'That room is on a different version of Cage Rivals. Both players need to reload.',
  BAD_CODE: `Room codes are ${ROOM_CODE_LENGTH} letters and numbers.`,
  NOT_IN_ROOM: 'You are not in a room.',
  ALREADY_IN_ROOM: 'Leave your current room first.',
  NOT_HOST: 'Only the host can do that.',
  NOT_READY: 'Both fighters must be ready.',
  NEED_OPPONENT: 'Waiting for an opponent to join.',
  INVALID_FIGHTER: 'That fighter is not allowed by this room.',
  INVALID_RULES: 'That setting is not available.',
  INVALID_NAME: `Names are ${NAME_MIN} to ${NAME_MAX} letters, numbers, spaces, - or _.`,
  WRONG_STATE: 'That is not possible right now.',
  STALE: 'That match has already ended.',
  OPPONENT_LEFT: 'Your opponent left.',
  MATCH_UNAVAILABLE: 'The match could not be started.',
  TIMEOUT: 'The room did not answer. Check your connection and try again.',
  STORAGE_UNAVAILABLE: 'This browser does not allow saving, so this could not be kept.',
  UNSUPPORTED: 'Not available yet.',
};

export const ok = (value) => ({ ok: true, value });
export const fail = (code, message = ERRORS[code] ?? 'Something went wrong.') => ({ ok: false, error: { code, message } });

export const CORNERS = ['red', 'blue'];

export function defaultRules() {
  return {
    arena: RULE_OPTIONS.arena[0].id,
    ruleset: RULE_OPTIONS.ruleset[0].id,
    rounds: RULE_OPTIONS.rounds[0],
    weightClass: RULE_OPTIONS.weightClass[0].id,
    walkouts: RULE_OPTIONS.walkouts[0],
  };
}

// Returns the rules with `patch` applied, or null when any value is not offered.
export function applyRules(rules, patch = {}) {
  const next = { ...rules };
  for (const [key, value] of Object.entries(patch ?? {})) {
    const options = RULE_OPTIONS[key];
    if (!options) return null;
    const allowed = options.map((option) => (typeof option === 'object' ? option.id : option));
    if (!allowed.includes(value)) return null;
    next[key] = value;
  }
  return next;
}

// Trimmed, single-spaced name, or null when it is not allowed.
export function checkDisplayName(name) {
  if (typeof name !== 'string') return null;
  const clean = name.trim().replace(/\s+/g, ' ');
  if (clean.length < NAME_MIN || clean.length > NAME_MAX) return null;
  if (!/^[\p{L}\p{N} _-]+$/u.test(clean)) return null;
  return clean;
}

// The room code inside whatever the player typed or pasted (a bare code, a
// code with spaces or dashes, or a full invite link), or null.
export function parseRoomCode(input) {
  if (typeof input !== 'string') return null;
  let text = input.trim();
  try {
    const url = new URL(text);
    text = url.searchParams.get('room') ?? '';
  } catch {
    // Not a link: the text itself is the code.
  }
  const code = text.toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== ROOM_CODE_LENGTH) return null;
  for (const char of code) if (!ROOM_CODE_ALPHABET.includes(char)) return null;
  return code;
}

// A link that opens this page and joins the room.
export function inviteLink(code, href = globalThis.location?.href ?? '') {
  try {
    const url = new URL(href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', code);
    return url.toString();
  } catch {
    return `?room=${code}`;
  }
}

// Problems with a fighter under a room's rules, in plain words; empty when
// it is allowed. `roster` is the fight module's roster (fight-contract.js).
// `other` is the opponent's current choice, for rules that compare the two.
// The body sliders are checked whatever the roster offers; they never change
// what a room's rules allow.
export function checkFighter(choice, rules, roster, other = null) {
  const problems = [];
  if (!choice || typeof choice !== 'object') return ['No fighter chosen.'];
  problems.push(...checkShape(choice.shape));
  const tables = {
    model: (roster?.models ?? []).map((m) => (typeof m === 'string' ? m : m.id)),
    height: Object.values(roster?.heights ?? {}),
    weight: Object.keys(roster?.weights ?? {}),
    skin: Object.values(roster?.skins ?? {}),
    shorts: Object.values(roster?.colors ?? {}),
    gloves: Object.values(roster?.colors ?? {}),
  };
  for (const [key, allowed] of Object.entries(tables)) {
    if (allowed.length === 0 || !(key in choice)) continue;
    if (!allowed.includes(choice[key])) problems.push(`${key} "${choice[key]}" is not on the roster.`);
  }
  if (rules?.weightClass === 'matched' && other && other.weight && choice.weight && other.weight !== choice.weight) {
    problems.push('This room needs both fighters in the same weight class.');
  }
  return problems;
}

export { GAME_VERSION };
