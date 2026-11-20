#!/usr/bin/env node
// Takedown probe: drives the real createFight headless (see strike-harness/runner.mjs) and measures the takedown.
//
//   node tools/strike-harness/takedown-probe.mjs start [out.json] [rangeLimit]   does a press start a takedown, and does it finish or get stuffed
//   node tools/strike-harness/takedown-probe.mjs grab  [out.json]                grab alignment, hip heights, overlap and end spots per body pair
//   node tools/strike-harness/takedown-probe.mjs fence [out.json]                where both fighters are before and after, at four fence angles
//   node tools/strike-harness/takedown-probe.mjs reach [out.json]                how close the live AI stands
//   node tools/strike-harness/takedown-probe.mjs align [out.json] [pair]         the clip pair's best start separation per body pair, raw clips
// Every table is printed and, with a file argument, written as JSON. Seeded: the same output every run.
// rangeLimit (start): the longest range the press may start from, to tell a range refusal from another one (default 1.35).
import { writeFileSync } from 'node:fs';
import { createRunner } from './runner.mjs';
import { mulberry32 } from './grid.mjs';

const DEG = Math.PI / 180;
const r2 = (v, n = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** n) / 10 ** n : null);
// The real cage as the arena reports it: bounds.inradius is 0.2 m inside the fence panels (inradius 4.57).
export const CAGE_ARENA = { bounds: { shape: 'octagon', inradius: 4.37, floorY: 0 } };

const FIGHTER = (body, weight, height = '1.80', name = 'X') => ({
  name, body, skinTone: 'Tan', hair: 'Buzzed', hairColor: '#222222', beard: false, outfit: 'Fight shorts', height, weight, shorts: '#c0182b', gloves: '#1a1a1a',
});

export async function open(opts = {}) {
  const runner = await createRunner({ arena: CAGE_ARENA, ...opts });
  const THREE = await import('three');
  const { HURTBOXES, closestSegments, hurtboxRadius } = await import('../../src/gameplay/hitboxes.js');
  return { runner, THREE, HURTBOXES, closestSegments, hurtboxRadius };
}

const isTakedown = f => /^tdAtt/.test(f.move?.anim ?? '');

// Both fighters on the floor (att at a, def at d, each facing the other), settled, the defender standing still or guarding.
export function setUp(ctx, a, d, { defStamina = 100, blocking = false, seed = 7 } = {}) {
  const { runner } = ctx, { hooks, fight, you, cpu, lab } = runner;
  Math.random = mulberry32(seed);
  hooks.setTrace(null); fight.reset(); hooks.resetClock();
  const unplant = () => { for (const f of [you, cpu]) for (const foot of Object.values(f.feet)) { foot.lock = null; foot.step = null; foot.weight = 1; foot.hasPrev = false; foot.vel.set(0, 0, 0); } };
  unplant();
  you.root.position.set(a.x, 0, a.z); cpu.root.position.set(d.x, 0, d.z);
  const yaw = Math.atan2(d.x - a.x, d.z - a.z);
  you.root.rotation.y = yaw; cpu.root.rotation.y = yaw + Math.PI;
  hooks.setPractice(blocking ? 'block' : 'still');
  lab.run(0.24); unplant(); lab.run(0.16);
  cpu.stamina = defStamina; you.stamina = 100; cpu.exhausted = false;
}

const hipsOf = (f, THREE) => f.bones.Hips.getWorldPosition(new THREE.Vector3());
const snap = (f, THREE) => { const h = hipsOf(f, THREE); return { root: [r2(f.root.position.x), r2(f.root.position.z)], hips: [r2(h.x), r2(h.z)] }; };

// Gap (metres) between the attacker's and the victim's body capsules, all pairs; negative means they overlap.
function bodyGaps(ctx, att, def) {
  const { THREE, HURTBOXES, closestSegments, hurtboxRadius } = ctx;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), D = new THREE.Vector3(), c1 = new THREE.Vector3(), c2 = new THREE.Vector3();
  let all = Infinity, torso = Infinity, allBox = '';
  for (const ha of HURTBOXES) {
    att.bones[ha.a].getWorldPosition(A); att.bones[ha.b].getWorldPosition(B);
    for (const hd of HURTBOXES) {
      def.bones[hd.a].getWorldPosition(C); def.bones[hd.b].getWorldPosition(D);
      const gap = closestSegments(A, B, C, D, c1, c2).dist - hurtboxRadius(att, ha, false) - hurtboxRadius(def, hd, false);
      if (gap < all) { all = gap; allBox = `${ha.name}/${hd.name}`; }
      if (ha.zone !== 'arm' && hd.zone !== 'arm' && gap < torso) torso = gap;
    }
  }
  return { all, torso, allBox };
}

