// Strike geometry and feedback, on the hurtboxes alone and on the real fight (through the strike harness's lab):
// the head box sits on the head, the limb behind the striker lands what the striker passed, the frame that crosses the
// end of the active window is swept, close-range kicks, knees and elbows land, both fighters' postures are settled before
// either's limbs reach, a guarded hit freezes the frame, the whoosh follows the move, and the words on screen are right.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installNodeEnv } from '../strike-harness/node-env.mjs';
import { createRunner } from '../strike-harness/runner.mjs';
import { buildTrials } from '../strike-harness/grid.mjs';

installNodeEnv();
const THREE = await import('three');
const { HURTBOXES, STRIKERS, TRAILS, sweepStrike } = await import('../../src/gameplay/hitboxes.js');

// ---------- the hurtboxes on their own: a fake fighter standing at x = 0, facing -Z toward the striker ----------
const POS = {
  Hips: [0, 1, 0], Spine2: [0, 1.3, 0], Neck: [0, 1.5, 0], Head: [0, 1.6, 0], HeadTop_End: [0.15, 1.83, 0], // the model's end bone sits beside the head
  LeftArm: [0.2, 1.45, 0], LeftForeArm: [0.25, 1.2, -0.1], LeftHand: [0.15, 1.45, -0.25],
  RightArm: [-0.2, 1.45, 0], RightForeArm: [-0.25, 1.2, -0.1], RightHand: [-0.15, 1.45, -0.25],
  LeftHandMiddle2: [0.13, 1.55, -0.3], RightHandMiddle2: [-0.13, 1.55, -0.3],
  LeftUpLeg: [0.1, 0.95, 0], LeftLeg: [0.1, 0.5, 0], LeftFoot: [0.1, 0.08, 0],
  RightUpLeg: [-0.1, 0.95, 0], RightLeg: [-0.1, 0.5, 0], RightFoot: [-0.1, 0.08, 0],
};
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function fighter(blocking = false) {
  const bones = {};
  for (const [name, p] of Object.entries(POS)) { const b = new THREE.Object3D(); b.position.set(...p); b.updateMatrixWorld(true); bones[name] = b; }
  return { bulk: 0.55, blocking, bones };
}

test('the head box runs up the head from the base of the skull, not to the model\'s end bone beside it', () => {
  const head = HURTBOXES.find(b => b.name === 'head');
  assert.deepEqual([head.a, head.b], ['Head', 'Head']);
  assert.ok(head.bAt[0] === 0 && head.bAt[1] > 0.05 && head.bAt[2] === 0, 'straight up the head bone');
  const def = fighter();
  // 0.2 m to the side of the head, level with the end bone's side: the old tilted capsule was there, the head is not
  assert.equal(sweepStrike(V(0.22, 1.72, -0.5), V(0.22, 1.72, 0.3), 0.07, def, 'head'), null);
  const face = sweepStrike(V(0, 1.65, -1), V(0, 1.65, -0.1), 0.07, def, 'head');
  assert.equal(face?.box.name, 'head');
  assert.ok(Math.abs(face.point.distanceTo(V(0, 1.65, 0)) - 0.105) < 0.01 && face.point.z < 0, 'the contact sits on the face, toward the striker');
});

test('a punch that comes up past the neck into the face is judged on the deepest contact in the head zone', () => {
  const def = fighter();
  // up past the chest and the neck, on into the head: the neck is touched before the head, and only just
  const hit = sweepStrike(V(0, 1.56, -0.3), V(0, 1.66, 0), 0.055, def, 'head');
  assert.equal(hit?.zone, 'head');
  assert.equal(hit.box.name, 'head', 'the deeper box of the zone wins over the first one touched');
  assert.ok(hit.depth < -0.09, `deep enough to be clean (${hit.depth.toFixed(3)})`);
});

