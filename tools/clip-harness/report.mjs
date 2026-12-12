// Rankings over clip-harness rows (plain data in, text out). A row is one fighter in one frame (runner.mjs measureFrame).
import { percentile } from './metrics.mjs';

// What each metric reads from a row, its unit and the line it must stay under.
export const METRICS = [
  { key: 'x', label: 'limb into the other fighter', unit: 'cm', get: r => r.x?.cm, at: r => r.x?.at, limit: 2 },
  { key: 'b', label: 'body into the other fighter', unit: 'cm', get: r => r.b?.cm, at: r => r.b?.at, limit: 2 },
  { key: 'self', label: 'arm into own body', unit: 'cm', get: r => r.self?.cm, at: r => r.self?.at, limit: 2 },
  { key: 'fn', label: 'bone past the fence', unit: 'cm', get: r => r.fn?.cm, at: r => r.fn?.at, limit: 0.5 },
  { key: 'pop', label: 'pose pop (largest joint turn)', unit: 'deg', get: r => r.pop?.deg, at: r => `${r.pop?.bone} ${r.pop?.cause}`, limit: 25 },
  { key: 'hip', label: 'hip jump', unit: 'cm', get: r => r.hip, at: () => '', limit: 3 },
  { key: 'hw', label: 'hip snap in the world (step change)', unit: 'cm', get: r => r.hw, at: () => '', limit: 3 },
  { key: 'sl', label: 'planted foot slide', unit: 'cm', get: r => r.sl, at: () => '', limit: 1 },
  { key: 'gap', label: 'air between strike and target at hit', unit: 'cm', get: r => r.gap?.cm, at: r => r.gap?.at, limit: 1 },
];

const fmt = v => (Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)) : '-');
const pad = (s, n) => String(s).padEnd(n);
const padl = (s, n) => String(s).padStart(n);

// One metric over a set of rows: how many frames, max, 95th percentile, frames over the line, and the worst row.
export function stat(rows, m) {
  const vals = [];
  let worst = null;
  for (const r of rows) {
    const v = m.get(r);
    if (!Number.isFinite(v)) continue;
    vals.push(v);
    if (!worst || v > m.get(worst)) worst = r;
  }
  return { n: vals.length, max: vals.length ? Math.max(...vals) : NaN, p95: percentile(vals, 95), over: vals.filter(v => v > m.limit).length, worst };
}

export const split = (rows, key) => {
  const map = new Map();
  for (const r of rows) { const k = typeof key === 'function' ? key(r) : r[key]; if (!map.has(k)) map.set(k, []); map.get(k).push(r); }
  return map;
};

export function overall(rows) {
  const lines = [pad('metric', 34), padl('max', 8), padl('p95', 8), padl('limit', 7), padl('frames over', 12), '  worst'].join('');
  const out = [lines];
  for (const m of METRICS) {
    const s = stat(rows, m);
    const where = s.worst ? `${s.worst.s} frame ${s.worst.t} ${s.worst.who ? 'cpu' : 'you'} ${m.at(s.worst) ?? ''}` : '';
    out.push([pad(`${m.label} (${m.unit})`, 34), padl(fmt(s.max), 8), padl(fmt(s.p95), 8), padl(m.limit, 7), padl(s.over, 12), '  ', where].join(''));
  }
  return out;
}

// Worst offenders: per state or per clip, ranked by the metric's max.
export function ranked(rows, by, key, top = 12) {
  const m = METRICS.find(x => x.key === key);
  const lines = [`${m.label} (${m.unit}), worst ${top} by ${by}`, `${pad(by, 34)}${padl('frames', 8)}${padl('max', 8)}${padl('p95', 8)}${padl('over', 7)}`];
  const groups = [...split(rows, by === 'state' ? 'st' : by === 'clip' ? 'clip' : 'g')].map(([k, rs]) => [k, stat(rs, m), rs.length]);
  groups.sort((a, b) => (b[1].max || -Infinity) - (a[1].max || -Infinity));
  for (const [k, s, n] of groups.slice(0, top)) lines.push(`${pad(k ?? '(none)', 34)}${padl(n, 8)}${padl(fmt(s.max), 8)}${padl(fmt(s.p95), 8)}${padl(s.over, 7)}`);
  return lines;
}

