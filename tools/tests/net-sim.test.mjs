// An online fight between two real fights (host and guest, one process each) over a simulated bad network (tools/net-sim.mjs):
// the guest's jab key reaches the host and its fighter throws it, the guest sees it within a bounded time, the guest's picture
// does not freeze, and both sides agree on health.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate } from '../net-sim.mjs';

test('a fight over 80 ms round trip, 15 ms jitter and 3 percent snapshot loss: every jab shows, nothing freezes, health agrees', async () => {
  const r = await simulate({ rtt: 80, jitter: 15, loss: 3, presses: 3, quiet: true });
  assert.equal(r.detected, '3/3', 'every jab showed on the guest');
  assert.ok(r.guestMs < 420, `the jab shows on the guest after ${r.guestMs.toFixed(0)} ms`);
  assert.ok(r.addedMs < 220, `the guest sees it ${r.addedMs.toFixed(0)} ms after the host does`);
  assert.ok(r.pictureGapMax < 300, `the guest's picture stood still for up to ${r.pictureGapMax.toFixed(0)} ms`);
  assert.ok(r.snapsPerSecond > 24, `${r.snapsPerSecond.toFixed(1)} snapshots a second`);
  assert.ok(r.healthAgrees, 'host and guest show the same health');
});
