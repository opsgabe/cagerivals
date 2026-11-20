#!/usr/bin/env node
// Spacing probe: runs the real fight headless (the strike harness's runner) for a stretch of simulated time with
// the live CPU against a player who stands still, walks at the CPU, or circles it, and reports how close they get.
// Needs tools/strike-harness/ (the strike harness, which has to be on the same checkout).
//
//   node tools/spacing-probe.mjs                          60 s of each scenario, seeds 1 2 3
//   node tools/spacing-probe.mjs --seconds 30 --seeds 1   a quicker run
//   node tools/spacing-probe.mjs --scenarios still,walk   pick scenarios (still, walk, circle)
//   node tools/spacing-probe.mjs --json out.json          also write the numbers to a file
//   node tools/spacing-probe.mjs --takedown               does the player's takedown (C) still start from 1.0 to 1.2 m, and start a clinch
//   node tools/spacing-probe.mjs --clinch 8               close-range strikes: walk in on a still CPU, then throw each of them 8 times
//
// It prints, per scenario: the root to root distance histogram while the fighters are engaged (under 2 m), the share
// of time under 0.8 m (all of it, and outside a clinch), and where the CPU stood each time it started a strike.
import { writeFileSync } from 'node:fs';
import { createRunner } from './strike-harness/runner.mjs';

const BIN = 0.05, FROM = 0.5, TO = 2.0;
const ENGAGED = 2.0, CLOSE = 0.8, AFTER_STRIKE = 0.4;
const SCENARIOS = {
  still: () => [],
  walk: () => ['KeyW'],
  circle: t => (Math.floor(t / 3) % 2 ? ['KeyD'] : ['KeyA']),
};

function parseArgs(argv) {
  const o = { seconds: 60, seeds: [1, 2, 3], scenarios: Object.keys(SCENARIOS), json: null };
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i].replace(/^--/, ''), v = argv[i + 1];
    if (k === 'seconds') o.seconds = Number(v);
    else if (k === 'seeds') o.seeds = v.split(',').map(Number);
    else if (k === 'scenarios') o.scenarios = v.split(',');
    else if (k === 'json') o.json = v;
    else if (k === 'clinch') o.clinch = Number(v);
    else if (k === 'takedown') { o.takedown = true; i--; }
    else throw new Error(`unknown option ${argv[i]}`);
  }
  return o;
}

