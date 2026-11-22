// The agreement between the page and a fight module, written down once so
// both sides can be checked against it. The page loads its fight through
// fight-source.js; whatever that file points at must match what is described
// here. checkFight, checkRoster and the other checks return a list of
// problems in plain words, empty when everything matches. Some parts are
// optional (roster.pickers, roster.shape, a fighter's shape, fight.setInputEnabled,
// the module's `controls`, a fighter's label, a knockout's method, and everything
// to do with rounds: the rules option, rounds, breakLeft, result and the round
// events); the page manages without them.

/**
 * One fighter as picked in the menu. The six picker values are strings taken
 * from the roster tables below; `shape` is the only part that is not.
 * @typedef {object} FighterChoice
 * @property {string} model   an id from roster.models, e.g. 'Character_Male_34'
 * @property {string} height  a value of roster.heights, metres as text, e.g. '1.80'
 * @property {string} weight  a key of roster.weights, e.g. 'Middleweight'
 * @property {string} skin    a value of roster.skins, e.g. '#d6a173'
 * @property {string} shorts  a value of roster.colors
 * @property {string} gloves  a value of roster.colors
 * @property {FighterShape} [shape]  optional body sliders, looks only. Missing means the stock body.
 */

/**
 * Body proportion sliders for one fighter: a key of SHAPE_KEYS to a whole
 * number from SHAPE_MIN to SHAPE_MAX, where 0 is the stock body for the
 * fighter's model and weight class. A missing key, a missing `shape` and null
 * all mean 0. Looks only: the module reshapes the visible mesh once when it
 * loads the fighter, and nothing else. Height, reach, hitboxes, mass, damage
 * and every other fight number stay tied to the height and weight class
 * pickers. In its clean form (cleanShape) zeros are left out and keys come in
 * SHAPE_KEYS order, so two equal shapes compare equal as JSON.
 * @typedef {Object<string, number>} FighterShape
 */

/**
 * What the menu offers.
 * @typedef {object} Roster
 * @property {string[]} [pickers]  optional: the pickers this module really uses, from PICKERS. The menu
 *   shows only these. When it is missing, every picker is shown, as before.
 * @property {string[]} [shape]  optional: the body sliders this module really applies, from SHAPE_KEYS.
 *   The menu shows a Body section with only these, in SHAPE_KEYS order. When it is missing there is
 *   no Body section, and any shape in a choice is ignored.
 * @property {({ id: string, label: string }|string)[]} models  a plain id is shown as its own label
 * @property {Object<string, string>} skins     label to '#rrggbb'
 * @property {Object<string, string>} colors    label to '#rrggbb', used by both shorts and gloves
 * @property {Object<string, string>} heights   label to metres as text
 * @property {Object<string, object>} weights    only the names are shown; the values are the module's own
 * @property {FighterChoice[]} defaults         [red, blue]
 * A table is only needed when a picker that reads it is listed in `pickers`
 * (models for model, heights for height, weights for weight, skins for skin,
 * colors for shorts or gloves), and the defaults only need the listed keys.
 * Tables that are there anyway are still checked, so old callers keep working.
 * A default may carry a `shape`; it is checked like any other (checkShape).
 */

/**
 * The keys a module's bindings really do something for, exported from the
 * fight module as `controls` (and passed on by fight-source.js) so the page
 * can show them in its controls panel and hints. Optional; without it the
 * page shows no fight controls. Keys are written as on a keyboard: 'W',
 * 'Shift', 'Space'.
 * @typedef {{ keys: string[], action: string }[]} Controls
 */

/**
 * @typedef {object} FighterState
 * @property {string} name          'You' or 'CPU'
 * @property {number} health        0 to 100
 * @property {number} stamina       0 to maxStamina
 * @property {number} maxStamina    40 to 100
 * @property {boolean} exhausted
 * @property {number} height        metres
 * @property {number} mass          kilograms
 * @property {string} [label]       optional: what to call the fighter on screen, e.g. the model's label
 * @property {{ left: {x:number,y:number,z:number}, right: {x:number,y:number,z:number} }} [wrists]  optional: where the winner's
 *   wrists are in the world (metres), only on the winner's entry while the phase is 'ko' or 'over'. The referee holds one up.
 */

/**
 * How long the fight is, passed to createFight as `rules`. Optional: a module
 * that ignores it, or is not given it, fights one round with no clock, as
 * before rounds existed. When the page passes rules it passes all three
 * fields, so a module never has to guess a default (checkRules holds the page
 * to that). A module may still forgive a missing field, as the stand-in does.
 * @typedef {object} Rules
 * @property {1|3|5} rounds         rounds scheduled, one of ROUND_COUNTS
 * @property {number} roundSeconds  length of each round, e.g. 60
 * @property {number} breakSeconds  rest between rounds, e.g. 15
 */

/**
 * How the fight ended, in getState() once the phase is 'over'.
 * @typedef {object} FightResult
 * @property {0|1|null} winner   the same as FightState.winner; null for a draw
 * @property {string} method     one of RESULT_METHODS: 'ko', 'tko', 'countout', 'submission', 'decision' or 'draw'
 * @property {number} round      the round it ended in, 1-based
 * @property {number} time       seconds into that round when it ended; a fight that went the distance shows the full round
 * @property {Decision} [decision]  only when the judges decided it ('decision' or 'draw')
 */

