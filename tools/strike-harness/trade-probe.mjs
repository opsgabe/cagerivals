#!/usr/bin/env node
// Trade probe: when both fighters have a strike in flight at the same moment, does each one land? Drives the real createFight
// headless (see strike-harness/runner.mjs) and follows every strike of both fighters through the fight's trace.
//
//   node tools/strike-harness/trade-probe.mjs pairs [out.json]   both strikes thrown on purpose, start times 0 to 0.2 s apart, still bodies
//   node tools/strike-harness/trade-probe.mjs live  [out.json]   the player throws strikes for 10 s against the live CPU, 20 seeded fights
// A strike is "in flight" from the frame it starts until its hit, miss or reaction resolves it. Two strikes are simultaneous when
// they are in flight on the same frame. Seeded: the same output every run.
import { writeFileSync } from 'node:fs';
import { createRunner } from './runner.mjs';
import { mulberry32 } from './grid.mjs';

const r2 = (v, n = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** n) / 10 ** n : null);
const REACTION_ANIMS = new Set(['hitHeadLight', 'hitHeadHeavy', 'hitStomach', 'hitBody', 'blockHit']);

// Watches both fighters for `seconds`; drive(frame) runs before each step. Returns one record per strike (landed, blocked, whiff,
// cancelled) and the simultaneous pairs.
export function watch(runner, seconds, drive) {
  const { hooks, you, cpu, lab } = runner;
  const fighters = [you, cpu], recs = new Map();
  let frame = 0;
  const get = (slot, moveId) => recs.get(`${slot}:${moveId}`);
  hooks.setTrace(ev => {
    const rec = ev.fighter !== undefined ? get(ev.fighter, ev.moveId) : null;
    if (!rec) return;
    if (ev.type === 'hit') { rec.hit = { zone: ev.zone, guarded: ev.guarded, graze: ev.graze, dmg: ev.dmg }; rec.endF ??= frame; }
    else if (ev.type === 'outcome') { rec.outcome = ev.text; rec.endF ??= frame; }
    else if (ev.type === 'replaced') { rec.cancel = { by: ev.by, at: ev.at, early: ev.at - rec.hitT }; rec.endF ??= frame; }
    else if (ev.type === 'trade') rec.traded = true;
  });
  const n = lab.frames(seconds);
  for (let i = 0; i < n; i++) {
    frame = i;
    drive(i);
    lab.step();
    frame = i + 1;
    fighters.forEach((f, slot) => {
      const mv = f.move;
      if (mv?.limb && mv.dmg && !recs.has(`${slot}:${f.moveId}`)) recs.set(`${slot}:${f.moveId}`, { slot, moveId: f.moveId, anim: mv.anim, hitT: mv.hit, startF: i });
    });
  }
  hooks.setTrace(null);
  const all = [...recs.values()];
  for (const r of all) r.endF ??= n; // never resolved in the watch
  for (const r of all) r.result = r.hit ? (r.hit.guarded || r.hit.zone === 'arm' ? 'BLOCKED' : 'LANDED')
    : r.cancel ? 'CANCELLED' : r.outcome === 'MISS' ? 'WHIFF' : r.outcome ? 'BLOCKED' : 'UNRESOLVED';
  const pairs = [];
  for (const a of all.filter(r => r.slot === 0)) for (const b of all.filter(r => r.slot === 1)) {
    if (a.startF < b.endF && b.startF < a.endF) pairs.push([a, b]);
  }
  return { recs: all, pairs, dt: lab.dt };
}

const landed = r => r.result === 'LANDED';
const tally = pairs => {
  const t = { pairs: pairs.length, bothLanded: 0, oneCancelled: 0, bothCancelled: 0, otherLoss: 0, cancelledPastHit: 0, cancelledWithin0_1: 0, cancelledEarlier: 0 };
  for (const [a, b] of pairs) {
    const c = [a, b].filter(r => r.result === 'CANCELLED');
    if (landed(a) && landed(b)) t.bothLanded++;
    else if (c.length === 2) t.bothCancelled++;
    else if (c.length === 1) t.oneCancelled++;
    else t.otherLoss++;
    for (const r of c) { if (r.cancel.early >= 0) t.cancelledPastHit++; else if (r.cancel.early >= -0.1) t.cancelledWithin0_1++; else t.cancelledEarlier++; }
  }
  return t;
};

