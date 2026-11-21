#!/usr/bin/env node
// Fence probe: drives the real createFight headless (see strike-harness/runner.mjs), puts a pair at the cage fence (all 8 flats
// and all 8 posts), and measures how far any bone of either fighter goes past the fence line during a takedown, the whole
// ground hold with ground and pound, the stand-up, a knockdown (with the get-up) and a knockout.
//
//   node tools/strike-harness/fence-probe.mjs table [out.json]     the penetration table, every spot and scenario
//   node tools/strike-harness/fence-probe.mjs lift  [out.json]     the victim's hip height through the slam, per clip pair and body pair
// Depth is metres past the fence panel along its flat (cageDepth - CAGE_INRADIUS; negative: inside). A post is the flats' corner,
// so this is also "past the post radius". Seeded: the same output every run.
import { writeFileSync } from 'node:fs';
import { open as openFight, setUp } from './takedown-probe.mjs';
import { CAGE_INRADIUS, cageDepth } from '../../src/arena/cage-bounds.js';

const DEG = Math.PI / 180;
const r3 = v => Math.round(v * 1000) / 1000;

// The bones judged, in groups: hips and feet must stay inside the fence, the head and hands may lean a few cm over it.
export const GROUPS = {
  hips: ['Hips', 'LeftUpLeg', 'RightUpLeg'],
  feet: ['LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'],
  head: ['Neck', 'Head', 'HeadTop_End'],
  hands: ['LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand'],
  trunk: ['Spine', 'Spine1', 'Spine2', 'LeftShoulder', 'RightShoulder'],
};
const ALL = Object.entries(GROUPS).flatMap(([group, names]) => names.map(name => [group, name]));

// The 16 fence spots: the angle (degrees from +X toward +Z) and how far out a root can stand there (the root limit, the
// flat's ROOT_MARGIN inside the panel line, reached at the post along its radius).
export const SPOTS = [
  ...[0, 45, 90, 135, 180, 225, 270, 315].map(angle => ({ angle, kind: 'flat' })),
  ...[22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5].map(angle => ({ angle, kind: 'post' })),
];
const ROOT_LIMIT = CAGE_INRADIUS - 0.47;
const edgeOf = angle => { const m = ((angle % 45) + 45) % 45; return ROOT_LIMIT / Math.cos(Math.min(m, 45 - m) * DEG); }; // angle off the nearest flat's normal

export function open(opts) { return openFight(opts); }

// One recorder for a scenario: sample() each frame, then worst per group (over both fighters) and per phase.
function recorder(ctx, fighters) {
  const v = new ctx.THREE.Vector3();
  const rows = [], last = fighters.map(() => null); // fighters: [attacker, victim]
  let step = { dist: 0, t: 0 }; // the largest move of a root between two frames (how smoothly the pair is slid along the fence; not the stand-up, which puts the root on the hips)
  return {
    rows,
    sample(t, phase) {
      const best = {};
      fighters.forEach((f, i) => {
        const p = f.root.position;
        if (last[i] && phase !== 'up') { const d = Math.hypot(p.x - last[i].x, p.z - last[i].z); if (d > step.dist) step = { dist: d, t }; }
        last[i] = { x: p.x, z: p.z };
      });
      for (const f of fighters) {
        f.root.updateMatrixWorld(true);
        for (const [group, name] of ALL) {
          const b = f.bones[name]; if (!b) continue;
          b.getWorldPosition(v);
          const d = cageDepth(v.x, v.z) - CAGE_INRADIUS;
          if (!best[group] || d > best[group].depth) best[group] = { depth: d, bone: name, who: f === fighters[0] ? 'att' : 'def'};
        }
      }
      rows.push({ t, phase, best });
    },
    summary() {
      const out = { worst: { depth: -Infinity }, groups: {}, phases: {}, rootStep: { dist: r3(step.dist), t: r3(step.t) } };
      for (const { t, phase, best } of rows) {
        for (const [group, b] of Object.entries(best)) {
          const g = out.groups[group] ??= { depth: -Infinity };
          if (b.depth > g.depth) out.groups[group] = { depth: b.depth, bone: b.bone, who: b.who, t, phase };
          const p = out.phases[phase] ??= {};
          if (!p[group] || b.depth > p[group]) p[group] = b.depth;
          if (b.depth > out.worst.depth) out.worst = { depth: b.depth, group, bone: b.bone, who: b.who, t, phase };
        }
      }
      return out;
    },
  };
}