/**
 * The judges' verdict when a fight goes the distance.
 * @typedef {object} Decision
 * @property {0|1|null} winner   null for a draw
 * @property {'unanimous'|'split'|'majority'|'draw'} kind  one of DECISION_KINDS
 * @property {[number, number][]} cards  three judges' totals, each [red, blue] as whole numbers
 * The winner and kind must be what the cards say (see readCards). Each card
 * adds up 10-point must rounds with no point deductions, so over n rounds
 * each fighter has 7n to 10n and the two together 17n to 20n.
 */

/**
 * @typedef {object} FightState
 * @property {'fight'|'knockdown'|'ko'|'over'|'break'} phase  'ko' while the knockout plays out, 'over' when the result
 *   can be shown, 'break' for the rest between rounds. Fight keys do nothing during a break.
 * @property {number} round                           1-based; 1 when there are no rounds
 * @property {number|null} timeLeft                   seconds left in the round, from roundSeconds down to 0, or null when there is no clock
 * @property {number} [rounds]                        optional: rounds scheduled; round never goes past it
 * @property {number} [breakLeft]                     optional: seconds left in the break, only while the phase is 'break'
 * @property {FightResult|null} [result]              optional: how the fight ended. Null or left out while it is
 *   still going; it may appear during 'ko' and must be there by 'over' in a module that reports `rounds`.
 * @property {0|1|null} winner                        0 is red, 1 is blue; null until someone wins, and at the end of a fight nobody won
 * @property {{ fighter: 0|1, secondsLeft: number, progress: number }|null} knockdown  progress runs 0 to 1
 * @property {{ top: 0|1, control: number }|null} [ground]  optional: the ground game's tug of war while it runs, else null or
 *   left out. top is the fighter on top; control runs 0 to 1 and is the top fighter's share (1 = they win it, 0 = the
 *   bottom fighter escapes). The page draws it as a red and blue bar.
 * @property {FighterState[]} fighters                index 0 is red and the player, index 1 is blue and the CPU
 */

/**
 * Something that happened in the fight. Only the fields listed here are
 * read by the page; an event may carry more. Fighter fields are indexes.
 *   start                        the fight or a rematch began
 *   exhausted { fighter }        that fighter ran out of stamina
 *   parry { by? }, check, takedown  shown as a word on screen; by is the fighter who parried (the page says PARRIED!
 *                                when it was 1, the CPU, who parried the player)
 *   takedownDefended { sprawled }
 *   ko { winner, method?, round?, time? }  method is optional: one of KO_METHODS, e.g. 'countout'
 *                                when a knockdown count ran out; the page reads it as 'ko' when missing.
 *                                round and time are optional: the round it happened in and the seconds into it
 *   roundStart { round }         a round began; with rules, round 1 comes right after 'start'
 *   roundEnd { round, stats? }   the bell; stats is optional, each kind of work as [red, blue]
 *                                counts (strikes, significant, knockdowns, takedowns, controlSeconds, ...)
 *   decision { winner, kind, cards }  the judges' verdict after the last round (see Decision); winner
 *                                may be null for a draw. The phase reaches 'over' after it, as after a ko.
 *   message { text, sub?, callout? }  a line of the fight's own on-screen text; text '' clears it. The page shows only
 *                                the ones with callout true: a short word for the strike the player just threw or was
 *                                refused (MISS, GRAZE, CLEAN, COUNTER!, GUARD, COOLDOWN ...). Optional, like parry's by
 *   cameraStyle { style }        the name of the new camera style
 *   mute { muted }
 *   knockdown, getUp             optional; the count is drawn from getState()
 * @typedef {object} FightEvent
 * @property {string} type
 */

/**
 * The arena handed to createFight. The cage is centred on x = 0, z = 0.
 * @typedef {object} Arena
 * @property {{ shape: 'octagon', inradius: number, floorY: number }} bounds
 *   floorY is the height of the mat (it is not 0). inradius is how far the
 *   flat sides are from the centre, already a little inside the fence; the
 *   corners are further out, at inradius / cos(22.5 degrees).
 * @property {{ red: object, blue: object }} spawnPoints  THREE.Vector3, on the mat
 */

