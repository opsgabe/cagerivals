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
 * @property {'private'|'casual'} [mode]  'casual' is a room Quick Match made: it has no lobby, starts by itself once both fighters are
 *   set, and is never offered to friends (absent means 'private')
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
  // Gym Hub (issue 11): social, party, wallet and inventory. Each message names the next action.
  USER_NOT_FOUND: 'No fighter has that name. Check the spelling and try again.',
  SELF_TARGET: 'That is your own name. Type the name of a friend instead.',
  ALREADY_FRIENDS: 'You are already friends. Find them in your friends list.',
  REQUEST_PENDING: 'A request is already waiting for that fighter. Give them time to answer.',
  REQUEST_NOT_FOUND: 'That request is gone. Refresh the list.',
  FRIEND_NOT_FOUND: 'That fighter is not on your friends list. Refresh the list.',
  FRIEND_LIMIT: 'Your friends list is full. Remove a friend to add someone new.',
  USER_UNAVAILABLE: 'That fighter cannot be added right now. Try someone else.',
  FRIEND_OFFLINE: 'That friend is offline. Invite them when they are online.',
  INVALID_REASON: 'Choose one of the listed reasons.',
  RATE_LIMITED: 'Too many requests. Wait a few seconds and try again.',
  PARTY_FULL: 'That party already has two fighters. Ask for a new invite or start your own party.',
  NOT_IN_PARTY: 'You are not in a party. Invite a friend to start one.',
  ALREADY_IN_PARTY: 'Leave your current party first.',
  NOT_PARTY_HOST: 'Only the party host can do that.',
  INVITE_NOT_FOUND: 'That invite is gone. Ask your friend to invite you again.',
  INVITE_EXPIRED: 'That invite has expired. Ask your friend to invite you again.',
  INSUFFICIENT_FUNDS: 'Not enough Cage Cash. Win a fight to earn more.',
  ITEM_NOT_FOUND: 'That item is not in the shop. Reload the page and try again.',
  ITEM_NOT_OWNED: 'You do not own that item yet. Buy it in the shop first.',
  ALREADY_OWNED: 'You already own that item. Equip it in Customize.',
  // Quick Match (issue 11): the one new code.
  NO_OPPONENT: 'Nobody else is looking for a match right now. Practice against the CPU, or try again in a moment.',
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

// ============================================================================
// Gym Hub additions (issue 11): social, party, wallet, inventory, matchmaking.
//
// This block is typedefs only: no runtime code. The only other change in this
// file is the new error codes at the end of ERRORS; nothing existing is edited.
// It is kept in one place, after everything else in this file, so a merge with
// the netplay work (issue 21) is two additions to keep, not a conflict to
// untangle. docs/UI-GYM-HUB.md section 8 explains every name below.
//
// The new namespaces are optional. A service that has none of them still
// works, and the screens then leave the matching parts out (absent, never
// "coming later"): `GameCapabilities` says what a service has. Every call
// resolves to a Result and never rejects, like everything else in this file.
// Names shown to players are already checked with checkDisplayName by the
// service, and screens still set them as text only. Constants used below
// (FRIENDS_MAX 50, PARTY_SIZE 2, PARTY_INVITE_TTL_SECONDS 60) are added to
// config.js by the step that needs them.
// ============================================================================

/**
 * What a service supports, so a screen shows a feature only when it exists.
 * `practiceGuest` is the flag that is already on GameService.capabilities;
 * a service that adds the rest puts them in the same object (the narrower
 * type on GameService.capabilities is updated once issue 21 has merged).
 * The local fake answers: practiceGuest true, quickMatch true, social
 * 'local', party true, wallet true, inventory true.
 * @typedef {object} GameCapabilities
 * @property {boolean} practiceGuest
 * @property {boolean} [quickMatch]  matchmaking exists (service.matchmaking): the Quick Match mode is offered only when true
 * @property {'none'|'local'|'online'} [social]  'local' means people on this device only; the panel says so
 * @property {boolean} [party]       service.party exists
 * @property {boolean} [wallet]      service.wallet exists: the wallet and the Shop tab appear
 * @property {boolean} [inventory]   service.inventory exists: cosmetics, equip and purchase
 */

/**
 * @typedef {'online'|'lobby'|'match'|'away'|'offline'} Presence
 *   The words a screen shows, in this order: Online, In lobby, In match, Away, Offline.
 */

/**
 * Another player, as a screen may show them.
 * @typedef {object} Person
 * @property {string} id
 * @property {string} displayName   checked with checkDisplayName; set as text only
 */

