// The referee's hands while he stands, walks round the fight and watches a downed fighter (src/arena/referee-body.js,
// poses in referee-poses.js): they rest low, like a man's who is only walking and watching, and they do not shake.
//
// What went wrong: his hands were held up in front of him at chest height (the old observe pose, 25 cm over the pelvis),
// and the whole upper body, the hands with it, shook 4.7 times a second. The idle clip's settled end is only 0.1 s long
// and was played back and forth, so the torso went to and fro at 1 / (2 x 0.107 s). He is now held on that last frame,
// and what moves him is slow and made in code. The numbers come from tools/strike-harness/referee-probe.mjs, which runs
// the real body headless and measures the hands in his own frame (walking and turning round the cage are not hand motion).
//
// The bounds are set from the measured values (before the fix / after, at 30, 60 and 144 fps, millimetres):
//   hand over pelvis, highest      stand 10 / 10   observe 254 / -3   walking 249 / 6   watch 105 / -1
//   hand step per frame at 60 fps  stand 3.0 / 0.5   observe 6.7 / 0.5   watch 6.6 / 0.2   walking 9.5 / 19.6 (the arms now swing)
//   3.5-9 Hz rms                   stand 4.7 / 0   observe 11.6 / 0   watch 11.4 / 0
//   walking, off the stride        9.4 / 0.4
// and the same after the fix at every frame rate.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { STATES, holdPose, loadBody, measureAll } from '../strike-harness/referee-probe.mjs';

const RATES = [30, 60, 144];
const STILL = ['stand', 'observe', 'observe-turn', 'watch'];
const MM = 0.001;

let loaded;
const measured = new Map(); // fps -> { state: result }
before(async () => {
  loaded = await loadBody();
  for (const fps of RATES) measured.set(fps, Object.fromEntries(measureAll(loaded, fps).map((r) => [r.name, r])));
});
after(() => loaded?.body.dispose());

const hands = (r) => [r.Left, r.Right];
const at = (fps, state) => measured.get(fps)[state];

test('his hands hang by his sides, not held up: never more than 12 cm over the pelvis while he stands, watches or walks', () => {
  for (const fps of RATES) {
    for (const name of Object.keys(STATES)) {
      const r = at(fps, name);
      for (const h of hands(r)) {
        // The neck is 56 cm over the pelvis, the chest about 35: the old pose put the hands at 25 cm, the new one at the hip.
        assert.ok(h.aboveHips <= 0.12, `${name} at ${fps} fps: a hand is ${(h.aboveHips * 100).toFixed(0)} cm over the pelvis`);
      }
    }
  }
});

test('his hands do not jump from frame to frame at 30, 60 and 144 fps', () => {
  for (const fps of RATES) {
    for (const name of Object.keys(STATES)) {
      const r = at(fps, name);
      // Standing and watching a hand moves less than 10 cm a second; walking it swings, about 1.2 m/s, never more than 1.6.
      const limit = (STILL.includes(name) ? 0.1 : 1.6) / fps;
      for (const h of hands(r)) assert.ok(h.step <= limit, `${name} at ${fps} fps: a hand moved ${(h.step / MM).toFixed(2)} mm in one frame (${h.speed.toFixed(2)} m/s)`);
    }
  }
});

test('his hands do not shake: nothing between 3.5 and 9 Hz while he is still, nothing but the stride while he walks', () => {
  for (const fps of RATES) {
    for (const name of STILL) {
      for (const h of hands(at(fps, name))) {
        assert.ok(h.tremor.rms <= 0.5 * MM, `${name} at ${fps} fps: 3.5-9 Hz motion of ${(h.tremor.rms / MM).toFixed(2)} mm rms (the idle's 4.7 Hz shake)`);
        assert.ok(h.tremor.line <= 0.5 * MM, `${name} at ${fps} fps: a ${(h.tremor.line / MM).toFixed(2)} mm line in 3.5-9 Hz`);
        assert.ok(h.acceleration <= 1, `${name} at ${fps} fps: a hand accelerates at ${h.acceleration.toFixed(1)} m/s2 (a kink: it grows with the frame rate)`);
      }
    }
    for (const h of hands(at(fps, 'observe-walk'))) {
      // His hands follow the stride (the swing, the shoulders' bob); what is left once that is fitted is shake.
      assert.ok(h.shake.rms <= 1.5 * MM, `walking at ${fps} fps: ${(h.shake.rms / MM).toFixed(2)} mm of hand motion that does not repeat with the stride`);
      assert.ok(h.acceleration <= 30, `walking at ${fps} fps: a hand accelerates at ${h.acceleration.toFixed(1)} m/s2`);
    }
  }
});

test('his hands do the same at every frame rate', () => {
  for (const name of Object.keys(STATES)) {
    const speeds = RATES.map((fps) => at(fps, name).Left.speed);
    const spread = Math.max(...speeds) - Math.min(...speeds);
    assert.ok(spread <= 0.15, `${name}: hand speed ${speeds.map((v) => v.toFixed(2)).join(', ')} m/s at 30, 60 and 144 fps`);
    const accelerations = RATES.map((fps) => at(fps, name).Left.acceleration);
    assert.ok(Math.max(...accelerations) - Math.min(...accelerations) <= 3, `${name}: acceleration ${accelerations.map((v) => v.toFixed(1)).join(', ')} m/s2 at 30, 60 and 144 fps`);
  }
});