/**
 * What createFight({ scene, arena, fighters, rules }) resolves to. `arena` is
 * an Arena, `fighters` is [red, blue] as FighterChoice and `rules` is an
 * optional Rules. It resolves when everything is loaded and both fighters
 * stand on their spawn points, and rejects with an Error.
 * Rounds, for a module that takes rules:
 * - The clock runs from the first update(). Each round ends with 'roundEnd'
 *   at 0:00, then the phase is 'break' with breakLeft counting down, then
 *   'roundStart' for the next round. A finish during a round ends the fight
 *   there and then; there is no 'roundEnd' for that round.
 * - After the last round's 'roundEnd' comes 'decision', and then the phase
 *   is 'over' with result.method 'decision' or 'draw'.
 * - restart() starts again from round 1 with a full clock and empty cards.
 * The module adds its own key listeners in createFight and removes them in
 * dispose. Its keys are W A S D, Shift, Space, Q, E, R, F, C, V, H, B and M.
 * Enter, Escape, G and P belong to the page; the module leaves them alone.
 * The ones it really uses are listed in its `controls` export (see Controls).
 * Both sides match letters by where the key sits on the keyboard
 * (event.code), so they never overlap on any keyboard layout.
 *
 * How the page uses a fight, which the module can rely on and must allow for:
 * - Only one fight exists at a time. The page waits for a createFight to
 *   settle, and disposes what it made, before it calls createFight again.
 * - The page starts listening with onEvent only after createFight resolves,
 *   so 'start' is sent on the first update() and again on every restart(),
 *   never from inside createFight.
 * - A loaded fight can stand idle for several seconds while the walkout
 *   finishes. No clock, CPU move or sound starts before the first update(),
 *   and key presses before it are ignored.
 * - dispose() may be called on a fight that was never updated.
 * - What the fight shows is added to `scene` itself, not inside the arena's
 *   group, and its lights sit inside a group. The arena briefly hides the
 *   fight's objects when it takes its picture of the stands.
 * - The module leaves scene.background, scene.fog, scene.environment and the
 *   renderer's settings alone, and has no renderer or frame loop of its own.
 * - The page sets the camera's near (0.2) and far (400) once and its aspect
 *   on every resize. Position, rotation and field of view are the module's.
 * @typedef {object} Fight
 * @property {object} camera  a THREE.PerspectiveCamera the fight moves itself; the page draws with it and keeps its aspect current
 * @property {(dt: number) => void} update  seconds; called once per drawn frame, never more than 0.05
 * @property {() => FightState} getState    cheap; called every frame
 * @property {(cb: (event: FightEvent) => void) => (() => void)} onEvent  returns a function that removes the listener
 * @property {() => void} restart           instant rematch with the same fighters
 * @property {() => void} dispose           removes everything it added to the scene, frees its geometry, materials and textures, and removes its listeners and timers
 * @property {(on: boolean) => void} [setInputEnabled]  optional. The page turns input off while a menu
 *   or dialog is open over the fight. While off the module ignores key presses and lets go of any held
 *   keys; when it comes back on, no key counts as held until it is pressed again. Input starts on.
 *   The page may call it again with the value it already has; that should change nothing.
 */

export const PHASES = ['fight', 'knockdown', 'ko', 'over', 'break'];

export const EVENT_TYPES = [
  'start', 'exhausted', 'parry', 'check', 'takedown', 'takedownDefended', 'knockdown', 'getUp', 'ko', 'cameraStyle', 'mute',
  'roundStart', 'roundEnd', 'decision', 'message',
];

// The fields the page reads from each event besides `type`, and what kind of
// value each is. An event may carry more than this.
export const EVENT_FIELDS = {
  start: {},
  exhausted: { fighter: 'index' },
  parry: {},
  check: {},
  takedown: {},
  takedownDefended: { sprawled: 'boolean' },
  knockdown: {},
  getUp: {},
  ko: { winner: 'index' },
  cameraStyle: { style: 'string' },
  mute: { muted: 'boolean' },
  message: { text: 'text' },
  roundStart: { round: 'round' },
  roundEnd: { round: 'round' },
  decision: { winner: 'indexOrNull', kind: 'decisionKind', cards: 'cards' },
};

// Fields an event may leave out, checked only when they are there.
export const OPTIONAL_EVENT_FIELDS = {
  parry: { by: 'index' },
  message: { sub: 'text', callout: 'boolean' },
  ko: { method: 'string', round: 'round', time: 'seconds' },
  roundEnd: { stats: 'stats' },
};

// How a fight can end. The page has words for these; it reads any other method, or none, as 'ko'.
export const KO_METHODS = ['ko', 'countout', 'decision', 'submission', 'tko', 'draw'];
// What result.method may be once the fight is over.
export const RESULT_METHODS = ['ko', 'tko', 'countout', 'submission', 'decision', 'draw'];
// How the judges can split. A split draw (one judge each way, one even), a
// majority draw (two even) and a unanimous draw (all even) are all 'draw';
// the cards tell them apart.
export const DECISION_KINDS = ['unanimous', 'split', 'majority', 'draw'];
// How many rounds a fight can be scheduled for.
export const ROUND_COUNTS = [1, 3, 5];
// The number of judges, so the number of cards in a decision.
export const JUDGES = 3;

// The menu's pickers, in the order it shows them, and the roster table each one reads.
export const PICKERS = ['model', 'height', 'weight', 'skin', 'shorts', 'gloves'];
const PICKER_TABLES = { model: 'models', height: 'heights', weight: 'weights', skin: 'skins', shorts: 'colors', gloves: 'colors' };

