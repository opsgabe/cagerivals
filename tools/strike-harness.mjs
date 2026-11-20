#!/usr/bin/env node
// Strike harness: presses every strike against the real fight (src/gameplay/fight.js, run headless in node) over a grid
// of range x angle x opponent behaviour x press timing, and logs exactly one classified result per press.
//
//   node tools/strike-harness.mjs --out rows.jsonl                 the full grid (about 27 000 trials: use --workers 4)
//   node tools/strike-harness.mjs --reduced --out rows.jsonl       a small grid for a quick check
//   node tools/strike-harness.mjs --summary rows.jsonl             counts per result and per reason, ranked
//   node tools/strike-harness.mjs --hypotheses rows.jsonl --probe-file probes.json   the numbers behind each audit hypothesis
//   node tools/strike-harness.mjs --probes probes.json [--only a,b]  the targeted probes (cooldowns, stamina, key chords, break, ...)
//
// Options: --seed N (default 1)  --workers N (default 1)  --fps N (default 60)  --reduced
//   --strikes a,b  --behaviours a,b  --ranges 0.8,1.2  --angles 0,45  --gaps none,0.05,0.1  (each narrows the grid)
// Same seed, grid, fps and worker count give a byte-identical file. Notes and result definitions: docs/strike-harness.md
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BEHAVIOURS, GAPS, buildTrials, ANGLES, RANGES, STRIKE_NAMES } from './strike-harness/grid.mjs';
import { formatSummary, summarise } from './strike-harness/report.mjs';

export const REDUCED = {
  strikes: ['jab', 'hook', 'uppercut', 'bodyKick', 'knee'],
  behaviours: ['idle', 'striking', 'getting_up', 'live_ai'],
  ranges: [0.6, 1.0, 1.4], angles: [0, 45], gaps: [null, 0.1, 0.25],
};

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const key = a.slice(2);
    if (['reduced'].includes(key)) o[key] = true;
    else if (key === 'compare') { o.compare = argv[++i]; o.after = argv[++i]; }
    else o[key] = argv[++i];
  }
  return o;
}
const list = (text, map = String) => text.split(',').map(s => map(s.trim()));

function gridOf(o) {
  const grid = { seed: Number(o.seed ?? 1) };
  if (o.reduced) Object.assign(grid, REDUCED);
  if (o.strikes) grid.strikes = list(o.strikes);
  if (o.behaviours) grid.behaviours = list(o.behaviours);
  if (o.ranges) grid.ranges = list(o.ranges, Number);
  if (o.angles) grid.angles = list(o.angles, Number);
  if (o.gaps) grid.gaps = list(o.gaps, s => (s === 'none' ? null : Number(s)));
  for (const [k, all] of [['strikes', STRIKE_NAMES], ['behaviours', BEHAVIOURS]]) {
    for (const v of grid[k] ?? []) if (!all.includes(v)) throw new Error(`unknown ${k.slice(0, -1)} ${v}`);
  }
  return grid;
}

