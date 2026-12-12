// The striking arm as drawn (fight.js: smoothStrikeArm): a hook thrown at range, whose clip carries the fist down by the hip while
// the IK lifts it to the head, flipped the lead arm half a turn in a frame. Its joints now turn at most POP.strike a frame (the
// drawn arm, with the body's own turn on top, well under a half turn), and with the passes off (window.cageRivals.contact.pops)
// the flip is still there, so this test sees it. Measured on the visible body (the skin's bones), not the hidden rig that drives it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRunner } from '../strike-harness/runner.mjs';

let runner, lab, hooks, you;
before(async () => { runner = await createRunner({ fps: 60 }); ({ lab, hooks, you } = runner); });
after(() => runner?.dispose());

// Largest world turn in one frame (degrees) of the visible lead arm's bones over a hook thrown at 1.2 m.
function hookArm(pops) {
  hooks.contact.pops = pops;
  lab.prepare({ seed: 1, range: 1.2, practice: 'still' });
  const drawn = you.retargeter.pairs.filter(p => /(^|:|mixamorig)Left(Arm|ForeArm|Hand)$/.test(p.src.name)).map(p => p.dst);
  assert.equal(drawn.length, 3, 'the visible arm has its three bones');
  const world = b => b.getWorldQuaternion(b.quaternion.clone());
  let prev = drawn.map(world), worst = 0;
  hooks.startMove(you, 'hook');
  for (let i = 0; i < 40; i++) {
    lab.step();
    const now = drawn.map(world);
    now.forEach((q, k) => { worst = Math.max(worst, prev[k].angleTo(q)); });
    prev = now;
  }
  hooks.contact.pops = true;
  return (worst * 180) / Math.PI;
}

test('a hook at range turns the drawn lead arm under 90 degrees a frame; without the pass it flips past 100', () => {
  const off = hookArm(false), on = hookArm(true);
  assert.ok(off > 100, `without the pass the arm flips (${off.toFixed(1)} degrees in a frame)`);
  assert.ok(on < 90, `with it the arm turns ${on.toFixed(1)} degrees in a frame at most`);
});
