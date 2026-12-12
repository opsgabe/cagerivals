// A fight is decided once: a knockout is reported one time and its result stands, even when the winner keeps punching the falling
// body, and when both fighters throw a finishing blow at the same moment (the red corner's strike is judged first in a frame).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRunner } from '../strike-harness/runner.mjs';

let runner;
before(async () => { runner = await createRunner({ fps: 60 }); });
after(() => runner?.dispose());

// Four seconds from `setup`, the player throwing a punch every quarter second: the knockouts reported and the results seen.
function fightOut(setup) {
  const { lab, hooks, you, fight } = runner;
  let kos = 0;
  const off = fight.onEvent((e) => { if (e.type === 'ko') kos += 1; });
  lab.prepare({ seed: 1, range: 0.9, practice: 'still' });
  setup(runner);
  const results = new Set();
  for (let i = 0; i < 240; i++) {
    lab.step();
    if (i % 15 === 0 && !you.ko) hooks.startMove(you, i % 30 ? 'cross' : 'jab');
    const r = fight.getState().result;
    if (r) results.add(`${r.winner} ${r.method}`);
  }
  off();
  return { kos, results: [...results] };
}

test('a knockout is reported once, and punches on the falling body change nothing', () => {
  const out = fightOut(({ cpu, hooks, you }) => { cpu.hp = 1; hooks.startMove(you, 'jab'); });
  assert.deepEqual(out, { kos: 1, results: ['0 ko'] });
});

test('two finishing blows thrown at the same moment give one knockout, to the red corner', () => {
  const out = fightOut(({ cpu, you, hooks }) => { cpu.hp = 1; you.hp = 1; hooks.startMove(you, 'jab'); hooks.startMove(cpu, 'jab'); });
  assert.deepEqual(out, { kos: 1, results: ['0 ko'] });
  assert.equal(runner.you.ko, false);
});