/**
 * @typedef {object} Friend
 * @property {string} id
 * @property {string} displayName
 * @property {Presence} presence
 * @property {number|null} lastSeenAt  epoch ms they were last seen, null while online or unknown
 * @property {{ kind: 'party'|'room', code: string }|null} joinable  where the Join button goes; null hides Join.
 *   `code` is the party id for kind 'party' (it goes to party.join) and the room code for kind 'room' (it goes to rooms.join).
 *   A service sets it only when the friend allows it: an open party, or a room with a free seat.
 * @property {FighterChoice|null} fighter  the look to draw if they join your party; null when unknown
 */

/**
 * A friend request. `direction` is from the point of view of this player.
 * @typedef {object} FriendRequest
 * @property {string} id
 * @property {'in'|'out'} direction
 * @property {Person} person        who it came from (in) or went to (out)
 * @property {number} sentAt        epoch ms
 */

/**
 * Everything the friends panel and the Social tab show.
 * `revision` goes up on every change; a snapshot with a lower revision than
 * one already shown is stale and must be ignored, as with Room. Revisions are
 * only comparable within one subscription: the first snapshot after subscribe
 * (including a resubscribe after a reconnect) always replaces what is shown.
 * @typedef {object} SocialState
 * @property {number} revision
 * @property {Friend[]} friends
 * @property {FriendRequest[]} incoming
 * @property {FriendRequest[]} outgoing
 * @property {Person[]} blocked
 */

/**
 * The fixed reasons for a report. There is no free-text note.
 * @typedef {'abusive-name'|'harassment'|'cheating'|'spam'|'other'} ReportReason
 */

/**
 * @typedef {object} SocialApi
 * @property {() => SocialState} current
 * @property {(cb: (state: SocialState) => void) => () => void} subscribe
 *   Calls cb once with the current state, then on every change; returns the unsubscribe function.
 * @property {(name: string) => Promise<Result>} add
 *   Sends a request by display name. value: { request: FriendRequest } or, when they had already
 *   asked you, { friend: Friend }. Fails with INVALID_NAME, USER_NOT_FOUND, SELF_TARGET,
 *   ALREADY_FRIENDS, REQUEST_PENDING, USER_UNAVAILABLE (one message for "unknown", "blocked you"
 *   and "blocked by you", so a block cannot be detected), FRIEND_LIMIT, RATE_LIMITED, TIMEOUT.
 * @property {(requestId: string) => Promise<Result>} accept  value: { friend: Friend }; REQUEST_NOT_FOUND, FRIEND_LIMIT
 * @property {(requestId: string) => Promise<Result>} decline  REQUEST_NOT_FOUND. The sender is told nothing.
 * @property {(requestId: string) => Promise<Result>} cancel   cancels one of your own outgoing requests
 * @property {(friendId: string) => Promise<Result>} remove    FRIEND_NOT_FOUND
 * @property {(personId: string) => Promise<Result>} block
 *   Also removes the friendship, drops requests both ways and ends any party between you.
 * @property {(personId: string) => Promise<Result>} unblock
 * @property {(personId: string, reason: ReportReason) => Promise<Result>} report
 *   INVALID_REASON. A local service keeps the report on this device and says so.
 */

/**
 * The four emote presets, the only message one player can send another.
 * @typedef {'taunt'|'pump'|'thump'|'battlecry'} EmoteId
 */

/**
 * @typedef {object} PartyMember
 * @property {Person} person
 * @property {0|1} slot              0 is the host
 * @property {boolean} ready
 * @property {FighterChoice|null} fighter   their look, drawn beside yours in the gym
 * @property {Presence} presence
 * @property {Connection} connection
 */

/**
 * An invite to a party, sent or received.
 * @typedef {object} PartyInvite
 * @property {string} id
 * @property {string} partyId
 * @property {Person} person         who it went to (outgoing) or came from (incoming)
 * @property {number} expiresAt      epoch ms, PARTY_INVITE_TTL_SECONDS after it was sent
 */

/**
 * A party of at most PARTY_SIZE (2): the host and one friend. `revision` rules as for Room.
 * @typedef {object} Party
 * @property {string} id
 * @property {number} revision
 * @property {string} hostId
 * @property {PartyMember[]} members  host first
 * @property {'open'|'room'|'match'} status
 * @property {string|null} roomCode   set when the host made a private room; members join it by themselves
 * @property {PartyInvite[]} invites  outgoing invites still waiting (host only)
 * @property {{ seq: number, from: string, emote: EmoteId }|null} [emote]
 *   the latest emote either member sent; `seq` goes up by one each time, so a screen plays an emote it has not seen
 *   (the number is how it tells). Absent or null before the first.
 */

