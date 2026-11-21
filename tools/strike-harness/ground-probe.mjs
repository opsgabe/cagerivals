#!/usr/bin/env node
// Ground probe: drives the real createFight headless (see strike-harness/runner.mjs) through the ground hold.
//
//   node tools/strike-harness/ground-probe.mjs trace [out.json] [fps,fps]   frame by frame: the top fighter's hand step and every
//                                                                         bone's angle step through a whole hold with ground and pound
//   node tools/strike-harness/ground-probe.mjs mash  [out.json] [runs] [cells] [stamina|natural] [fps] [pair]   the Space mash contest: presses per second versus outcome
//                                                                         cells: bottom:3,4,5;top:4,5 (default every side at 0 and 2 to 8), stamina: top,bottom (default 100,100; natural leaves what the takedown did), fps default 30
// Seeded: the same output every run. Keys go through the same window listeners as the game (one keydown per press, never a repeat).
import { writeFileSync } from 'node:fs';
import { createRunner } from './runner.mjs';
import { mulberry32 } from './grid.mjs';
import { CAGE_ARENA, setUp } from './takedown-probe.mjs';

const r2 = (v, n = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** n) / 10 ** n : null);
const DEG = 180 / Math.PI;

const FIGHTER = (body, weight, height, name) => ({
  name, body, skinTone: 'Tan', hair: 'Buzzed', hairColor: '#222222', beard: false, outfit: 'Fight shorts', height, weight, shorts: '#c0182b', gloves: '#1a1a1a',
});
// You (index 0) and the CPU: the one who takes the other down is the top fighter.
export const PAIRS = {
  'male-mid vs male-mid': [FIGHTER('Male', 'Middleweight', '1.80', 'You'), FIGHTER('Male', 'Middleweight', '1.80', 'CPU')],
  'male-heavy-tall vs female-light-short': [FIGHTER('Male', 'Heavyweight', '1.90', 'You'), FIGHTER('Female', 'Lightweight', '1.72', 'CPU')],
  'female-light-short vs male-heavy-tall': [FIGHTER('Female', 'Lightweight', '1.72', 'You'), FIGHTER('Male', 'Heavyweight', '1.90', 'CPU')],
  'male-light-short vs male-heavy-tall': [FIGHTER('Male', 'Lightweight', '1.72', 'You'), FIGHTER('Male', 'Heavyweight', '1.90', 'CPU')],
};

export async function openPair(pair, opts = {}) {
  const runner = await createRunner({ arena: CAGE_ARENA, fighters: PAIRS[pair], ...opts });
  const THREE = await import('three');
  return { runner, THREE };
}

// A finishing takedown at clinch range by `who` ('you' presses C, 'cpu' shoots), then the frames until the hold starts.
export function toHold(ctx, who, { defStamina = 100, seed = 7 } = {}) {
  const { runner } = ctx, { hooks, you, cpu, lab } = runner;
  setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, { defStamina, seed });
  you.stamina = cpu.stamina = defStamina; cpu.exhausted = you.exhausted = false;
  const rng = Math.random; Math.random = () => 0.001; // takedownChance is clamped to 0.05..0.95: this always finishes
  if (who === 'you') { lab.send('keydown', 'KeyC'); lab.step(); lab.send('keyup', 'KeyC'); } else { hooks.attemptTakedown(cpu, you); lab.step(); }
  Math.random = rng;
  const att = who === 'you' ? you : cpu;
  for (let i = 0; i < lab.frames(4) && !att.ground; i++) lab.step();
  return att.ground;
}

const pressSpace = lab => { lab.send('keydown', 'Space'); lab.step(); lab.send('keyup', 'Space'); };