// The body sliders, in the order the menu shows them. Values are whole numbers
// from SHAPE_MIN to SHAPE_MAX, and 0 is stock. `less` and `more` name the two
// ends, for screen readers and hints. The module decides what each one does to
// the mesh; the page only knows these keys and the range.
export const SHAPE_MIN = -10;
export const SHAPE_MAX = 10;
export const SHAPE_SLIDERS = [
  { key: 'build', label: 'Build', less: 'leaner', more: 'more muscular' },
  { key: 'shoulders', label: 'Shoulders', less: 'narrower', more: 'broader' },
  { key: 'chest', label: 'Chest', less: 'flatter', more: 'fuller' },
  { key: 'arms', label: 'Arms', less: 'slimmer', more: 'thicker' },
  { key: 'forearms', label: 'Forearms', less: 'slimmer', more: 'thicker' },
  { key: 'waist', label: 'Waist', less: 'slimmer', more: 'thicker' },
  { key: 'legs', label: 'Legs', less: 'slimmer', more: 'thicker' },
  { key: 'neck', label: 'Neck', less: 'slimmer', more: 'thicker' },
];
export const SHAPE_KEYS = SHAPE_SLIDERS.map((s) => s.key);

/**
 * Problems with a fighter's body sliders, in plain words that the lobby can
 * show; empty when they are fine. Missing (undefined or null) is fine and
 * means the stock body.
 * @param {unknown} shape
 * @returns {string[]}
 */
export function checkShape(shape) {
  if (shape === undefined || shape === null) return [];
  if (!isObject(shape)) return [`Body sliders should be a set of numbers such as { arms: 3 }, but are ${show(shape)}.`];
  const problems = [];
  for (const [key, value] of Object.entries(shape)) {
    if (!SHAPE_KEYS.includes(key)) problems.push(`There is no body slider called ${show(key)}. The sliders are ${SHAPE_KEYS.join(', ')}.`);
    else if (!Number.isInteger(value) || value < SHAPE_MIN || value > SHAPE_MAX) {
      problems.push(`The ${key} slider should be a whole number from ${SHAPE_MIN} to ${SHAPE_MAX}, but is ${show(value)}.`);
    }
  }
  return problems;
}

/**
 * The clean form of a shape: only the sliders that are not 0, in SHAPE_KEYS
 * order. Returns null for the stock body, so a stock fighter's choice has no
 * `shape` at all and stays exactly as it was before sliders existed. Anything
 * checkShape would reject is left out, not fixed, so run checkShape first
 * wherever bad input must be refused.
 * @param {unknown} shape
 * @returns {FighterShape|null}
 */
export function cleanShape(shape) {
  if (!isObject(shape)) return null;
  const out = {};
  for (const key of SHAPE_KEYS) {
    const value = shape[key];
    if (Number.isInteger(value) && value !== 0 && value >= SHAPE_MIN && value <= SHAPE_MAX) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

const FUNCTIONS = ['update', 'getState', 'onEvent', 'restart', 'dispose'];
const OPTIONAL_FUNCTIONS = ['setInputEnabled'];
const HEX = /^#[0-9a-f]{6}$/i;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isIndex = (value) => value === 0 || value === 1;
const show = (value) => {
  if (typeof value === 'string') return `'${value}'`;
  // An empty list would otherwise print as nothing at all.
  return Array.isArray(value) ? JSON.stringify(value) : String(value);
};

// Adds a problem line for a missing value or one that fails `test`.
function need(problems, value, path, test, wanted) {
  if (value === undefined) problems.push(`${path} is missing`);
  else if (!test(value)) problems.push(`${path} should be ${wanted}, but is ${show(value)}`);
}

const needNumber = (problems, value, path, low, high) => need(
  problems, value, path, (v) => isNumber(v) && v >= low && v <= high, `a number from ${low} to ${high}`,
);

const isRound = (v) => Number.isInteger(v) && v >= 1;
const isCards = (v) => Array.isArray(v) && v.length === JUDGES
  && v.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((n) => Number.isInteger(n) && n >= 0));
// Each kind of work as a [red, blue] pair of counts.
const isStats = (v) => isObject(v)
  && Object.values(v).every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((n) => isNumber(n) && n >= 0));
const CARDS_WANTED = `${JUDGES} [red, blue] pairs of whole numbers`;

/**
 * What a set of cards says, by the rule every scorer follows: each judge
 * votes for whoever is ahead on their card, or scores it even.
 *   all three for one fighter                       unanimous
 *   two for one fighter, one for the other          split
 *   two for one fighter, one scored it even         majority
 *   anything else (no fighter has two judges)       draw, winner null
 * @param {[number, number][]} cards  three [red, blue] totals
 * @returns {{ winner: 0|1|null, kind: 'unanimous'|'split'|'majority'|'draw' }}
 */
export function readCards(cards) {
  const votes = [0, 0];
  let even = 0;
  for (const [red, blue] of cards) {
    if (red > blue) votes[0]++;
    else if (blue > red) votes[1]++;
    else even++;
  }
  const winner = votes[0] >= 2 ? 0 : votes[1] >= 2 ? 1 : null;
  if (winner === null) return { winner, kind: 'draw' };
  return { winner, kind: votes[winner] === 3 ? 'unanimous' : even === 1 ? 'majority' : 'split' };
}

// Whether one card could come from `rounds` rounds of the 10-point must
// system: every round gives someone 10 and the other 7 to 10.
const cardFits = ([red, blue], rounds) => red >= 7 * rounds && red <= 10 * rounds
  && blue >= 7 * rounds && blue <= 10 * rounds && red + blue >= 17 * rounds && red + blue <= 20 * rounds;
