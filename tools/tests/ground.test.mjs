// The ground game after a takedown: the default finishing takedown ends in the ground hold (player and CPU, either on
// top), the held pose keeps moving, mashing Space wins or loses the hold, the referee stands them up, and the bell
// ends it. The fight runs headless (tools/strike-harness/takedown-probe.mjs), seeded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, setUp } from '../strike-harness/takedown-probe.mjs';

// The referee's stand-up time, read from the rules in fight.js so the test follows GROUND.max.
const GROUND_MAX = Number(/const GROUND = \{[^}]*\bmax: ([\d.]+)/.exec(readFileSync(new URL('../../src/gameplay/fight.js', import.meta.url), 'utf8'))[1]);

// A finishing takedown at clinch range, then the frames until the hold starts. who: 'you' presses C, 'cpu' shoots as the
// AI does. Nobody mashes for the CPU unless the caller wants it (rates zero), so a test controls the whole fight.
function shoot(ctx, who, { calm = true } = {}) {
  const { runner } = ctx, { fight, hooks, you, cpu, lab } = runner;
  setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, { defStamina: 40 });
  const events = [];
  const off = fight.onEvent(e => events.push({ ...e, frame }));
  let frame = 0;
  const rng = Math.random; Math.random = () => 0.001;   // takedownChance is clamped to 0.05..0.95: this always finishes
  if (who === 'you') { lab.send('keydown', 'KeyC'); lab.step(); lab.send('keyup', 'KeyC'); } else { hooks.attemptTakedown(cpu, you); lab.step(); }
  Math.random = rng;
  const att = who === 'you' ? you : cpu, def = who === 'you' ? cpu : you;
  assert.ok(/^tdAtt/.test(att.move?.anim ?? ''), `${who}: the takedown starts`);
  for (let i = 0; i < lab.frames(4) && !att.ground; i++) { lab.step(); frame++; }
  const G = att.ground;
  if (G && calm) G.rate.top = G.rate.bottom = 0;
  return { att, def, G, events, off, lab, you, cpu, fight, now: () => frame, tick: (n = 1) => { for (let i = 0; i < n; i++) { lab.step(); frame++; } } };
}

// One Space press the way the keyboard sends it.
const pressSpace = lab => { lab.send('keydown', 'Space'); lab.step(); lab.send('keyup', 'Space'); };
// Presses Space about 8 times a second for up to `seconds`, until done() says stop.
function mash(s, seconds, done) {
  const every = s.lab.frames(1 / 8);
  for (let i = 0, n = s.lab.frames(seconds); i < n && !done(); i += every) { pressSpace(s.lab); s.tick(every - 1); }
}
// Runs a test body on a fresh headless fight and always disposes it, so one failure does not hide the rest.
async function withFight(opts, body) {
  const ctx = await open(opts);
  try { await body(ctx); } finally { ctx.runner.dispose(); }
}
const types = events => events.map(e => e.type);

test('a default finishing takedown ends in the ground hold, by the player and by the CPU', () => withFight(undefined, async ctx => {
  for (const who of ['you', 'cpu']) {
    const s = shoot(ctx, who);
    s.off();
    assert.ok(s.G, `${who}: the takedown reaches the ground game`);
    assert.equal(s.G.top, s.att, `${who}: the attacker is on top`);
    assert.equal(s.G.bottom, s.def, `${who}: the victim is underneath`);
    assert.ok(types(s.events).includes('takedown') && types(s.events).includes('groundStart'), `${who}: takedown and groundStart are emitted (${types(s.events).filter(t => t !== 'message')})`);
    assert.equal(s.events.find(e => e.type === 'groundStart').top, who === 'you' ? 0 : 1, `${who}: groundStart says who is on top`);
    assert.ok(types(s.events).indexOf('takedown') < types(s.events).indexOf('groundStart'), `${who}: the slam comes before the hold`);
    assert.equal(s.att.move.dur, Infinity, `${who}: the top is held in the pose`);
    assert.equal(s.def.move.dur, Infinity, `${who}: so is the bottom`);
  }
}));

