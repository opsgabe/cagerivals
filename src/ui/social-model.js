// The logic behind the friends panel, the Social tab and the party slots, with no DOM in it (spec 3.5, 4.4, 5.6, 5.7): the
// words for presence, which actions a friend row has and why one is missing, what the handle and the badge say, what each
// party slot shows, what the screen does on each error code, and the one bit of state the gym remembers. A test can run
// every rule here without a page, and src/ui/gym-social.js and gym-party.js only draw what these functions say.

import { checkFighter, checkDisplayName, ERRORS } from '../services/contract.js';

/** The words for presence, in the order the list shows them (spec 8.2). */
export const PRESENCE_WORDS = Object.freeze({
  online: 'Online', lobby: 'In lobby', match: 'In match', away: 'Away', offline: 'Offline',
});
export const PRESENCE_ORDER = Object.freeze(['online', 'lobby', 'match', 'away', 'offline']);

/** The report reasons, with the words the dialog shows (there is no free text). */
export const REPORT_REASONS = Object.freeze([
  { id: 'abusive-name', label: 'Offensive name' },
  { id: 'harassment', label: 'Harassment' },
  { id: 'cheating', label: 'Cheating' },
  { id: 'spam', label: 'Spam' },
  { id: 'other', label: 'Something else' },
]);

/** The four emote presets, the only message one player can send another (spec 7.8). */
export const EMOTES = Object.freeze([
  { id: 'taunt', label: 'Taunt' },
  { id: 'pump', label: 'Fist pump' },
  { id: 'thump', label: 'Chest thump' },
  { id: 'battlecry', label: 'Battle cry' },
]);

/** How long a Rate limited control stays off, in milliseconds (spec 8.8). */
export const RATE_LIMIT_PAUSE_MS = 3000;

/** The words the report dialog ends on, by what the service is. */
export const REPORT_DONE = Object.freeze({
  local: 'Report saved on this device. Local test mode has nobody to send it to.',
  online: 'Report sent.',
});

/**
 * What the screen does with an error besides showing its words (spec 8.8). `where` names the place the words go: the
 * field's own line, the row's line, or a line under the party. `clear` empties the add field, `select` keeps the name in it
 * and selects it, `drop` takes the row away, `pause` switches the control off for RATE_LIMIT_PAUSE_MS, `focus` says where focus goes.
 */
export const ERROR_RULES = Object.freeze({
  USER_NOT_FOUND: { where: 'field', select: true },
  SELF_TARGET: { where: 'field', focus: 'field' },
  ALREADY_FRIENDS: { where: 'field', clear: true },
  REQUEST_PENDING: { where: 'field', clear: true },
  USER_UNAVAILABLE: { where: 'field', focus: 'field' },
  INVALID_NAME: { where: 'field', focus: 'field' },
  FRIEND_LIMIT: { where: 'field', focus: 'remove' },
  RATE_LIMITED: { where: 'field', pause: true },
  REQUEST_NOT_FOUND: { where: 'row', drop: true },
  FRIEND_NOT_FOUND: { where: 'row', drop: true },
  FRIEND_OFFLINE: { where: 'row' },
  PARTY_FULL: { where: 'row' },
  ALREADY_IN_PARTY: { where: 'row' },
  INVITE_NOT_FOUND: { where: 'row', drop: true },
  INVITE_EXPIRED: { where: 'row', drop: true },
  NOT_IN_PARTY: { where: 'party' },
  NOT_PARTY_HOST: { where: 'party' },
  INVALID_REASON: { where: 'dialog', focus: 'reasons' },
  TIMEOUT: { where: 'row' },
});

/** The rule for an error code; a code with no entry only shows its words where it happened. */
export const errorRule = (code) => ERROR_RULES[code] ?? { where: 'row' };

/** The plain-word line of a failed Result: the service's own, else the contract's, else a general one. */
export function errorLine(result) {
  const error = result?.error;
  if (error && typeof error.message === 'string' && error.message) return error.message;
  if (error && typeof error.code === 'string' && Object.hasOwn(ERRORS, error.code)) return ERRORS[error.code];
  return 'Something went wrong. Try again.';
}