const MOST_ROUNDS = Math.max(...ROUND_COUNTS);

/**
 * Checks the rules a page passes to createFight. Leaving them out is fine.
 * @param {Rules} [rules]
 * @returns {string[]} problems, empty when the rules match the contract
 */
export function checkRules(rules) {
  if (rules === undefined || rules === null) return [];
  if (!isObject(rules)) return [`rules should be an object, but is ${show(rules)}`];
  const problems = [];
  need(problems, rules.rounds, 'rules.rounds', (v) => ROUND_COUNTS.includes(v), `one of ${ROUND_COUNTS.join(', ')}`);
  need(problems, rules.roundSeconds, 'rules.roundSeconds', (v) => isNumber(v) && v > 0, 'seconds, more than 0');
  need(problems, rules.breakSeconds, 'rules.breakSeconds', (v) => isNumber(v) && v >= 0, 'seconds, 0 or more');
  return problems;
}

// Checks a decision, from getState().result or a 'decision' event. `rounds`
// is how many rounds were fought when that is known (result.round); a
// 'decision' event does not say, so its cards only have to fit some fight
// length up to the longest scheduled.
function checkDecision(problems, decision, path, winner, rounds) {
  if (!isObject(decision)) {
    problems.push(`${path} should be { winner, kind, cards }, but is ${show(decision)}`);
    return;
  }
  need(problems, decision.winner, `${path}.winner`, (v) => v === null || isIndex(v), '0, 1 or null');
  need(problems, decision.kind, `${path}.kind`, (v) => DECISION_KINDS.includes(v), `one of ${DECISION_KINDS.join(', ')}`);
  need(problems, decision.cards, `${path}.cards`, isCards, CARDS_WANTED);
  if (decision.kind === 'draw' && decision.winner !== null && decision.winner !== undefined) {
    problems.push(`${path}.winner should be null when the kind is 'draw'`);
  }
  if (DECISION_KINDS.includes(decision.kind) && decision.kind !== 'draw' && decision.winner === null) {
    problems.push(`${path}.winner should be 0 or 1 for a ${decision.kind} decision`);
  }
  if (winner !== undefined && decision.winner !== undefined && decision.winner !== winner) {
    problems.push(`${path}.winner is ${show(decision.winner)}, but the fight's winner is ${show(winner)}`);
  }
  if (!isCards(decision.cards)) return;
  // The verdict has to be what the cards say, or the screen would show one
  // thing and the cards another.
  const said = readCards(decision.cards);
  const shown = JSON.stringify(decision.cards);
  if (decision.winner !== undefined && decision.winner !== said.winner) {
    problems.push(`${path}.winner is ${show(decision.winner)}, but the cards ${shown} give ${show(said.winner)}`);
  }
  if (DECISION_KINDS.includes(decision.kind) && decision.kind !== said.kind) {
    problems.push(`${path}.kind is ${show(decision.kind)}, but the cards ${shown} make it ${show(said.kind)}`);
  }
  if (isRound(rounds)) {
    for (const [i, card] of decision.cards.entries()) {
      if (!cardFits(card, rounds)) {
        problems.push(`${path}.cards[${i}] is ${JSON.stringify(card)}, which ${rounds} round${rounds === 1 ? '' : 's'} of 10-point scoring cannot give`);
      }
    }
  } else {
    const lengths = Array.from({ length: MOST_ROUNDS }, (_, i) => i + 1);
    if (!lengths.some((n) => decision.cards.every((card) => cardFits(card, n)))) {
      problems.push(`${path}.cards ${shown} cannot come from 10-point scoring of one fight of 1 to ${MOST_ROUNDS} rounds`);
    }
  }
}

// Checks getState().result, which is only read once the phase is 'over'.
function checkResult(problems, state, rules) {
  const { result } = state;
  const reportsRounds = state.rounds !== undefined;
  if (result === undefined || result === null) {
    if (state.phase === 'over' && reportsRounds) problems.push("getState().result is missing, but the phase is 'over'");
    return;
  }
  if (!isObject(result)) {
    problems.push(`getState().result should be null or an object, but is ${show(result)}`);
    return;
  }
  if (state.phase !== 'over' && state.phase !== 'ko') problems.push(`getState().result should only be set once the fight is decided, but the phase is ${show(state.phase)}`);
  need(problems, result.winner, 'getState().result.winner', (v) => v === null || isIndex(v), '0, 1 or null');
  if (result.winner !== undefined && result.winner !== state.winner) {
    problems.push(`getState().result.winner is ${show(result.winner)}, but getState().winner is ${show(state.winner)}`);
  }
  need(problems, result.method, 'getState().result.method', (v) => RESULT_METHODS.includes(v), `one of ${RESULT_METHODS.join(', ')}`);
  need(problems, result.round, 'getState().result.round', isRound, 'a whole number, 1 or more');
  if (isRound(result.round) && isRound(state.rounds) && result.round > state.rounds) {
    problems.push(`getState().result.round is ${result.round}, past the ${state.rounds} rounds scheduled`);
  }
  const top = isNumber(rules?.roundSeconds) ? rules.roundSeconds : Infinity;
  need(problems, result.time, 'getState().result.time', (v) => isNumber(v) && v >= 0 && v <= top + 1e-6,
    top === Infinity ? 'seconds, 0 or more' : `seconds from 0 to ${top}`);
  if (result.method === 'draw' && result.winner !== null) problems.push("getState().result.winner should be null when the method is 'draw'");
  if (result.method !== 'draw' && result.winner === null) problems.push(`getState().result.winner should be 0 or 1 when the method is ${show(result.method)}`);
  const judged = result.method === 'decision' || result.method === 'draw';
  if (judged) {
    if (result.decision === undefined) problems.push(`getState().result.decision is missing, but the method is ${show(result.method)}`);
    else checkDecision(problems, result.decision, 'getState().result.decision', result.winner, result.round);
  } else if (result.decision !== undefined) {
    problems.push(`getState().result.decision should only be there for a decision or a draw, not ${show(result.method)}`);
  }
}

