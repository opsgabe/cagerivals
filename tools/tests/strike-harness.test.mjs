// The strike harness (tools/strike-harness.mjs): the grid covers what the brief asks for and every game strike, a press is
// classified one way, and a reduced grid run against the real fight is deterministic and classifies every press.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANGLES, BEHAVIOURS, GAPS, RANGES, RESULTS, STRIKES, STRIKE_NAMES, buildTrials, classifyPress,
} from '../strike-harness/grid.mjs';
import { formatSummary, refusalCounts, summarise } from '../strike-harness/report.mjs';

const HARNESS = fileURLToPath(new URL('../strike-harness.mjs', import.meta.url));
const FIGHT_SOURCE = readFileSync(new URL('../../src/gameplay/fight.js', import.meta.url), 'utf8');

test('the grid has the ranges, angles, behaviours and press timings of the brief', () => {
  assert.deepEqual(RANGES, [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6]);
  assert.deepEqual(ANGLES, [0, 20, 45]);
  for (const b of ['idle', 'walking_back', 'guarding', 'striking', 'getting_up']) assert.ok(BEHAVIOURS.includes(b), b);
  assert.deepEqual(GAPS, [null, 0.05, 0.1, 0.15, 0.25, 0.4]);
  const trials = buildTrials();
  assert.equal(trials.length, STRIKE_NAMES.length * BEHAVIOURS.length * RANGES.length * ANGLES.length * GAPS.length);
  assert.equal(new Set(trials.map(t => t.key)).size, trials.length, 'every trial has its own key');
});

test('every strike the fight defines is in the grid, and the grid names no strike the fight lacks', () => {
  const block = FIGHT_SOURCE.slice(FIGHT_SOURCE.indexOf('const MOVES = {'));
  const moves = [...block.slice(0, block.indexOf('\n};')).matchAll(/^ {2}(\w+):\s+\{ anim:/gm)].map(m => m[1]);
  assert.ok(moves.length >= 19, 'found the strikes in fight.js');
  assert.deepEqual([...moves].sort(), [...STRIKE_NAMES].sort());
  for (const [name, chord] of Object.entries(STRIKES)) assert.ok(STRIKES[chord.follow], `${name} has a follow-up strike`);
});

test('trials are seeded from their own key, so the same grid and seed give the same trials', () => {
  const a = buildTrials({ seed: 5, strikes: ['jab'], ranges: [1.0] }), b = buildTrials({ seed: 5, strikes: ['jab'], ranges: [1.0] });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.map(t => t.seed), buildTrials({ seed: 6, strikes: ['jab'], ranges: [1.0] }).map(t => t.seed));
  const lone = buildTrials({ seed: 5, strikes: ['jab'], behaviours: ['idle'], ranges: [1.0], angles: [20], gaps: [0.15] })[0];
  assert.equal(lone.seed, a.find(t => t.key === lone.key).seed, 'a trial keeps its seed whatever else is in the grid');
});

test('a press is classified as exactly one of the seven results, with a reason', () => {
  const started = extra => ({ seen: true, started: true, ...extra });
  const cases = [
    [{ seen: false }, 'NO_START', 'key_ignored'],
    [{ seen: true, noStart: { reason: 'cooldown', buffered: false } }, 'NO_START', 'cooldown'],
    [{ seen: true, noStart: { reason: 'cooldown', buffered: true } }, 'NO_START', 'cooldown_after_buffer'],
    [{ seen: true, noStart: { reason: 'became_counter' } }, 'NO_START', 'became_counter'],
    [{ seen: true, queued: {}, dropped: { reason: 'expired' } }, 'NO_START', 'buffer_expired'],
    [{ seen: true, queued: {}, dropped: { reason: 'expired', cause: 'cooldown' } }, 'NO_START', 'cooldown'],
    [{ seen: true, queued: {}, dropped: { reason: 'expired', cause: 'stamina' } }, 'NO_START', 'stamina'],
    [{ seen: true, queued: {}, dropped: { reason: 'expired', cause: 'busy' } }, 'NO_START', 'buffer_expired'],
    [started({ outcome: { text: 'MISS', order: 2 }, voided: 'out_of_reach' }), 'WHIFF', 'out_of_reach'],
    [started({ outcome: { text: 'GUARD', order: 2 } }), 'BLOCKED', 'guard'],
    [started({ outcome: { text: 'PARRIED', order: 2 } }), 'BLOCKED', 'parried'],
    [started({ outcome: { text: 'GRAZE', order: 2 }, hit: { box: 'head' } }), 'GRAZE', 'head'],
    [started({ outcome: { text: 'CLEAN', order: 2 }, hit: { zone: 'head' } }), 'LANDED', 'head'],
    [started({ outcome: { text: 'COUNTER!', order: 2 }, hit: { zone: 'body' } }), 'LANDED', 'body'],
    [started({ cancel: { by: 'hitHeadLight', order: 2 } }), 'CANCELLED_BY_REACTION', 'hitHeadLight'],
    [started({ outcome: { text: 'MISS', order: 3 }, counteredBy: { left: 0.15 } }), 'COUNTERED', 'counter_read'],
  ];
  const seen = new Set();
  for (const [press, result, reason] of cases) {
    assert.deepEqual(classifyPress(press), { result, reason });
    seen.add(result);
  }
  assert.deepEqual([...seen].sort(), [...RESULTS].sort(), 'every result is reachable');
  assert.equal(classifyPress(started({})), null, 'a strike still in flight is unresolved');
  assert.equal(classifyPress({ seen: true, queued: {} }), null, 'a press waiting in the buffer is unresolved');
});

