// The gym fighter's idle plan (src/arena/gym/idle-plan.js): bounce x3, warm-up x1, bounce x2, heavy bag x2, over and
// over, about 27.6 seconds; just the bounce with reduced motion; four taunts in rotation. Pure, so it is stepped here.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CLIPS, CROSSFADE, NOMINAL_SECONDS, TAUNTS, createIdlePlan, stepAt, tauntFor,
} from '../../src/arena/gym/idle-plan.js';

const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

describe('the plan', () => {
  const plan = createIdlePlan();

  test('four steps in the order of the spec, with the nominal lengths', () => {
    assert.deepEqual(plan.steps.map((s) => [s.clip, s.repeats]), [
      ['stance/Bouncing_Fight_Idle', 3], ['stance/Warming_Up', 1], ['stance/Bouncing_Fight_Idle', 2], ['punch/Punching_Bag', 2],
    ]);
    assert.ok(near(plan.steps[0].seconds, 2.97 * 3));
    assert.ok(near(plan.steps[1].seconds, 6.3));
    assert.ok(near(plan.steps[3].seconds, 3.23 * 2));
  });

  test('the loop is about 27.6 seconds (the spec says 37, its own table adds up to 27.6)', () => {
    assert.ok(near(plan.total, 2.97 * 5 + 6.3 + 3.23 * 2));
    assert.ok(plan.total > 27 && plan.total < 29, `total ${plan.total}`);
  });

  test('steps follow each other with no gap', () => {
    for (let i = 1; i < plan.steps.length; i++) assert.ok(near(plan.steps[i].start, plan.steps[i - 1].start + plan.steps[i - 1].seconds));
    assert.equal(plan.steps[0].start, 0);
  });

  test('stepAt names the step, the time into it and what comes next', () => {
    assert.deepEqual(
      { index: stepAt(plan, 0).index, clip: stepAt(plan, 0).clip, stepTime: stepAt(plan, 0).stepTime },
      { index: 0, clip: CLIPS.bounce, stepTime: 0 },
    );
    const inWarm = stepAt(plan, 9 + 1);
    assert.equal(inWarm.index, 1);
    assert.equal(inWarm.clip, CLIPS.warmUp);
    assert.ok(near(inWarm.stepTime, 10 - 8.91));
    assert.equal(inWarm.next, CLIPS.bounce);
    const inBag = stepAt(plan, plan.steps[3].start + 1);
    assert.equal(inBag.index, 3);
    assert.equal(inBag.clip, CLIPS.bag);
    assert.equal(inBag.next, CLIPS.bounce, 'back to the start');
    assert.ok(near(inBag.untilNext, plan.steps[3].seconds - 1));
  });

  test('it loops, and a moment on a boundary belongs to the step that starts there', () => {
    const at = plan.steps[2].start;
    assert.equal(stepAt(plan, at).index, 2);
    assert.equal(stepAt(plan, at + plan.total).index, 2);
    assert.equal(stepAt(plan, at + 5 * plan.total).index, 2);
    assert.equal(stepAt(plan, plan.total - 0.001).index, 3);
    assert.equal(stepAt(plan, plan.total).index, 0);
  });

  test('a negative or odd moment holds the start (a partner that has not begun yet)', () => {
    for (const t of [-1.1, -0.0001, Number.NaN, undefined, Infinity]) {
      const step = stepAt(plan, t);
      assert.equal(step.index, 0);
      assert.equal(step.stepTime, 0);
    }
  });

  test('every moment in a long walk lands in exactly one step, in order, cycle after cycle', () => {
    let last = -1;
    let cycles = 0;
    for (let t = 0; t < plan.total * 3; t += 0.05) {
      const { index } = stepAt(plan, t);
      if (index !== last) {
        assert.ok(index === (last + 1) % 4, `jumped from ${last} to ${index} at ${t}`);
        if (index === 0 && last === 3) cycles++;
        last = index;
      }
    }
    assert.equal(cycles, 2);
  });
});

describe('real clip lengths', () => {
  test('the lengths given replace the nominal ones', () => {
    const plan = createIdlePlan({ lengths: { [CLIPS.bounce]: 3, [CLIPS.warmUp]: 6 } });
    assert.ok(near(plan.steps[0].seconds, 9));
    assert.ok(near(plan.steps[1].seconds, 6));
    assert.ok(near(plan.steps[3].seconds, 3.23 * 2), 'a clip with no length given keeps the nominal');
  });

  test('a length that is not a positive number is ignored', () => {
    for (const bad of [0, -2, Number.NaN, 'long', null]) {
      const plan = createIdlePlan({ lengths: { [CLIPS.warmUp]: bad } });
      assert.ok(near(plan.steps[1].seconds, NOMINAL_SECONDS[CLIPS.warmUp]), String(bad));
    }
  });
});

describe('reduced motion', () => {
  const plan = createIdlePlan({ reduced: true });

  test('the plan is the bounce idle alone, at every moment', () => {
    assert.equal(plan.steps.length, 1);
    for (const t of [0, 3, 10, 100, 1e6]) assert.equal(stepAt(plan, t).clip, CLIPS.bounce);
  });
});

describe('taunts', () => {
  test('four, in the order Taunt, Fist pump, Chest thump, Battle cry, and each file is a stance clip', () => {
    assert.deepEqual([...TAUNTS], [
      'stance/Taunt', 'stance/Standing_Fist_Pump', 'stance/Standing_Taunt_Chest_Thump', 'stance/Standing_Taunt_Battlecry',
    ]);
  });

  test('they rotate, and a bad count is the first', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 8].map(tauntFor), [0, 1, 2, 3, 0, 1, 0].map((i) => TAUNTS[i]));
    for (const bad of [-1, 1.5, Number.NaN, undefined, '2']) assert.equal(tauntFor(bad), TAUNTS[0]);
  });

  test('every clip the plan or a taunt names has a nominal length, and the crossfade is a quarter second', () => {
    const named = [...createIdlePlan().steps.map((s) => s.clip), ...TAUNTS];
    for (const clip of named) assert.ok(NOMINAL_SECONDS[clip] > 0, clip);
    assert.equal(CROSSFADE, 0.25);
  });
});