/**
 * @typedef {object} PartyState
 * @property {Party|null} party
 * @property {PartyInvite[]} incoming  invites this player has received
 * @property {string} [selfId]  the id this service uses for this player in `Party.members[].person.id` and `Party.hostId`,
 *   so a screen can tell which member it is and whether it is the host (the fake uses the display name in lower case)
 */

/**
 * @typedef {object} PartyApi
 * @property {() => PartyState} current
 * @property {(cb: (state: PartyState) => void) => () => void} subscribe  as SocialApi.subscribe
 * @property {(friendId: string) => Promise<Result>} invite
 *   Starts a party if there is none. FRIEND_OFFLINE, PARTY_FULL, ALREADY_IN_PARTY, NOT_PARTY_HOST, FRIEND_NOT_FOUND.
 * @property {(inviteId: string) => Promise<Result>} cancelInvite  INVITE_NOT_FOUND
 * @property {(inviteId: string) => Promise<Result>} accept   joins the inviting party; INVITE_NOT_FOUND, INVITE_EXPIRED, PARTY_FULL, ALREADY_IN_PARTY
 * @property {(inviteId: string) => Promise<Result>} decline  INVITE_NOT_FOUND
 * @property {(partyId: string) => Promise<Result>} join
 *   The Join button on a friend whose `joinable` is { kind: 'party' }. PARTY_FULL, ALREADY_IN_PARTY.
 * @property {() => Promise<Result>} leave                    NOT_IN_PARTY. If the host leaves, the other member becomes host.
 * @property {(personId: string) => Promise<Result>} kick     host only; NOT_PARTY_HOST
 * @property {(ready: boolean) => Promise<Result>} setReady   NOT_IN_PARTY
 * @property {(choice: FighterChoice) => Promise<Result>} setFighter  publishes this player's own look to the party; INVALID_FIGHTER
 * @property {(emote: EmoteId) => Promise<Result>} emote      NOT_IN_PARTY, RATE_LIMITED
 */

/**
 * One line of the wallet's history.
 * @typedef {object} WalletEntry
 * @property {string} id
 * @property {number} at              epoch ms
 * @property {number} amount          signed: earnings are positive, purchases negative
 * @property {'fight-win'|'fight-draw'|'fight-loss'|'purchase'} reason
 * @property {number} balanceAfter
 * @property {string} [matchId]       for a fight
 * @property {'offline'|'private'|'casual'|'ranked'} [mode]
 * @property {string} [itemId]        for a purchase
 */

/**
 * @typedef {object} WalletState
 * @property {number} revision
 * @property {number} balance         whole Cage Cash, never negative
 * @property {'Cage Cash'} currency
 */

/**
 * What a screen reports after a fight. The service works out the amount from `reason`
 * (a screen never sends an amount), so a screen cannot mint cash.
 * @typedef {object} RewardRequest
 * @property {string} requestId       the match id for a fight: the same id sent twice grants once
 * @property {'fight-win'|'fight-draw'|'fight-loss'} reason
 * @property {string} matchId
 * @property {'offline'|'private'|'casual'|'ranked'} mode
 */

/**
 * @typedef {object} WalletApi
 * @property {() => WalletState} current
 * @property {(cb: (state: WalletState) => void) => () => void} subscribe  as SocialApi.subscribe
 * @property {(request: RewardRequest) => Promise<Result>} earn
 *   value: { balance: number, entry: WalletEntry, repeated: boolean }. A repeated requestId
 *   returns the first entry with repeated true and changes nothing. STORAGE_UNAVAILABLE, TIMEOUT.
 *   The amount is the service's: a screen shows entry.amount and never the table it expects. A service with an
 *   authoritative result (a room's) grants from that result and may answer a claim that disagrees with it, or an
 *   unverifiable 'offline' claim, with less than the table or 0; it never fails the screen for that.
 * @property {(limit?: number) => Promise<Result>} history   value: WalletEntry[], newest first
 */

/**
 * The slots a player can fill with a bought or free item. Body picks (model, height, weight and
 * sliders) are not items; they stay with the fighter store on the device.
 * @typedef {'skin'|'hair'|'shorts'|'gloves'} EquipSlot
 */

