// Strike input rules, run on the real fight through the strike harness's lab (tools/strike-harness/runner.mjs):
// buffered presses start in the frame the move ends, cooldown and stamina refusals wait a little or say why, every
// refusal says so on screen, a punch key throws its punch in the opponent's wind-up unless X is held, an abandoned
// counter lets the strike through, a strike past its hit time finishes, presses while the CPU gets up wait for it,
// and the CPU's whiff punish is a rate per second.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRunner } from '../strike-harness/runner.mjs';

let runner, lab, hooks, you, cpu;
before(async () => {
  runner = await createRunner({ fps: 60 });
  ({ lab, hooks, you, cpu } = runner);
});
after(() => runner?.dispose());

const starts = trace => trace.filter(e => e.type === 'start');
const messages = page => page.filter(e => e.type === 'message' && e.text).map(e => e.text);

test('a buffered press starts in the frame the move ends, even a 0.1 s second press after a jab', () => {
  lab.prepare({ seed: 3, range: 0.8, practice: 'still' });
  const frames = [];
  const { trace } = lab.record(() => {
    lab.chord('jab');
    lab.step(lab.frames(0.1) - 1);
    lab.chord('cross'); // the jab is busy until about 0.4 s: the old buffer let this one die at 0.25 s
    for (let i = 0; i < lab.frames(1.2); i++) { lab.step(); frames.push(you.move?.anim ?? null); }
  });
  const s = starts(trace);
  assert.deepEqual(s.map(e => e.name), ['jab', 'cross']);
  assert.equal(s[1].buffered, true);
  assert.ok(!trace.some(e => e.type === 'queue-drop'), 'nothing was dropped');
  const first = frames.indexOf('cross');
  assert.ok(first > 0 && frames[first - 1] === 'jab', 'the cross follows the jab with no idle frame between');
});

test('a press that hits a cooldown about to end waits for it; one with a long cooldown is refused at once with a message', () => {
  lab.prepare({ seed: 3, range: 0.8, practice: 'still' });
  // overhand: 0.65 s long when it lands (PUNCH_SPEED), 1.0 s cooldown. A press at 0.45 s is busy (past the recovery cancel, which
  // does not open for a strike still cooling down), then meets 0.35 s of cooldown.
  const a = lab.record(() => {
    lab.chord('overhand');
    lab.run(0.45);
    lab.chord('overhand');
    lab.run(1.5);
  });
  const s = starts(a.trace);
  assert.equal(s.length, 2, 'the second overhand came out');
  assert.equal(s[1].buffered, true);
  assert.ok(s[1].t - s[0].t >= 1.0 - 1e-6, 'not before the cooldown ended');
  assert.deepEqual(messages(a.page).filter(t => /COOLDOWN/.test(t)), [], 'it started, so nothing was refused');

  // spin kick: 2.5 s cooldown. Pressed again 1.5 s later it has 1.0 s to go, which is too long to wait.
  lab.prepare({ seed: 3, range: 2.5, practice: 'still' });
  const b = lab.record(() => {
    lab.chord('spinKick');
    lab.run(1.6);
    lab.chord('spinKick');
    lab.run(0.1);
  });
  const refused = b.trace.find(e => e.type === 'no-start');
  assert.equal(refused?.reason, 'cooldown');
  assert.ok(messages(b.page).includes('COOLDOWN'));
});

test('a press refused for low stamina waits up to 0.4 s for it, then says so', () => {
  lab.prepare({ seed: 3, range: 2.5, practice: 'still' });
  you.stamina = 7; // the spin kick costs 16 and needs half of that
  const near = lab.record(() => { lab.chord('spinKick'); lab.run(0.5); });
  assert.equal(starts(near.trace).length, 1, '7 of the 8 needed comes back within a tenth of a second: it starts');
  assert.equal(starts(near.trace)[0].buffered, true);

  lab.prepare({ seed: 3, range: 2.5, practice: 'still' });
  you.stamina = 0.5; // 7.5 short: 0.47 s of standing regeneration, longer than the 0.4 s a refused press waits
  const far = lab.record(() => { lab.chord('spinKick'); lab.run(1); });
  assert.equal(starts(far.trace).length, 0);
  const drop = far.trace.find(e => e.type === 'queue-drop');
  assert.equal(drop?.reason, 'expired');
  assert.equal(drop?.cause, 'stamina');
  assert.ok(messages(far.page).includes('LOW STAMINA'));
});