// ---------- trace ----------
// Whole hold, every frame: the top fighter's hands (world, m per frame) and every bone of both fighters (local rotation, degrees per frame).
// The player is the top fighter and mashes about 8 times a second so the hold has ground and pound bursts; the CPU underneath does not mash.
export function traceHold(ctx, { seconds = 9.5, mashRate = 8 } = {}) {
  const { runner, THREE } = ctx, { you, cpu, lab } = runner;
  const G = toHold(ctx, 'you');
  if (!G) return null;
  G.rate.top = G.rate.bottom = 0;
  const top = G.top, bottom = G.bottom;
  const names = Object.keys(top.bones);
  const prevQ = { top: {}, bottom: {} }, prevH = {};
  const worst = { hand: { step: 0, t: 0, burst: false, which: '' }, handBurst: 0, handHold: 0, joint: { deg: 0, bone: '', t: 0, side: '', burst: false }, jointBurst: 0, jointHold: 0, bursts: 0, frames: 0, topJoints: {} };
  const dt = lab.dt, every = Math.max(1, Math.round(1 / (mashRate * dt)));
  const P = new THREE.Vector3();
  let wasBurst = false, n = 0;
  const steps = [];
  for (let i = 0, N = lab.frames(seconds); i < N && top.ground; i++) {
    if (i % every === 0) lab.send('keydown', 'Space');
    lab.step();
    if (i % every === 0) lab.send('keyup', 'Space');
    if (!top.ground) break;
    top.root.updateMatrixWorld(true); bottom.root.updateMatrixWorld(true);
    const burst = !!top.ground.burst;
    if (burst && !wasBurst) worst.bursts++;
    wasBurst = burst;
    worst.frames++;
    const t = top.ground.t;
    for (const h of ['LeftHand', 'RightHand']) {
      top.bones[h].getWorldPosition(P);
      if (prevH[h]) {
        const d = P.distanceTo(prevH[h]);
        if (d > worst.hand.step) worst.hand = { step: d, t, burst, which: h };
        if (burst) worst.handBurst = Math.max(worst.handBurst, d); else worst.handHold = Math.max(worst.handHold, d);
      }
      prevH[h] = (prevH[h] ?? new THREE.Vector3()).copy(P);
    }
    for (const [side, f] of [['top', top], ['bottom', bottom]]) {
      for (const name of names) {
        const q = f.bones[name].quaternion, p = prevQ[side][name];
        if (p) {
          const deg = 2 * Math.acos(Math.min(1, Math.abs(p.dot(q)))) * DEG;
          if (deg > worst.joint.deg) worst.joint = { deg, bone: name, t, side, burst };
          if (side === 'top') { if (burst) worst.jointBurst = Math.max(worst.jointBurst, deg); else worst.jointHold = Math.max(worst.jointHold, deg); }
          if (side === 'top' && /Arm|Hand|Shoulder|Spine/.test(name)) worst.topJoints[name] = Math.max(worst.topJoints[name] ?? 0, deg);
        }
        prevQ[side][name] = (prevQ[side][name] ?? q.clone()).copy(q);
      }
    }
    n++;
  }
  return { ...worst, fps: Math.round(1 / dt), seconds: r2(n * dt, 2) };
}

export function fmtTrace(pair, r) {
  if (!r) return `${pair}: no ground hold`;
  const j = Object.entries(r.topJoints).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ');
  return `${pair.padEnd(40)} ${String(r.fps).padStart(3)} fps  bursts ${r.bursts}  hand max ${(r.hand.step * 100).toFixed(1)} cm/frame (${(r.hand.step / (1 / r.fps)).toFixed(1)} m/s, ${r.hand.which}, t ${r.hand.t.toFixed(2)}, ${r.hand.burst ? 'burst' : 'hold'})  hand in hold ${(r.handHold * 100).toFixed(1)} cm  joint max ${r.joint.deg.toFixed(1)} deg/frame (${r.joint.side} ${r.joint.bone}, t ${r.joint.t.toFixed(2)}, ${r.joint.burst ? 'burst' : 'hold'}) ${(r.joint.deg * r.fps).toFixed(0)} deg/s  top arm joints: ${j}`;
}

async function runTrace(outFile, fpsList) {
  const out = [];
  for (const pair of Object.keys(PAIRS)) {
    for (const fps of fpsList) {
      const ctx = await openPair(pair, { fps });
      try {
        const r = traceHold(ctx);
        out.push({ pair, fps, ...r });
        console.log(fmtTrace(pair, r));
      } finally { ctx.runner.dispose(); }
    }
  }
  if (outFile) writeFileSync(outFile, JSON.stringify(out, null, 1));
}