// One takedown from the set-up, forced to finish (or to be stuffed), recorded every frame until both stand again.
export function runTakedown(ctx, { attacker = 'you', finish = true, seconds = 9 } = {}) {
  const { runner, THREE } = ctx, { hooks, fight, you, cpu, lab } = runner;
  const att = attacker === 'you' ? you : cpu, def = attacker === 'you' ? cpu : you;
  const events = [];
  const off = fight.onEvent(e => events.push(e.type + (e.text ? `:${e.text}` : '')));
  const before = { att: snap(att, THREE), def: snap(def, THREE) };
  const rng = Math.random;
  Math.random = () => (finish ? 0.001 : 0.999); // takedownChance is clamped to 0.05..0.95, so these are certain
  hooks.attemptTakedown(att, def);
  Math.random = rng;
  const started = isTakedown(att);
  const frames = [];
  if (started) {
    for (let i = 0, n = lab.frames(seconds); i < n; i++) {
      lab.step();
      att.root.updateMatrixWorld(true); def.root.updateMatrixWorld(true);
      const P = k => def.bones[k].getWorldPosition(new THREE.Vector3());
      const L = att.bones.LeftHand.getWorldPosition(new THREE.Vector3()), R = att.bones.RightHand.getWorldPosition(new THREE.Vector3());
      const shoulders = att.bones.LeftArm.getWorldPosition(new THREE.Vector3()).lerp(att.bones.RightArm.getWorldPosition(new THREE.Vector3()), 0.5);
      const dh = hipsOf(def, THREE), ah = hipsOf(att, THREE);
      const row = { t: i * lab.dt, attAnim: att.move?.anim ?? null, defAnim: def.move?.anim ?? null };
      row.hand = (L.distanceTo(P('RightUpLeg').lerp(P('RightLeg'), 0.5)) + R.distanceTo(P('LeftUpLeg').lerp(P('LeftLeg'), 0.5))) / 2;
      row.shoulderToHips = shoulders.distanceTo(dh);
      row.attHipY = ah.y; row.defHipY = dh.y; row.hipsApart = Math.hypot(ah.x - dh.x, ah.z - dh.z);
      Object.assign(row, bodyGaps(ctx, att, def));
      row.attHips = [ah.x, ah.z]; row.defHips = [dh.x, dh.z];
      frames.push(row);
      if (!att.move && !def.move && !att.pair && !def.pair && i > 5) break;
    }
  }
  off();
  return { att, def, started, finish, events, before, after: { att: snap(att, THREE), def: snap(def, THREE) }, frames };
}