test('the held pose keeps moving with nobody mashing, and nothing goes NaN', () => withFight(undefined, async ctx => {
  const { THREE } = ctx;
  const s = shoot(ctx, 'you');
  s.off();
  assert.ok(s.G, 'the hold starts');
  const keys = ['Head', 'Spine2'];
  const seen = { top: {}, bottom: {} };
  const at = (f, k) => f.bones[k].getWorldPosition(new THREE.Vector3());
  for (const side of ['top', 'bottom']) for (const k of keys) seen[side][k] = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
  for (let i = 0, n = s.lab.frames(6); i < n && s.att.ground; i++) {
    s.tick();
    for (const [side, f] of [['top', s.G.top], ['bottom', s.G.bottom]]) {
      for (const [name, b] of Object.entries(f.bones)) {
        assert.ok([b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w, b.position.x, b.position.y, b.position.z].every(Number.isFinite), `${side} ${name} is finite at frame ${i}`);
      }
      for (const k of keys) {
        const p = at(f, k), r = seen[side][k];
        [p.x, p.y, p.z].forEach((v, a) => { r.min[a] = Math.min(r.min[a], v); r.max[a] = Math.max(r.max[a], v); });
      }
    }
  }
  const travel = r => Math.max(...r.max.map((v, a) => v - r.min[a]));
  for (const side of ['top', 'bottom']) {
    assert.ok(travel(seen[side].Head) >= 0.08, `${side}: the head moves at least 8 cm over the hold (${travel(seen[side].Head).toFixed(3)} m)`);
    assert.ok(travel(seen[side].Spine2) >= 0.02, `${side}: the chest moves at least 2 cm (${travel(seen[side].Spine2).toFixed(3)} m)`);
  }
  const hips = f => f.bones.Hips.getWorldPosition(new THREE.Vector3());
  for (const f of [s.you, s.cpu]) assert.ok(Number.isFinite(hips(f).x + hips(f).y + hips(f).z), 'the hips are finite');
}));

test('the player mashing Space as the bottom fighter escapes, and as the top fighter lands ground and pound', () => withFight(undefined, async ctx => {
  // Bottom: the CPU took the player down and does not mash, the player does.
  const b = shoot(ctx, 'cpu');
  assert.ok(b.G && b.G.bottom === b.you, 'the CPU is on top and the player underneath');
  mash(b, 6, () => !b.you.ground);
  b.off();
  const escape = b.events.find(e => e.type === 'groundEscape');
  assert.ok(escape, `mashing Space escapes (${types(b.events).filter(t => t !== 'message')})`);
  assert.equal(escape.fighter, 0, 'it is the player who escapes');
  assert.ok(!b.you.ground && !b.cpu.ground, 'the hold is over');
  assert.ok(b.events.some(e => e.type === 'message' && e.text === 'ESCAPED!'), 'and says so');

  // Top: the player took the CPU down; mashing fills the meter and the fists come down.
  const t = shoot(ctx, 'you');
  assert.ok(t.G && t.G.top === t.you, 'the player is on top');
  const hp0 = t.cpu.hp;
  mash(t, 8, () => t.cpu.hp < hp0);
  t.off();
  assert.ok(t.G.bursts >= 1, `mashing as the top fighter fills the meter and starts a ground and pound burst (${t.G.bursts})`);
  t.tick(t.lab.frames(1));
  assert.ok(t.cpu.hp < hp0, `the punches do damage (${hp0} to ${t.cpu.hp})`);
}));

test('with nobody winning the hold the referee stands them up at about GROUND.max seconds', () => withFight(undefined, async ctx => {
  const s = shoot(ctx, 'you');
  assert.ok(s.G, 'the hold starts');
  const start = s.now();
  let lo = 1, hi = 0;
  while (s.att.ground && s.now() - start < s.lab.frames(GROUND_MAX + 3)) { s.tick(); lo = Math.min(lo, s.G.c); hi = Math.max(hi, s.G.c); }
  s.off();
  const held = (s.now() - start) * s.lab.dt;
  assert.ok(!s.att.ground, 'the hold ends');
  assert.ok(Math.abs(held - GROUND_MAX) <= 0.2, `the stand-up comes at about ${GROUND_MAX} s (${held.toFixed(2)} s)`);
  assert.ok(lo > 0 && hi < 1, 'nobody won the meter');
  assert.ok(s.events.some(e => e.type === 'message' && e.text === 'STANDUP!'), 'the referee says so');
  assert.ok(!types(s.events).includes('groundEscape'), 'and nobody escaped');
  for (let i = 0; i < s.lab.frames(4) && (s.att.move || s.def.move); i++) s.tick();
  for (const f of [s.att, s.def]) assert.ok(!f.move && !f.ground, 'both are back on their feet');
}));

