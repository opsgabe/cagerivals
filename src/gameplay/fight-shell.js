// The real fight in the shape the arena's page expects (src/shell/fight-contract.js).
// fight.js keeps its own options; this file only translates menu choices and events.
import { createFight as createRawFight, ROSTER, DEFAULT_FIGHTERS } from './fight.js';

// The menu wants one colour per skin; the kit's tones are texture + tint, so each gets a swatch colour.
const SKINS = { Light: '#f1d2bb', Tan: '#d6a173', Olive: '#b08355', Brown: '#7d5236', Dark: '#4a2f22' };
const skinLabel = hex => Object.keys(SKINS).find(k => SKINS[k] === hex) ?? 'Tan';
const PAGE_EVENTS = new Set(['start', 'exhausted', 'parry', 'check', 'takedown', 'takedownDefended', 'knockdown', 'getUp', 'ko', 'cameraStyle', 'mute']);

const toChoice = f => ({ model: f.body, height: f.height, weight: f.weight, skin: SKINS[f.skinTone], shorts: f.shorts, gloves: f.gloves });

export const roster = {
  models: ROSTER.BODIES.map(b => ({ id: b, label: b })),
  skins: SKINS,
  colors: ROSTER.COLORS,
  heights: ROSTER.HEIGHTS,
  weights: ROSTER.WEIGHTS,
  defaults: DEFAULT_FIGHTERS.map(toChoice),
};

// Choices the menu doesn't offer (hair, beard, outfit) come from the default fighter in the same corner.
const toConfig = (c, i) => ({
  ...DEFAULT_FIGHTERS[i], body: c.model, skinTone: skinLabel(c.skin), height: c.height, weight: c.weight, shorts: c.shorts, gloves: c.gloves,
  ...(c.model === 'Female' ? { hair: 'Long', beard: false } : {}),
});

export function createFight({ scene, arena, fighters = roster.defaults, camera }) {
  const fight = createRawFight({ scene, arena, camera, fighters: fighters.map(toConfig), shell: true });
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
        onEvent: cb => fight.onEvent(e => PAGE_EVENTS.has(e.type) && cb(e)),
      });
    };
    wait();
  });
}