/**
 * One thing in src/services/catalog.js. `price` 0 is free and owned from the start. `value` is
 * what the roster takes for that slot (a '#rrggbb' colour for skin, shorts and gloves).
 * @typedef {object} CatalogItem
 * @property {string} id
 * @property {EquipSlot} slot
 * @property {string} label
 * @property {number} price           whole Cage Cash, 0 or more
 * @property {string} value
 */

/**
 * @typedef {object} InventoryState
 * @property {number} revision
 * @property {string[]} owned                    item ids, free items included
 * @property {Partial<Record<EquipSlot, string>>} equipped  item id per slot
 */

/**
 * @typedef {object} PurchaseRequest
 * @property {string} requestId       made once per open buy dialog and reused on a retry
 * @property {string} itemId
 */

/**
 * @typedef {object} InventoryApi
 * @property {() => InventoryState} current
 * @property {(cb: (state: InventoryState) => void) => () => void} subscribe  as SocialApi.subscribe
 * @property {() => Promise<Result>} catalog  value: CatalogItem[]. The fake answers from src/services/catalog.js at once;
 *   a service that loads its list over a connection can take time or fail with TIMEOUT, so a screen shows a
 *   skeleton while it waits and a Try again when it fails.
 * @property {(slot: EquipSlot, itemId: string) => Promise<Result>} equip
 *   ITEM_NOT_FOUND, ITEM_NOT_OWNED, WRONG_STATE (the item is not for that slot), STORAGE_UNAVAILABLE
 * @property {(request: PurchaseRequest) => Promise<Result>} purchase
 *   value: { item: CatalogItem, balanceAfter: number, repeated: boolean }. INSUFFICIENT_FUNDS,
 *   ALREADY_OWNED, ITEM_NOT_FOUND, STORAGE_UNAVAILABLE, TIMEOUT. A repeated requestId returns
 *   the first answer with repeated true and charges nothing more.
 */

/**
 * Where a Quick Match search stands. `revision` rules as for Room.
 *   idle       nothing is being looked for (also what a cancel and a start of a match leave)
 *   searching  in the queue; `startedAt` is when, `fallbackAt` when a screen should give up and offer the CPU,
 *              `giveUpAt` when the service itself gives up (NO_OPPONENT)
 *   found      paired with `opponent`: the room (mode 'casual') arrives through rooms.subscribe and starts by itself,
 *              so a screen never calls rooms.join for a quick match
 *   failed     the search ended without a match: `error` says why (NO_OPPONENT, OPPONENT_LEFT, ...). A screen starts the
 *              CPU sparring partner at once and calls cancel() to clear it
 * @typedef {object} MatchmakingState
 * @property {number} revision
 * @property {'idle'|'searching'|'found'|'failed'} status
 * @property {number|null} startedAt     epoch ms the search began, while searching or found
 * @property {number|null} fallbackAt    startedAt + QUICK_MATCH_FALLBACK_SECONDS
 * @property {number|null} giveUpAt      startedAt + QUICK_MATCH_GIVE_UP_SECONDS
 * @property {Person|null} opponent      who it paired with, while found
 * @property {number|null} searchers     people in the queue now, this player included; null when the service cannot say
 * @property {{ code: string, message: string }|null} error   set while failed
 * @property {string|null} notice        one plain line about how the last search ended when the player did not end it
 *   ("Search ended: you joined a party."); null otherwise
 */

/**
 * @typedef {object} MatchmakingApi
 * @property {() => MatchmakingState} current
 * @property {(cb: (state: MatchmakingState) => void) => () => void} subscribe  as SocialApi.subscribe
 * @property {(options?: { rules?: Partial<RoomRules> }) => Promise<Result>} find
 *   Starts looking; value: MatchmakingState. Asking again while searching answers with the search that runs. Fails with
 *   ALREADY_IN_ROOM, ALREADY_IN_PARTY (a party with a partner fights in a private room), INVALID_RULES, TIMEOUT.
 * @property {() => Promise<Result>} cancel  Ends a search, a pairing that has not started and a failure. Safe to repeat.
 */

/**
 * The optional namespaces, each present only when the matching capability is on.
 * @typedef {object} GymServiceParts
 * @property {GameCapabilities} capabilities
 * @property {SocialApi} [social]
 * @property {PartyApi} [party]
 * @property {WalletApi} [wallet]
 * @property {InventoryApi} [inventory]
 * @property {MatchmakingApi} [matchmaking]
 */

/**
 * The service as the Gym Hub screens use it: GameService plus the optional parts above.
 * @typedef {GameService & GymServiceParts} GymGameService
 */
