// Inertialization (fight.js: startInertia, applyInertia): a clip switch adds the old pose's offset back and lets it decay, so the
// first frames of a strike turn the joints less than a plain switch does, the offset is gone within a second, the switch does not
// move the strike's own timing, and the passes can be turned off (window.cageRivals.contact.inertia).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRunner } from '../strike-harness/runner.mjs';

let runner, lab, hooks, you;
before(async () => { runner = await createRunner({ fps: 60 }); ({ lab, hooks, you } = runner); });
after(() => runner?.dispose());

// Largest joint turn in one frame over the first `frames` frames after throwing a jab from the stance.
function firstFrames(inertia, frames = 5) {
  hooks.contact.inertia = inertia;
  lab.prepare({ seed: 3, range: 0.8, practice: 'still' });
  const names = Object.keys(you.bones).filter(n => !/Hand(Thumb|Index|Middle|Ring|Pinky)|Toe|Eye|Jaw/.test(n));
  const prev = names.map(n => you.bones[n].quaternion.clone());
  hooks.startMove(you, 'jab');
  let worst = 0, hitAt = null;
  for (let i = 0; i < frames; i++) {
    lab.step();
    names.forEach((n, k) => { worst = Math.max(worst, prev[k].angleTo(you.bones[n].quaternion)); prev[k].copy(you.bones[n].quaternion); });
  }
  const live = !!you.inertia;
  for (let i = 0; i < 120 && hitAt === null; i++) { lab.step(); if (you.hitDone) hitAt = you.t; }
  lab.run(1);
  return { worst, live, hitAt, gone: !you.inertia };
}

test('a switch turns the joints less in its first frames, and the offset is gone within a second', () => {
  // 4 frames: about the same stretch of the jab as 5 before PUNCH_SPEED (1.15); after it the faster arm itself turns more than the switch
  const off = firstFrames(false, 4), on = firstFrames(true, 4);
  assert.equal(off.live, false, 'with the switch off nothing is added back');
  assert.ok(on.live, 'with it on an offset is decaying after the switch');
  assert.ok(on.worst <= off.worst + 1e-6, `largest turn ${(on.worst * 57.3).toFixed(1)} with, ${(off.worst * 57.3).toFixed(1)} without (degrees in a frame)`);
  assert.ok(on.gone, 'the offset has decayed away');
  hooks.contact.inertia = true;
});

test('the strike lands at the same moment with or without it', () => {
  const off = firstFrames(false), on = firstFrames(true);
  assert.ok(off.hitAt !== null && on.hitAt !== null, 'the jab resolved');
  assert.ok(Math.abs(on.hitAt - off.hitAt) < 1e-6, `${on.hitAt} against ${off.hitAt}`);
  hooks.contact.inertia = true;
});