/**
 * Checks one getState() result. The round fields (rounds, breakLeft, result)
 * are optional and only checked when they are there, so a state from before
 * rounds existed still has no problems.
 * @param {FightState} state
 * @param {Rules} [rules]  the rules the fight was given, if any; timeLeft and result.time are then held to roundSeconds
 * @returns {string[]} problems, empty when the state matches the contract
 */
export function checkState(state, rules) {
  const problems = [];
  if (!isObject(state)) return [`getState() should return an object, but returned ${show(state)}`];
  need(problems, state.phase, 'getState().phase', (v) => PHASES.includes(v), `one of ${PHASES.join(', ')}`);
  need(problems, state.round, 'getState().round', isRound, 'a whole number, 1 or more');
  const longest = isNumber(rules?.roundSeconds) ? rules.roundSeconds : Infinity;
  need(problems, state.timeLeft, 'getState().timeLeft', (v) => v === null || (isNumber(v) && v >= 0 && v <= longest + 1e-6),
    longest === Infinity ? 'seconds or null' : `seconds from 0 to ${longest}, or null`);
  need(problems, state.winner, 'getState().winner', (v) => v === null || isIndex(v), '0, 1 or null');
  if (state.phase === 'ko' && state.winner === null) problems.push("getState().winner should be 0 or 1 while the phase is 'ko'");

  if (state.rounds !== undefined) {
    need(problems, state.rounds, 'getState().rounds', isRound, 'a whole number, 1 or more');
    if (isRound(state.rounds) && isRound(state.round) && state.round > state.rounds) {
      problems.push(`getState().round is ${state.round}, past the ${state.rounds} rounds scheduled`);
    }
  }
  if (state.phase === 'break') {
    need(problems, state.breakLeft, 'getState().breakLeft', (v) => isNumber(v) && v >= 0, "seconds, 0 or more, while the phase is 'break'");
    if (isRound(state.rounds) && isRound(state.round) && state.round >= state.rounds) {
      problems.push(`getState().phase is 'break' after round ${state.round} of ${state.rounds}; there is no round left to rest for`);
    }
    if (state.knockdown) problems.push("getState().knockdown should be null while the phase is 'break'");
  } else if (state.breakLeft !== undefined && state.breakLeft !== null) {
    problems.push(`getState().breakLeft should only be set while the phase is 'break', but the phase is ${show(state.phase)}`);
  }
  checkResult(problems, state, rules);

  const down = state.knockdown;
  if (down === undefined) problems.push('getState().knockdown is missing');
  else if (down !== null && !isObject(down)) problems.push(`getState().knockdown should be null or an object, but is ${show(down)}`);
  else if (down !== null) {
    need(problems, down.fighter, 'getState().knockdown.fighter', isIndex, '0 or 1');
    need(problems, down.secondsLeft, 'getState().knockdown.secondsLeft', (v) => isNumber(v) && v >= 0, 'a number, 0 or more');
    needNumber(problems, down.progress, 'getState().knockdown.progress', 0, 1);
  }

  const ground = state.ground;
  if (ground !== undefined && ground !== null) {
    if (!isObject(ground)) problems.push(`getState().ground should be null or an object, but is ${show(ground)}`);
    else {
      need(problems, ground.top, 'getState().ground.top', isIndex, '0 or 1');
      needNumber(problems, ground.control, 'getState().ground.control', 0, 1);
    }
  }

  const list = state.fighters;
  if (list === undefined) problems.push('getState().fighters is missing');
  else if (!Array.isArray(list) || list.length !== 2) problems.push('getState().fighters should be an array of two fighters');
  else {
    list.forEach((fighter, i) => {
      const at = `getState().fighters[${i}]`;
      if (!isObject(fighter)) {
        problems.push(`${at} should be an object, but is ${show(fighter)}`);
        return;
      }
      need(problems, fighter.name, `${at}.name`, (v) => typeof v === 'string' && v !== '', 'a name');
      needNumber(problems, fighter.health, `${at}.health`, 0, 100);
      needNumber(problems, fighter.maxStamina, `${at}.maxStamina`, 40, 100);
      const top = isNumber(fighter.maxStamina) ? fighter.maxStamina : 100;
      need(problems, fighter.stamina, `${at}.stamina`, (v) => isNumber(v) && v >= 0 && v <= top, `a number from 0 to maxStamina (${top})`);
      need(problems, fighter.exhausted, `${at}.exhausted`, (v) => typeof v === 'boolean', 'true or false');
      need(problems, fighter.height, `${at}.height`, (v) => isNumber(v) && v > 1 && v < 2.5, 'a height in metres');
      need(problems, fighter.mass, `${at}.mass`, (v) => isNumber(v) && v > 30 && v < 200, 'a mass in kilograms');
      if (fighter.label !== undefined) need(problems, fighter.label, `${at}.label`, (v) => typeof v === 'string' && v !== '', 'a name to show');
    });
  }
  return problems;
}