async function runShard(trials, fps, out, progress) {
  const { createRunner } = await import('./strike-harness/runner.mjs');
  const runner = await createRunner({ fps });
  const lines = [];
  const t0 = Date.now();
  for (let i = 0; i < trials.length; i++) {
    for (const row of runner.runTrial(trials[i])) lines.push(JSON.stringify(row));
    if (progress && (i + 1) % 200 === 0) process.stderr.write(`  ${i + 1}/${trials.length} trials, ${Math.round((Date.now() - t0) / 1000)} s\n`);
  }
  if (out) writeFileSync(out, lines.join('\n') + (lines.length ? '\n' : ''));
  runner.dispose();
  return lines;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.summary) {
    const rows = readFileSync(o.summary, 'utf8').split('\n').filter(l => l && !l.startsWith('{"header"')).map(l => JSON.parse(l));
    console.log(formatSummary(summarise(rows)));
    return;
  }
  if (o.compare) { // --compare before.jsonl after.jsonl
    const { compareRows } = await import('./strike-harness/compare.mjs');
    const read = file => readFileSync(file, 'utf8').split('\n').filter(l => l && !l.startsWith('{"header"')).map(l => JSON.parse(l));
    console.log(compareRows(read(o.compare), read(o.after)));
    return;
  }
  if (o.hypotheses) { // --hypotheses rows.jsonl [--probe-file probes.json]
    const { evidence, formatEvidence, rankings } = await import('./strike-harness/hypotheses.mjs');
    const rows = readFileSync(o.hypotheses, 'utf8').split('\n').filter(l => l && !l.startsWith('{"header"')).map(l => JSON.parse(l));
    const probes = o['probe-file'] ? JSON.parse(readFileSync(o['probe-file'], 'utf8')) : [];
    console.log(`${rankings(rows)}\n\n${formatEvidence(evidence(rows, probes))}`);
    return;
  }
  if (o.probes) {
    const { createRunner } = await import('./strike-harness/runner.mjs');
    const { PROBES, runProbes, breakKeys, RULES_FOR_BREAK } = await import('./strike-harness/probes.mjs');
    const names = o.only ? list(o.only) : [...Object.keys(PROBES), 'breakKeys'];
    const show = r => process.stderr.write(`[hypothesis ${r.hyp}] ${r.title}\n${r.evidence.map(e => `  - ${e}`).join('\n')}\n`);
    const results = [];
    const plain = names.filter(n => n !== 'breakKeys');
    if (plain.length) {
      const runner = await createRunner();
      results.push(...runProbes(runner, plain, show));
      runner.dispose();
    }
    if (names.includes('breakKeys')) {
      const runner = await createRunner({ rules: RULES_FOR_BREAK });
      const r = breakKeys(runner); show(r); results.push(r);
      runner.dispose();
    }
    writeFileSync(o.probes, JSON.stringify(results, null, 1) + '\n');
    process.exit(0);
  }
  const fps = Number(o.fps ?? 60), workers = Math.max(1, Number(o.workers ?? 1));
  const grid = gridOf(o);
  const trials = buildTrials(grid);
  if (o.shard) { // a worker: runs its share of the trials and writes the rows
    const [i, n] = o.shard.split('/').map(Number);
    await runShard(trials.filter(t => t.id % n === i), fps, o.out, true);
    process.exit(0);
  }
  const header = { header: true, seed: grid.seed, fps, workers, trials: trials.length,
    grid: { strikes: grid.strikes ?? STRIKE_NAMES, behaviours: grid.behaviours ?? BEHAVIOURS, ranges: grid.ranges ?? RANGES, angles: grid.angles ?? ANGLES, gaps: grid.gaps ?? GAPS } };
  process.stderr.write(`strike harness: ${trials.length} trials, seed ${grid.seed}, ${fps} fps, ${workers} worker(s)\n`);
  let rows;
  if (workers === 1) rows = (await runShard(trials, fps, null, true)).map(l => JSON.parse(l));
  else {
    const dir = mkdtempSync(join(tmpdir(), 'strike-harness-'));
    const self = fileURLToPath(import.meta.url);
    const passthrough = process.argv.slice(2).filter((a, i, all) => a !== '--out' && all[i - 1] !== '--out' && a !== '--workers' && all[i - 1] !== '--workers');
    await Promise.all(Array.from({ length: workers }, (_, i) => new Promise((resolve, reject) => {
      const child = fork(self, [...passthrough, '--shard', `${i}/${workers}`, '--out', join(dir, `${i}.jsonl`)], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      child.on('exit', code => (code === 0 ? resolve() : reject(new Error(`worker ${i} exited with ${code}`))));
    })));
    rows = Array.from({ length: workers }, (_, i) => readFileSync(join(dir, `${i}.jsonl`), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))).flat();
    rm(dir);
    rows.sort((a, b) => a.trial - b.trial || a.press - b.press);
  }
  if (o.out) writeFileSync(o.out, [JSON.stringify(header), ...rows.map(r => JSON.stringify(r))].join('\n') + '\n');
  console.log(formatSummary(summarise(rows)));
  process.exit(0);
}
const rm = dir => rmSync(dir, { recursive: true, force: true });

main().catch(err => { console.error(err); process.exit(1); });