test('every refusal says why, and the same reason is not repeated inside a second', () => {
  lab.prepare({ seed: 3, range: 2.5, practice: 'still' });
  you.exhausted = true; you.stamina = 0;
  const gassed = lab.record(() => { lab.chord('jab'); lab.run(0.3); lab.chord('jab'); lab.run(0.3); });
  assert.deepEqual(messages(gassed.page).filter(t => t === 'GASSED OUT!').length, 1, 'rate limited');
  const notices = gassed.trace.filter(e => e.type === 'notice');
  assert.deepEqual(notices.map(n => n.shown), [true, false]);

  lab.prepare({ seed: 3, range: 2.5, practice: 'still' });
  hooks.knockDown(cpu, you);
  cpu.down.cpuRate = 0;
  lab.run(0.2);
  const opp = lab.record(() => { lab.chord('jab'); lab.run(0.1); });
  assert.equal(opp.trace.find(e => e.type === 'no-start')?.reason, 'opponent_down');
  assert.ok(messages(opp.page).includes('OPPONENT DOWN'));

  lab.prepare({ seed: 3, range: 2.5, practice: 'still' });
  hooks.startMove(you, 'spinKick');
  lab.run(0.1);
  const late = lab.record(() => { lab.chord('jab'); lab.run(2); });
  assert.equal(starts(late.trace).length, 1, 'a press during a move starts when it ends');

  lab.prepare({ seed: 3, range: 2.5, practice: 'still' });
  you.cooldowns.jab = Infinity; // a cooldown far longer than a press waits
  const cd = lab.record(() => { lab.chord('jab'); lab.run(0.2); lab.chord('jab'); lab.run(1); lab.chord('jab'); });
  const shown = cd.trace.filter(e => e.type === 'notice' && e.reason === 'cooldown').map(e => e.shown);
  assert.deepEqual(shown, [true, false, true], 'the repeat inside a second stays quiet, a later one speaks again');
});

test('a dodge, a check and a takedown the player cannot start say why too', () => {
  lab.prepare({ seed: 3, range: 1.0, practice: 'still' });
  you.stamina = 1;
  const dodge = lab.record(() => { hooks.startDodge(you, 'left'); lab.run(0.02); });
  assert.ok(messages(dodge.page).includes('LOW STAMINA'));
  assert.equal(you.dodge, null);

  lab.prepare({ seed: 3, range: 1.0, practice: 'still' });
  you.cooldowns.takedown = Infinity;
  const td = lab.record(() => { hooks.attemptTakedown(you, cpu); lab.run(0.02); });
  assert.ok(messages(td.page).includes('COOLDOWN'));

  lab.prepare({ seed: 3, range: 1.0, practice: 'still' });
  you.cooldowns.check = Infinity;
  const check = lab.record(() => { hooks.startCheck(you); lab.run(0.02); });
  assert.ok(messages(check.page).includes('COOLDOWN'));
});

test('a punch key in the opponent wind-up throws the punch pressed; with X held it reads the strike and counters', () => {
  const setup = () => {
    lab.prepare({ seed: 5, range: 1.0, practice: 'still' });
    hooks.startMove(cpu, 'hook');
    lab.run(0.05);
  };
  setup();
  const plain = lab.record(() => { lab.chord('jab'); lab.run(0.02); });
  assert.deepEqual(starts(plain.trace).map(e => e.name), ['jab']);
  assert.ok(!plain.trace.some(e => e.type === 'counter'), 'no counter without the modifier');
  assert.equal(you.counter, null);

  setup();
  const read = lab.record(() => { lab.chord('jab', ['KeyX']); lab.run(0.02); });
  assert.equal(read.trace.filter(e => e.type === 'counter').length, 1, 'X held: it reads the hook');
  assert.equal(starts(read.trace).length, 0);
  assert.equal(read.trace.find(e => e.type === 'no-start')?.reason, 'became_counter');

  // X held but nothing to read: it is only a modifier, the jab goes out
  lab.prepare({ seed: 5, range: 1.0, practice: 'still' });
  const none = lab.record(() => { lab.chord('jab', ['KeyX']); lab.run(0.02); });
  assert.deepEqual(starts(none.trace).map(e => e.name), ['jab']);
});

