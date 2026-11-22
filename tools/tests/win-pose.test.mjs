// The winner's pose: while the win clip plays, no arm, forearm or glove sinks more than about 1 cm into the fighter's own
// head, neck or chest (the hurtbox capsules, tools/strike-harness/win-probe.mjs), on every build and size, for the whole
// clip and one loop point. The fight stance's guard hands and elbow tuck are not laid over the victory clip any more
// (they drove the gloves 10 to 12 cm into the head and the forearms through the chest), and the loser is untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLEND_END, WIN_BODIES, isHeld, measureWin, openBody, worstOf } from '../strike-harness/win-probe.mjs';

const LIMIT = 0.01; // metres: about 1 cm
// The body sliders only reshape the visible mesh (body-shape.js), so the capsules, and with them every number here, are
// the same on a stock and a slider-extreme body of one weight class: one slider case per sex proves it, the other weight
// classes, sexes and heights are the ones that differ.
const BODIES = ['Male Lightweight', 'Male Middleweight', 'Male Heavyweight', 'Female Lightweight', 'Female Middleweight', 'Female Heavyweight',
  'Male Heavyweight, tall', 'Female Lightweight, short', 'Male Heavyweight big', 'Female Heavyweight big'];

test('the winner is not held in the fight stance, and nobody else changes', async () => {
  const ctx = await openBody(WIN_BODIES[1][1]);
  const { you, cpu, lab, hooks } = ctx.runner;
  try {
    hooks.resetClock(); lab.run(0.5);
    assert.equal(you.squareWeight, 1, 'before the end the fighter is in the fight stance');
    assert.equal(cpu.squareWeight, 1);
    hooks.knockOut(you, cpu, true);
    lab.run(0.5);
    assert.equal(you.won, true);
    assert.equal(you.squareWeight, 0, 'the winner plays the win clip as authored: no guard hands or elbow tuck over it');
    assert.equal(you.hipSquare, 0);
  } finally { ctx.runner.dispose(); }
});

test('the win pose goes no more than 1 cm into the chest, neck or head, on every body', async () => {
  const worst = [];
  for (const label of BODIES) {
    const config = WIN_BODIES.find(([l]) => l === label)[1];
    const ctx = await openBody(config);
    let m;
    try { m = measureWin(ctx, { seconds: 9.3 }); } finally { ctx.runner.dispose(); } // the clip is 8.53 s long: this covers it and the loop
    assert.ok(Math.abs(m.clip - 8.53) < 0.05, `${label}: the win clip is the 8.5 s Victory clip (${m.clip})`);
    const w = worstOf(m.frames, BLEND_END);
    for (const [key, v] of Object.entries(w)) {
      if (!isHeld(key)) continue;
      worst.push(`${label} ${key} vs ${v.against} ${(v.depth * 100).toFixed(1)} cm at ${v.t}s`);
      assert.ok(v.depth <= LIMIT, `${label}: ${key} is ${(v.depth * 100).toFixed(1)} cm inside the ${v.against} at ${v.t} s`);
    }
  }
  assert.ok(worst.length >= BODIES.length * 6);
});
