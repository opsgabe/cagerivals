#!/usr/bin/env node
// Clip harness: plays scripted fights against the real fight (src/gameplay/fight.js, headless in node) and measures every
// frame on the visible fighters: limbs through the other fighter, arms through their own body, bones past the fence, pose
// pops and planted-foot slide. Notes and metric definitions: docs/clip-harness.md
//
//   node tools/clip-harness.mjs --out rows.jsonl                run the reduced set (about 3 minutes); --full for the whole grid
//   node tools/clip-harness.mjs --summary rows.jsonl            ranked tables for one run
//   node tools/clip-harness.mjs --compare before.jsonl after.jsonl   the headline numbers side by side
//   node tools/clip-harness.mjs --calibrate                     hurtbox radii against the visible skin, per body type
//   node tools/clip-harness.mjs --render id frame out.svg      a picture (side and top view, skin and capsules) of one frame of a scenario
//   node tools/clip-harness.mjs --frametime                     milliseconds per fight.update over a 20 s fight (--time adds it to a run's file)
// Options: --variety off|on (animation variety: strike variants, strafe footwork, reaction clips; default off), --bodies (also
//   run a small set on other body types and heights), --without inertia,pops (turn single passes off), --contact off|on (the contact-realism passes; default on, off is the old fight), --only text (scenarios whose id contains it), --seed N (default 1)
import { readFileSync, writeFileSync } from 'node:fs';
import { openLab, buildScenarios } from './clip-harness/runner.mjs';
import { summary, compare, calibration, frametime } from './clip-harness/report.mjs';
import { percentile } from './clip-harness/metrics.mjs';
import { renderFrame } from './clip-harness/render.mjs';

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const key = a.slice(2);
    if (['full', 'calibrate', 'frametime', 'bodies', 'time'].includes(key)) o[key] = true;
    else if (key === 'compare') { o.compare = [argv[++i], argv[++i]]; }
    else if (key === 'render') { o.render = [argv[++i], argv[++i], argv[++i]]; }
    else o[key] = argv[++i];
  }
  return o;
}

const readRows = file => {
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  return { meta: lines[0].meta ?? {}, rows: lines.filter(l => !l.meta) };
};

const FIGHTER = (body, weight, height) => ({
  name: 'X', body, skinTone: 'Tan', hair: 'Buzzed', hairColor: '#222222', beard: false, outfit: 'Fight shorts', height, weight, shorts: '#c0182b', gloves: '#1a1a1a',
});
// Body types, heights and weights for --bodies (the default pair is Male, Average, Middleweight).
const BODY_SETS = [
  [FIGHTER('Female', 'Lightweight', '1.72'), FIGHTER('Male', 'Heavyweight', '1.90')],
  [FIGHTER('Male', 'Heavyweight', '1.90'), FIGHTER('Female', 'Lightweight', '1.72')],
];

async function runSet(opts, fighters, label, meta, rows) {
  const lab = await openLab({ fighters, variety: opts.variety ?? 'off', contact: opts.contact ?? 'on', without: opts.without ?? '' });
  if (!meta.calibration) meta.calibration = [];
  meta.calibration.push(...lab.calibrate());
  const set = buildScenarios(lab, { reduced: !opts.full, seed: Number(opts.seed ?? 1) })
    .filter(sc => (!fighters || sc.group === 'strike' || sc.group === 'takedown' || sc.group === 'knockdown') && (!opts.only || sc.id.includes(opts.only)))
    .filter(sc => !fighters || /@(0\.9|1\.2)\/still$|^takedown:you@0\.9|^knockdown:cpu/.test(sc.id));
  let done = 0;
  const t0 = Date.now();
  for (const sc of set) {
    sc.id = label ? `${label}/${sc.id}` : sc.id;
    lab.play(sc, rows);
    if (++done % 10 === 0) process.stderr.write(`  ${label || 'default'}: ${done}/${set.length} scenarios, ${((Date.now() - t0) / 1000).toFixed(0)} s\n`);
  }
  if (opts.time && !meta.frametime && !fighters) meta.frametime = await measureFrameTime(lab, opts);
  lab.runner.dispose();
}

async function measureFrameTime(lab, opts) {
  const sc = buildScenarios(lab, { reduced: true, seed: Number(opts.seed ?? 1) }).find(s => s.id === 'fight:bot0');
  sc.setup();
  const times = [];
  for (let i = 0; i < sc.frames; i++) {
    sc.drive?.(i);
    const t = performance.now();
    lab.fight.update(lab.dt);
    times.push(performance.now() - t);
  }
  return { p50: percentile(times, 50), p95: percentile(times, 95), p99: percentile(times, 99), max: Math.max(...times), frames: times.length };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.summary) { const { meta, rows } = readRows(o.summary); console.log(summary(rows, meta)); return; }
  if (o.compare) {
    const [a, b] = o.compare.map(readRows);
    console.log(compare(a.rows, b.rows));
    if (a.meta.frametime && b.meta.frametime) console.log(`\nframe time p50/p95/max (ms): before ${[a.meta.frametime.p50, a.meta.frametime.p95, a.meta.frametime.max].map(v => v.toFixed(2)).join(' / ')}, after ${[b.meta.frametime.p50, b.meta.frametime.p95, b.meta.frametime.max].map(v => v.toFixed(2)).join(' / ')}`);
    return;
  }
  if (o.render) {
    const [id0, frame, file] = o.render, m = /^body([12])\//.exec(id0), id = id0.replace(/^body[12]\//, '');
    const lab = await openLab({ fighters: m ? BODY_SETS[Number(m[1]) - 1] : undefined, variety: o.variety ?? 'off' });
    lab.calibrate();
    const sc = buildScenarios(lab, { reduced: !o.full, seed: Number(o.seed ?? 1) }).find(s => s.id === id);
    if (!sc) throw new Error(`no scenario ${id}`);
    console.log(renderFrame(lab, sc, Number(frame), file, o.title ?? ''));
    return;
  }
  const meta = { variety: o.variety ?? 'off', calibration: null, frametime: null }, rows = [];
  if (o.calibrate) {
    const lab = await openLab({ variety: 'off' });
    const cal = [...lab.calibrate()];
    lab.runner.dispose();
    for (const [i, fighters] of BODY_SETS.entries()) {
      const l = await openLab({ fighters, variety: 'off' });
      cal.push(...l.calibrate());
      l.runner.dispose();
      void i;
    }
    console.log(calibration(cal).join('\n'));
    return;
  }
  if (o.frametime) {
    const lab = await openLab({ variety: o.variety ?? 'off', contact: o.contact ?? 'on', without: o.without ?? '' });
    console.log(frametime(await measureFrameTime(lab, o)).join('\n'));
    lab.runner.dispose();
    return;
  }
  await runSet(o, undefined, '', meta, rows);
  if (o.bodies) for (const [i, fighters] of BODY_SETS.entries()) await runSet(o, fighters, `body${i + 1}`, meta, rows);
  if (o.out) writeFileSync(o.out, [JSON.stringify({ meta }), ...rows.map(r => JSON.stringify(r))].join('\n') + '\n');
  console.log(summary(rows, meta));
}
main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
