// The agreement between the page and a fight module, written down once so
// both sides can be checked against it. The page loads its fight through
// fight-source.js; whatever that file points at must match what is described
// here. checkFight and checkRoster return a list of problems in plain words,
// empty when everything matches.

/**
 * One fighter as picked in the menu. Every value is a string taken from the
 * roster tables below.
 * @typedef {object} FighterChoice
 * @property {string} model   an id from roster.models, e.g. 'Character_Male_34'
 * @property {string} height  a value of roster.heights, metres as text, e.g. '1.80'
 * @property {string} weight  a key of roster.weights, e.g. 'Middleweight'
 * @property {string} skin    a value of roster.skins, e.g. '#d6a173'
 * @property {string} shorts  a value of roster.colors
 * @property {string} gloves  a value of roster.colors
 */

/**
 * What the menu offers.
 * @typedef {object} Roster
 * @property {{ id: string, label: string }[]} models
 * @property {Object<string, string>} skins     label to '#rrggbb'
 * @property {Object<string, string>} colors    label to '#rrggbb'
 * @property {Object<string, string>} heights   label to metres as text
 * @property {Object<string, { kg: number }>} weights
 * @property {FighterChoice[]} defaults         [red, blue]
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
 */

/**
 * @typedef {object} FightState
 * @property {'fight'|'knockdown'|'ko'|'over'} phase  'ko' while the knockout plays out, 'over' when the result can be shown
 * @property {number} round                           1 for now
 * @property {number|null} timeLeft                   seconds, or null when there is no clock
 * @property {0|1|null} winner                        0 is red, 1 is blue
 * @property {{ fighter: 0|1, secondsLeft: number, progress: number }|null} knockdown  progress runs 0 to 1
 * @property {FighterState[]} fighters                index 0 is red and the player, index 1 is blue and the CPU
 */

/**
 * Something that happened in the fight. Fighter fields are indexes, 0 or 1.
 *   start                                  exhausted { fighter }
 *   parry { attacker, defender }           check { attacker, defender }
 *   takedown { attacker, defender }        takedownDefended { attacker, defender, sprawled }
 *   knockdown { fighter }                  getUp { fighter }
 *   ko { winner, loser }                   cameraStyle { style }
 *   mute { muted }
 * @typedef {object} FightEvent
 * @property {string} type
 */

/**
 * What createFight({ scene, arena, fighters }) resolves to. `fighters` is
 * [red, blue] as FighterChoice. It resolves when everything is loaded and
 * both fighters stand on their spawn points, and rejects with an Error.
 * The module adds its own key listeners in createFight and removes them in
 * dispose. Its keys are W A S D, Shift, Space, Q, E, R, F, C, V, H, B and M.
 * Enter, Escape, G and P belong to the page; the module leaves them alone.
 *
 * How the page uses a fight, which the module can rely on and must allow for:
 * - The page starts listening with onEvent only after createFight resolves,
 *   so 'start' is sent on the first update() and again on every restart(),
 *   never from inside createFight.
 * - A loaded fight can stand idle for several seconds while the walkout
 *   finishes. No clock, CPU move or sound starts before the first update().
 * - dispose() may be called on a fight that was never updated, and a second
 *   createFight may begin while an earlier one is still loading (the player
 *   left and came back). Each fight keeps its own state.
 * - What the fight shows is added to `scene` itself, not inside the arena's
 *   group, so the arena can leave it out of the picture it takes of the stands.
 * @typedef {object} Fight
 * @property {object} camera  a THREE.PerspectiveCamera the fight moves itself; the page draws with it and keeps its aspect current
 * @property {(dt: number) => void} update  seconds; called once per drawn frame, never more than 0.05
 * @property {() => FightState} getState    cheap; called every frame
 * @property {(cb: (event: FightEvent) => void) => (() => void)} onEvent  returns a function that removes the listener
 * @property {() => void} restart           instant rematch with the same fighters
 * @property {() => void} dispose           removes everything it added to the scene, its listeners and timers
 */

export const PHASES = ['fight', 'knockdown', 'ko', 'over'];

export const EVENT_TYPES = [
  'start', 'exhausted', 'parry', 'check', 'takedown', 'takedownDefended', 'knockdown', 'getUp', 'ko', 'cameraStyle', 'mute',
];

// The fields each event carries besides `type`, and what kind of value each is.
export const EVENT_FIELDS = {
  start: {},
  exhausted: { fighter: 'index' },
  parry: { attacker: 'index', defender: 'index' },
  check: { attacker: 'index', defender: 'index' },
  takedown: { attacker: 'index', defender: 'index' },
  takedownDefended: { attacker: 'index', defender: 'index', sprawled: 'boolean' },
  knockdown: { fighter: 'index' },
  getUp: { fighter: 'index' },
  ko: { winner: 'index', loser: 'index' },
  cameraStyle: { style: 'string' },
  mute: { muted: 'boolean' },
};

