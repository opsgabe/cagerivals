// The referee at the result (QA finding J: he raised his own arm, a metre and a quarter from the winner's). The real fight and
// the real referee (the character body) run headless from a knockout (tools/strike-harness/referee-win-probe.mjs). Once he has
// stepped in and raised a hand, that hand holds the winner's wrist, as near as his 0.48 m arm reaches, whatever the winner's
// win clip does with his arms (hanging, then a double-bicep flex, then hanging again), and he stands on a side of the winner
// (not in front of him or behind), clear of both bodies. The fight's own spacing rules are in referee-spacing.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runResult } from '../strike-harness/referee-win-probe.mjs';

const REACH = 0.25; // metres: "about 0.25 m" of the winner's wrist
const stats = (frames, key) => Math.max(...frames.map((f) => f[key]));

// `youAt` and `cpuAt` are mat positions; the player (0) or the CPU (1) wins.
async function result({ winner, youAt, cpuAt }) {
  const res = await runResult({ seconds: 8, fps: 30, winner, youAt, cpuAt, every: 2 });
  res.done();
  const raised = res.frames.filter((f) => f.pose.startsWith('raise'));
  assert.ok(raised.length > 20, `he raised a hand (${raised.length} frames)`);
  // Once he has stepped in (he raises the hand on the way, and the arm takes a third of a second to settle on the wrist).
  const arrived = raised.find((f) => f.refToWinner <= 0.915);
  assert.ok(arrived, 'he stepped in beside the winner');
  return { frames: res.frames, settled: raised.filter((f) => f.t >= arrived.t + 0.3) };
}

for (const [name, setup] of [
  ['the player wins in the middle', { winner: 0, youAt: { x: 0, z: 0 }, cpuAt: { x: 0, z: 1.2 } }],
  ['the CPU wins off to a side', { winner: 1, youAt: { x: -1.4, z: -0.9 }, cpuAt: { x: 0.1, z: 0.3 } }],
]) {
  test(`result: ${name}, his raised hand is on the winner's wrist and he stands beside the winner`, async () => {
    const { settled } = await result(setup);
    assert.ok(settled.length > 15, `${settled.length} frames at the winner's side`);
    // The hand: the winner's wrist is the nearest of the two; the arm is straight out to it at the farthest (hanging wrists).
    assert.ok(stats(settled, 'handToHand') <= REACH, `his raised hand is ${stats(settled, 'handToHand')} m from the winner's wrist`);
    // He keeps 0.9 m or more off the winner (bodies touching) and well off the one on the mat, and the winner's arms (the flex)
    // do not reach him: no bone of the winner's comes within 0.4 m of his middle.
    const nearest = Math.min(...settled.map((f) => f.refToWinner));
    assert.ok(nearest >= 0.9 - 1e-6 && Math.max(...settled.map((f) => f.refToWinner)) <= 1.2, `${nearest} m from the winner`);
    assert.ok(Math.min(...settled.map((f) => f.refToWinnerBody)) >= 0.4, `${Math.min(...settled.map((f) => f.refToWinnerBody))} m from the winner's body`);
    assert.ok(Math.min(...settled.map((f) => f.refToLoserBody)) >= 1.0, `${Math.min(...settled.map((f) => f.refToLoserBody))} m from the loser's body`);
    assert.ok(Math.min(...settled.map((f) => f.refToLoser)) >= 1.2, 'and well off the loser');
    // At a side of the winner, not ahead of him or behind: within 25 degrees (and a little) of square to the way he faces.
    const worst = Math.max(...settled.map((f) => Math.abs(f.alongWinner)));
    assert.ok(worst <= Math.sin((25 * Math.PI) / 180) + 0.05, `${worst} of his distance is along the winner's facing`);
    // One hand, the same one throughout (he does not swap hands).
    assert.equal(new Set(settled.map((f) => f.raisedHand)).size, 1);
  });
}