test('countered is cleared when the counter is abandoned, and a strike is voided only by a dodge that is happening', () => {
  lab.prepare({ seed: 5, range: 1.0, practice: 'still' });
  hooks.startMove(cpu, 'hook');
  lab.run(0.05);
  const { trace } = lab.record(() => {
    lab.chord('jab', ['KeyX']);                 // reads the hook: its dodge is still 0.1 s away
    assert.equal(cpu.countered, cpu.moveId, 'the read strike is marked');
    hooks.startMove(you, 'jab');                // the player changes his mind before the dodge starts
    lab.run(0.02);
  });
  assert.ok(trace.some(e => e.type === 'counter-abandoned'));
  assert.equal(cpu.countered, null, 'the abandoned counter no longer voids the strike');
  assert.equal(you.counter, null);

  // the CPU does not abandon its own counter by starting something else: it is committed
  lab.prepare({ seed: 5, range: 0.7, practice: null });
  hooks.startMove(you, 'jab');
  assert.ok(hooks.startCounter(cpu, you), 'the CPU reads the jab');
  cpu.readMove = you.moveId;
  cpu.think = 0;                                // its next idea is due now: it would throw something
  let abandoned = false;
  hooks.setTrace(e => { if (e.type === 'counter-abandoned') abandoned = true; });
  lab.run(0.2);
  hooks.setTrace(null);
  assert.equal(abandoned, false, 'a pending counter is not cancelled by the think timer');
});

test('a strike already past its hit time finishes when its owner is hit: both jabs land', () => {
  lab.prepare({ seed: 9, range: 0.75, practice: 'still' });
  const { trace } = lab.record(() => {
    hooks.startMove(you, 'jab');
    hooks.startMove(cpu, 'jab');
    lab.run(0.6);
  });
  const hits = trace.filter(e => e.type === 'hit');
  assert.deepEqual(hits.map(h => h.fighter).sort(), [0, 1], 'each jab landed on the other');
  assert.ok(trace.some(e => e.type === 'trade'), 'the second one to resolve took the hit and kept its strike');
  assert.ok(!trace.some(e => e.type === 'replaced' && e.at >= 0.15), 'no strike past its hit time was replaced by a reaction');
});

test('presses while the CPU gets up wait for it instead of swinging through its immunity', () => {
  lab.prepare({ seed: 7, range: 0.8, practice: 'still' });
  hooks.knockDown(cpu, you);
  cpu.down.cpuRate = 0;
  while (cpu.down.t < 0.7) lab.step();
  for (let i = 0; i < 11; i++) hooks.mash(cpu);
  lab.step();
  assert.ok(!cpu.down && cpu.move?.immune, 'the CPU is getting up');
  const { trace } = lab.record(() => { lab.chord('jab'); lab.run(2.5); });
  const queued = trace.find(e => e.type === 'queued');
  assert.equal(queued?.cause, 'opponent_getting_up');
  const start = starts(trace)[0];
  assert.ok(start, 'the jab came out once the CPU was up');
  assert.equal(trace.some(e => e.type === 'outcome' && e.text === 'MISS' && e.t < start.t), false);
  assert.ok(!cpu.move?.immune);
});

test('the whiff punish is a rate per second: the same share of whiffs is punished within 0.1 s at 30, 60 and 144 fps', () => {
  const share = {};
  for (const fps of [30, 60, 144]) {
    runner.setFps(fps);
    let punished = 0;
    const N = 60;
    for (let i = 0; i < N; i++) {
      lab.prepare({ seed: 100 + i, range: 0.7, practice: 'block' });
      hooks.startMove(you, 'cross'); // a long, stuck-out whiff for the CPU to roll against
      you.whiff = 5;
      let t = 0;
      for (; t < 0.1 - 1e-9 && !cpu.move?.limb; t += lab.dt) lab.step();
      if (cpu.move?.limb) punished++;
    }
    share[fps] = punished / N;
  }
  runner.setFps(60);
  // 25% a frame at 60 fps is 17.3 a second: 1 - exp(-1.73) = 0.82 within 0.1 s, at every frame rate
  for (const [fps, v] of Object.entries(share)) assert.ok(Math.abs(v - 0.82) < 0.15, `${fps} fps: ${v}`);
});