const share = (n, of) => (of ? Math.round((1000 * n) / of) / 10 : 0);
const avg = list => (list.length ? Math.round((1000 * list.reduce((a, b) => a + b, 0)) / list.length) / 1000 : null);

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const { fight, hooks, you, cpu, lab } = await createRunner({ fps: 60 });
  if (o.takedown) {
    for (const range of [0.9, 1.0, 1.1, 1.14, 1.16, 1.2]) {
      lab.prepare({ seed: 1, range, practice: 'still' });
      const before = Math.hypot(cpu.root.position.x - you.root.position.x, cpu.root.position.z - you.root.position.z);
      lab.send('keydown', 'KeyC'); lab.step(); lab.send('keyup', 'KeyC');
      const started = you.move?.anim === 'tdAtt';
      lab.run(0.3);
      console.log(`takedown pressed at ${before.toFixed(2)} m: ${started ? 'started' : 'not started'}; clinch ${cpu.clinching ? 'on' : 'off'}`);
    }
    fight.dispose();
    return;
  }
  if (o.clinch) {
    // The player holds forward against a standing CPU until the bodies are close (a clinch, once the barrier has one),
    // lets go, and throws one close-range strike. Counts how often it connects.
    const CLOSE_STRIKES = ['leadElbow', 'rearElbow', 'knee', 'leadKnee', 'uppercut', 'bodyHook'];
    const KEYS = { leadElbow: ['KeyV', 'KeyQ'], rearElbow: ['KeyV', 'KeyE'], knee: ['KeyV', 'KeyR'], leadKnee: ['KeyV', 'KeyF'], uppercut: ['KeyR'], bodyHook: ['KeyS', 'KeyR'] };
    for (const strike of CLOSE_STRIKES) {
      let landed = 0, graze = 0, miss = 0, noStart = 0, ranges = [];
      for (let seed = 1; seed <= o.clinch; seed++) {
        lab.prepare({ seed, range: 1.2, practice: 'still' });
        lab.send('keydown', 'KeyW');
        for (let i = 0; i < 240 && !(Math.hypot(cpu.root.position.x - you.root.position.x, cpu.root.position.z - you.root.position.z) <= 0.66); i++) lab.step();
        lab.send('keyup', 'KeyW');
        let text = null;
        hooks.setTrace(ev => { if (ev.type === 'outcome' && ev.fighter === 0) text = ev.text; });
        ranges.push(Math.hypot(cpu.root.position.x - you.root.position.x, cpu.root.position.z - you.root.position.z));
        const [key, ...mods] = [...KEYS[strike]].reverse();
        for (const m of mods) lab.send('keydown', m);
        lab.send('keydown', key); lab.step(); lab.send('keyup', key);
        for (const m of mods) lab.send('keyup', m);
        lab.run(1.2);
        hooks.setTrace(null);
        if (text === null) noStart++; else if (text === 'MISS') miss++; else if (text === 'GRAZE') graze++; else landed++;
      }
      console.log(`${strike.padEnd(10)} landed ${landed}, graze ${graze}, miss ${miss}, no start ${noStart} of ${o.clinch}; range at the press ${avg(ranges)} m`);
    }
    fight.dispose();
    return;
  }
  const report = {};
  for (const name of o.scenarios) {
    const bins = new Array(Math.round((TO - FROM) / BIN)).fill(0);
    const c = { frames: 0, engaged: 0, close: 0, exchange: 0, exchangeClose: 0, free: 0, freeClose: 0, clinchFrames: 0, clinchEpisodes: 0, hits: 0, takedowns: 0, resets: 0 };
    const parks = {};
    for (const seed of o.seeds) {
      lab.prepare({ seed, range: 2.2, practice: null });
      let held = new Set(), lastStrike = -9, prevMove = cpu.moveId, wasClinch = false;
      hooks.setTrace(ev => { if (ev.type === 'hit' && ev.fighter === 1) c.hits++; });
      const frames = Math.round(o.seconds * 60);
      for (let i = 0; i < frames; i++) {
        const t = i / 60;
        const want = new Set(SCENARIOS[name](t));
        for (const k of held) if (!want.has(k)) lab.send('keyup', k);
        for (const k of want) if (!held.has(k)) lab.send('keydown', k);
        held = want;
        // Keep both fighters in the fight: no knockouts, and a fighter who is down gets up at once.
        for (const f of [you, cpu]) { f.hp = Math.max(f.hp, 60); if (f.down) hooks.mash(f); }
        lab.step();
        if (you.ko || cpu.ko) { fight.reset(); c.resets++; continue; }
        const d = Math.hypot(cpu.root.position.x - you.root.position.x, cpu.root.position.z - you.root.position.z);
        c.frames++;
        const striking = !!(cpu.move?.limb || you.move?.limb);
        if (striking) lastStrike = t;
        const clinch = !!cpu.clinching;
        if (clinch) c.clinchFrames++;
        if (clinch && !wasClinch) c.clinchEpisodes++;
        wasClinch = clinch;
        if (d < ENGAGED) {
          c.engaged++; if (d < CLOSE) c.close++;
          if (!clinch) { c.free++; if (d < CLOSE) c.freeClose++; }
          if (t - lastStrike < AFTER_STRIKE) { c.exchange++; if (d < CLOSE) c.exchangeClose++; }
          if (d >= FROM) bins[Math.min(bins.length - 1, Math.floor((d - FROM) / BIN))]++;
          else bins[0]++;
        }
        if (cpu.moveId !== prevMove) {
          prevMove = cpu.moveId;
          const mv = cpu.move;
          if (mv?.anim === 'tdAtt') c.takedowns++;
          else if (mv?.limb) {
            const reach = cpu.peaks[mv.anim].reach + 0.2;
            (parks[mv.anim] ??= { n: 0, d: [], slack: [], close: 0 });
            const p = parks[mv.anim];
            p.n++; p.d.push(d); p.slack.push(reach - d); if (d < CLOSE) p.close++;
          }
        }
      }
      for (const k of held) lab.send('keyup', k);
      hooks.setTrace(null);
    }
    report[name] = {
      seconds: Math.round(c.frames / 60),
      engagedSeconds: Math.round(c.engaged / 60),
      shareUnder08: share(c.close, c.engaged),
      shareUnder08OutsideClinch: share(c.freeClose, c.free),
      exchangeShareUnder08: share(c.exchangeClose, c.exchange),
      clinchSeconds: Math.round(c.clinchFrames / 6) / 10, clinchEpisodes: c.clinchEpisodes,
      cpuStrikesLanded: c.hits, cpuTakedownTries: c.takedowns, resets: c.resets,
      histogram: Object.fromEntries(bins.map((n, i) => [(FROM + i * BIN).toFixed(2), share(n, c.engaged)])),
      parks: Object.fromEntries(Object.entries(parks).map(([a, p]) => [a, { n: p.n, meanD: avg(p.d), minD: Math.round(1000 * Math.min(...p.d)) / 1000, meanSlack: avg(p.slack), under08: share(p.close, p.n) }])),
    };
  }
  for (const [name, r] of Object.entries(report)) {
    console.log(`\n== ${name}: ${r.seconds} s simulated, ${r.engagedSeconds} s engaged (under ${ENGAGED} m)`);
    console.log(`   under 0.8 m: ${r.shareUnder08}% of engaged time, ${r.shareUnder08OutsideClinch}% outside a clinch, ${r.exchangeShareUnder08}% of exchange time`);
    console.log(`   clinch ${r.clinchSeconds} s in ${r.clinchEpisodes} episodes; CPU strikes landed ${r.cpuStrikesLanded}, takedown tries ${r.cpuTakedownTries}, resets ${r.resets}`);
    console.log('   distance histogram (m: % of engaged time):', Object.entries(r.histogram).filter(([, v]) => v > 0).map(([k, v]) => `${k}:${v}`).join(' '));
    console.log('   where the CPU stood when it started a strike (anim: n, mean m, min m, reach minus distance, % under 0.8):');
    for (const [a, p] of Object.entries(r.parks)) console.log(`     ${a.padEnd(12)} n=${String(p.n).padStart(3)} mean=${p.meanD} min=${p.minD} slack=${p.meanSlack} under0.8=${p.under08}%`);
  }
  if (o.json) writeFileSync(o.json, JSON.stringify(report, null, 1));
  fight.dispose();
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
