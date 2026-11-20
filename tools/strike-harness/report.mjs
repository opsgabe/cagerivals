// Counts and rankings over harness rows (plain data in, plain data out).
import { RESULTS } from './grid.mjs';

export const countBy = (rows, key) => {
  const map = new Map();
  for (const row of rows) { const k = typeof key === 'function' ? key(row) : row[key]; map.set(k, (map.get(k) ?? 0) + 1); }
  return map;
};
export const ranked = map => [...map.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));

// Reasons that are not a refusal the player can act on: the fight ended, the key was ignored (the break), the press
// was replaced by a newer one or cleared by a state change, or it became the counter asked for with X.
const NOT_A_REFUSAL = new Set(['over', 'ko', 'key_ignored', 'buffer_replaced', 'buffer_cleared', 'became_counter', 'no_trace']);
// Every NO_START has a logged reason; every refusal also has a message (or the rate limit hid a repeat of one).
export function refusalCounts(rows) {
  const noStart = rows.filter(r => r.result === 'NO_START');
  const refused = noStart.filter(r => !NOT_A_REFUSAL.has(r.reason));
  return {
    noStart: noStart.length,
    withoutReason: noStart.filter(r => !r.reason || r.reason === 'no_trace' || r.reason === 'key_ignored').length,
    refused: refused.length,
    withoutMessage: refused.filter(r => !r.message).length,
    rateLimited: refused.filter(r => r.message === 'rate_limited').length,
    lostBuffered: rows.filter(r => r.press === 2 && r.result === 'NO_START' && r.reason === 'buffer_expired').length,
  };
}
export function summarise(rows) {
  const byResult = countBy(rows, 'result');
  const byReason = countBy(rows, r => `${r.result}:${r.reason}`);
  const noStart = rows.filter(r => r.result === 'NO_START');
  return {
    total: rows.length,
    byResult: ranked(byResult),
    byReason: ranked(byReason),
    noStartReasons: ranked(countBy(noStart, 'reason')),
    refusals: refusalCounts(rows),
    unclassified: rows.filter(r => !RESULTS.includes(r.result)).length,
  };
}

const pct = (n, total) => `${(100 * n / Math.max(1, total)).toFixed(1)}%`;
export function formatSummary(s) {
  const lines = [`presses: ${s.total}`, '', 'results (ranked):'];
  for (const [k, n] of s.byResult) lines.push(`  ${String(n).padStart(7)}  ${pct(n, s.total).padStart(6)}  ${k}`);
  lines.push('', 'result:reason (ranked):');
  for (const [k, n] of s.byReason) lines.push(`  ${String(n).padStart(7)}  ${pct(n, s.total).padStart(6)}  ${k}`);
  const r = s.refusals;
  lines.push('', `NO_START: ${r.noStart}, without a logged reason: ${r.withoutReason}; refusals: ${r.refused}, without a message: ${r.withoutMessage} (${r.rateLimited} hidden by the rate limit); second presses lost to an expired buffer: ${r.lostBuffered}`);
  if (s.unclassified) lines.push('', `UNCLASSIFIED rows: ${s.unclassified}`);
  return lines.join('\n');
}