test('the limb behind the striker lands a strike the striker itself passed, but never replaces a hit on the aimed zone or lands on another zone', () => {
  const def = fighter();
  // the fist is still short of the face; the forearm behind it is already inside the head
  const fistShort = sweepStrike(V(0, 1.5, -1), V(0, 1.5, -0.5), 0.05, def, 'head', { r: 0.05, from: [V(0, 1.65, -0.5)], to: [V(0, 1.65, -0.1)] });
  assert.equal(fistShort?.box.name, 'head');
  assert.equal(sweepStrike(V(0, 1.5, -1), V(0, 1.5, -0.5), 0.05, def, 'head'), null, 'without the limb it is a miss');
  // a fist that lands keeps its own contact
  const tip = sweepStrike(V(0, 1.65, -1), V(0, 1.65, -0.02), 0.055, def, 'head', { r: 0.05, from: [V(0.05, 1.65, -0.6)], to: [V(0.05, 1.65, -0.2)] });
  assert.ok(tip.point.z < 0 && tip.depth < -0.05);
  // the limb in the belly does not land a head punch
  assert.equal(sweepStrike(V(0, 1.5, -1), V(0, 1.5, -0.5), 0.05, def, 'head', { r: 0.05, from: [V(0, 1.15, -0.5)], to: [V(0, 1.15, -0.1)] }), null);
  // every limb the fight sweeps has a trail
  for (const limb of Object.keys(STRIKERS)) assert.ok(TRAILS[limb]?.points.length > 0 && TRAILS[limb].r > 0, `${limb} has a trail`);
});

// ---------- the real fight ----------
let runner, lab, hooks, you, cpu;
before(async () => {
  runner = await createRunner({ fps: 60 });
  ({ lab, hooks, you, cpu } = runner);
});
after(() => runner?.dispose());

const messages = page => page.filter(e => e.type === 'message' && e.text);
const callouts = page => messages(page).filter(e => e.callout).map(e => e.text);
const swings = trace => trace.filter(e => e.type === 'sound' && e.kind === 'swing');

test('contact that looks clean never comes back as a miss: no whiff with the limb inside a hurtbox, at 60 and at 20 frames a second', () => {
  const grid = {
    strikes: ['jab', 'cross', 'hook', 'uppercut', 'rearHook', 'bodyKick', 'headKick', 'knee', 'leadElbow'],
    behaviours: ['idle', 'guarding'], ranges: [0.6, 0.9], angles: [0, 45], gaps: [null],
  };
  const rows = [];
  for (const fps of [60, 20]) {
    runner.setFps(fps);
    for (const spec of buildTrials(grid)) rows.push(...runner.runTrial(spec).map(r => ({ ...r, fps })));
  }
  runner.setFps(60);
  assert.equal(rows.length, 9 * 2 * 2 * 2 * 2);
  const bad = rows.filter(r => r.result === 'WHIFF' && /^(overlap_unregistered|limb_overlap)$/.test(r.reason));
  assert.deepEqual(bad.map(r => `${r.strike} ${r.behaviour} ${r.range} ${r.fps}fps ${r.reason}`), []);
  assert.ok(rows.every(r => r.result !== 'UNRESOLVED'));
});

test('the frame that crosses the end of the active window is swept up to where the window ends', () => {
  runner.setFps(20); // 0.05 s frames: the window around a calf kick (lands at 0.32 s) is 0.27 to 0.39 s, so a frame lands at 0.35 and the next at 0.40
  try {
    lab.prepare({ seed: 3, range: 1.6, practice: 'still' }); // far: nothing is touched while the kick swings
    const { page } = lab.record(() => {
      lab.chord('calfKick');
      while (you.t < 0.349) lab.step();
      assert.ok(you.move && !you.hitDone, 'still swinging, nothing hit');
      // the opponent steps into the kick's path just before the frame that crosses the end of the window
      cpu.root.position.z = you.root.position.z + 0.72;
      lab.step();
      assert.ok(you.t > 0.39 || !you.move, 'that frame crossed the end of the window');
      lab.run(0.4);
    });
    assert.notEqual(hooks.lastOutcome(), 'MISS', 'the kick landed on the crossing frame');
    assert.ok(callouts(page).some(t => t === 'CLEAN' || t === 'GRAZE'), callouts(page).join());
  } finally { runner.setFps(60); }
});

test('close range kicks, knees and elbows land at the smallest gap the fighters keep, and knees and elbows reach as far as a punch', () => {
  const outcome = (name, range, practice = 'still') => {
    lab.prepare({ seed: 3, range, practice });
    lab.chord(name);
    lab.run(1.0);
    return hooks.lastOutcome();
  };
  // Outside a clinch the barrier (spacing.js) keeps the fighters FIGHT_GAP apart, so 0.9 m is the smallest gap a fight
  // keeps; the lab's prepare() eases a closer start out to it before the strike. The clinch gap is covered in spacing.test.mjs.
  for (const range of [0.9]) for (const name of ['bodyKick', 'headKick', 'thighKick', 'frontKick', 'knee', 'leadKnee', 'leadElbow', 'rearElbow']) {
    assert.ok(['CLEAN', 'GRAZE'].includes(outcome(name, range)), `${name} at ${range} m: ${hooks.lastOutcome()}`);
  }
  // a jab lands out to about 0.9 m; a knee or an elbow steps in and does as well
  for (const name of ['knee', 'leadKnee', 'leadElbow', 'rearElbow']) assert.equal(outcome(name, 0.9), 'CLEAN', `${name} at 0.9 m`);
  // and the step has a limit: nothing lands from across the cage
  for (const name of ['knee', 'leadKnee', 'leadElbow', 'rearElbow']) assert.equal(outcome(name, 1.5), 'MISS', `${name} at 1.5 m`);
  // a punch carries a small step of its own (STEP_PUNCH): it lands a little past its plain reach, not from across the cage
  assert.ok(['CLEAN', 'GRAZE'].includes(outcome('jab', 1.25)), `a jab at 1.25 m: ${hooks.lastOutcome()}`);
  assert.equal(outcome('jab', 1.5), 'MISS', 'a jab at 1.5 m');
});