/**
 * Checks the object createFight resolved to: every member, and one
 * getState() sample. It listens for events for a moment to test onEvent, but
 * never calls update, restart or dispose.
 * @param {Fight} fight
 * @returns {string[]} problems, empty when the object matches the contract
 */
export function checkFight(fight) {
  if (!isObject(fight)) return [`createFight should resolve to an object, but gave ${show(fight)}`];
  const problems = [];

  if (fight.camera === undefined) problems.push('camera is missing');
  else if (!fight.camera || fight.camera.isPerspectiveCamera !== true) problems.push('camera should be a THREE.PerspectiveCamera');
  for (const name of FUNCTIONS) {
    if (fight[name] === undefined) problems.push(`${name}() is missing`);
    else if (typeof fight[name] !== 'function') problems.push(`${name} should be a function, but is ${show(fight[name])}`);
  }
  // These may be left out, but when they are there they have to work.
  for (const name of OPTIONAL_FUNCTIONS) {
    if (fight[name] !== undefined && typeof fight[name] !== 'function') problems.push(`${name} should be a function, but is ${show(fight[name])}`);
  }

  if (typeof fight.getState === 'function') {
    try {
      problems.push(...checkState(fight.getState()));
    } catch (error) {
      problems.push(`getState() threw: ${error?.message ?? error}`);
    }
  }
  if (typeof fight.onEvent === 'function') {
    try {
      const remove = fight.onEvent(() => {});
      if (typeof remove !== 'function') problems.push('onEvent(cb) should return a function that removes the listener');
      else remove();
    } catch (error) {
      problems.push(`onEvent(cb) threw: ${error?.message ?? error}`);
    }
  }
  return problems;
}

/**
 * Checks one event handed to an onEvent listener.
 * @param {FightEvent} event
 * @returns {string[]} problems, empty when the event matches the contract
 */
export function checkEvent(event) {
  if (!isObject(event)) return [`an event should be an object, but is ${show(event)}`];
  const fields = EVENT_FIELDS[event.type];
  if (!fields) return [`event type ${show(event.type)} is not one of ${EVENT_TYPES.join(', ')}`];
  const problems = [];
  const tests = {
    index: [isIndex, '0 or 1'],
    indexOrNull: [(v) => v === null || isIndex(v), '0, 1 or null'],
    boolean: [(v) => typeof v === 'boolean', 'true or false'],
    string: [(v) => typeof v === 'string' && v !== '', 'some text'],
    text: [(v) => typeof v === 'string', 'text (empty clears the line)'],
    round: [isRound, 'a whole number, 1 or more'],
    seconds: [(v) => isNumber(v) && v >= 0, 'seconds, 0 or more'],
    decisionKind: [(v) => DECISION_KINDS.includes(v), `one of ${DECISION_KINDS.join(', ')}`],
    cards: [isCards, CARDS_WANTED],
    stats: [isStats, 'a table of [red, blue] counts, such as { strikes: [12, 9] }'],
  };
  for (const [key, kind] of Object.entries(fields)) need(problems, event[key], `event '${event.type}' field ${key}`, ...tests[kind]);
  for (const [key, kind] of Object.entries(OPTIONAL_EVENT_FIELDS[event.type] ?? {})) {
    if (event[key] !== undefined) need(problems, event[key], `event '${event.type}' field ${key}`, ...tests[kind]);
  }
  if (event.type === 'decision' && problems.length === 0) checkDecision(problems, event, "event 'decision'");
  return problems;
}

/**
 * Checks the `controls` list a fight module exports. Leaving it out is fine;
 * pass what the module exported, undefined included.
 * @param {Controls} [controls]
 * @returns {string[]} problems, empty when the list matches the contract
 */
export function checkControls(controls) {
  if (controls === undefined) return [];
  if (!Array.isArray(controls)) return [`controls should be a list of { keys, action }, but is ${show(controls)}`];
  const problems = [];
  const isText = (v) => typeof v === 'string' && v !== '';
  controls.forEach((row, i) => {
    const at = `controls[${i}]`;
    if (!isObject(row)) {
      problems.push(`${at} should be { keys, action }, but is ${show(row)}`);
      return;
    }
    need(problems, row.keys, `${at}.keys`, (v) => Array.isArray(v) && v.length > 0 && v.every(isText), "a list of keys such as ['W', 'Space']");
    need(problems, row.action, `${at}.action`, isText, 'what the keys do');
  });
  return problems;
}

