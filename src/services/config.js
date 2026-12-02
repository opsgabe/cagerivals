// Online values that the client UI and match resolution must agree on. They
// live in one place so the lobby text, the HUD warning and the service's own
// timers can never drift apart. The real backend reads the same values when
// it replaces the local fake.

// Bumped whenever the room protocol or the fight contract changes. Players on
// different versions cannot share a room.
export const GAME_VERSION = '0.2.0';

// Two fighters per room. Spectators, when the host allows them, are extra.
export const ROOM_SIZE = 2;

// How long a player may be gone before the match is decided without them.
// In a lobby they are removed; in a fight the opponent wins by forfeit.
export const RECONNECT_GRACE_SECONDS = 20;

// An invite code stops working this long after the room was last active.
export const ROOM_CODE_TTL_MINUTES = 30;

// Room codes: 6 characters with no look-alikes (no 0/O, 1/I/L, 5/S, 2/Z).
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRTUVWXY346789';

// How often a client says it is still there, and how long without hearing
// from it before it counts as reconnecting.
export const HEARTBEAT_MS = 1000;
export const STALE_AFTER_MS = 3500;

// A request that gets no answer in this time fails with TIMEOUT.
export const REQUEST_TIMEOUT_MS = 6000;

// Friends and parties (Gym Hub, issue 11). A friends list holds at most FRIENDS_MAX people (and as many waiting
// requests); a party is the host and one friend; an invite stops working PARTY_INVITE_TTL_SECONDS after it was sent.
export const FRIENDS_MAX = 50;
export const PARTY_SIZE = 2;
export const PARTY_INVITE_TTL_SECONDS = 60;

// Quick Match (Gym Hub, issue 11). A screen that has searched this long without a pairing starts a fight against a labelled
// CPU sparring partner instead (the service only reports the time: `fallbackAt`); a search nobody ended fails with
// NO_OPPONENT after QUICK_MATCH_GIVE_UP_SECONDS, so it can never wait for ever.
export const QUICK_MATCH_FALLBACK_SECONDS = 8;
export const QUICK_MATCH_GIVE_UP_SECONDS = 120;

// Display names: what a player may call themselves.
export const NAME_MIN = 3;
export const NAME_MAX = 16;

// Round timing, the same for every fight on this device and in every room:
// rounds of ROUND_SECONDS with BREAK_SECONDS of rest between them. Only the
// number of rounds is a choice (ROUND_COUNTS in src/shell/fight-contract.js).
//
// For tests only, the page link can shorten them: ?roundSeconds=15&breakSeconds=3
// (whole seconds, 5 to 300 for a round, 1 to 60 for a break; anything else is ignored).
function testSeconds(name, fallback, min, max) {
  const query = typeof location === 'undefined' ? '' : location.search;
  const value = Number(new URLSearchParams(query).get(name));
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}
export const ROUND_SECONDS = testSeconds('roundSeconds', 60, 5, 300);
export const BREAK_SECONDS = testSeconds('breakSeconds', 15, 1, 60);

// The settings a host may choose. The first entry of each list is the default.
// Only rules the game can really enforce are offered. Custom-fighter
// eligibility and spectators arrive with saved fighters and spectating.
//   rounds       how many rounds of ROUND_SECONDS; the judges decide a fight
//                nobody finished
//   weightClass  'open': any two weight classes; 'matched': both fighters
//                must pick the same one (checked by the service)
//   walkouts     false skips the walkout and starts at the cage
export const RULE_OPTIONS = {
  arena: [{ id: 'main-octagon', label: 'Main Event Octagon' }],
  ruleset: [{ id: 'standard', label: 'Standard: finish or judges' }],
  rounds: [3, 1, 5],
  weightClass: [{ id: 'open', label: 'Open weight' }, { id: 'matched', label: 'Same weight class' }],
  walkouts: [true, false],
};