test('the summary ranks results and reasons by count', () => {
  const rows = [
    { result: 'WHIFF', reason: 'out_of_reach' }, { result: 'WHIFF', reason: 'out_of_reach' }, { result: 'NO_START', reason: 'buffer_expired' },
    { result: 'LANDED', reason: 'head' }, { result: 'WHIFF', reason: 'target_immune' },
  ];
  const s = summarise(rows);
  assert.deepEqual(s.byResult[0], ['WHIFF', 3]);
  assert.deepEqual(s.byReason[0], ['WHIFF:out_of_reach', 2]);
  assert.equal(s.unclassified, 0);
  assert.match(formatSummary(s), /WHIFF/);
});

test('refusals are counted: every NO_START has a reason, and every refusal has a message unless the rate limit hid it', () => {
  const rows = [
    { press: 1, result: 'NO_START', reason: 'cooldown', message: 'COOLDOWN' },
    { press: 1, result: 'NO_START', reason: 'cooldown', message: 'rate_limited' },
    { press: 2, result: 'NO_START', reason: 'opponent_down' },
    { press: 2, result: 'NO_START', reason: 'buffer_expired', message: 'TOO LATE' },
    { press: 2, result: 'NO_START', reason: 'buffer_replaced' },
    { press: 1, result: 'NO_START', reason: 'became_counter' },
    { press: 1, result: 'LANDED', reason: 'head' },
  ];
  assert.deepEqual(refusalCounts(rows), { noStart: 6, withoutReason: 0, refused: 4, withoutMessage: 1, rateLimited: 1, lostBuffered: 1 });
  assert.match(formatSummary(summarise(rows)), /without a message: 1/);
});

const run = args => new Promise((resolve, reject) => {
  execFile(process.execPath, [HARNESS, ...args], { maxBuffer: 1 << 26 }, (err, stdout, stderr) => (err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(stdout)));
});

test('a reduced grid on the real fight classifies every press and repeats exactly', { timeout: 280000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'strike-harness-test-'));
  const grid = ['--strikes', 'jab,hook,bodyKick', '--behaviours', 'idle,striking,getting_up,live_ai', '--ranges', '0.8,1.4', '--angles', '0,45', '--gaps', 'none,0.1'];
  try {
    const [a, b, c] = ['a', 'b', 'c'].map(n => join(dir, `${n}.jsonl`));
    const [summary] = await Promise.all([
      run([...grid, '--seed', '7', '--out', a]),
      run([...grid, '--seed', '7', '--out', b]),
      run([...grid, '--seed', '8', '--out', c]),
    ]);
    const textA = readFileSync(a, 'utf8');
    assert.equal(textA, readFileSync(b, 'utf8'), 'same seed and grid: the same file, byte for byte');
    assert.notEqual(textA, readFileSync(c, 'utf8'), 'a different seed gives different trials');

    const [header, ...lines] = textA.split('\n').filter(Boolean).map(l => JSON.parse(l));
    assert.equal(header.trials, 3 * 4 * 2 * 2 * 2);
    const rows = lines;
    const perTrial = new Map();
    for (const row of rows) { perTrial.set(row.trial, (perTrial.get(row.trial) ?? 0) + 1); }
    assert.equal(perTrial.size, header.trials, 'every trial logged its presses');
    for (const row of rows) {
      assert.ok(RESULTS.includes(row.result), `${row.id}: ${row.result} is a known result`);
      assert.equal(typeof row.reason, 'string');
      assert.ok(row.reason.length > 0, `${row.id} has a reason`);
      assert.ok(row.press === 1 || row.press === 2);
      if (row.result === 'WHIFF') assert.ok(Number.isFinite(row.gapAny), `${row.id}: a whiff logs its closest approach`);
      if (row.result === 'NO_START') assert.equal(row.gapAny, undefined);
    }
    for (const [trial, n] of perTrial) assert.equal(n, rows.find(r => r.trial === trial).gap === null ? 1 : 2, `trial ${trial}: one row per press`);
    assert.equal(new Set(rows.map(r => r.id)).size, rows.length, 'no press is logged twice');
    const results = new Set(rows.map(r => r.result));
    for (const r of ['NO_START', 'WHIFF', 'LANDED']) assert.ok(results.has(r), `the reduced grid reaches ${r}`);
    assert.match(summary, /results \(ranked\)/);
    assert.match(await run(['--summary', a]), /presses: \d+/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
