// Strike trades and the takedown's cost: two strikes in flight at once both land (the reaction to the hit comes after), a strike
// still in its early wind-up can be stopped, and a takedown costs a third of the bar, cools down for 8 s and says why when refused.
// The fight runs headless (tools/strike-harness/trade-probe.mjs, takedown-probe.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunner } from '../strike-harness/runner.mjs';
import { watch } from '../strike-harness/trade-probe.mjs';
import { open, setUp } from '../strike-harness/takedown-probe.mjs';

const REACTIONS = ['hitHeadLight', 'hitHeadHeavy', 'hitStomach', 'hitBody', 'blockHit'];

// Both fighters throw on purpose, the CPU's strike starting `offset` s after the player's, at bodies that stand still.
function trade(runner, a, b, offset, range = 0.9) {
  const { hooks, you, cpu, lab } = runner;
  lab.prepare({ seed: 11, range, practice: 'still' });
  const startAt = Math.round(offset / lab.dt), hp = [you.hp, cpu.hp], anims = { you: [], cpu: [] };
  const w = watch(runner, 1.4, i => {
    if (i === 0) hooks.startMove(you, a);
    if (i === startAt) hooks.startMove(cpu, b);
    if (i > 0) { for (const [k, f] of [['you', you], ['cpu', cpu]]) if (f.move && anims[k].at(-1) !== f.move.anim) anims[k].push(f.move.anim); }
  });
  return { w, anims, lost: [hp[0] - you.hp, hp[1] - cpu.hp], results: [0, 1].map(s => w.recs.find(r => r.slot === s)?.result) };
}

test('two strikes in flight at the same time both land, and each fighter reacts to the hit after its own strike', async () => {
  const runner = await createRunner();
  for (const [a, b, offset] of [['jab', 'jab', 0], ['jab', 'jab', 0.1], ['cross', 'hook', 0], ['hook', 'hook', 0.05], ['bodyKick', 'bodyKick', 0]]) {
    const t = trade(runner, a, b, offset);
    assert.equal(t.w.pairs.length, 1, `${a} and ${b} are in flight together`);
    assert.deepEqual(t.results, ['LANDED', 'LANDED'], `${a} vs ${b} at ${offset} s: both land`);
    assert.ok(t.lost[0] > 0 && t.lost[1] > 0, `${a} vs ${b}: both take damage (${t.lost})`);
    for (const k of ['you', 'cpu']) {
      const at = t.anims[k].findIndex(x => REACTIONS.includes(x));
      assert.ok(at > 0, `${a} vs ${b}: the ${k} fighter's strike plays first, then the reaction to the hit it took (${t.anims[k]})`);
    }
  }
  runner.dispose();
});

test('a strike that took a hit in the trade window and then misses still plays the reaction to that hit', async () => {
  const runner = await createRunner();
  // the kick lands on the CPU, whose cross is already in its window and falls short (started 2 frames late, so it reaches its hit
  // at 0.25 s as it did before PUNCH_SPEED)
  const t = trade(runner, 'headKick', 'cross', 0.035, 1.2);
  assert.equal(t.results[0], 'LANDED');
  assert.equal(t.w.recs.find(r => r.slot === 1).result, 'WHIFF', 'the cross misses');
  assert.ok(t.w.recs.find(r => r.slot === 1).traded, 'after taking the kick');
  assert.ok(t.anims.cpu.some(x => REACTIONS.includes(x)), `the CPU still flinches from the kick (${t.anims.cpu})`);
  runner.dispose();
});

test('a strike still in its early wind-up is stopped by a hit; the hit lands', async () => {
  const runner = await createRunner();
  const t = trade(runner, 'headKick', 'jab', 0, 1.0); // the jab lands at 0.13 s, the kick has more than 0.2 s before it can touch
  assert.deepEqual(t.results, ['CANCELLED', 'LANDED']);
  assert.ok(t.w.recs[0].cancel.early < -0.1, `stopped before its hit window (${t.w.recs[0].cancel.early})`);
  runner.dispose();
});