// Checks a table of label to value.
function checkTable(problems, table, path, test, wanted) {
  if (table === undefined) problems.push(`${path} is missing`);
  else if (!isObject(table) || Object.keys(table).length === 0) problems.push(`${path} should be a table with at least one entry`);
  else for (const [label, value] of Object.entries(table)) need(problems, value, `${path}['${label}']`, test, wanted);
}

// Checks roster.models and returns the ids it offers.
function checkModels(problems, models) {
  const ids = new Set();
  if (models === undefined) problems.push('roster.models is missing');
  else if (!Array.isArray(models) || models.length === 0) problems.push('roster.models should be a list with at least one model');
  else {
    models.forEach((model, i) => {
      const at = `roster.models[${i}]`;
      if (typeof model === 'string' && model !== '') {
        if (ids.has(model)) problems.push(`${at} ${show(model)} is listed twice`);
        ids.add(model);
        return;
      }
      if (!isObject(model)) {
        problems.push(`${at} should be { id, label } or an id, but is ${show(model)}`);
        return;
      }
      need(problems, model.id, `${at}.id`, (v) => typeof v === 'string' && v !== '', 'a model id');
      need(problems, model.label, `${at}.label`, (v) => typeof v === 'string' && v !== '', 'a label');
      if (ids.has(model.id)) problems.push(`${at}.id ${show(model.id)} is listed twice`);
      ids.add(model.id);
    });
  }
  return ids;
}

/**
 * Checks the roster a fight module exports.
 * @param {Roster} roster
 * @returns {string[]} problems, empty when the roster matches the contract
 */
export function checkRoster(roster) {
  if (!isObject(roster)) return [`roster should be an object, but is ${show(roster)}`];
  const problems = [];
  const isHex = (v) => typeof v === 'string' && HEX.test(v);

  // Without a pickers list the menu shows every picker, so every table is needed.
  let used = PICKERS;
  if (roster.pickers !== undefined) {
    if (!Array.isArray(roster.pickers)) {
      problems.push(`roster.pickers should be a list of picker names, but is ${show(roster.pickers)}`);
    } else {
      const seen = new Set();
      roster.pickers.forEach((key, i) => {
        if (!PICKERS.includes(key)) problems.push(`roster.pickers[${i}] is ${show(key)}, which is not one of ${PICKERS.join(', ')}`);
        else if (seen.has(key)) problems.push(`roster.pickers[${i}] ${show(key)} is listed twice`);
        seen.add(key);
      });
      used = PICKERS.filter((key) => seen.has(key));
    }
  }
  if (roster.shape !== undefined) {
    if (!Array.isArray(roster.shape)) {
      problems.push(`roster.shape should be a list of body slider names, but is ${show(roster.shape)}`);
    } else {
      const seen = new Set();
      roster.shape.forEach((key, i) => {
        if (!SHAPE_KEYS.includes(key)) problems.push(`roster.shape[${i}] is ${show(key)}, which is not one of ${SHAPE_KEYS.join(', ')}`);
        else if (seen.has(key)) problems.push(`roster.shape[${i}] ${show(key)} is listed twice`);
        seen.add(key);
      });
    }
  }
  const needed = new Set(used.map((key) => PICKER_TABLES[key]));
  // A table nobody picks from may be left out, but one that is there is still checked.
  const wanted = (name) => needed.has(name) || roster[name] !== undefined;

  const ids = wanted('models') ? checkModels(problems, roster.models) : new Set();
  if (wanted('skins')) checkTable(problems, roster.skins, 'roster.skins', isHex, "a colour such as '#d6a173'");
  if (wanted('colors')) checkTable(problems, roster.colors, 'roster.colors', isHex, "a colour such as '#c0182b'");
  if (wanted('heights')) {
    checkTable(problems, roster.heights, 'roster.heights', (v) => typeof v === 'string' && Number(v) > 1 && Number(v) < 2.5, "metres as text, such as '1.80'");
  }
  if (wanted('weights')) checkTable(problems, roster.weights, 'roster.weights', isObject, 'an object such as { kg: 84 }');

  // A default must be something the menu can show as picked.
  const values = (table) => (isObject(table) ? Object.values(table) : []);
  const offered = {
    model: [...ids],
    height: values(roster.heights),
    weight: isObject(roster.weights) ? Object.keys(roster.weights) : [],
    skin: values(roster.skins),
    shorts: values(roster.colors),
    gloves: values(roster.colors),
  };
  if (roster.defaults === undefined) problems.push('roster.defaults is missing');
  else if (!Array.isArray(roster.defaults) || roster.defaults.length !== 2) problems.push('roster.defaults should be [red, blue]');
  else {
    roster.defaults.forEach((choice, i) => {
      const at = `roster.defaults[${i}]`;
      if (!isObject(choice)) {
        problems.push(`${at} should be an object, but is ${show(choice)}`);
        return;
      }
      for (const key of used) {
        if (choice[key] === undefined) problems.push(`${at}.${key} is missing`);
        else if (!offered[key].includes(choice[key])) problems.push(`${at}.${key} is ${show(choice[key])}, which the roster does not offer`);
      }
      for (const problem of checkShape(choice.shape)) problems.push(`${at}: ${problem}`);
    });
  }
  return problems;
}