// ---------- start: does the press start a takedown, and does it finish ----------
export async function startTable(ctx, rangeLimit = 1.35) {
  const { runner } = ctx, { hooks, fight, you, cpu, lab } = runner;
  const said = () => { const page = []; const off = fight.onEvent(e => page.push(e.type === 'message' ? `msg:${e.text}` : e.type)); return { page, off }; };
  const press = who => {
    if (who === 'player') { lab.send('keydown', 'KeyC'); lab.step(); lab.send('keyup', 'KeyC'); } else { hooks.attemptTakedown(cpu, you); lab.step(); }
  };
  const attempt = (who, range, angle, opts) => {
    setUp(ctx, { x: 0, z: 0 }, { x: 0, z: range }, opts);
    const att = who === 'player' ? you : cpu, def = who === 'player' ? cpu : you;
    if (who === 'player') you.root.rotation.y = angle * DEG;
    const state = {
      range: r2(Math.hypot(def.root.position.x - att.root.position.x, def.root.position.z - att.root.position.z)),
      busy: !!(att.move || att.dodge || att.check), defImmune: !!def.move?.immune, defDown: !!def.down, defKo: !!def.ko,
      cooldown: (att.cooldowns?.takedown ?? 0) > 0, stamina: r2(att.stamina, 1),
    };
    const { page, off } = said();
    press(who);
    const started = isTakedown(att);
    let result = started ? null : 'NO_START', reason = null;
    if (!started) reason = state.range > rangeLimit ? 'range' : state.busy ? 'busy' : state.defImmune || state.defDown || state.defKo ? 'target_immune_or_down' : state.cooldown ? 'cooldown' : state.stamina < 8 ? 'stamina' : 'unknown';
    else {
      for (let i = 0; i < lab.frames(6) && (att.move || def.move || att.pair || def.pair); i++) lab.step();
      result = page.includes('takedown') ? 'FINISHED' : page.includes('takedownDefended') ? 'STUFFED' : 'STARTED_UNRESOLVED';
    }
    off();
    return { who, requested: range, angle, ...state, started, reason, result, said: page.filter(p => p.startsWith('msg:')).join('|') || null };
  };
  // Every range 0.5 to 1.8 (the fight holds bodies 0.6 apart), the player facing 0, 45 and 90 degrees off, against a
  // tired defender (stamina 40) and a fresh one (100). Each press draws its own seeded roll for finish or stuffed.
  const rows = [];
  for (const who of ['player', 'cpu']) {
    for (let r = 0.5; r <= 1.801; r += 0.1) {
      for (const [stamina, angles] of [[40, who === 'player' ? [0, 45, 90] : [0]], [100, [0]]]) {
        for (const angle of angles) rows.push({ defStamina: stamina, ...attempt(who, Math.round(r * 10) / 10, angle, { defStamina: stamina, seed: 100 + Math.round(r * 10) + stamina }) });
      }
    }
  }
  // The refusals other than range, at 0.9 m: what the player is told.
  const specials = [];
  const refusal = (label, tweak) => {
    setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 0.9 }, { defStamina: 40 });
    tweak();
    const { page, off } = said();
    press('player'); off();
    specials.push({ label, started: isTakedown(you), said: page.filter(p => p.startsWith('msg:')).join('|') || null });
  };
  refusal('cooldown', () => { you.cooldowns = { takedown: 1e9 }; });
  refusal('stamina 5', () => { you.stamina = 5; });
  refusal('opponent down', () => { hooks.knockDown(cpu, you); lab.run(0.3); });
  // takedownChance for the defender states
  const chance = [];
  for (const [label, st, blocking] of [['fresh', 100, false], ['fresh, sprawling', 100, true], ['tired 50', 50, false], ['tired 20', 20, false], ['tired 20, sprawling', 20, true]]) {
    setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, {});
    cpu.stamina = st; cpu.blocking = blocking; you.stamina = 100;
    chance.push({ defender: label, chance: r2(hooks.takedownChance(you, cpu), 2) });
  }
  return { rows, specials, chance };
}

// ---------- reach: where the live AI stands ----------
export async function reachTable(ctx) {
  const { runner } = ctx, { lab, cpu } = runner;
  const samples = [], perSeed = [];
  for (const seed of [1, 2, 3]) {
    lab.prepare({ seed, range: 1.6, practice: null });
    const d = [];
    for (let i = 0; i < lab.frames(25); i++) { lab.step(); if (!cpu.move && !cpu.down) d.push(lab.dist()); }
    samples.push(...d);
    perSeed.push({ seed, mean: r2(d.reduce((a, b) => a + b, 0) / d.length), within1_15: r2(d.filter(x => x <= 1.15).length / d.length, 2), within1_35: r2(d.filter(x => x <= 1.35).length / d.length, 2) });
  }
  samples.sort((a, b) => a - b);
  const q = p => r2(samples[Math.floor(p * (samples.length - 1))]);
  const share = lim => r2(samples.filter(x => x <= lim).length / samples.length, 2);
  return { frames: samples.length, min: q(0), p10: q(0.1), median: q(0.5), p90: q(0.9), within_1_0: share(1.0), within_1_15: share(1.15), within_1_35: share(1.35), perSeed };
}

// ---------- grab: alignment across bodies ----------
const PAIRS = [
  { a: ['Male', 'Lightweight', '1.80'], d: ['Male', 'Lightweight', '1.80'] },
  { a: ['Male', 'Middleweight', '1.80'], d: ['Male', 'Middleweight', '1.80'] },
  { a: ['Male', 'Heavyweight', '1.80'], d: ['Male', 'Heavyweight', '1.80'] },
  { a: ['Female', 'Lightweight', '1.80'], d: ['Female', 'Lightweight', '1.80'] },
  { a: ['Female', 'Middleweight', '1.80'], d: ['Female', 'Middleweight', '1.80'] },
  { a: ['Female', 'Heavyweight', '1.80'], d: ['Female', 'Heavyweight', '1.80'] },
  { a: ['Male', 'Middleweight', '1.80'], d: ['Female', 'Middleweight', '1.80'] },
  { a: ['Male', 'Middleweight', '1.90'], d: ['Female', 'Lightweight', '1.72'] },
  { a: ['Female', 'Lightweight', '1.72'], d: ['Male', 'Heavyweight', '1.90'] },
];

