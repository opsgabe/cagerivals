// Before and after: two harness row files (same seed and grid) side by side, so a fix shows up as counts.
import { countBy, refusalCounts } from './report.mjs';

const pct = (n, total) => `${(100 * n / Math.max(1, total)).toFixed(1)}%`;
const column = (n, total) => `${String(n).padStart(7)} ${pct(n, total).padStart(6)}`;

export function compareRows(before, after) {
  const lines = [`presses: before ${before.length}, after ${after.length}`, '', 'result                          before            after'];
  const table = (rowsKey, label) => {
    const b = countBy(before, rowsKey), a = countBy(after, rowsKey);
    const keys = [...new Set([...b.keys(), ...a.keys()])].sort((x, y) => (b.get(y) ?? 0) + (a.get(y) ?? 0) - (b.get(x) ?? 0) - (a.get(x) ?? 0));
    for (const k of keys) lines.push(`${String(k).padEnd(30)}  ${column(b.get(k) ?? 0, before.length)}  ${column(a.get(k) ?? 0, after.length)}`);
    if (label) lines.push('');
  };
  table('result', true);
  lines.push('result:reason', '');
  table(r => `${r.result}:${r.reason}`, true);
  const second = rows => rows.filter(r => r.press === 2);
  const lost = rows => second(rows).filter(r => r.result === 'NO_START' && r.reason !== 'opponent_down' && r.reason !== 'buffer_replaced');
  const started = rows => second(rows).filter(r => r.result !== 'NO_START');
  lines.push('second presses (a press inside the lockout of the first)', '');
  lines.push(`  total                         ${column(second(before).length, second(before).length)}  ${column(second(after).length, second(after).length)}`);
  lines.push(`  came out                      ${column(started(before).length, second(before).length)}  ${column(started(after).length, second(after).length)}`);
  lines.push(`  lost (NO_START, not a down opponent, not replaced)  ${column(lost(before).length, second(before).length)}  ${column(lost(after).length, second(after).length)}`);
  const b = refusalCounts(before), a = refusalCounts(after);
  lines.push('', 'NO_START bookkeeping (before: the fight sent no refusal messages at all)');
  lines.push(`  NO_START rows                 ${b.noStart}  ${a.noStart}`);
  lines.push(`  without a logged reason       ${b.withoutReason}  ${a.withoutReason}`);
  lines.push(`  refusals                      ${b.refused}  ${a.refused}`);
  lines.push(`  refusals without a message    ${b.withoutMessage}  ${a.withoutMessage}   (after: ${a.rateLimited} of them hidden by the rate limit because the same message was already up)`);
  lines.push(`  presses voided by a read      ${before.filter(r => r.result === 'COUNTERED').length}  ${after.filter(r => r.result === 'COUNTERED').length}`);
  lines.push(`  became a counter instead      ${before.filter(r => r.reason === 'became_counter').length}  ${after.filter(r => r.reason === 'became_counter').length}`);
  lines.push(`  strikes finished past their hit time (traded)  ${before.filter(r => r.traded).length}  ${after.filter(r => r.traded).length}`);
  return lines.join('\n');
}
