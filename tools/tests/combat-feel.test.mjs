// Combat feel (fight.js: feel, CANCEL, STRIDE): a connected punch's recovery can be cut by the next strike or the guard, a whiff
// keeps its full recovery, a jab rocks an idle fighter without a hit clip, and a punch thrown with a direction held keeps moving.
// Each is checked against its switch turned off (window.cageRivals.feel), which is the fight as it was.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRunner } from '../strike-harness/runner.mjs';

let runner, lab, hooks, you, cpu;
before(async () => { runner = await createRunner({ fps: 60 }); ({ lab, hooks, you, cpu } = runner); });
after(() => { if (hooks) Object.assign(hooks.feel, { cancel: true, flinch: true, stride: true, guard: true, shadow: true }); runner?.dispose(); });

const outcomes = fn => lab.record(fn).trace.filter(e => e.type === 'outcome').map(e => e.text);

// Seconds from pressing the cross to it starting, pressed 0.1 s (of the jab's own clock) past the jab's hit time.
function jabThenCross(cancel, range = 0.8) {
  hooks.feel.cancel = cancel;
  lab.prepare({ seed: 5, range, practice: 'still' });
  let wait = null;
  const texts = outcomes(() => {
    lab.chord('jab');
    for (let i = 0; i < 60 && !you.hitDone; i++) lab.step();
    while (you.move?.anim === 'jab' && you.t < you.move.hit + 0.1) lab.step();
    lab.chord('cross');
    let frames = 0;
    for (; frames < 90 && you.move?.anim !== 'cross'; frames++) lab.step();
    if (you.move?.anim === 'cross') wait = frames * lab.dt;
    lab.run(1);
  });
  return { texts, wait };
}

test('a landed jab can be cut short by the next punch; off, the cross waits for the jab to end', () => {
  const on = jabThenCross(true), off = jabThenCross(false);
  assert.ok(on.texts[0] && on.texts[0] !== 'MISS', `the jab connects (${on.texts[0]})`);
  assert.ok(on.wait !== null && off.wait !== null, 'the cross starts both ways');
  assert.equal(on.wait, 0, 'on: the cross starts in the frame it is pressed');
  assert.ok(off.wait >= 0.05, `off: it waits ${off.wait.toFixed(3)} s for the rest of the jab's recovery`);
});

test('a whiffed jab keeps its full recovery', () => {
  const on = jabThenCross(true, 2.6), off = jabThenCross(false, 2.6);
  assert.equal(on.texts[0], 'MISS');
  assert.ok(Math.abs(on.wait - off.wait) < 1e-9, `the cross waits as long with the switch on (${on.wait}) as off (${off.wait})`);
});

test('holding the guard after a landed jab raises it before the jab would have ended', () => {
  const guardAfter = cancel => {
    hooks.feel.cancel = cancel;
    lab.prepare({ seed: 5, range: 0.8, practice: 'still' });
    lab.chord('jab');
    for (let i = 0; i < 60 && !you.hitDone; i++) lab.step();
    lab.send('keydown', 'Space');
    let frames = 0;
    for (; frames < 60 && !you.blocking; frames++) lab.step();
    lab.send('keyup', 'Space'); lab.run(0.5);
    return frames;
  };
  const on = guardAfter(true), off = guardAfter(false);
  assert.ok(on < off, `guard up after ${on} frames, ${off} with the switch off`);
});

test('a jab on a fighter standing still rocks him without stopping him in a hit clip; a cross still does', () => {
  const take = (flinch, strike) => {
    hooks.feel.flinch = flinch;
    lab.prepare({ seed: 5, range: 0.8, practice: 'still' });
    let anim = null, rocked = false;
    const texts = outcomes(() => {
      hooks.startMove(you, strike);
      for (let i = 0; i < 60 && !you.hitDone; i++) lab.step();
      lab.step();
      anim = cpu.move?.anim ?? null; rocked = !!cpu.rock;
      lab.run(1);
    });
    return { anim, rocked, text: texts[0] };
  };
  for (const [strike, old] of [['jab', 'hitHeadLight'], ['bodyJab', 'hitStomach']]) {
    const on = take(true, strike), off = take(false, strike);
    assert.equal(on.text, 'CLEAN', strike); assert.equal(off.text, 'CLEAN', strike);
    assert.equal(on.anim, null, `${strike}: no reaction clip with the switch on`);
    assert.ok(on.rocked, `${strike}: rocked all the same`);
    assert.equal(off.anim, old, `${strike}: the old reaction with it off`);
  }
  assert.equal(take(true, 'cross').anim, 'hitHeadHeavy', 'a cross keeps its reaction');
});