// The cues are still arm poses of their own: measured in his frame, relative to the pelvis, his right hand at -x.
test('the signals still read: opening signal and chop, arms out to part them, wave-off, draw', () => {
  const pose = (name) => holdPose(loaded, name);
  const start = pose('start');
  assert.ok(start.Right.x <= -0.4 && start.Right.y > -0.1 && start.Right.y < 0.3 && start.Right.z > 0.1, `start: the right arm points out and down at about 45 degrees (${start.Right.toArray().map((v) => v.toFixed(2))})`);
  const chop = pose('chop');
  assert.ok(chop.Right.y >= chop.shoulder.y - 0.1 && chop.Right.x <= -0.5, `chop: the right arm level with the shoulder (hand ${chop.Right.y.toFixed(2)}, shoulder ${chop.shoulder.y.toFixed(2)})`);
  const separate = pose('separate');
  for (const h of hands(separate)) assert.ok(h.z >= 0.35 && h.y >= 0.3 && h.y <= 0.7, `separate: both arms out in front at chest height (${h.toArray().map((v) => v.toFixed(2))})`);
  const cross = pose('waveCross');
  for (const h of hands(cross)) assert.ok(h.y > cross.neck.y && Math.abs(h.x) < 0.3, `waveCross: the hands cross above the head (${h.toArray().map((v) => v.toFixed(2))})`);
  const open = pose('waveOpen');
  for (const h of hands(open)) assert.ok(h.y > 0.55 && Math.abs(h.x) > 0.5, `waveOpen: the arms wide and high (${h.toArray().map((v) => v.toFixed(2))})`);
  const draw = pose('draw');
  for (const h of hands(draw)) assert.ok(Math.abs(h.x) > 0.6 && h.y > 0.35 && h.y < 0.65, `draw: both arms out to the sides (${h.toArray().map((v) => v.toFixed(2))})`);
  const observe = pose('observe');
  assert.ok(chop.Right.y - observe.Right.y > 0.3, 'the chop lifts the arm well above the walking arm');
});

// The referee himself: his facing turns without jerks while he follows a fight (a critically damped turn with a
// margin on when he faces where he walks), at 30, 60 and 144 fps. Before, his turn rate changed by 5.6 to 6.2 rad/s in
// a single frame (170, 330 and 900 rad/s2 at 30, 60 and 144 fps: a snap to the 4.5 rad/s limit and back); now it
// changes by 82, 113 and 157 rad/s2 at most.
test('the referee turns smoothly while he follows a fight, at 30, 60 and 144 fps', async () => {
  const { createReferee } = await import('../../src/arena/referee.js');
  const spawns = [{ x: -2.17, z: 2.17 }, { x: 2.17, z: -2.17 }];
  const arena = { bounds: { inradius: 4.37, floorY: 0 }, spawnPoints: { red: spawns[0], blue: spawns[1] } };
  const a0 = Math.atan2(spawns[0].z, spawns[0].x);
  const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k });
  // The preview's fight: in from the corners, then circling, with the footwork of a fight (in, out and aside).
  const fighters = (t) => {
    const circle = (time) => {
      const a = a0 + 0.45 * time;
      return [{ x: Math.cos(a) * 0.8, z: Math.sin(a) * 0.8 }, { x: -Math.cos(a) * 0.8, z: -Math.sin(a) * 0.8 }];
    };
    let f;
    if (t < 1.6) f = spawns.map((p) => ({ ...p }));
    else if (t < 4.1) f = circle(0).map((p, i) => lerp(spawns[i], p, (t - 1.6) / 2.5));
    else f = circle(t - 4.1);
    if (t > 4.1) f = f.map((p, i) => ({ x: p.x + 0.18 * Math.sin(t * 5.1 + i * 2) + 0.07 * Math.sin(t * 11.3 + i), z: p.z + 0.18 * Math.sin(t * 4.3 + i * 1.3) + 0.07 * Math.cos(t * 9.7 + i) }));
    return f.map((p) => ({ ...p, down: false }));
  };
  for (const fps of RATES) {
    const referee = createReferee({ arena, figure: 'kit', tier: 'high' });
    try {
      await referee.ready;
      assert.equal(referee.figure, 'kit', 'the character body loads');
      referee.reset();
      const dt = 1 / fps;
      let last = referee.group.rotation.y;
      let rate = 0;
      let worst = 0;
      let when = 0;
      for (let i = 0; i < 16 * fps; i++) {
        referee.update(dt, { phase: 'fight', fighters: fighters(i * dt), camera: { x: 0, z: 5.57 }, knockdown: null, winner: null });
        const yaw = referee.group.rotation.y;
        const w = Math.atan2(Math.sin(yaw - last), Math.cos(yaw - last)) / dt;
        if (i > 1 && Math.abs(w - rate) / dt > worst) { worst = Math.abs(w - rate) / dt; when = i * dt; }
        rate = w;
        last = yaw;
      }
      assert.ok(worst <= 200, `${fps} fps: his turning rate changed at ${worst.toFixed(0)} rad/s2 at ${when.toFixed(2)} s`);
    } finally { referee.dispose(); }
  }
});