/** Friends in the order the list shows: by presence word, then by name without regard to case. */
export function sortFriends(friends) {
  const rank = (f) => {
    const at = PRESENCE_ORDER.indexOf(f.presence);
    return at === -1 ? PRESENCE_ORDER.length : at;
  };
  return [...(friends ?? [])].sort((a, b) => rank(a) - rank(b) || a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

/** How many friends are not offline. */
export const onlineCount = (friends) => (friends ?? []).filter((f) => f.presence !== 'offline').length;

/**
 * What the closed handle says (spec 4.4): the title, "3 online" or "None online" or "Add a friend", and "2 requests"
 * (absent at none). `ready` is false until the first snapshot, when the handle shows three skeleton lines.
 */
export function handleLines(social) {
  if (!social) return { ready: false, title: 'Friends', status: '', requests: '' };
  const friends = social.friends ?? [];
  const waiting = (social.incoming ?? []).length;
  const online = onlineCount(friends);
  return {
    ready: true,
    title: 'Friends',
    status: friends.length === 0 ? 'Add a friend' : online === 0 ? 'None online' : `${online} online`,
    requests: waiting === 0 ? '' : waiting === 1 ? '1 request' : `${waiting} requests`,
  };
}

/** The number on the Social tab: friend requests in, plus party invites in. Text, never only a dot. */
export const badgeCount = (social, party) => (social?.incoming?.length ?? 0) + (party?.incoming?.length ?? 0);

/** The partner in a party of two (the member who is not `selfId`), or null. */
export const partnerOf = (party, selfId) => party?.members?.find((m) => m.person.id !== selfId) ?? null;

/**
 * Which actions a friend row has, and why one is missing (spec 4.4). `invite` is 'button', 'disabled' (with a reason) or
 * 'none'; `reason` is words, never a tooltip; `join` says the Join button is there; `inParty` marks the partner.
 * @param {{ id: string, presence: string, joinable: object|null }} friend
 * @param {{ party: object|null, selfId: string }} context
 */
export function friendAction(friend, { party = null, selfId = '' } = {}) {
  const inParty = Boolean(party?.members?.some((m) => m.person.id === friend.id));
  const join = Boolean(friend.joinable) && !inParty;
  if (inParty) return { invite: 'none', reason: 'In your party', join: false, inParty: true };
  // An invite already waiting: the row says so, and asking again would only be the same invite.
  if (party?.invites?.some((i) => i.person.id === friend.id)) return { invite: 'none', reason: 'Invited, waiting', join, inParty };
  if (friend.presence === 'offline') return { invite: 'none', reason: 'Offline', join, inParty };
  if (friend.presence === 'match') return { invite: 'none', reason: 'In a match', join, inParty };
  if (party && party.members.length >= 2) return { invite: 'disabled', reason: 'Party is full.', join, inParty };
  if (party && party.hostId !== selfId) return { invite: 'disabled', reason: 'Only the host can invite.', join, inParty };
  return { invite: 'button', reason: '', join, inParty };
}

/** The friends who could be invited right now, for the picker under "[+ Invite]". */
export function inviteCandidates(friends, party, selfId) {
  return sortFriends(friends).filter((f) => friendAction(f, { party, selfId }).invite === 'button');
}

/** What the picker says when nobody can be invited. */
export const NOBODY_ONLINE = 'Nobody is online. Friends appear here when they come online.';

/**
 * A fighter's look from another player's page, which is untrusted: true only when the roster allows every part of it and
 * the body sliders are in range (spec 6.3). A look that fails shows the slot but no second fighter.
 */
export function validPartnerLook(look, roster) {
  if (!look || typeof look !== 'object' || Array.isArray(look)) return false;
  try {
    return checkFighter(look, null, roster).length === 0;
  } catch {
    return false;
  }
}

/**
 * What each party slot shows (spec 4.4, 5.7). Slot 1 is you; slot 2 is empty, invited, or the partner. Received invites
 * come with the model, and `roomLine` says the host started a room the partner can join.
 * @param {{ party: object|null, incoming: object[], selfId: string, selfName: string, friends: object[], roster?: object, inRoom?: boolean, joinFailed?: string }} input
 */
export function partySlots({
  party = null, incoming = [], selfId, selfName, friends = [], roster = null, inRoom = false, joinFailed = '',
}) {
  const partner = partnerOf(party, selfId);
  const me = party?.members?.find((m) => m.person.id === selfId) ?? null;
  const waiting = party && party.hostId === selfId ? party.invites?.[0] ?? null : null;
  const isHost = !party || party.hostId === selfId;
  const slot1 = {
    kind: 'you',
    name: selfName || 'You',
    // A Ready flag is for two people: alone there is nothing to be ready for, so the toggle is not drawn.
    ready: Boolean(me?.ready),
    readyWord: me?.ready ? 'Ready' : 'Not ready',
    toggle: Boolean(partner),
  };
  let slot2;
  if (partner) {
    const looked = roster === null || partner.fighter === null ? partner.fighter !== null : validPartnerLook(partner.fighter, roster);
    slot2 = {
      kind: 'member',
      id: partner.person.id,
      name: partner.person.displayName,
      presence: PRESENCE_WORDS[partner.presence] ?? PRESENCE_WORDS.offline,
      connection: partner.connection,
      ready: Boolean(partner.ready),
      readyWord: partner.ready ? 'Ready' : 'Not ready',
      // "Ready" for a partner who is simply online (the common case, short enough for a small chip), else "In lobby, ready".
      stateLine: partner.presence === 'online' ? (partner.ready ? 'Ready' : 'Not ready') : `${PRESENCE_WORDS[partner.presence] ?? PRESENCE_WORDS.offline}, ${partner.ready ? 'ready' : 'not ready'}`,
      kick: isHost,
      lookLoaded: looked,
      note: looked ? '' : `${partner.person.displayName} (look not loaded)`,
    };
  } else if (waiting) {
    slot2 = { kind: 'invited', id: waiting.person.id, inviteId: waiting.id, name: waiting.person.displayName, expiresAt: waiting.expiresAt };
  } else {
    slot2 = { kind: 'empty', action: friends.length > 0 ? 'invite' : 'add', label: friends.length > 0 ? '[+ Invite]' : '[+ Add a friend]' };
  }
  // The host started a room and the other member is not in it: a Join button waits in the guest's slot.
  const roomLine = party?.roomCode && partner && !isHost && !inRoom
    ? { text: `${partner.person.displayName} started a room`, code: party.roomCode, error: joinFailed } : null;
  return {
    slot1,
    slot2,
    invites: (incoming ?? []).map((i) => ({ id: i.id, name: i.person.displayName, personId: i.person.id, expiresAt: i.expiresAt })),
    roomLine,
    canLeave: Boolean(partner),
    emotes: Boolean(partner),
    isHost,
  };
}

/**
 * The invite that went away without the partner joining and without the host taking it back: the one that was not
 * answered. Returns the line for the host's slot ("Rook did not answer. Invite again."), or ''.
 * @param {object|null} before  the party before
 * @param {object|null} after   the party after
 * @param {string[]} [taken]    invite ids this player cancelled themself
 */
export function expiredLine(before, after, taken = []) {
  if (!before || !after || before.id !== after.id) return '';
  const lost = (before.invites ?? []).find((i) => !taken.includes(i.id) && !(after.invites ?? []).some((x) => x.id === i.id));
  if (!lost) return '';
  if (after.members.some((m) => m.person.id === lost.person.id)) return '';
  return `${lost.person.displayName} did not answer. Invite again.`;
}

/** The new emote in a party since the last one seen, or null. Playing is the caller's: it passes back `seq` as the new "seen". */
export function newEmote(party, seen) {
  const e = party?.emote;
  return e && Number.isInteger(e.seq) && e.seq > seen ? e : null;
}

/**
 * The add field's check, run on the screen before anything is sent (spec 5.6): a name the service would refuse never
 * reaches it. Returns { ok: true, name } or { ok: false, message }.
 */
export function checkNameField(text) {
  const name = checkDisplayName(text);
  return name ? { ok: true, name } : { ok: false, message: ERRORS.INVALID_NAME };
}

/** What the request inbox's button says. */
export const requestsLabel = (count) => `Requests (${count})`;

/** The words after "Friends:" in the panel's title: the local fake says whom it can reach. */
export const modeLabel = (mode) => (mode === 'local' ? 'On this device' : '');

/** What a friend entry says when there is nobody yet. */
export const EMPTY_FRIENDS = 'No friends yet. Add a friend by name above.';
export const EMPTY_FRIENDS_LOCAL = 'No friends yet. Add a friend by name above. Friends on this device appear when you open a second tab.';
export const EMPTY_REQUESTS = 'No requests right now.';

// ---- What the gym remembers: whether the friends panel was open (spec 3.3, D22) ----

export const GYM_KEY = 'cage-rivals.gym.v1';

/** The saved state, or the default (closed) when there is none or it is not the version this build writes. */
export function loadGymState(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(GYM_KEY);
    const data = raw ? JSON.parse(raw) : null;
    if (data && typeof data === 'object' && data.version === 1) return { version: 1, friendsOpen: data.friendsOpen === true };
  } catch {
    // Blocked or broken: the default.
  }
  return { version: 1, friendsOpen: false };
}

/** Saves it; true when the browser kept it. */
export function saveGymState(state, storage = globalThis.localStorage) {
  try {
    storage.setItem(GYM_KEY, JSON.stringify({ version: 1, friendsOpen: state.friendsOpen === true }));
    return true;
  } catch {
    return false;
  }
}