test('crosses, uppercuts and hooks at close range are clean, not grazes', () => {
  for (const name of ['jab', 'cross', 'hook', 'rearHook', 'uppercut', 'overhand']) for (const range of [0.9]) { // the smallest gap outside a clinch (see above)
    lab.prepare({ seed: 3, range, practice: 'still' });
    lab.chord(name);
    lab.run(0.9);
    assert.equal(hooks.lastOutcome(), 'CLEAN', `${name} at ${range} m`);
  }
});

test('both fighters\' postures are settled before either one\'s limbs reach, the CPU first and the player after, so the player aims at the head the CPU really has', () => {
  lab.prepare({ seed: 9, range: 0.9, practice: 'still' });
  const order = [];
  hooks.setTrace(e => { if (e.type === 'ik') order.push(`${e.pass}:${e.fighter}`); });
  lab.step();
  hooks.setTrace(null);
  assert.deepEqual(order, ['posture:1', 'posture:0', 'limbs:1', 'limbs:0']);
  // aim error: how far the committed aim is from where the aimed point should be, at the moment of impact, still target
  const errors = { you: [], cpu: [] };
  for (const range of [0.8, 0.9]) for (const name of ['jab', 'cross', 'hook']) for (const who of ['you', 'cpu']) {
    lab.prepare({ seed: 9, range, practice: 'still' });
    const att = who === 'you' ? you : cpu, def = who === 'you' ? cpu : you;
    let err = null;
    hooks.setTrace(ev => {
      if (ev.type !== 'swing' || ev.att !== att || !att.aimPoint || Math.abs(att.t - ev.mv.hit) > 0.5 * lab.dt + 1e-6) return;
      const dir = att.root.position.clone().sub(def.root.position).setY(0).normalize();
      const at = def.bones.Head.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, hooks.aim.punch);
      at.y += hooks.aim.up;
      err = att.aimPoint.distanceTo(at);
    });
    if (who === 'you') lab.chord(name); else hooks.startMove(cpu, name);
    lab.run(0.7);
    hooks.setTrace(null);
    if (err !== null) errors[who].push(err);
  }
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  assert.equal(errors.you.length, 6); assert.equal(errors.cpu.length, 6);
  assert.ok(mean(errors.you) < 0.03, `the player aims within 3 cm (${(mean(errors.you) * 100).toFixed(1)} cm)`);
  assert.ok(Math.abs(mean(errors.you) - mean(errors.cpu)) < 0.015, `as well as the CPU does (${(mean(errors.cpu) * 100).toFixed(1)} cm)`);
});

test('the words on screen: MISS, GUARD, GRAZE, CLEAN and COUNTER! are sent as callouts, each with the outcome the fight reports', () => {
  const run = (name, { range, practice = 'still', before = () => {}, hold = [], seconds = 1 }) => {
    lab.prepare({ seed: 5, range, practice });
    before();
    const rec = lab.record(() => { lab.chord(name, hold); lab.run(seconds); });
    return rec.page;
  };
  assert.deepEqual(callouts(run('jab', { range: 1.5 })), ['MISS']);
  assert.deepEqual(callouts(run('jab', { range: 0.7 })), ['CLEAN']);
  assert.deepEqual(callouts(run('jab', { range: 0.7, practice: 'block' })), ['GUARD']);
  let graze = null;
  // the step carries a jab out to about 1.2 m before it only grazes
  for (let range = 0.9; range <= 1.4 && !graze; range += 0.01) { const c = callouts(run('jab', { range })); if (c[0] === 'GRAZE') graze = range; }
  assert.ok(graze, 'a jab at the end of its reach grazes');
  // the counter: hold X and press a punch key in the opponent's wind-up; the return shot lands as COUNTER!
  const counter = run('jab', { range: 1.0, hold: ['KeyX'], seconds: 2, before: () => { hooks.startMove(cpu, 'hook'); lab.run(0.05); } });
  assert.ok(callouts(counter).includes('COUNTER!'), callouts(counter).join());
  for (const e of messages(counter).filter(e => ['MISS', 'GRAZE', 'CLEAN', 'GUARD', 'COUNTER!', 'COUNTERED!'].includes(e.text))) assert.equal(e.callout, true, e.text);
  // the message that clears the line and the fight's own text are not callouts
  assert.ok(counter.filter(e => e.type === 'message' && !e.callout).every(e => !['MISS', 'GRAZE', 'CLEAN', 'GUARD'].includes(e.text)));
});