// Both fighters on the line toward `angle`: the pinned one at the root limit of that spot, the other `gap` m nearer the centre.
// side (radians, only with the defender pinned): swings the attacker round the defender, to come at him along the fence.
function placePair(ctx, angle, pinned, { gap = 0.9, defStamina = 40, side = 0 } = {}) {
  const ux = Math.cos(angle * DEG), uz = Math.sin(angle * DEG), e = edgeOf(angle);
  const d = { x: ux * e, z: uz * e }, inward = Math.atan2(-ux, -uz) + side;
  const a = { x: d.x + Math.sin(inward) * gap, z: d.z + Math.cos(inward) * gap };
  if (pinned === 'att') setUp(ctx, { x: ux * e, z: uz * e }, { x: ux * (e - gap), z: uz * (e - gap) }, { defStamina });
  else setUp(ctx, a, d, { defStamina });
  return { att: ctx.runner.you, def: ctx.runner.cpu };
}

const pressSpace = lab => { lab.send('keydown', 'Space'); lab.step(); lab.send('keyup', 'Space'); };

// One finishing takedown by the player at the fence, the hold mashed for `mashFor` seconds (ground and pound), the referee's stand-up and the
// get-up, recorded every frame. pinned: which fighter stands at the fence. Phases: shot (before the hold), hold, up (after it).
export function runTakedownAt(ctx, { angle, pinned = 'def', finish = true, side = 0, mashFor = 5, pairKey, seconds = 16, fps } = {}) {
  const { runner } = ctx, { hooks, lab } = runner;
  if (fps) runner.setFps(fps);
  const { att, def } = placePair(ctx, angle, pinned, { side });
  const rec = recorder(ctx, [att, def]);
  const hp0 = def.hp;
  const rng = Math.random; Math.random = () => (finish ? 0.001 : 0.999);
  hooks.attemptTakedown(att, def, pairKey);
  Math.random = rng;
  const started = /^tdAtt/.test(att.move?.anim ?? '');
  let holdStart = null, holdEnd = null, prev = 0;
  const every = lab.frames(1 / 8);
  for (let i = 0, n = lab.frames(seconds); started && i < n; i++) {
    const t = (i + 1) * lab.dt;
    if (att.ground) {
      att.ground.rate.top = att.ground.rate.bottom = 0; // nobody but the harness mashes
      holdStart ??= t;
      if (t - holdStart < mashFor && i - prev >= every) { pressSpace(lab); prev = i; } else lab.step();
    } else lab.step();
    const phase = att.ground ? 'hold' : holdStart === null ? 'shot' : 'up';
    if (phase === 'up') holdEnd ??= t;
    rec.sample(t, phase);
    if (holdEnd !== null && t - holdEnd > 3 && !att.move && !def.move && !att.pair && !def.pair) break;
  }
  runner.setFps(60);
  return { angle, pinned, finish, side, started, hold: holdStart === null ? null : r3((holdEnd ?? seconds) - holdStart), damage: r3(hp0 - def.hp), ...rec.summary(), att, def };
}

// A knockdown (the exhausted fall; `rise`: the CPU mashes and gets up) or a head-shot knockout at the fence.
export function runFallAt(ctx, { angle, kind, side = 0, rise = true, seconds = 7, fps } = {}) {
  const { runner } = ctx, { hooks, lab } = runner;
  if (fps) runner.setFps(fps);
  const { att, def } = placePair(ctx, angle, 'def', { side });
  const rec = recorder(ctx, [att, def]);
  if (kind === 'down') { hooks.knockDown(def, att); def.down.cpuRate = 0; }
  else { att.lastHit = { zone: 'head' }; hooks.knockOut(att, def, false); }
  let up = false;
  for (let i = 0, n = lab.frames(seconds); i < n; i++) {
    const t = (i + 1) * lab.dt;
    if (kind === 'down' && rise && !up && def.down && def.down.t > 1.2) { for (let k = 0; k < 11; k++) hooks.mash(def); up = true; }
    lab.step();
    rec.sample(t, kind === 'down' && up ? 'up' : 'fall');
  }
  runner.setFps(60);
  return { angle, kind, side, ...rec.summary() };
}

const fmt = s => Object.entries(s.groups).map(([g, b]) => `${g} ${String(r3(b.depth)).padStart(6)}`).join('  ');