const PUNCH_SPEED = 1.15; // fight.js
test(`punches are thrown ${PUNCH_SPEED} times as fast: a jab lands at 0.13 s; an elbow keeps its timing`, () => {
  lab.prepare({ seed: 5, range: 0.8, practice: 'still' });
  hooks.startMove(you, 'jab');
  assert.ok(Math.abs(you.move.hit - 0.15 / PUNCH_SPEED) < 1e-9 && Math.abs(you.move.dur - 0.4 / PUNCH_SPEED) < 1e-9, `jab hit ${you.move.hit}, dur ${you.move.dur}`);
  assert.ok(Math.abs(you.actions[you.move.anim].timeScale - 1.5 * PUNCH_SPEED) < 1e-9, 'its clip plays as much faster too');
  let frames = 0;
  for (; frames < 60 && !you.hitDone; frames++) lab.step();
  assert.ok(Math.abs(frames * lab.dt - 0.15 / PUNCH_SPEED) <= lab.dt + 1e-9, `it connects after ${(frames * lab.dt).toFixed(3)} s`);
  lab.run(1);
  hooks.startMove(you, 'leadElbow');
  assert.equal(you.move.hit, 0.2, 'an elbow keeps its hit time');
  lab.run(1);
});

test('through a cross the lead hand stays up at the guard; with the switch off it follows the clip', () => {
  const lead = guard => {
    hooks.feel.guard = guard;
    lab.prepare({ seed: 5, range: 0.8, practice: 'still' });
    hooks.startMove(you, 'cross');
    let worst = 0;
    for (let i = 0; i < 30 && you.move; i++) {
      lab.step();
      const hand = you.bones.LeftHand.getWorldPosition(you.root.position.clone()), head = you.bones.Head.getWorldPosition(you.root.position.clone());
      worst = Math.max(worst, head.y - hand.y);
    }
    lab.run(1);
    return worst; // how far the lead hand dropped below the head at its lowest
  };
  const on = lead(true), off = lead(false);
  assert.ok(on < off, `lead hand at most ${(on * 100).toFixed(1)} cm below the head with the guard, ${(off * 100).toFixed(1)} cm without`);
  assert.ok(on < 0.2, `it stays near the chin (${(on * 100).toFixed(1)} cm below the head)`);
});

test('the guard lets go of a hand the moment it punches: a cross after a jab lands as deep with the guard as without', () => {
  const cross = guard => {
    hooks.feel.guard = guard;
    lab.prepare({ seed: 5, range: 0.9, practice: 'still' });
    const { trace } = lab.record(() => {
      lab.chord('jab');
      lab.run(0.25); // the rear hand is up at the guard through the jab
      lab.chord('cross');
      lab.run(1);
    });
    return { texts: trace.filter(e => e.type === 'outcome').map(e => e.text) };
  };
  const on = cross(true), off = cross(false);
  assert.deepEqual(on.texts, off.texts, `the same outcomes (${on.texts} with, ${off.texts} without)`);
  assert.equal(on.texts.at(-1), 'CLEAN', 'the cross lands clean');
});

test('each fighter has a contact shadow on the mat under his feet; the switch hides it', () => {
  hooks.feel.shadow = true;
  lab.prepare({ seed: 5, range: 1.2, practice: 'still' });
  lab.step();
  for (const f of [you, cpu]) {
    const m = f.blob?.mesh;
    assert.ok(m?.visible, 'there is a visible shadow');
    const feet = f.bones.LeftFoot.getWorldPosition(m.position.clone()).add(f.bones.RightFoot.getWorldPosition(m.position.clone())).multiplyScalar(0.5);
    assert.ok(Math.hypot(m.position.x - feet.x, m.position.z - feet.z) < 0.25, 'centred near the feet');
    assert.ok(m.position.y < f.root.position.y + 0.02, 'lying on the mat');
    assert.ok(m.scale.x > 0.6 && m.scale.x < 2, `about a body wide (${m.scale.x.toFixed(2)} m)`);
  }
  hooks.feel.shadow = false; lab.step();
  assert.ok(!you.blob.mesh.visible && !cpu.blob.mesh.visible, 'hidden with the switch off');
  hooks.feel.shadow = true;
});

test('a jab thrown with A held keeps the fighter moving left, eased in', () => {
  const side = stride => {
    hooks.feel.stride = stride;
    lab.prepare({ seed: 5, range: 1.4, practice: 'still' });
    const x0 = you.root.position.x;
    lab.send('keydown', 'KeyA');
    lab.chord('jab');
    lab.run(0.3);
    const moved = you.root.position.x - x0;
    lab.send('keyup', 'KeyA'); lab.run(0.5);
    return moved;
  };
  // Facing +z, the fighter's left is +x.
  const on = side(true), off = side(false);
  assert.ok(on > 0.06, `on: ${on.toFixed(3)} m to the left during the jab`);
  assert.ok(on < 0.5 * 0.3 + 1e-6, 'never faster than STRIDE.speed');
  assert.ok(Math.abs(off) < 0.02, `off: ${off.toFixed(3)} m (it stands)`);
});
