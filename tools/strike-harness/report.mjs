// Counts and rankings over harness rows (plain data in, plain data out).
import { RESULTS } from './grid.mjs';

export const countBy = (rows, key) => {
  const map = new Map();
  for (const row of rows) { const k = typeof key === 'function' ? key(row) : row[key]; map.set(k, (map.get(k) ?? 0) + 1); }
  return map;
};
export const ranked = map => [...map.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));

export function summarise(rows) {
  const byResult = countBy(rows, 'result');
  const byReason = countBy(rows, r => `${r.result}:${r.reason}`);
  const noStart = rows.filter(r => r.result === 'NO_START');
  return {
    total: rows.length,
    byResult: ranked(byResult),
    byReason: ranked(byReason),
    noStartReasons: ranked(countBy(noStart, 'reason')),
    unclassified: rows.filter(r => !RESULTS.includes(r.result)).length,
  };
}

const pct = (n, total) => `${(100 * n / Math.max(1, total)).toFixed(1)}%`;
export function formatSummary(s) {
  const lines = [`presses: ${s.total}`, '', 'results (ranked):'];
  for (const [k, n] of s.byResult) lines.push(`  ${String(n).padStart(7)}  ${pct(n, s.total).padStart(6)}  ${k}`);
  lines.push('', 'result:reason (ranked):');
  for (const [k, n] of s.byReason) lines.push(`  ${String(n).padStart(7)}  ${pct(n, s.total).padStart(6)}  ${k}`);
  if (s.unclassified) lines.push('', `UNCLASSIFIED rows: ${s.unclassified}`);
  return lines.join('\n');
}