// ---------- mash ----------
// One contest, from the start of the hold to the end of it. `who` is the player's side. The player presses Space at `rate` per second
// (a steady rhythm with a little jitter, one keydown per press, never a held repeat); the CPU mashes at the game's own rate, drawn
// per hold from the seeded generator. stamina: [top, bottom] at the start of the hold (the takedown has already cost the top 30).
export function contest(ctx, { who, rate, seed, stamina = [100, 100], jitter = 0.25 }) {
  const { runner } = ctx, { lab } = runner;
  const G = toHold(ctx, who === 'top' ? 'you' : 'cpu', { seed });
  if (!G) return { outcome: 'nohold' };
  Math.random = mulberry32(seed * 7919 + 13);
  const [topF, botF] = [G.top, G.bottom];
  if (stamina) { topF.stamina = stamina[0]; botF.stamina = stamina[1]; }
  const hp0 = botF.hp;
  let next = 0, bursts = 0, firstBurst = null, cMin = 1;
  const startT = G.t;
  for (let i = 0; i < lab.frames(11) && topF.ground; i++) {
    if (rate > 0 && G.t - startT >= next) { pressSpace(lab); next += (1 / rate) * (1 + (Math.random() * 2 - 1) * jitter); } else lab.step();
    if (G.bursts > bursts) { bursts = G.bursts; firstBurst ??= G.t; }
    cMin = Math.min(cMin, G.c);
  }
  const escaped = G.c <= 0 && !G.burst, tko = botF.hp <= 0;
  return { escaped, tko, held: r2(G.t, 2), bursts, firstBurst: firstBurst === null ? null : r2(firstBurst, 2), hpLost: r2(hp0 - botF.hp, 1), cMin: r2(cMin) };
}

// Cells of (side, rate): `runs` seeded holds each. Prints one line per cell. With `out`, the raw cells are written as JSON.
export async function mashCells(ctx, cells, runs) {
  const rows = [];
  const med = a => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null);
  for (const { who, rate, stamina } of cells) {
    const cell = { who, rate, stamina, runs, escape: 0, escapeUnder6: 0, gnp: 0, tko: 0, tEscape: [], tGnp: [] };
    for (let seed = 1; seed <= runs; seed++) {
      const r = contest(ctx, { who, rate, seed, stamina: cell.stamina });
      if (r.escaped) { cell.escape++; cell.tEscape.push(r.held); if (r.held < 6) cell.escapeUnder6++; }
      if (r.tko) cell.tko++;
      if (r.bursts > 0) { cell.gnp++; cell.tGnp.push(r.firstBurst); }
    }
    cell.medEscape = med(cell.tEscape); cell.medGnp = med(cell.tGnp);
    rows.push(cell);
    console.log(`${who.padEnd(6)} ${String(rate).padStart(3)}/s stamina ${cell.stamina ? cell.stamina.join('/') : 'as the takedown leaves it'}  escape ${String(cell.escape).padStart(2)}/${runs} (under 6 s ${String(cell.escapeUnder6).padStart(2)}, median ${cell.medEscape ?? '-'} s)  ground and pound ${String(cell.gnp).padStart(2)}/${runs} (median ${cell.medGnp ?? '-'} s)  tko ${cell.tko}`);
  }
  return rows;
}

// mash [out.json] [runs] [who:rate,rate;who:rate...] [stamina top,bottom] [fps]
async function runMash(outFile, runs, spec, stamina, fps, pair = 'male-mid vs male-mid') {
  const ctx = await openPair(pair, { fps });
  const cells = [];
  for (const part of (spec ?? 'bottom:0,2,3,4,5,6,7,8;top:0,2,3,4,5,6,7,8').split(';')) {
    const [who, rates] = part.split(':');
    for (const rate of rates.split(',').map(Number)) cells.push({ who, rate, stamina });
  }
  try {
    const rows = await mashCells(ctx, cells, runs);
    if (outFile) writeFileSync(outFile, JSON.stringify(rows, null, 1));
  } finally { ctx.runner.dispose(); }
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const [, , cmd, out, arg] = process.argv;
  if (cmd === 'trace') await runTrace(out && out !== '-' ? out : null, (arg ?? '60,144').split(',').map(Number));
  else if (cmd === 'mash') await runMash(out && out !== '-' ? out : null, Number(arg ?? 20), process.argv[5], process.argv[6] === 'natural' ? null : process.argv[6] ? process.argv[6].split(',').map(Number) : [100, 100], Number(process.argv[7] ?? 30), process.argv[8]);
  else { console.error('usage: ground-probe.mjs trace|mash [out.json] [fps list | runs]'); process.exit(2); }
  process.exit(0);
}