// ---------- pairs ----------
const STRIKES = ['jab', 'cross', 'hook', 'uppercut', 'bodyKick'];
const RANGES = [0.7, 0.9, 1.1];
const OFFSETS = [-0.2, -0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15, 0.2]; // the CPU's strike starts this many seconds after the player's

export async function pairsTable(runner) {
  const { hooks, you, cpu, lab } = runner;
  const solo = (who, name, range) => { // does this strike land alone, on a body that stands still?
    lab.prepare({ seed: 1, range, practice: 'still' });
    const w = watch(runner, 1.2, i => { if (i === 0) hooks.startMove(who === 0 ? you : cpu, name); });
    return w.recs.some(landed);
  };
  const soloOk = new Map();
  const ok = (who, name, range) => { const k = `${who}${name}${range}`; if (!soloOk.has(k)) soloOk.set(k, solo(who, name, range)); return soloOk.get(k); };
  const rows = [], eligible = [], all = [];
  for (const a of STRIKES) for (const b of STRIKES) for (const range of RANGES) for (const off of OFFSETS) {
    lab.prepare({ seed: 1000 + rows.length, range, practice: 'still' });
    const startAt = Math.round(Math.abs(off) / lab.dt);
    const w = watch(runner, 1.4, i => {
      if (i === (off < 0 ? startAt : 0)) hooks.startMove(you, a);
      if (i === (off < 0 ? 0 : startAt)) hooks.startMove(cpu, b);
    });
    const pair = w.pairs[0];
    const row = { player: a, cpu: b, range, offset: off, simultaneous: !!pair, results: [you, cpu].map((_, slot) => w.recs.find(r => r.slot === slot)?.result ?? 'NO_START') };
    if (pair) { row.cancelEarly = [pair[0], pair[1]].map(r => (r.cancel ? r2(r.cancel.early) : null)); all.push(pair); if (ok(0, a, range) && ok(1, b, range)) eligible.push(pair); }
    rows.push(row);
  }
  return { trials: rows.length, simultaneousTrials: rows.filter(r => r.simultaneous).length, all: tally(all), eligible: tally(eligible), rows };
}

// ---------- live ----------
const COMBO = ['jab', 'cross', 'hook', 'jab', 'cross', 'uppercut', 'bodyKick', 'jab', 'hook', 'cross'];
export async function liveTable(runner, { fights = 20, seconds = 10 } = {}) {
  const { you, lab } = runner;
  const pairs = [], recs = [];
  for (let s = 1; s <= fights; s++) {
    lab.prepare({ seed: s, range: 1.0, practice: null });
    const rng = mulberry32(5000 + s);
    let next = 0, wait = 0;
    const w = watch(runner, seconds, () => {
      if (you.ko || you.down || (runner.cpu.ko || runner.cpu.down)) return;
      if (wait-- > 0 || you.move || you.dodge || you.check) return;
      lab.chord(COMBO[next++ % COMBO.length]);
      wait = Math.floor(rng() * 0.25 / lab.dt);
    });
    pairs.push(...w.pairs); recs.push(...w.recs);
  }
  const count = slot => recs.filter(r => r.slot === slot);
  const by = r => ({ landed: r.filter(landed).length, cancelled: r.filter(x => x.result === 'CANCELLED').length, total: r.length });
  return { fights, seconds, player: by(count(0)), cpu: by(count(1)), traded: recs.filter(r => r.traded).length, all: tally(pairs) };
}

// ---------- main ----------
async function main() {
  const [cmd, outFile] = process.argv.slice(2);
  const runner = await createRunner();
  let result;
  if (cmd === 'pairs') result = await pairsTable(runner);
  else if (cmd === 'live') result = await liveTable(runner);
  else throw new Error('usage: trade-probe.mjs pairs|live [out.json]');
  runner.dispose();
  const { rows, ...summary } = result;
  console.log(JSON.stringify(summary, null, 1));
  if (outFile && outFile !== '-') writeFileSync(outFile, JSON.stringify(result, null, 1) + '\n');
  process.exit(0);
}
if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) main().catch(e => { console.error(e); process.exit(1); });
