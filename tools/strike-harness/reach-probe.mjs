#!/usr/bin/env node
// Reach probe: how often does each strike land clean, graze or miss at the spacing the live game keeps, and does the CPU's own
// landing rate change? Drives the real createFight headless (strike-harness/runner.mjs).
//
//   node tools/strike-harness/reach-probe.mjs grid  [out.jsonl] [--n 20] [--strikes a,b] [--ranges 0.9,1.0] [--behaviours idle,walking_back]
//                                                  [--hold 0.15,0.6]   hold the chord's modifier keys that long before and after the key
//                                                  [--fps 60]   frame rate of the run
//                                                  [--player Female:Lightweight:1.72] [--cpu Male:Heavyweight:1.90]   other bodies (body:weight class:height)
//   node tools/strike-harness/reach-probe.mjs table out.jsonl [more.jsonl ...]      the counts per strike, behaviour and range
//   node tools/strike-harness/reach-probe.mjs cpu   [out.json] [--fights 10] [--seconds 40]   the CPU against a player who stands still
//
// grid: every strike x behaviour x range gets N presses, each with its own jitter (range +-3 cm, and for
// walking_back how long the opponent has been walking: 0.3 to 0.7 s). Seeded: the same output every run.
// The range is root to root at the press. The game keeps the fighters 0.9 to 1.0 m apart (spacing.js), 1.1 m at the 90th percentile.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRunner } from './runner.mjs';
import { installNodeEnv } from './node-env.mjs';
import { STRIKE_NAMES, hash32, mulberry32 } from './grid.mjs';
import { watch } from './trade-probe.mjs';

const r2 = (v, n = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** n) / 10 ** n : null);
export const REACH_STRIKES = ['jab', 'cross', 'hook', 'rearHook', 'uppercut', 'overhand', 'bodyJab', 'bodyCross', 'bodyHook', 'leadElbow', 'rearElbow', 'knee', 'bodyKick', 'frontKick'];
export const REACH_RANGES = [0.9, 1.0, 1.1, 1.2, 1.6];

// The label a press gets in the table: clean, graze, guard (a hit on arms or a raised guard), miss, or n/a (it never started).
export const labelOf = row => (row.result === 'LANDED' ? 'clean' : row.result === 'GRAZE' ? 'graze' : row.result === 'BLOCKED' ? 'guard' : row.result === 'WHIFF' ? 'miss' : 'other');

export function gridTrials({ n = 20, strikes = REACH_STRIKES, ranges = REACH_RANGES, behaviours = ['idle', 'walking_back'], hold = null } = {}) {
  const trials = [];
  for (const strike of strikes) for (const behaviour of behaviours) for (const range of ranges) for (let i = 0; i < n; i++) {
    const seed = hash32(`reach:${strike}|${behaviour}|${range}|${i}`), pick = mulberry32(seed);
    trials.push({
      id: trials.length, key: `${strike}|${behaviour}|${range}|${i}`, strike, behaviour, range: r2(range + (pick() - 0.5) * 0.06),
      nominal: range, angle: 0, side: pick() < 0.5 ? -1 : 1, gap: null, seed, cpuStrike: 'jab', phase: null,
      retreatRun: 0.3 + pick() * 0.4, holdPre: hold?.[0] ?? 0, holdPost: hold?.[1] ?? 0,
    });
  }
  return trials;
}

export function runGrid(runner, opts) {
  const rows = [];
  for (const t of gridTrials(opts)) {
    for (const row of runner.runTrial(t)) if (row.press === 1) rows.push({ ...row, nominal: t.nominal, label: labelOf(row), hold: opts.hold ? 'held' : 'tap' });
  }
  return rows;
}

// One line per strike: for each behaviour and range, clean/graze/guard/miss/other out of the presses.
export function formatTable(rows) {
  const cells = new Map();
  for (const r of rows) {
    const k = `${r.strike}|${r.behaviour}|${r.nominal}`;
    const c = cells.get(k) ?? { clean: 0, graze: 0, guard: 0, miss: 0, other: 0, n: 0, rangeAtHit: [] };
    c[r.label]++; c.n++; if (r.rangeAtHit != null) c.rangeAtHit.push(r.rangeAtHit);
    cells.set(k, c);
  }
  const strikes = [...new Set(rows.map(r => r.strike))], behaviours = [...new Set(rows.map(r => r.behaviour))];
  const ranges = [...new Set(rows.map(r => r.nominal))].sort((a, b) => a - b);
  const out = [];
  for (const b of behaviours) {
    out.push(`\n${b}   (clean/graze/miss out of N; guard and other shown only when not 0)`);
    out.push(['strike'.padEnd(11), ...ranges.map(x => `${x.toFixed(1)} m`.padEnd(14))].join(''));
    for (const s of strikes) {
      out.push([s.padEnd(11), ...ranges.map(x => {
        const c = cells.get(`${s}|${b}|${x}`);
        if (!c) return ''.padEnd(14);
        const extra = (c.guard ? `+${c.guard}g` : '') + (c.other ? `+${c.other}o` : '');
        return `${c.clean}/${c.graze}/${c.miss}${extra}`.padEnd(14);
      })].join(''));
    }
  }
  return out.join('\n');
}