const CHOICE_KEYS = ['model', 'height', 'weight', 'skin', 'shorts', 'gloves'];
const FUNCTIONS = ['update', 'getState', 'onEvent', 'restart', 'dispose'];
const HEX = /^#[0-9a-f]{6}$/i;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isIndex = (value) => value === 0 || value === 1;
const show = (value) => (typeof value === 'string' ? `'${value}'` : String(value));

// Adds a problem line for a missing value or one that fails `test`.
function need(problems, value, path, test, wanted) {
  if (value === undefined) problems.push(`${path} is missing`);
  else if (!test(value)) problems.push(`${path} should be ${wanted}, but is ${show(value)}`);
}

const needNumber = (problems, value, path, low, high) => need(
  problems, value, path, (v) => isNumber(v) && v >= low && v <= high, `a number from ${low} to ${high}`,
);

/**
 * Checks one getState() result.
 * @param {FightState} state
 * @returns {string[]} problems, empty when the state matches the contract
 */
export function checkState(state) {
  const problems = [];
  if (!isObject(state)) return [`getState() should return an object, but returned ${show(state)}`];
  need(problems, state.phase, 'getState().phase', (v) => PHASES.includes(v), `one of ${PHASES.join(', ')}`);
  need(problems, state.round, 'getState().round', (v) => Number.isInteger(v) && v >= 1, 'a whole number, 1 or more');
  need(problems, state.timeLeft, 'getState().timeLeft', (v) => v === null || (isNumber(v) && v >= 0), 'seconds or null');
  need(problems, state.winner, 'getState().winner', (v) => v === null || isIndex(v), '0, 1 or null');
  if ((state.phase === 'ko' || state.phase === 'over') && state.winner === null) {
    problems.push(`getState().winner should be 0 or 1 once the phase is '${state.phase}'`);
  }

  const down = state.knockdown;
  if (down === undefined) problems.push('getState().knockdown is missing');
  else if (down !== null && !isObject(down)) problems.push(`getState().knockdown should be null or an object, but is ${show(down)}`);
  else if (down !== null) {
    need(problems, down.fighter, 'getState().knockdown.fighter', isIndex, '0 or 1');
    need(problems, down.secondsLeft, 'getState().knockdown.secondsLeft', (v) => isNumber(v) && v >= 0, 'a number, 0 or more');
    needNumber(problems, down.progress, 'getState().knockdown.progress', 0, 1);
  }
  if (state.phase === 'knockdown' && down === null) problems.push("getState().knockdown should not be null while the phase is 'knockdown'");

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
    boolean: [(v) => typeof v === 'boolean', 'true or false'],
    string: [(v) => typeof v === 'string' && v !== '', 'some text'],
  };
  for (const [key, kind] of Object.entries(fields)) need(problems, event[key], `event '${event.type}' field ${key}`, ...tests[kind]);
  return problems;
}

// Checks a table of label to value.
function checkTable(problems, table, path, test, wanted) {
  if (table === undefined) problems.push(`${path} is missing`);
  else if (!isObject(table) || Object.keys(table).length === 0) problems.push(`${path} should be a table with at least one entry`);
  else for (const [label, value] of Object.entries(table)) need(problems, value, `${path}['${label}']`, test, wanted);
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

  const ids = new Set();
  if (roster.models === undefined) problems.push('roster.models is missing');
  else if (!Array.isArray(roster.models) || roster.models.length === 0) problems.push('roster.models should be a list with at least one model');
  else {
    roster.models.forEach((model, i) => {
      const at = `roster.models[${i}]`;
      if (!isObject(model)) {
        problems.push(`${at} should be { id, label }, but is ${show(model)}`);
        return;
      }
      need(problems, model.id, `${at}.id`, (v) => typeof v === 'string' && v !== '', 'a model id');
      need(problems, model.label, `${at}.label`, (v) => typeof v === 'string' && v !== '', 'a label');
      if (ids.has(model.id)) problems.push(`${at}.id ${show(model.id)} is listed twice`);
      ids.add(model.id);
    });
  }
  checkTable(problems, roster.skins, 'roster.skins', isHex, "a colour such as '#d6a173'");
  checkTable(problems, roster.colors, 'roster.colors', isHex, "a colour such as '#c0182b'");
  checkTable(problems, roster.heights, 'roster.heights', (v) => typeof v === 'string' && Number(v) > 1 && Number(v) < 2.5, "metres as text, such as '1.80'");
  checkTable(problems, roster.weights, 'roster.weights', (v) => isObject(v) && isNumber(v.kg) && v.kg > 0, 'an object such as { kg: 84 }');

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
      for (const key of CHOICE_KEYS) {
        if (choice[key] === undefined) problems.push(`${at}.${key} is missing`);
        else if (!offered[key].includes(choice[key])) problems.push(`${at}.${key} is ${show(choice[key])}, which the roster does not offer`);
      }
    });
  }
  return problems;
}