async function table(ctx, outFile) {
  const rows = [];
  for (const spot of SPOTS) {
    for (const [name, run] of [
      ['takedown+hold, victim at the fence', () => runTakedownAt(ctx, { angle: spot.angle, pinned: 'def' })],
      ['takedown+hold, attacker at the fence', () => runTakedownAt(ctx, { angle: spot.angle, pinned: 'att' })],
      ['knockdown+get-up', () => runFallAt(ctx, { angle: spot.angle, kind: 'down' })],
      ['knockout', () => runFallAt(ctx, { angle: spot.angle, kind: 'ko', seconds: 4 })],
    ]) {
      const r = run();
      const { att, def, ...clean } = r;
      rows.push({ ...clean, spot: spot.kind, scenario: name });
      console.log(`${String(spot.angle).padStart(6)} ${spot.kind.padEnd(4)} ${name.padEnd(38)} worst ${String(r3(r.worst.depth)).padStart(6)} ${r.worst.who} ${r.worst.bone} ${r.worst.phase}@${r3(r.worst.t)}s | ${fmt(r)}`);
    }
  }
  if (outFile && outFile !== '-') writeFileSync(outFile, JSON.stringify(rows, null, 1) + '\n');
  return rows;
}

// ---------- lift: does the victim's hip rise in the slam? ----------
const FIGHTER = (body, weight, height, name) => ({ name, body, skinTone: 'Tan', hair: 'Buzzed', hairColor: '#222222', beard: false, outfit: 'Fight shorts', height, weight, shorts: '#c0182b', gloves: '#1a1a1a' });
const PAIRS = [
  [['Male', 'Middleweight', '1.80'], ['Male', 'Middleweight', '1.80']],
  [['Female', 'Middleweight', '1.80'], ['Female', 'Middleweight', '1.80']],
  [['Male', 'Heavyweight', '1.80'], ['Male', 'Lightweight', '1.80']],
  [['Male', 'Middleweight', '1.90'], ['Female', 'Lightweight', '1.72']],
];
async function lift(outFile) {
  const out = [];
  for (const [a, d] of PAIRS) {
    const ctx = await open({ fighters: [FIGHTER(...a, 'A'), FIGHTER(...d, 'D')] });
    const { runner, THREE } = ctx, { hooks, lab, you, cpu } = runner;
    for (const pairKey of ['double', 'double2']) {
      setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, { defStamina: 40 });
      const hipY = f => f.bones.Hips.getWorldPosition(new THREE.Vector3()).y;
      const y0 = hipY(cpu);
      const rng = Math.random; Math.random = () => 0.001;
      hooks.attemptTakedown(you, cpu, pairKey);
      Math.random = rng;
      const slamAt = cpu.move?.slam == null ? null : cpu.move.slam - cpu.t; // the move clock starts part-way into the clip (cpu.t): the slam lands this long after the press
      const samples = [];
      for (let i = 0, n = lab.frames(3); i < n; i++) { lab.step(); samples.push({ t: (i + 1) * lab.dt, y: hipY(cpu), ay: hipY(you) }); }
      const upTo = samples.filter(s => slamAt === null || s.t <= slamAt + 0.05);
      const top = upTo.reduce((m, s) => (s.y > m.y ? s : m), upTo[0]), low = upTo.reduce((m, s) => (s.y < m.y ? s : m), upTo[0]);
      out.push({
        attacker: a.join('/'), victim: d.join('/'), pairKey, hipsStart: r3(y0), slamAt: slamAt && r3(slamAt),
        peak: { y: r3(top.y), t: r3(top.t), riseOverStart: r3(top.y - y0) }, lowest: { y: r3(low.y), t: r3(low.t) },
        endY: r3(samples[samples.length - 1].y),
        // the path of the victim's hip height every 0.1 s up to the landing
        path: upTo.filter((s, i) => i % Math.max(1, Math.round(0.1 / lab.dt)) === 0).map(s => [r3(s.t), r3(s.y)]),
      });
    }
    ctx.runner.dispose();
  }
  console.log(out.map(r => `${r.attacker} v ${r.victim} ${r.pairKey}: start ${r.hipsStart} peak ${r.peak.y} (${r.peak.riseOverStart >= 0 ? '+' : ''}${r.peak.riseOverStart} at ${r.peak.t}s) lowest ${r.lowest.y}@${r.lowest.t}s slam@${r.slamAt}s end ${r.endY}`).join('\n'));
  if (outFile && outFile !== '-') writeFileSync(outFile, JSON.stringify(out, null, 1) + '\n');
}

async function main() {
  const [cmd, outFile] = process.argv.slice(2);
  if (cmd === 'lift') await lift(outFile);
  else if (cmd === 'table') { const ctx = await open(); await table(ctx, outFile); ctx.runner.dispose(); }
  else throw new Error('usage: fence-probe.mjs table|lift [out.json]');
  process.exit(0);
}
if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) main().catch(e => { console.error(e); process.exit(1); });
