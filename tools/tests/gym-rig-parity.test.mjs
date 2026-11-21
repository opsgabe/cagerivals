// src/arena/gym/rig-kit.js holds copies of the fight's private rig helpers (Plan B, docs/UI-GYM-HUB.md 6.3), and the
// fight is a file gameplay is changing. Two checks keep the copies honest until gameplay exports them:
//   1. a source check: each copied block is cut out of src/gameplay/fight.js by name and compared with the copy,
//      whitespace aside, so a change to the original that is not copied fails here, in words that name the block;
//   2. a build check: a fighter is built by the fight itself and by the gym from the same look, and the hip scale each
//      fitted clip carries (how far the clips' hip height was scaled to put the soles on the floor) must be the same,
//      for the default fighter and for one of another sex, weight, height and shape.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installNodeEnv } from '../strike-harness/node-env.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const fightSource = read('../../src/gameplay/fight.js');
const kitSource = read('../../src/arena/gym/rig-kit.js');
const squash = (text) => text.replace(/\s+/g, ' ').trim();

// A top-level statement: from the line that starts with `start` to its end. A one-line statement ends on that line; a
// longer one ends at the first line that is only a closing `}`, `};` or `});` (the statements here are at column 0).
function block(source, start) {
  const lines = source.split('\n');
  const first = lines.findIndex((line) => line.startsWith(start));
  assert.ok(first >= 0, `no statement starting with "${start}"`);
  if (/;\s*$/.test(lines[first]) && !/[{(]\s*$/.test(lines[first])) return lines[first];
  for (let i = first + 1; i < lines.length; i++) if (/^(\}|\};|\}\);)$/.test(lines[i])) return lines.slice(first, i + 1).join('\n');
  throw new Error(`"${start}" never ends`);
}

describe('rig-kit.js is a copy of the fight\'s blocks', () => {
  // [what it is, the line it starts with]
  const BLOCKS = [
    ['V', 'const V = '],
    ['WEIGHTS', 'const WEIGHTS = {'],
    ['modelFolder', 'const modelFolder = '],
    ['BULK', 'const BULK = {'],
    ['the loader\'s URL modifier', 'manager.setURLModifier('],
    ['BLANK', 'const BLANK = '],
    ['boneKey', 'const boneKey = '],
    ['bulkUp', 'function bulkUp('],
    ['fitClip', 'function fitClip('],
    ['CAP', 'const CAP = '],
    ['handOf', 'function handOf('],
    ['FIST_POINT', 'const FIST_POINT = '],
    ['buildGloves', 'function buildGloves('],
    ['gloveMats', 'const gloveMats = '],
    ['gloveMaterials', 'function gloveMaterials('],
  ];
  for (const [name, start] of BLOCKS) {
    test(`${name} is the same`, () => {
      assert.equal(
        squash(block(kitSource, start)),
        squash(block(fightSource, start)),
        `${name} in src/arena/gym/rig-kit.js differs from src/gameplay/fight.js: copy the change, or move to Plan A (Q3)`,
      );
    });
  }

  test('the hip-scale solve is the same', () => {
    const cut = (source) => {
      const a = source.indexOf('const hipsName = bones.Hips.name;');
      const endMark = 'hipScale *= (hipY - (low - soleLift)) / hipY;';
      const b = source.indexOf(endMark, a);
      assert.ok(a >= 0 && b > a, 'the hip-scale solve was not found');
      return squash(source.slice(a, b + endMark.length));
    };
    assert.equal(cut(kitSource), cut(fightSource), 'the hip-scale solve in rig-kit.js differs from buildFighter in fight.js');
  });

  test('the glove constants the gym relies on have the values the spec was written against', () => {
    assert.match(kitSource, /const FIST_POINT = 0\.91;/);
    assert.match(kitSource, /Middleweight: \{ bulk: 0\.55, kg: 84 \}/);
  });
});

// The build check runs the real fight, which takes a few seconds a fighter.
installNodeEnv();
const warn = console.warn;
console.warn = (...args) => { if (!String(args[0]).startsWith('THREE.FBXLoader')) warn(...args); };
const THREE = await import('three');
const { createFight, DEFAULT_FIGHTERS } = await import('../../src/gameplay/fight.js');
const { roster } = await import('../../src/gameplay/fight-shell.js');
const { createGymFighter, toGymConfig } = await import('../../src/arena/gym/gym-fighter.js');
const { loadClip } = await import('../../src/arena/gym/rig-kit.js');
const { CLIPS } = await import('../../src/arena/gym/idle-plan.js');

// How far a fitted clip's hip height was scaled from the raw clip: the hips' position track, second value (y).
const hipsY = (clip) => {
  const track = clip.tracks.find((t) => /Hips\.position$/.test(t.name));
  assert.ok(track, `${clip.name}: no hips position track`);
  return track.values[1];
};

async function builtByTheFight(config) {
  const fight = createFight({ scene: new THREE.Scene(), fighters: [config, DEFAULT_FIGHTERS[1]] });
  for (let i = 0; i < 2400 && window.cageRivals?.fighters().length !== 2; i++) await new Promise((r) => setTimeout(r, 25));
  const [mine] = window.cageRivals.fighters();
  assert.ok(mine, 'the fight did not load its fighters');
  const scale = hipsY(mine.actions.idle.getClip()) / hipsY(await loadClip(CLIPS.fightIdle));
  fight.dispose();
  return scale;
}

async function builtByTheGym(choice) {
  const fighter = createGymFighter({ scene: new THREE.Scene(), roster });
  fighter.setLook(choice);
  await fighter.ready;
  // every clip the gym has fitted carries the same scale, since it is one number per body
  const scales = {};
  for (const path of [CLIPS.bounce]) scales[path] = hipsY(fighter.actionFor(path).getClip()) / hipsY(await loadClip(path));
  const solved = fighter.hipScale;
  fighter.dispose();
  return { solved, scales };
}

describe('a fighter built by the gym and by the fight have the same hip scale', () => {
  const cases = [
    ['the default fighter', roster.defaults[0]],
    ['a tall female heavyweight with sliders', {
      model: 'Female', height: '1.90', weight: 'Heavyweight', skin: roster.skins.Dark, shorts: roster.colors.Gold, gloves: roster.colors.Green, shape: { build: 3, legs: -2 },
    }],
  ];
  for (const [name, choice] of cases) {
    test(name, { timeout: 120000 }, async () => {
      const config = toGymConfig(choice, roster);
      const fight = await builtByTheFight(config);
      const gym = await builtByTheGym(choice);
      // the clips keep their tracks as 32-bit floats, so a scale read back from them is good to about 1e-7; a different
      // idle clip or a different body would be out by 1e-3 or more
      const close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.abs(b);
      assert.ok(close(gym.solved, fight), `solved scale ${gym.solved} vs the fight's ${fight}`);
      for (const [path, scale] of Object.entries(gym.scales)) assert.ok(close(scale, fight), `${path}: ${scale} vs the fight's ${fight}`);
    });
  }
});
