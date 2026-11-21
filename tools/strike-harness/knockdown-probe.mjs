#!/usr/bin/env node
// Knockdown and knockout probe: drives the real createFight headless (see strike-harness/runner.mjs), puts a fighter at the
// fence (a flat or a post), knocks him down or out and measures how far any bone ends up past the fence line.
//
//   node tools/strike-harness/knockdown-probe.mjs cage [out.json] [fps]     every flat and post, knockout and knockdown, front and back
// Seeded: the same output every run. Depth is metres past the fence panel along its flat (negative: inside).
import { writeFileSync } from 'node:fs';
import { mulberry32 } from './grid.mjs';
import { open as openFight } from './takedown-probe.mjs';
import { CAGE_INRADIUS, cageDepth } from '../../src/arena/cage-bounds.js';

const DEG = Math.PI / 180;
const r3 = v => Math.round(v * 1000) / 1000;
// The bones a fall is judged by: the trunk, the head, and the ends of the limbs.
export const JUDGED = ['Hips', 'Spine', 'Spine2', 'Head', 'HeadTop_End', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand',
  'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'];

export async function open(opts) {
  const ctx = await openFight(opts);
  ctx.ragdoll = await import('../../src/characters/ragdoll.js'); // after the fight, which sets up the node environment
  return ctx;
}

// The defender stands `edge` m from the centre toward `angle` (degrees from +X toward +Z), the attacker 0.85 m inside him,
// both facing each other. `side` swings the attacker round the defender (radians) to hit him from an angle.
export function setUpAt(ctx, angle, { edge = 4.1, side = 0, seed = 7 } = {}) {
  const { runner } = ctx, { hooks, fight, you, cpu, lab } = runner;
  Math.random = mulberry32(seed);
  hooks.setTrace(null); fight.reset(); hooks.resetClock();
  const unplant = () => { for (const f of [you, cpu]) for (const foot of Object.values(f.feet)) { foot.lock = null; foot.step = null; foot.weight = 1; foot.hasPrev = false; foot.vel.set(0, 0, 0); } };
  unplant();
  const ux = Math.cos(angle * DEG), uz = Math.sin(angle * DEG);
  const d = { x: ux * edge, z: uz * edge };
  const inward = Math.atan2(-ux, -uz) + side;
  const a = { x: d.x + Math.sin(inward) * 0.85, z: d.z + Math.cos(inward) * 0.85 };
  you.root.position.set(a.x, 0, a.z); cpu.root.position.set(d.x, 0, d.z);
  you.root.rotation.y = Math.atan2(d.x - a.x, d.z - a.z); cpu.root.rotation.y = Math.atan2(a.x - d.x, a.z - d.z);
  hooks.setPractice('still');
  lab.run(0.24); unplant(); lab.run(0.16);
  cpu.stamina = 100; you.stamina = 100; cpu.exhausted = false;
  return { att: you, def: cpu };
}

// One fall, recorded every frame. kind: 'ko' (head shot, falls back), 'koBody' (body shot, folds forward), 'down' (the exhausted knockdown).
// fling: extra speed (m/s) the whole ragdoll is thrown at toward the fence the moment it takes over (a harder shot than the game gives).
export function runFall(ctx, { angle = 0, kind = 'ko', side = 0, fps = 60, seconds = 4, impact, edge = 4.1, seed = 7, fling = 0 } = {}) {
  const { runner } = ctx, { hooks } = runner;
  const { SUBSTEP } = ctx.ragdoll;
  runner.setFps(fps);
  const { att, def } = setUpAt(ctx, angle, { edge, side, seed });
  const THREE = ctx.THREE, v = new THREE.Vector3();
  if (kind === 'down') hooks.knockDown(def, att);
  else { att.lastHit = { zone: kind === 'koBody' ? 'body' : 'head' }; hooks.knockOut(att, def, false, impact); }
  const frames = [], worst = { depth: -Infinity, bone: null, t: 0 };
  const sample = t => {
    def.root.updateMatrixWorld(true);
    let top = -Infinity, bone = null;
    const pos = {};
    for (const n of JUDGED) {
      const b = def.bones[n]; if (!b) continue;
      b.getWorldPosition(v);
      pos[n] = [v.x, v.y, v.z];
      const d = cageDepth(v.x, v.z) - CAGE_INRADIUS;
      if (d > top) { top = d; bone = n; }
    }
    if (top > worst.depth) { worst.depth = top; worst.bone = bone; worst.t = t; }
    return { t, depth: top, bone, pos };
  };
  const n = Math.round(seconds * fps), ux = Math.cos(angle * DEG), uz = Math.sin(angle * DEG);
  let thrown = !fling;
  for (let i = 0; i < n; i++) {
    runner.lab.step();
    if (!thrown && def.ragdoll) { // the speed is added to the Verlet history: v = pos - prev per substep
      for (const q of Object.values(def.ragdoll.p)) { q.prev.x -= ux * fling * SUBSTEP; q.prev.z -= uz * fling * SUBSTEP; }
      thrown = true;
    }
    frames.push(sample((i + 1) / fps));
  }
  runner.setFps(60);
  // How near the winner's hips, chest, head or feet are to the fallen body at the end (xz, metres, thickness included; < 0: inside it).
  let clear = Infinity;
  if (def.ragdoll) {
    att.root.updateMatrixWorld(true);
    for (const [name, radius] of [['Hips', 0.26], ['Spine2', 0.22], ['Head', 0.14], ['LeftFoot', 0.13], ['RightFoot', 0.13]]) {
      const at = att.bones[name].getWorldPosition(v);
      for (const q of Object.values(def.ragdoll.p)) if (q.pos.y < 1.9) clear = Math.min(clear, Math.hypot(at.x - q.pos.x, at.z - q.pos.z) - radius - q.r);
    }
  }
  return { angle, kind, side, fps, impact: impact ?? null, clear: r3(clear), ragdoll: !!def.ragdoll, asleep: !!def.ragdoll?.asleep, worst: { depth: r3(worst.depth), bone: worst.bone, t: r3(worst.t) }, frames };
}

export const CASES = [
  ...[0, 45, 90, 135, 180, 225, 270, 315].flatMap(angle => [{ angle, kind: 'ko' }, { angle, kind: 'koBody' }, { angle, kind: 'down' }]),
  ...[22.5, 67.5, 202.5].flatMap(angle => [{ angle, kind: 'ko' }, { angle, kind: 'koBody' }, { angle, kind: 'down' }]), // a post
];

async function main() {
  const [cmd, outFile, arg] = process.argv.slice(2);
  const ctx = await open();
  let rows;
  if (cmd === 'cage') rows = CASES.map(c => { const r = runFall(ctx, { ...c, fps: Number(arg ?? 60) }); return { angle: r.angle, kind: r.kind, fps: r.fps, ragdoll: r.ragdoll, asleep: r.asleep, worst: r.worst }; });
  else throw new Error('usage: knockdown-probe.mjs cage [out.json] [fps]');
  console.log(rows.map(r => `${String(r.angle).padStart(6)} ${r.kind.padEnd(7)} ${r.fps}fps worst ${String(r.worst.depth).padStart(7)} ${r.worst.bone ?? ''} @${r.worst.t}s ragdoll=${r.ragdoll} asleep=${r.asleep}`).join('\n'));
  if (outFile && outFile !== '-') writeFileSync(outFile, JSON.stringify(rows, null, 1) + '\n');
  ctx.runner.dispose();
  process.exit(0);
}
if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) main().catch(e => { console.error(e); process.exit(1); });