// The clip switches that caused the biggest pops.
export function popCauses(rows, top = 10) {
  const best = new Map();
  for (const r of rows) {
    if (!r.pop || r.pop.cause === 'continuous') continue;
    const k = r.pop.cause;
    if (!best.has(k) || r.pop.deg > best.get(k).deg) best.set(k, { deg: r.pop.deg, bone: r.pop.bone, at: `${r.s} frame ${r.t}`, n: 0 });
    best.get(k).n++;
  }
  const lines = ['pose pops by the clip switch that caused them (degrees in one frame)', `${pad('switch (from > to)', 52)}${padl('max', 8)}  bone / where`];
  for (const [k, v] of [...best].sort((a, b) => b[1].deg - a[1].deg).slice(0, top)) lines.push(`${pad(k, 52)}${padl(fmt(v.deg), 8)}  ${v.bone}  ${v.at}`);
  return lines;
}

export const worstFrames = (rows, key, top = 8) => {
  const m = METRICS.find(x => x.key === key);
  return rows.filter(r => Number.isFinite(m.get(r))).sort((a, b) => m.get(b) - m.get(a)).slice(0, top)
    .map(r => `${pad(r.s, 38)} frame ${padl(r.t, 5)} ${r.who ? 'cpu' : 'you'} ${padl(fmt(m.get(r)), 6)} ${m.unit}  ${r.st}  ${r.clip ?? ''}  ${m.at(r) ?? ''}`);
};

export function summary(rows, meta = {}) {
  const out = [`frames measured: ${rows.length} (${new Set(rows.map(r => r.s)).size} scenarios)${meta.variety ? `, variety ${meta.variety}` : ''}`, ''];
  out.push(...overall(rows), '');
  for (const key of ['x', 'b', 'self', 'fn', 'pop']) out.push(...ranked(rows, 'state', key, 8), '');
  for (const key of ['x', 'self', 'pop']) out.push(...ranked(rows, 'clip', key, 10), '');
  out.push(...popCauses(rows), '');
  for (const key of ['x', 'self', 'fn', 'pop']) out.push(`worst frames: ${METRICS.find(m => m.key === key).label}`, ...worstFrames(rows, key, 5), '');
  if (meta.calibration) out.push(...calibration(meta.calibration), '');
  if (meta.frametime) out.push(...frametime(meta.frametime), '');
  return out.join('\n');
}

export function calibration(cal) {
  const lines = ['hurtbox radius against the visible skin (cm): p50 and p90 of the skin distance from the capsule axis; the checks use p90', `${pad('capsule', 12)}${padl('hurtbox', 9)}${padl('skin p50', 10)}${padl('skin p90', 10)}${padl('skin max', 10)}${padl('p90-hurtbox', 13)}`];
  const rows = new Map();
  for (const fighter of cal) for (const r of fighter) { if (!rows.has(r.box)) rows.set(r.box, []); rows.get(r.box).push(r); }
  for (const [box, rs] of rows) {
    const avg = k => (rs.reduce((s, r) => s + r[k], 0) / rs.length) * 100;
    lines.push(`${pad(box, 12)}${padl(avg('hurt').toFixed(1), 9)}${padl(avg('p50').toFixed(1), 10)}${padl(avg('p90').toFixed(1), 10)}${padl(avg('max').toFixed(1), 10)}${padl((avg('p90') - avg('hurt')).toFixed(1), 13)}`);
    if (rs[0].rx) lines.push(`${pad('', 12)}  torso fitted as an ellipse: ${avg('rx').toFixed(1)} across x ${avg('rz').toFixed(1)} along the facing`);
  }
  return lines;
}

export const frametime = ft => ['frame time of fight.update (ms, headless: simulation, IK and retarget, no drawing)',
  `  p50 ${ft.p50.toFixed(2)}   p95 ${ft.p95.toFixed(2)}   p99 ${ft.p99.toFixed(2)}   max ${ft.max.toFixed(2)}   over ${ft.frames} frames`];

// Two runs side by side: the headline numbers before and after.
export function compare(a, b, names = ['before', 'after']) {
  const lines = [`${pad('metric', 34)}${padl(`${names[0]} max`, 13)}${padl(`${names[1]} max`, 13)}${padl(`${names[0]} p95`, 13)}${padl(`${names[1]} p95`, 13)}${padl(`${names[0]} over`, 13)}${padl(`${names[1]} over`, 13)}`];
  for (const m of METRICS) {
    const sa = stat(a, m), sb = stat(b, m);
    lines.push(`${pad(`${m.label} (${m.unit})`, 34)}${padl(fmt(sa.max), 13)}${padl(fmt(sb.max), 13)}${padl(fmt(sa.p95), 13)}${padl(fmt(sb.p95), 13)}${padl(sa.over, 13)}${padl(sb.over, 13)}`);
  }
  return lines.join('\n');
}