export async function grabTable({ range = 1.0, pairs = PAIRS, outcomes = [true, false] } = {}) {
  const out = [];
  for (const p of pairs) {
    const ctx = await open({ fighters: [FIGHTER(...p.a, 'A'), FIGHTER(...p.d, 'D')] });
    for (const finish of outcomes) {
      setUp(ctx, { x: 0, z: 0 }, { x: 0, z: range }, { defStamina: 40 });
      const run = runTakedown(ctx, { finish });
      const def = run.def, att = run.att;
      const impact = def.td.impact / 1.5;
      const fr = run.frames;
      const best = fr.filter(f => f.t >= 0.45 * impact && f.t <= 0.85 * impact + 0.3).reduce((a, f) => (a === null || f.hand < a.hand ? f : a), null);
      const lowest = (key, from = 0) => fr.filter(f => f.t >= from).reduce((a, f) => (a === null || f[key] < a[key] ? f : a), null);
      const diffs = fr.map(f => f.attHipY - f.defHipY);
      const worstTorso = lowest('torso'), worstAll = lowest('all');
      out.push({
        attacker: p.a.join('/'), victim: p.d.join('/'), outcome: finish ? 'finish' : 'stuffed', started: run.started,
        grip: best && { hand: r2(best.hand), at: r2(best.t / impact, 2), shoulderToHips: r2(best.shoulderToHips) },
        hipHeightAtGrip: best && { att: r2(best.attHipY), def: r2(best.defHipY), diff: r2(best.attHipY - best.defHipY) },
        hipHeightDiffRange: [r2(Math.min(...diffs)), r2(Math.max(...diffs))],
        overlap: { torsoLegs: r2(worstTorso.torso), at: r2(worstTorso.t, 2), anyPart: r2(worstAll.all), anyBoxes: worstAll.allBox },
        start: run.before, end: run.after,
        endSeparation: r2(Math.hypot(run.after.att.root[0] - run.after.def.root[0], run.after.att.root[1] - run.after.def.root[1])),
        td: { forward: r2(att.td.forward), back: r2(def.td.back), settle: r2(att.td.settle), impact: r2(def.td.impact) },
        events: run.events.join(','),
      });
    }
    ctx.runner.dispose();
  }
  return out;
}

// ---------- align: the raw clips' best start separation ----------
// Plays the two clips of a pair in their own frame (no game logic, no IK) with the victim D0 metres in front of the
// attacker, and scores each D0 by how close the attacker's hands come to the victim's thighs before the slam. The best
// D0 per body pair is what TD_PAIRS' gap fit (a * drive + b) is fitted to.
export async function alignTable(pairKey = 'double2') {
  const PAIR = { double: ['tdAtt', 'tdVic'], double2: ['tdAtt2', 'tdVic2'] }[pairKey];
  const combos = [];
  for (const ha of ['1.72', '1.80', '1.90']) for (const hd of ['1.72', '1.80', '1.90']) combos.push([['Male', 'Middleweight', ha], ['Male', 'Middleweight', hd]]);
  combos.push([['Female', 'Middleweight', '1.80'], ['Female', 'Middleweight', '1.80']], [['Male', 'Middleweight', '1.80'], ['Female', 'Middleweight', '1.80']], [['Female', 'Middleweight', '1.72'], ['Male', 'Middleweight', '1.90']]);
  const out = [];
  for (const [ca, cd] of combos) {
    const ctx = await open({ fighters: [FIGHTER(...ca, 'A'), FIGHTER(...cd, 'D')] });
    const { THREE, HURTBOXES, closestSegments, hurtboxRadius } = ctx, [a, d] = ctx.runner.hooks.fighters();
    const ta = a.tds[pairKey], tv = d.tds[pairKey];
    const V = () => new THREE.Vector3(), A = V(), B = V(), C = V(), D = V(), c1 = V(), c2 = V();
    const pos = (f, k) => f.bones[k].getWorldPosition(V());
    const torsoGap = () => {
      let g = Infinity;
      for (const ha of HURTBOXES) {
        if (ha.zone === 'arm') continue;
        a.bones[ha.a].getWorldPosition(A); a.bones[ha.b].getWorldPosition(B);
        for (const hd of HURTBOXES) {
          if (hd.zone === 'arm') continue;
          d.bones[hd.a].getWorldPosition(C); d.bones[hd.b].getWorldPosition(D);
          g = Math.min(g, closestSegments(A, B, C, D, c1, c2).dist - hurtboxRadius(a, ha, false) - hurtboxRadius(d, hd, false));
        }
      }
      return g;
    };
    for (const f of [a, d]) { f.mixer.stopAllAction(); f.obj.rotation.y = 0; }
    a.actions[PAIR[0]].reset().play(); d.actions[PAIR[1]].reset().play();
    let best = null;
    for (let D0 = 0.9; D0 <= 1.8001; D0 += 0.025) {
      a.root.position.set(0, 0, 0); a.root.rotation.y = 0; d.root.position.set(0, 0, D0); d.root.rotation.y = Math.PI;
      let grip = Infinity, pen = Infinity;
      for (let t = 0; t <= ta.settle + 0.2; t += 1 / 30) {
        a.actions[PAIR[0]].time = d.actions[PAIR[1]].time = t; a.mixer.update(0); d.mixer.update(0); a.root.updateMatrixWorld(true); d.root.updateMatrixWorld(true);
        if (t >= 0.45 * tv.impact && t <= ta.settle) {
          const tr = pos(d, 'RightUpLeg').lerp(pos(d, 'RightLeg'), 0.5), tl = pos(d, 'LeftUpLeg').lerp(pos(d, 'LeftLeg'), 0.5);
          grip = Math.min(grip, (pos(a, 'LeftHand').distanceTo(tr) + pos(a, 'RightHand').distanceTo(tl)) / 2);
        }
        pen = Math.min(pen, torsoGap());
      }
      const score = grip + Math.max(0, -0.05 - pen);
      if (!best || score < best.score) best = { D0: r2(D0, 3), grip: r2(grip), overlap: r2(pen), score };
    }
    out.push({ attacker: ca.join('/'), victim: cd.join('/'), forward: r2(ta.forward, 4), back: r2(tv.back, 4), best });
    ctx.runner.dispose();
  }
  return out;
}

