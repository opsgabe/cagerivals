// Strikes land on the skin the player sees, and the legs hold while they are thrown: the clip harness (tools/clip-harness.mjs) run
// against the real fight on a punch, two kicks and a knee, measured on the visible meshes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HARNESS = fileURLToPath(new URL('../clip-harness.mjs', import.meta.url));
const SCENARIOS = ['strike:cross@0.9/still', 'strike:bodyKick@0.9/still', 'strike:headKick@0.9/still', 'strike:knee@0.9/still'];
const TOUCH = 1;    // cm of air at most between the striking skin and the other fighter's on the frame a hit registers
const LEG_POP = 46; // degrees a leg or foot bone may turn in one frame (a fast real joint)
const SLIDE = 1;    // cm a planted foot may move in one frame

test('every hit touches the skin it lands on, the knee lands, and the legs neither pop nor slide', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'strike-contact-'));
  try {
    const runs = await Promise.all(SCENARIOS.map((id, i) => new Promise((resolve, reject) => {
      const out = join(dir, `${i}.jsonl`);
      execFile(process.execPath, [HARNESS, '--only', id, '--out', out], { maxBuffer: 1 << 24 }, err => (err ? reject(err) : resolve([id, out])));
    })));
    for (const [id, out] of runs) {
      const rows = readFileSync(out, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => !r.meta && r.s === id);
      assert.ok(rows.length > 100, `${id}: the scenario ran`);
      const you = rows.filter(r => r.who === 0), hits = you.filter(r => r.gap);
      assert.ok(hits.length >= 1, `${id}: the strike landed`);
      for (const r of hits) assert.ok(r.gap.cm <= TOUCH, `${id} t${r.t}: ${r.gap.cm} cm of air at the hit (${r.gap.at})`);
      for (const r of rows) {
        if (/Leg|Foot/.test(r.pop?.bone ?? '')) assert.ok(r.pop.deg <= LEG_POP, `${id} t${r.t}: ${r.pop.bone} turned ${r.pop.deg} degrees in a frame`);
        assert.ok(!(r.sl > SLIDE), `${id} t${r.t}: a planted foot slid ${r.sl} cm`);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