test('a takedown costs a third of the bar and cools down for 8 s; a refused C says why; a stuffed shot costs more', async () => {
  const ctx = await open();
  const { runner } = ctx, { fight, hooks, you, cpu, lab } = runner;
  const seen = [];
  fight.onEvent(e => { if (e.type === 'message') seen.push(e.text); });
  const closeIn = () => cpu.root.position.set(you.root.position.x, 0, you.root.position.z + 1); // the shove leaves them out of reach
  const press = () => { closeIn(); lab.send('keydown', 'KeyC'); lab.step(); lab.send('keyup', 'KeyC'); };
  const isTd = () => /^tdAtt/.test(you.move?.anim ?? '');
  const forced = (finish, fn) => { const rng = Math.random; Math.random = () => (finish ? 0.001 : 0.999); try { fn(); } finally { Math.random = rng; } };
  const free = () => !you.move && !cpu.move && !you.pair && !cpu.pair && !you.ground && !cpu.ground;
  const flush = () => new Promise(r => setTimeout(r, 900)); // a message repeats only after the page's 0.8 s line has gone

  // A stuffed shot: 30 for the shot, 15 more for being shoved off.
  setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, { defStamina: 100 });
  forced(false, press);
  assert.ok(isTd(), 'the press starts a takedown');
  assert.ok(Math.abs(100 - you.stamina - 30) < 1, `the shot costs 30 stamina (${you.stamina})`);
  let low = 100, t = 0;
  for (; t < 4 && !free(); t += lab.dt) { lab.step(); low = Math.min(low, you.stamina); }
  assert.ok(low < 56, `a stuffed shot costs 15 more (down to ${low})`);
  // the cooldown: 8 s from the start of the shot
  await flush();
  seen.length = 0;
  for (let i = 0; i < lab.frames(1); i++) lab.step(); t += 1;
  press();
  assert.ok(!isTd() && seen.includes('COOLDOWN'), `C in the cooldown says COOLDOWN (${seen})`);
  for (; t < 7.5; t += lab.dt) lab.step();
  press();
  assert.ok(!isTd(), 'still cooling down at 7.5 s');
  for (; t < 8.2; t += lab.dt) lab.step();
  forced(true, press);
  assert.ok(isTd(), 'ready again at 8.2 s');

  // the slam hits as hard as it did before the shot cost anything: tiredness is read before the cost is paid
  const slam = start => {
    setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, { defStamina: 100 });
    you.stamina = start;
    forced(true, () => hooks.attemptTakedown(you, cpu));
    return cpu.move.dmg;
  };
  const [full, tired] = [slam(100), slam(40)];
  assert.ok(Math.abs(full - 10.296) < 0.001 && Math.abs(tired - 7.656) < 0.001, `slam damage is unchanged from before the cost rise: ${full}, ${tired}, want 10.296, 7.656`);

  // too tired: the whole cost is needed, and more than the cost, so the shot never empties the bar
  setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, { defStamina: 100 });
  you.stamina = 29; seen.length = 0;
  await flush();
  press();
  assert.ok(!isTd() && seen.includes('LOW STAMINA'), `C at 29 stamina says LOW STAMINA (${seen})`);
  assert.ok(Math.abs(you.stamina - 29) < 1, 'and costs nothing');
  you.stamina = 30; seen.length = 0;
  await flush();
  press();
  assert.ok(!isTd() && !you.exhausted, 'with exactly the cost left the shot is refused, not started into exhaustion');

  // the CPU pays the same and waits the same
  setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, { defStamina: 100 });
  forced(true, () => hooks.attemptTakedown(cpu, you));
  assert.ok(/^tdAtt/.test(cpu.move?.anim ?? ''), 'the CPU shoots');
  assert.ok(Math.abs(100 - cpu.stamina - 30) < 1, `and pays 30 (${cpu.stamina})`);
  setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, { defStamina: 100 });
  cpu.stamina = 25;
  hooks.attemptTakedown(cpu, you);
  assert.ok(!/^tdAtt/.test(cpu.move?.anim ?? ''), 'the CPU cannot shoot without the stamina');
  runner.dispose();
});