// ---------- fence: before and after positions at four fence angles ----------
// The pair stands on the line from the centre toward the fence angle, the pinned fighter's root `edge` metres out and the
// other one 0.9 m nearer the centre. Flats face 0 and 45 degrees; the posts stand at 22.5 and 67.5.
export async function fenceTable(ctx, { angles = [0, 45, 22.5, 67.5], edge = 3.9 } = {}) {
  const rows = [];
  for (const angle of angles) {
    const ux = Math.cos(angle * DEG), uz = Math.sin(angle * DEG);
    for (const pinned of ['att', 'def']) {
      for (const finish of [true, false]) {
        const at = (r) => ({ x: ux * r, z: uz * r });
        setUp(ctx, at(pinned === 'att' ? edge : edge - 0.9), at(pinned === 'att' ? edge - 0.9 : edge), { defStamina: 40 });
        const run = runTakedown(ctx, { finish });
        const along = p => r2(p[0] * ux + p[1] * uz);
        const far = key => (run.frames.length ? r2(Math.max(...run.frames.map(f => f[key][0] * ux + f[key][1] * uz))) : null);
        rows.push({
          angle, kind: angle % 45 === 0 ? 'flat' : 'post', pinned, outcome: finish ? 'finish' : 'stuffed', started: run.started,
          rootsBefore: { att: run.before.att.root, def: run.before.def.root }, rootsAfter: { att: run.after.att.root, def: run.after.def.root },
          alongNormalBefore: { att: along(run.before.att.root), def: along(run.before.def.root) },
          alongNormalAfter: { att: along(run.after.att.root), def: along(run.after.def.root) },
          movedAlongNormal: { att: r2(along(run.after.att.root) - along(run.before.att.root)), def: r2(along(run.after.def.root) - along(run.before.def.root)) },
          farthestHipsAlongNormal: { att: far('attHips'), def: far('defHips') },
        });
      }
    }
  }
  return rows;
}

// ---------- main ----------
async function main() {
  const [cmd, outFile, arg] = process.argv.slice(2);
  let result;
  if (cmd === 'grab') result = await grabTable();
  else if (cmd === 'align') result = await alignTable(arg ?? 'double2');
  else {
    const ctx = await open();
    if (cmd === 'start') result = await startTable(ctx, arg ? Number(arg) : 1.35);
    else if (cmd === 'reach') result = await reachTable(ctx);
    else if (cmd === 'fence') result = await fenceTable(ctx);
    else throw new Error('usage: takedown-probe.mjs start|grab|fence|reach|align [out.json] [arg]');
    ctx.runner.dispose();
  }
  console.log(JSON.stringify(result, null, 1));
  if (outFile && outFile !== '-') writeFileSync(outFile, JSON.stringify(result, null, 1) + '\n');
  process.exit(0);
}
if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) main().catch(e => { console.error(e); process.exit(1); });
