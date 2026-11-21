#!/usr/bin/env node
// Win-pose probe: how far the winner's arms sink into their own torso, neck and head while the win clip plays.
// Drives the real createFight headless (see runner.mjs), makes the player the winner (knockOut) and measures, every frame,
// each arm part's hurtbox capsule against the torso, neck and head capsules (src/gameplay/hitboxes.js, radii as the fight
// uses them). Depth in metres: radii sum minus the axis distance, positive = inside.
//
//   node tools/strike-harness/win-probe.mjs [out.json] [seconds]     the table over every body in WIN_BODIES (default 10 s: the clip is 8.5 s, so one loop point)
import { writeFileSync } from 'node:fs';
import { createRunner } from './runner.mjs';
import { CAGE_ARENA } from './takedown-probe.mjs';

const r1 = v => Math.round(v * 1e4) / 1e4;
const SHAPES = {
  lean: { build: -8, shoulders: -4, chest: -4, arms: -4, forearms: -2, waist: -6, legs: -5, neck: -4 },
  big: { build: 10, shoulders: 10, chest: 10, arms: 10, forearms: 10, waist: 0, legs: 0, neck: 10 },
  armChest: { chest: 10, arms: 10, forearms: 10 },
};
const cfg = (body, weight, shape, height = '1.80') => ({
  name: 'W', body, skinTone: 'Tan', hair: 'Buzzed', hairColor: '#222222', beard: false, outfit: 'Fight shorts', height, weight, shorts: '#c0182b', gloves: '#1a1a1a', ...(shape ? { shape } : {}),
});
// Every body measured: both sexes at the three weight classes, and the sliders at their extremes.
export const WIN_BODIES = [
  ['Male Lightweight', cfg('Male', 'Lightweight')], ['Male Middleweight', cfg('Male', 'Middleweight')], ['Male Heavyweight', cfg('Male', 'Heavyweight')],
  ['Female Lightweight', cfg('Female', 'Lightweight')], ['Female Middleweight', cfg('Female', 'Middleweight')], ['Female Heavyweight', cfg('Female', 'Heavyweight')],
  ['Male Heavyweight armChest', cfg('Male', 'Heavyweight', SHAPES.armChest)], ['Male Heavyweight big', cfg('Male', 'Heavyweight', SHAPES.big)],
  ['Female Heavyweight big', cfg('Female', 'Heavyweight', SHAPES.big)],
  ['Male Lightweight lean', cfg('Male', 'Lightweight', SHAPES.lean)], ['Female Lightweight lean', cfg('Female', 'Lightweight', SHAPES.lean)],
  ['Male Heavyweight, tall', cfg('Male', 'Heavyweight', null, '1.95')], ['Female Lightweight, short', cfg('Female', 'Lightweight', null, '1.55')],
];

// What each arm part is measured against, and from where along its axis (0 = the near joint). The limit applies to the
// first three: the upper arm against the neck and head, the forearm and glove against the chest, neck and head.
// The rest are reported, not held. The chest and abdomen capsules are hit targets sized by weight class and are wider than
// the visible torso, so an arm hanging at the winner's side overlaps them (upperArmTrunk: the lower part of the upper arm
// against both; forearmAbdomen, gloveAbdomen) by up to 4 cm on a heavy female build with clear daylight between arm and
// skin (the contact sheets, docs/strike-harness.md). Pushing the arms out of them held the arms out like a scarecrow.
const HEAD = ['neck', 'head'], CHEST = ['chest', ...HEAD];
const ARM_PARTS = [
  ['upperArm', 'upperArmL', 'upperArmR', 0, HEAD], ['forearm', 'forearmL', 'forearmR', 0, CHEST], ['glove', 'gloveL', 'gloveR', 0, CHEST],
  ['upperArmTrunk', 'upperArmL', 'upperArmR', 0.6, ['chest', 'abdomen']], ['forearmAbdomen', 'forearmL', 'forearmR', 0, ['abdomen']], ['gloveAbdomen', 'gloveL', 'gloveR', 0, ['abdomen']],
];
export const HELD = ['upperArm', 'forearm', 'glove'];
export const isHeld = key => HELD.includes(key.slice(0, -1)); // keys are the part name plus L or R

// Opens a fight with this body as the player; the opponent stays a default middleweight.
export async function openBody(config) {
  const runner = await createRunner({ arena: CAGE_ARENA, fighters: [config, cfg('Male', 'Middleweight')] });
  const hooks = runner.hooks;
  const mods = await import('../../src/gameplay/hitboxes.js');
  const THREE = await import('three');
  return { runner, hooks, THREE, ...mods };
}