test('the bell ends the hold, and both fighters are controllable afterwards', () => withFight({ rules: { rounds: 3, roundSeconds: 5, breakSeconds: 4 } }, async ctx => {
  const s = shoot(ctx, 'you');
  assert.ok(s.G, 'the hold starts');
  assert.equal(s.fight.getState().phase, 'fight');
  for (let i = 0; i < s.lab.frames(6) && s.att.ground; i++) s.tick();
  s.off();
  assert.ok(!s.att.ground && !s.def.ground, 'the bell ends the hold');
  assert.equal(s.fight.getState().phase, 'break', 'in the break between the rounds');
  assert.ok(s.events.some(e => e.type === 'roundEnd'), 'the round ended');
  for (let i = 0; i < s.lab.frames(5) && (s.you.move || s.cpu.move || s.you.pair || s.cpu.pair); i++) s.tick();
  for (const [name, f] of [['you', s.you], ['cpu', s.cpu]]) {
    assert.equal(f.move, null, `${name}: no move left over`);
    assert.ok(!f.move?.locked, `${name}: not locked`);
    assert.equal(f.ground, null, `${name}: no ground state left over`);
    assert.ok(!f.down && !f.ko, `${name}: on their feet`);
    assert.ok(Number.isFinite(f.bones.Hips.getWorldPosition(f.root.position.clone()).x), `${name}: the hips are finite`);
  }
}));

test('getState().ground follows the hold: who is on top and the control meter, and it is gone when the hold ends', () => withFight(undefined, async ctx => {
  for (const who of ['you', 'cpu']) {
    const s = shoot(ctx, who);
    s.off();
    const g = s.fight.getState().ground;
    assert.deepEqual(g, { top: who === 'you' ? 0 : 1, control: s.G.c }, `${who}: the state shows the hold`);
    assert.ok(g.control >= 0 && g.control <= 1, `${who}: control is a share`);
    // out of the hold by the referee stand-up: the state is clear again
    s.tick(s.lab.frames(GROUND_MAX + 1.5));
    assert.equal(s.fight.getState().ground, null, `${who}: no ground state once they are up`);
  }
}));

test('the player mashing as the top fighter raises the shared control that getState().ground reports', () => withFight(undefined, async ctx => {
  const s = shoot(ctx, 'you');
  s.off();
  const before = s.fight.getState().ground.control;
  s.tick(s.lab.frames(0.6)); // let the hold settle: presses before GROUND.settle do not count
  for (let i = 0; i < 4; i++) { pressSpace(s.lab); s.tick(2); }
  assert.ok(s.fight.getState().ground.control > before, 'four presses on top push the control up');
}));

test('ground and pound: no hand jumps and no arm flips between frames, with the player or the CPU on top', () => withFight(undefined, async ctx => {
  const { THREE } = ctx;
  for (const who of ['you', 'cpu']) {
    const s = shoot(ctx, who, { calm: who === 'you' });
    s.off();
    assert.ok(s.G, `${who}: the hold starts`);
    const top = s.G.top, hands = ['LeftHand', 'RightHand'];
    const prevHand = {}, prevQ = {};
    let bursts = 0, burstFrames = 0, handStep = 0, jointStep = 0, jointName = '';
    const every = s.lab.frames(1 / 8);
    for (let i = 0, n = s.lab.frames(7); i < n && s.att.ground && bursts < 2; i++) {
      if (who === 'you' && i % every === 0) s.lab.send('keydown', 'Space');
      s.tick();
      if (who === 'you' && i % every === 0) s.lab.send('keyup', 'Space');
      if (!s.att.ground) break;
      bursts = s.G.bursts;
      const burst = !!s.G.burst;
      if (burst) burstFrames++;
      for (const h of hands) {
        const p = top.bones[h].getWorldPosition(new THREE.Vector3());
        if (burst && prevHand[h]) handStep = Math.max(handStep, p.distanceTo(prevHand[h]));
        prevHand[h] = p;
      }
      for (const [name, b] of Object.entries(top.bones)) {
        const p = prevQ[name];
        if (burst && p) { const deg = 2 * Math.acos(Math.min(1, Math.abs(p.dot(b.quaternion)))) * 180 / Math.PI; if (deg > jointStep) { jointStep = deg; jointName = name; } }
        prevQ[name] = (prevQ[name] ?? b.quaternion.clone()).copy(b.quaternion);
      }
    }
    assert.ok(burstFrames >= s.lab.frames(0.9), `${who}: a ground and pound burst ran (${burstFrames} frames)`);
    // 0.25 m in a frame at 60 fps is 15 m/s: a punch, not a snap (it was 0.9 m in one frame, and the arm turned 150 to 180 degrees)
    assert.ok(handStep <= 0.25, `${who}: a hand moves at most 0.25 m a frame during ground and pound (${handStep.toFixed(3)} m)`);
    assert.ok(jointStep <= 70, `${who}: no bone turns more than 70 degrees in a frame (${jointStep.toFixed(0)} degrees, ${jointName})`);
  }
}));
