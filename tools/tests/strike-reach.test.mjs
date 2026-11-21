// Strike registration at the spacing the game keeps: a punch or an elbow that visibly reaches the face or body of a fighter standing
// there lands clean (not a graze), also when the target is taller than the striker or the player is holding S for a body shot; a
// target backing away at its normal pace from where the game keeps it can be hit by a lunging strike; and a target 1.6 m away is a miss.
// The fight runs headless (tools/strike-harness/reach-probe.mjs), seeded, so the counts are the same every run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunner } from '../strike-harness/runner.mjs';
import { runGrid } from '../strike-harness/reach-probe.mjs';

const tally = rows => rows.reduce((t, r) => ({ ...t, [r.label]: (t[r.label] ?? 0) + 1, n: t.n + 1 }), { n: 0 });
const grid = runGrid;
const of = (rows, strike, range) => tally(rows.filter(r => r.strike === strike && (range === undefined || r.nominal === range)));

test('against a standing fighter at 0.9 and 1.0 m, jab, cross, hook, both elbows and the body punches all land clean', async () => {
  const runner = await createRunner();
  const rows = grid(runner, { n: 3, behaviours: ['idle'], ranges: [0.9, 1.0], strikes: ['jab', 'cross', 'hook', 'bodyJab', 'bodyCross', 'leadElbow', 'rearElbow'] });
  for (const strike of ['jab', 'cross', 'hook', 'bodyJab', 'bodyCross', 'leadElbow', 'rearElbow']) {
    assert.deepEqual(of(rows, strike), { n: 6, clean: 6 }, `${strike} lands clean at 0.9 and 1.0 m (${JSON.stringify(of(rows, strike))})`);
  }
  runner.dispose();
});

test('a body punch thrown while holding S (the player is already stepping back) still lands clean', async () => {
  const runner = await createRunner();
  const rows = grid(runner, { n: 3, behaviours: ['idle'], ranges: [0.9, 1.0], strikes: ['bodyJab', 'bodyCross', 'bodyHook'], hold: [0.15, 0.6] });
  for (const strike of ['bodyJab', 'bodyCross', 'bodyHook']) assert.deepEqual(of(rows, strike), { n: 6, clean: 6 }, `${strike} with S held (${JSON.stringify(of(rows, strike))})`);
  runner.dispose();
});

test('a fighter backing away at his normal pace from 1.0 m is hit by a lunging jab or cross, and a target 1.6 m away is not', async () => {
  const runner = await createRunner();
  const near = grid(runner, { n: 8, behaviours: ['walking_back'], ranges: [1.0], strikes: ['jab', 'cross'] });
  for (const strike of ['jab', 'cross']) {
    const t = of(near, strike);
    assert.ok((t.clean ?? 0) + (t.graze ?? 0) >= 7, `${strike} connects with a retreating target most of the time (${JSON.stringify(t)})`);
    assert.ok((t.clean ?? 0) >= 4, `${strike} lands clean on a good share of them (${JSON.stringify(t)})`);
  }
  const far = grid(runner, { n: 4, behaviours: ['idle', 'walking_back'], ranges: [1.6], strikes: ['jab', 'cross', 'hook', 'bodyJab'] });
  assert.deepEqual(tally(far), { n: 32, miss: 32 }, 'nothing reaches a target 1.6 m away, still or backing away');
  runner.dispose();
});

test('a shorter fighter reaches a taller one at 0.9 m: the jab climbs past the chest into the face and scores on the face', async () => {
  const runner = await createRunner({
    fighters: [
      { name: 'S', body: 'Male', skinTone: 'Tan', hair: 'Buzzed', hairColor: '#222222', beard: false, outfit: 'Fight shorts', height: '1.72', weight: 'Lightweight', shorts: '#c0182b', gloves: '#1a1a1a' },
      { name: 'T', body: 'Male', skinTone: 'Brown', hair: 'Parted', hairColor: '#442200', beard: false, outfit: 'Fight shorts', height: '1.90', weight: 'Lightweight', shorts: '#1840c0', gloves: '#ffffff' },
    ],
  });
  const rows = grid(runner, { n: 3, behaviours: ['idle'], ranges: [0.9], strikes: ['jab', 'hook', 'leadElbow'] });
  for (const strike of ['jab', 'hook', 'leadElbow']) assert.deepEqual(of(rows, strike), { n: 3, clean: 3 }, `${strike} short vs tall (${JSON.stringify(of(rows, strike))})`);
  runner.dispose();
});