// The CPU against a player who stands still (the live AI, seeded fights): how its strikes end.
export async function cpuTable(runner, { fights = 10, seconds = 40 } = {}) {
  const { lab } = runner;
  const recs = [];
  for (let s = 1; s <= fights; s++) {
    lab.prepare({ seed: 700 + s, range: 1.0, practice: null });
    const w = watch(runner, seconds, () => { // the player never moves; its health is topped up so the fight does not end
      if (runner.you.hp < 40) runner.you.hp = 100;
    });
    recs.push(...w.recs.filter(r => r.slot === 1));
  }
  const tally = { strikes: recs.length, clean: 0, graze: 0, guard: 0, miss: 0, cancelled: 0, unresolved: 0 };
  for (const r of recs) {
    if (r.hit) tally[r.hit.guarded || r.hit.zone === 'arm' ? 'guard' : r.hit.graze ? 'graze' : 'clean']++;
    else if (r.cancel) tally.cancelled++;
    else if (r.outcome === 'MISS') tally.miss++;
    else tally.unresolved++;
  }
  const hitHp = recs.reduce((a, r) => a + (r.hit?.dmg ?? 0), 0);
  return { fights, seconds, ...tally, strikesPerMin: r2(recs.length / (fights * seconds / 60), 1), landed: tally.clean + tally.graze, landedPerStrike: r2((tally.clean + tally.graze) / Math.max(1, recs.length)), damage: r2(hitHp, 1), damagePerMin: r2(hitHp / (fights * seconds / 60), 1) };
}

// 'Female:Lightweight:1.72' -> the default fighter with that body, weight class and height (in metres).
const bodyOf = (text, base) => { const [body, weight, height] = text.split(':'); return { ...base, body, weight, height }; };
const readRows = file => readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
function parse(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) { if (argv[i].startsWith('--')) o[argv[i].slice(2)] = argv[++i]; else o._.push(argv[i]); }
  return o;
}
async function main() {
  const o = parse(process.argv.slice(2)), cmd = o._[0], out = o._[1];
  if (cmd === 'table') { console.log(formatTable(o._.slice(1).flatMap(readRows))); return; }
  let fighters;
  if (o.player || o.cpu) { // the game's default pair with the asked bodies (fight.js is loaded after the node environment is set up)
    installNodeEnv();
    const { DEFAULT_FIGHTERS: d } = await import('../../src/gameplay/fight.js');
    fighters = [o.player ? bodyOf(o.player, d[0]) : d[0], o.cpu ? bodyOf(o.cpu, d[1]) : d[1]];
  }
  const runner = await createRunner({ fighters, fps: Number(o.fps ?? 60) });
  if (cmd === 'grid') {
    const list = s => s.split(',');
    const opts = { n: Number(o.n ?? 20) };
    if (o.strikes) opts.strikes = list(o.strikes);
    if (o.ranges) opts.ranges = list(o.ranges).map(Number);
    if (o.behaviours) opts.behaviours = list(o.behaviours);
    if (o.hold) opts.hold = list(o.hold).map(Number);
    for (const s of opts.strikes ?? []) if (!STRIKE_NAMES.includes(s)) throw new Error(`unknown strike ${s}`);
    const rows = runGrid(runner, opts);
    if (out && out !== '-') writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
    console.log(formatTable(rows));
  } else if (cmd === 'cpu') {
    const result = await cpuTable(runner, { fights: Number(o.fights ?? 10), seconds: Number(o.seconds ?? 40) });
    if (out && out !== '-') writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
    console.log(JSON.stringify(result, null, 1));
  } else throw new Error('usage: reach-probe.mjs grid|table|cpu ...');
  runner.dispose();
  process.exit(0);
}
if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) main().catch(e => { console.error(e); process.exit(1); });
