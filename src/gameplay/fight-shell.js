// The real fight in the shape the arena's page expects (src/shell/fight-contract.js).
// fight.js keeps its own options; this file only translates menu choices and events.
import { createFight as createRawFight, ROSTER, DEFAULT_FIGHTERS } from './fight.js';
import { SHAPE_KEYS } from '../characters/body-shape.js';

// The menu wants one colour per skin; the kit's tones are texture + tint, so each gets a swatch colour.
const SKINS = { Light: '#f1d2bb', Tan: '#d6a173', Olive: '#b08355', Brown: '#7d5236', Dark: '#4a2f22' };
const skinLabel = hex => Object.keys(SKINS).find(k => SKINS[k] === hex) ?? 'Tan';
const PAGE_EVENTS = new Set(['start', 'exhausted', 'parry', 'check', 'takedown', 'takedownDefended', 'knockdown', 'getUp', 'ko', 'cameraStyle', 'mute',
  'roundStart', 'roundEnd', 'decision', 'message']);

const toChoice = f => ({ model: f.body, height: f.height, weight: f.weight, skin: SKINS[f.skinTone], shorts: f.shorts, gloves: f.gloves });

// What the page's Controls panel and hints show: only keys that really do something here.
export const controls = [
  { keys: ['W', 'A', 'S', 'D'], action: 'Move' },
  { keys: ['Shift'], action: 'Sprint (while moving)' },
  { keys: ['Q'], action: 'Jab (Shift: lead hook, V: lead elbow, S: to the body)' },
  { keys: ['E'], action: 'Cross (Shift: rear hook, V: rear elbow, S: to the body)' },
  { keys: ['R'], action: 'Uppercut (Shift: overhand, V: knee, S: liver hook)' },
  { keys: ['F'], action: 'Body kick (W: front kick, D: head kick, A: thigh kick, S: calf kick, Shift: spinning kick, V: lead knee)' },
  { keys: ['C'], action: 'Takedown' },
  { keys: ['X', 'Q', 'E', 'R'], action: "Hold X and tap a punch key during the opponent's wind-up: read it and counter (slip, duck or lean, then return fire)" },
  { keys: ['Space'], action: 'Hold to guard, tap to parry; mash to get up when knocked down; skips the walk-in' },
  { keys: ['Space', 'A'], action: 'Slip left (D: right, S: pull back, W: duck, F: check a leg kick)' },
  { keys: ['Space', 'Q'], action: 'Strike from the guard (E and R too; the guard drops for the strike, then comes back)' },
  { keys: ['O'], action: 'Practice dummy: still, block, slip, back up, off' },
  { keys: ['B'], action: 'Camera style' },
  { keys: ['M'], action: 'Sound on or off' },
  { keys: ['H'], action: 'Show hitboxes' },
];

export const roster = {
  models: ROSTER.BODIES.map(b => ({ id: b, label: b })),
  skins: SKINS,
  colors: ROSTER.COLORS,
  heights: ROSTER.HEIGHTS,
  weights: ROSTER.WEIGHTS,
  defaults: DEFAULT_FIGHTERS.map(toChoice),
  shape: SHAPE_KEYS, // every body slider is applied (looks only)
};

// Choices the menu doesn't offer (hair, beard, outfit) come from the default fighter in the same corner.
const toConfig = (c, i) => ({
  ...DEFAULT_FIGHTERS[i], body: c.model, skinTone: skinLabel(c.skin), height: c.height, weight: c.weight, shorts: c.shorts, gloves: c.gloves, shape: c.shape,
  ...(c.model === 'Female' ? { hair: 'Long', beard: false } : {}),
});

// rules ({ rounds, roundSeconds, breakSeconds }, optional) go straight through; bad ones reject.
export function createFight({ scene, arena, fighters = roster.defaults, camera, rules, net = null }) {
  let fight;
  try { fight = createRawFight({ scene, arena, camera, fighters: fighters.map(toConfig), shell: true, rules, net }); } catch (err) { return Promise.reject(err); }
  return new Promise((resolve, reject) => {
    const wait = () => {
      let state;
      try { state = fight.getState(); } catch (err) { fight.dispose(); return reject(err); }
      if (state.phase === 'error') { fight.dispose(); return reject(new Error('Could not load fighters')); }
      if (state.phase === 'loading') return setTimeout(wait, 100);
      resolve({
        camera: fight.camera,
        update: fight.update,
        getState: fight.getState,
        restart: fight.restart,
        dispose: fight.dispose,
        setInputEnabled: fight.setInputEnabled,
        onEvent: cb => fight.onEvent(e => PAGE_EVENTS.has(e.type) && cb(e)),
      });
    };
    wait();
  });
}
