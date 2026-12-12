// Takedown defence (fight.js: defendShot, startSprawl, startStuffed, defenceMotion) and the head spring layer (stepHead, applyHead):
// a shot defended in progress turns into an exchange and both fighters end standing at distance; with its switch off it is the old
// cut; the head layer is drawn on the visible body only, so it never moves the hitbox rig unless autoDefend is on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRunner } from '../strike-harness/runner.mjs';

let runner, lab, hooks, you, cpu, THREE;
before(async () => { runner = await createRunner({ fps: 60 }); ({ lab, hooks, you, cpu } = runner); THREE = await import('three'); });
after(() => runner?.dispose());

const finish = () => { const r = Math.random; Math.random = () => 0; hooks.attemptTakedown(you, cpu); Math.random = r; }; // the shot always finishes

test('a shot defended 0.15 s in becomes an exchange, then both stand at distance', () => {
  hooks.alive.defence = true;
  lab.prepare({ seed: 5, range: 0.9, practice: 'still' });
  finish();
  lab.run(0.15);
  assert.ok(hooks.defendShot(cpu, you), 'the shot could be defended');
  assert.equal(hooks.defendShot(cpu, you), false, 'and only once');
  lab.run(0.25);
  assert.ok(cpu.defence && you.defence, 'both are in the exchange');
  lab.run(2.5);
  assert.ok(!you.move && !cpu.move && !you.defence && !cpu.defence, 'both are back in their stance');
  assert.ok(lab.dist() >= 0.55, `${lab.dist().toFixed(2)} m apart`);
  for (const f of [you, cpu]) assert.ok(Number.isFinite(f.root.position.x) && Number.isFinite(f.bones.Hips.position.y));
});

test('a shot already lifted cannot be defended, and the old cut is still there behind the switch', () => {
  lab.prepare({ seed: 5, range: 0.9, practice: 'still' });
  finish(); lab.run(1.2);
  assert.equal(hooks.defendShot(cpu, you), false, 'too late once the lift has happened');
  hooks.alive.defence = false;
  lab.prepare({ seed: 5, range: 0.9, practice: 'still' });
  finish(); lab.run(0.15);
  assert.ok(hooks.defendShot(cpu, you), 'the old path still defends');
  lab.run(2);
  assert.ok(!you.defence && !cpu.defence);
  hooks.alive.defence = true;
});

// Where the hitbox rig's head is after a jab exchange, with the head layer on or off.
function headAfter(alive) {
  Object.assign(hooks.alive, alive);
  lab.prepare({ seed: 3, range: 0.8, practice: 'still' });
  // One jab, which lands clean either way: a hit has to touch the head the player sees, so a follow-up cross that the layer's
  // snap-back takes the visible head away from misses with it on and grazes with it off, and the two rigs part for that reason.
  hooks.startMove(you, 'jab'); lab.run(1.5);
  return { driver: cpu.bones.Head.getWorldPosition(new THREE.Vector3()), spring: cpu.head?.a.length() ?? 0 };
}
const LAYER_OFF = { reactive: false, afterThrow: false, hitFollow: false, bob: false, turn: false, autoDefend: false };
const LAYER_ON = { reactive: true, afterThrow: true, hitFollow: true, bob: true, turn: true, autoDefend: false };

test('the head layer moves the visible body but not the hitbox rig', () => {
  const off = headAfter(LAYER_OFF), on = headAfter(LAYER_ON);
  assert.ok(on.driver.distanceTo(off.driver) < 1e-6, `the hitbox head moved ${on.driver.distanceTo(off.driver)} m`);
  const wobble = [];
  Object.assign(hooks.alive, LAYER_ON);
  lab.prepare({ seed: 3, range: 0.8, practice: 'still' });
  for (let i = 0; i < 90; i++) { lab.step(); wobble.push(cpu.head.a.length()); }
  assert.ok(Math.max(...wobble) > 0.005, 'the spring is alive in stance');
});

test('autoDefend, off by default, moves the hitbox rig too', () => {
  assert.equal(hooks.alive.autoDefend, false);
  const off = headAfter(LAYER_ON), on = headAfter({ ...LAYER_ON, autoDefend: true });
  assert.ok(on.driver.distanceTo(off.driver) > 1e-4, 'with it on the hitbox head is not where it was');
  hooks.alive.autoDefend = false;
});