// Makes the player the winner and plays the win clip. Returns { frames: [{ t, parts: {name: {depth, against}} }], clip }.
export function measureWin(ctx, { seconds = 6, settle = 0.4, win = true } = {}) {
  const { runner, THREE, HURTBOXES, closestSegments, hurtboxEnds, hurtboxRadius } = ctx, { hooks, fight, you, cpu, lab } = runner;
  hooks.setTrace(null); fight.reset(); hooks.resetClock();
  const unplant = () => { for (const f of [you, cpu]) for (const foot of Object.values(f.feet)) { foot.lock = null; foot.step = null; foot.weight = 1; foot.hasPrev = false; foot.vel.set(0, 0, 0); } };
  unplant();
  you.root.position.set(0, 0, 0); you.root.rotation.y = 0; cpu.root.position.set(0, 0, 2.2); cpu.root.rotation.y = Math.PI;
  hooks.setPractice('still');
  lab.run(settle * 0.6); unplant(); lab.run(settle * 0.4);
  if (win) hooks.knockOut(you, cpu, true); // the player wins; the loser is left where it stands (win: false measures the fight stance instead)
  const box = n => HURTBOXES.find(b => b.name === n);
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), D = new THREE.Vector3(), c1 = new THREE.Vector3(), c2 = new THREE.Vector3();
  const frames = [];
  for (let i = 0, n = lab.frames(seconds); i < n; i++) {
    lab.step();
    you.root.updateMatrixWorld(true);
    const parts = {};
    for (const [part, nameL, nameR, from, against] of ARM_PARTS) for (const [side, name] of [['L', nameL], ['R', nameR]]) {
      const arm = box(name);
      hurtboxEnds(you, arm, A, B);
      A.lerp(B, from);
      const ra = hurtboxRadius(you, arm, false);
      let worst = { depth: -Infinity, against: null };
      for (const t of against) {
        const hb = box(t);
        hurtboxEnds(you, hb, C, D);
        const depth = ra + hurtboxRadius(you, hb, false) - closestSegments(A, B, C, D, c1, c2).dist;
        if (depth > worst.depth) worst = { depth, against: t };
      }
      parts[part + side] = worst;
    }
    frames.push({ t: r1(i * lab.dt), parts });
  }
  return { frames, clip: you.actions.win?.getClip?.().duration ?? null, anim: you.currentName ?? null };
}

// The deepest each arm part goes over frames from t0 to t1.
export function worstOf(frames, t0 = 0, t1 = Infinity) {
  const out = {};
  for (const fr of frames) {
    if (fr.t < t0 || fr.t > t1) continue;
    for (const [k, v] of Object.entries(fr.parts)) if (!out[k] || v.depth > out[k].depth) out[k] = { depth: v.depth, against: v.against, t: fr.t };
  }
  return out;
}

// The win pose starts once the fight stance has faded out (BLEND_END seconds after the win): before that the frames are still
// the guard the fight ended in.
export const BLEND_END = 0.3;
export async function winTable(bodies = WIN_BODIES, opts = {}) {
  const rows = [];
  for (const [label, config] of bodies) {
    const ctx = await openBody(config);
    const m = measureWin(ctx, opts);
    const w = worstOf(m.frames, BLEND_END);
    const [k, v] = Object.entries(w).filter(([n]) => isHeld(n)).sort((a, b) => b[1].depth - a[1].depth)[0];
    rows.push({ label, clip: m.clip, deepest: { part: k, depth: r1(v.depth), against: v.against, t: v.t }, perPart: Object.fromEntries(Object.entries(w).map(([p, x]) => [p, r1(x.depth)])) });
    ctx.runner.dispose?.();
  }
  return rows;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const [out, seconds] = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const rows = await winTable(WIN_BODIES, { seconds: Number(seconds) || 10 });
  for (const r of rows) console.log(r.label.padEnd(30), `clip ${r.clip?.toFixed?.(2)} s  deepest ${(r.deepest.depth * 100).toFixed(1)} cm ${r.deepest.part} vs ${r.deepest.against} at ${r.deepest.t}s`, JSON.stringify(r.perPart));
  if (out) writeFileSync(out, JSON.stringify(rows, null, 1));
  process.exit(0);
}