test('the PARRY label says who parried: PARRIED! when the CPU parried the player', () => {
  const run = (strikerIsYou) => {
    lab.prepare({ seed: 5, range: 0.8, practice: 'still' });
    return lab.record(() => {
      if (strikerIsYou) { lab.chord('jab'); lab.run(0.04); hooks.startParry(cpu); } else { hooks.startMove(cpu, 'jab'); lab.run(0.04); hooks.startParry(you); }
      lab.run(0.6);
    }).page;
  };
  const cpuParried = run(true);
  assert.deepEqual(cpuParried.filter(e => e.type === 'parry').map(e => e.by), [1]);
  assert.ok(messages(cpuParried).some(e => e.text === 'PARRIED!'));
  assert.ok(!messages(cpuParried).some(e => e.text === 'PARRY!'));
  const youParried = run(false);
  assert.deepEqual(youParried.filter(e => e.type === 'parry').map(e => e.by), [0]);
  assert.ok(messages(youParried).some(e => e.text === 'PARRY!'));
});

test('a guarded hit freezes the frame, a little less than a clean one', () => {
  const frozenFrames = practice => {
    lab.prepare({ seed: 5, range: 0.7, practice });
    lab.chord('jab');
    let frozen = 0, prevT = you.t;
    for (let i = 0; i < 60 && hooks.lastOutcome() === null; i++) { lab.step(); prevT = you.t; }
    for (let i = 0; i < 10; i++) { lab.step(); if (you.t === prevT) frozen++; prevT = you.t; }
    return frozen;
  };
  const guarded = frozenFrames('block'), clean = frozenFrames('still');
  assert.equal(hooks.lastOutcome(), 'CLEAN');
  assert.ok(guarded >= 1, `the guarded jab froze ${guarded} frames`);
  assert.ok(clean >= guarded, `a clean one froze ${clean}`);
});

test('the whoosh is part of the move: once, 0.12 s before the strike lands on its own clock at any frame rate, and not for a strike a hit knocked out of its wind-up', () => {
  for (const fps of [20, 60, 144]) {
    runner.setFps(fps);
    try {
      lab.prepare({ seed: 5, range: 1.0, practice: 'still' });
      const { trace } = lab.record(() => { lab.chord('bodyKick'); lab.run(1.0); });
      const s = swings(trace);
      assert.equal(s.length, 1, `${fps} fps: one whoosh`);
      assert.equal(s[0].fighter, 0);
      assert.ok(s[0].at >= 0.38 - 0.12 - 1e-6 && s[0].at < 0.38 - 0.12 + 1 / fps + 1e-6, `${fps} fps: at ${s[0].at.toFixed(3)} s into the move`);
    } finally { runner.setFps(60); }
  }
  // the CPU's jab lands at 0.15 s, before the body kick's whoosh at 0.26 s: that kick never swings
  lab.prepare({ seed: 5, range: 0.8, practice: 'still' });
  const { trace } = lab.record(() => { hooks.startMove(cpu, 'jab'); lab.chord('bodyKick'); lab.run(1.0); });
  assert.ok(trace.some(e => e.type === 'replaced' && e.fighter === 0), 'the kick was knocked out of its wind-up');
  assert.deepEqual(swings(trace).map(e => e.fighter), [1], 'only the CPU\'s jab whooshed');
  // and a strike pays no attention to the wall clock: nothing is scheduled on a timer
  const timers = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => { timers.push(ms); return real(fn, ms, ...a); };
  try { lab.prepare({ seed: 5, range: 1.0, practice: 'still' }); timers.length = 0; lab.chord('headKick'); lab.run(0.2); } finally { globalThis.setTimeout = real; }
  assert.deepEqual(timers.filter(ms => ms > 0 && ms < 500 && ms !== 800), [], 'no swing timer');
});
