// Runs scripted fights against the real createFight (src/gameplay/fight.js) in node and measures every frame on the visible
// fighters (body-model.mjs): limbs through the other fighter, arms through their own body, bones past the fence, pose pops
// and planted-foot slide. Time moves in fixed 1/60 s steps; Math.random is seeded per scenario, so a run repeats exactly.
import { createRunner } from '../strike-harness/runner.mjs';
import { mulberry32 } from '../strike-harness/grid.mjs';
import { buildBodyModel } from './body-model.mjs';
import { DEG, deepest, quatAngle } from './metrics.mjs';

// The real cage as the arena reports it: bounds.inradius is 0.2 m inside the fence panels (inradius 4.57).
export const CAGE_ARENA = { bounds: { shape: 'octagon', inradius: 4.37, floorY: 0 } };
export const FENCE = CAGE_ARENA.bounds.inradius + 0.2;
const ROOT_LIMIT = FENCE - 0.47; // fight.js LIMIT: where a root may stand

export const LIMB_REGIONS = ['forearmL', 'forearmR', 'upperArmL', 'upperArmR', 'handL', 'handR', 'gloveL', 'gloveR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'];
const BODY_REGIONS = ['torso', 'head'];
const SELF_REGIONS = ['forearmL', 'forearmR', 'handL', 'handR', 'gloveL', 'gloveR'];
const SELF_BOXES = new Set(['chest', 'abdomen', 'head', 'neck']);
const FENCE_REGIONS = ['handL', 'handR', 'gloveL', 'gloveR', 'footL', 'footR', 'head'];
const FENCE_JOINTS = ['LeftForeArm', 'RightForeArm', 'LeftLeg', 'RightLeg']; // elbows and knees (driver rig joints)
const FINGER = /Hand(Thumb|Index|Middle|Ring|Pinky)|Toe|Eye|Jaw/;
// The visible skin that lands for each striker (fight.js MOVES limb): a kick lands with the foot or the shin above it, a knee with the
// knee's shin and thigh. Its gap to the other fighter's skin on the frame a hit registers is what the player sees in the hit-stop.
const STRIKE_SKIN = { LeftHand: ['gloveL'], RightHand: ['gloveR'], LeftFoot: ['footL', 'shinL'], RightFoot: ['footR', 'shinR'],
  LeftForeArm: ['forearmL'], RightForeArm: ['forearmR'], LeftLeg: ['shinL', 'thighL'], RightLeg: ['shinR', 'thighR'] };
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;

const cageDepth = (x, z) => {
  let out = -Infinity;
  for (let k = 0; k < 8; k++) out = Math.max(out, x * Math.cos((k * Math.PI) / 4) + z * Math.sin((k * Math.PI) / 4));
  return out;
};

// The skin each body capsule is fitted to, for capping how deep a point is by its distance to the nearest skin vertex.
export const SKIN_OF = { head: ['head', 'neck'], neck: ['head', 'neck'], chest: ['torso', 'shoulderL', 'shoulderR'], abdomen: ['torso'], shoulders: ['torso', 'shoulderL', 'shoulderR'] };
const STRIKES = ['jab', 'cross', 'hook', 'rearHook', 'uppercut', 'overhand', 'bodyJab', 'bodyCross', 'bodyHook', 'leadElbow', 'rearElbow', 'knee', 'leadKnee',
  'bodyKick', 'headKick', 'thighKick', 'calfKick', 'frontKick', 'spinKick'];
const STRIKES_REDUCED = ['jab', 'cross', 'hook', 'uppercut', 'leadElbow', 'knee', 'bodyKick', 'headKick', 'frontKick', 'spinKick'];

export async function openLab({ fighters, variety = 'off', contact = 'on', without = '' } = {}) {
  const runner = await createRunner({ arena: CAGE_ARENA, ...(fighters ? { fighters } : {}) });
  const { hooks, fight, lab, you, cpu } = runner;
  const on = variety === 'on';
  hooks.variety.on = on; hooks.variety.strikes = on; hooks.footwork.circle = on ? 0.5 : 0;
  if (contact === 'off' && hooks.contact) for (const k of Object.keys(hooks.contact)) hooks.contact[k] = false; // the passes the contact work added
  for (const k of String(without).split(',').filter(Boolean)) { if (k in hooks.contact) hooks.contact[k] = false; else if (hooks.alive && k in hooks.alive) hooks.alive[k] = false; } // single passes: --without inertia,pops,defence
  const THREE = await import('three');
  const hit = await import('../../src/gameplay/hitboxes.js');
  const fs = [you, cpu];
  const models = fs.map(f => buildBodyModel(THREE, f, hit));
  const buf = Array.from({ length: 2 }, () => new Float32Array(400 * 3));
  const dt = lab.dt;

  // ---- per-fighter tracking between frames
  const track = fs.map(f => ({ quats: null, hip: null, foot: [null, null], planted: [false, false], current: null, move: null, switchAt: -99, switchWhat: null, boneNames: [] }));
  const pairs = fs.map(f => f.retargeter.pairs.filter(p => !FINGER.test(p.src.name)));
  const resetTracking = () => track.forEach(t => { t.hipW = null; t.hipStep = null; t.quats = null; t.hip = null; t.foot = [null, null]; t.planted = [false, false]; t.current = null; t.move = null; t.switchAt = -99; });
  const stateOf = f => {
    if (f.ragdoll || f.koFall || f.ko) return 'knockout';
    if (f.ground) return 'ground';
    if (f.defence) return 'defending';
    if (f.pair || /^td/.test(f.move?.anim ?? '')) return 'takedown';
    if (/^(getUp|standUp)$/.test(f.move?.anim ?? '')) return 'getting up';
    if (f.down) return 'down';
    if (f.move?.limb) return 'striking';
    if (f.move) return 'hit';
    return f.locomotion ? 'moving' : 'standing';
  };

  const calibrate = () => {
    lab.prepare({ seed: 1, range: 1.4, practice: 'still' });
    return models.map(m => m.calibrate());
  };

  let stamp = 0;
  const hits = []; // [fighter, limb] of the hits registered this frame (play sets the trace)
  function measureFrame(sc, t) {
    const rows = [];
    stamp++;
    for (const f of fs) f.root.updateMatrixWorld(true);
    const caps = models.map(m => m.capsules());
    const d = Math.hypot(cpu.root.position.x - you.root.position.x, cpu.root.position.z - you.root.position.z);
    for (let w = 0; w < 2; w++) {
      const f = fs[w], o = fs[1 - w], m = models[w], T = track[w];
      const row = { s: sc.id, g: sc.group, t, who: w, st: stateOf(f), clip: f.current, mv: f.move?.anim ?? null, d: r2(d) };
      row.fence = Math.max(0, cageDepth(f.root.position.x, f.root.position.z) - (ROOT_LIMIT - 0.8)) > 0;

      // a. limbs into the other fighter's body, and body into body. The fitted capsule says whether a point is inside; how deep is
      // then capped by its distance to the nearest skin vertex, so a point at the edge of the ellipse is not over-counted.
      const pointOf = (b) => [buf[0][b.i * 3], buf[0][b.i * 3 + 1], buf[0][b.i * 3 + 2]];
      const worst = (regions, target, targetModel, label) => {
        let best = { depth: -Infinity };
        for (const region of regions) {
          if (!m.has(region)) continue;
          const n = m.points(region, buf[0]), r = deepest(buf[0], n, target);
          if (r.depth > 0.003) { // possibly inside: tighten it against the skin
            const pt = pointOf(r), skin = targetModel.skinDistance(SKIN_OF[target[r.c].name], pt, stamp);
            r.depth = Math.min(r.depth, skin);
          }
          if (r.depth > best.depth) best = { depth: r.depth, at: `${region}>${target[r.c].name}` };
        }
        return { cm: r1(Math.max(0, best.depth * 100)), at: best.at };
      };
      row.x = worst(LIMB_REGIONS, caps[1 - w], models[1 - w]);
      row.b = worst(BODY_REGIONS, caps[1 - w], models[1 - w]);

      // b. own arm into own chest, belly or head
      row.self = worst(SELF_REGIONS, caps[w].filter(c => SELF_BOXES.has(c.name)), m);

      // c. bones past the fence (hands, elbows, knees, feet, head)
      let out = { cm: -Infinity };
      const check = (x, z, at) => { const cm = (cageDepth(x, z) - FENCE) * 100; if (cm > out.cm) out = { cm, at }; };
      for (const region of FENCE_REGIONS) {
        if (!m.has(region)) continue;
        const n = m.points(region, buf[1]);
        for (let i = 0; i < n; i++) check(buf[1][i * 3], buf[1][i * 3 + 2], region);
      }
      const p = new THREE_V();
      for (const j of FENCE_JOINTS) { f.bones[j].getWorldPosition(p); check(p.x, p.z, j); }
      row.fn = { cm: r1(Math.max(0, out.cm)), at: out.at };

      // d. pops: the largest joint rotation change this frame and the hips' jump in the root's frame
      const cur = pairs[w];
      if (T.quats) {
        let maxA = 0, bone = '';
        cur.forEach((pr, i) => { const a = quatAngle(pr.dst.quaternion, T.quats[i]); if (a > maxA) { maxA = a; bone = pr.src.name.replace(/^mixamorig:?/, ''); } });
        const what = t - T.switchAt <= 2 ? T.switchWhat : 'continuous';
        row.pop = { deg: r1(maxA * DEG), bone, cause: what };
        const hip = f.root.worldToLocal(f.bones.Hips.getWorldPosition(p).clone());
        row.hip = r1(hip.distanceTo(T.hip) * 100);
      }
      T.quats = cur.map(pr => ({ x: pr.dst.quaternion.x, y: pr.dst.quaternion.y, z: pr.dst.quaternion.z, w: pr.dst.quaternion.w }));
      T.hip = f.root.worldToLocal(f.bones.Hips.getWorldPosition(p).clone());
      // the hips' snap in the world: how much this frame's step differs from the last one (a root handover does not count, a pop does)
      const hw = f.bones.Hips.getWorldPosition(p).clone();
      if (T.hipW) { const step = hw.clone().sub(T.hipW); if (T.hipStep) row.hw = r1(step.distanceTo(T.hipStep) * 100); T.hipStep = step; }
      T.hipW = hw;
      const key = `${f.current}|${f.move?.anim ?? ''}`;
      if (T.current !== null && key !== T.current) { T.switchAt = t; T.switchWhat = `${T.current}>${key}`; }
      T.current = key;

      // e. a planted foot that moves: its ankle and its ball both (a foot turning on either one is a pivot, not a slide)
      let slide = 0;
      ['left', 'right'].forEach((side, k) => {
        const foot = f.feet[side], S = side === 'left' ? 'Left' : 'Right';
        const pos = [f.bones[`${S}Foot`].getWorldPosition(new THREE_V()), f.bones[`${S}ToeBase`].getWorldPosition(new THREE_V())];
        const planted = foot.weight > 0.95 && !!foot.lock && !foot.step && !f.ko && !f.down;
        if (planted && T.planted[k] && T.foot[k]) slide = Math.max(slide, Math.min(...pos.map((p, i) => Math.hypot(p.x - T.foot[k][i].x, p.z - T.foot[k][i].z))) * 100);
        T.planted[k] = planted; T.foot[k] = pos;
      });
      row.sl = r1(slide);

      // f. air between the striking skin and the other fighter's skin on the frame a hit registers (min over every vertex of the
      // striking skin: the 70 sampled points missed the one touching, and read 1.7 cm for a shin 0.9 cm off the belly)
      for (const [who, limb] of hits) {
        if (who !== w || !STRIKE_SKIN[limb]) continue;
        const target = Object.keys(models[1 - w].regions).filter(n => n !== 'other');
        let gap = Infinity, at = '';
        for (const region of STRIKE_SKIN[limb]) {
          const all = new Float32Array((m.regions[region]?.all.length ?? 0) * 3), n = m.points(region, all, 'all');
          for (let i = 0; i < n; i++) {
            const d = models[1 - w].skinDistance(target, [all[i * 3], all[i * 3 + 1], all[i * 3 + 2]], stamp);
            if (d < gap) { gap = d; at = `${region} ${f.move?.anim ?? ''}`; }
          }
        }
        row.gap = { cm: r1(gap * 100), at };
      }
      rows.push(row);
    }
    return rows;
  }
  const THREE_V = THREE.Vector3;

  // Plays a scenario: setup (a seeded fresh fight), then `frames` measured frames, with drive(frame) called before each.
  function play(sc, out) {
    Math.random = mulberry32(sc.seed ?? 1);
    sc.setup();
    resetTracking();
    for (let i = 0; i < 2; i++) { fight.update(dt); measureFrame(sc, -1 - i); } // seeds the previous-frame state
    hooks.setTrace(ev => { if (ev.type === 'hit') hits.push([ev.fighter, fs[ev.fighter].move?.limb]); });
    const t0 = performance.now();
    for (let i = 0; i < sc.frames; i++) {
      sc.drive?.(i);
      hits.length = 0;
      fight.update(dt);
      for (const row of measureFrame(sc, i)) out.push(row);
    }
    hooks.setTrace(null); hits.length = 0;
    return performance.now() - t0;
  }

  // Plays a scenario up to a frame without measuring, for a picture of it (render.mjs).
  function replay(sc, frame) {
    Math.random = mulberry32(sc.seed ?? 1);
    sc.setup();
    resetTracking();
    for (let i = 0; i < 2; i++) fight.update(dt);
    for (let i = 0; i <= frame; i++) { sc.drive?.(i); fight.update(dt); }
  }

  return { runner, hooks, fight, lab, you, cpu, models, calibrate, play, replay, dt, THREE };
}

// ---------------------------------------------------------------- scenarios
export function buildScenarios(lab, { reduced = true, seed = 1 } = {}) {
  const { hooks, you, cpu } = lab;
  const L = lab.lab, send = L.send;
  const list = [];
  let n = 0;
  const add = (group, name, frames, setup, drive, extra = {}) => list.push({ id: `${group}:${name}`, group, frames, setup, drive, seed: seed * 1000 + (n++), ...extra });
  const secs = s => Math.round(s * 60);

  // Strikes at every range against a still, guarding and live opponent.
  const strikes = reduced ? STRIKES_REDUCED : STRIKES;
  const ranges = reduced ? [0.6, 0.9, 1.2] : [0.4, 0.6, 0.8, 1.0, 1.2, 1.4];
  for (const name of strikes) for (const range of ranges) for (const practice of [['still', 'still'], ['block', 'guard'], [null, 'live']]) {
    add('strike', `${name}@${range}/${practice[1]}`, secs(1.6),
      () => L.prepare({ seed: 1, range, practice: practice[0] }), i => { if (i === 0) hooks.startMove(you, name); });
  }
  // Takedowns each way, then the ground game, a mash to get up, and standing again.
  const td = (att, def, range, practice) => {
    const A = att === 'you' ? you : cpu, D = att === 'you' ? cpu : you;
    add('takedown', `${att}@${range}/${practice ?? 'live'}`, secs(10),
      () => L.prepare({ seed: 1, range, practice: practice ?? 'still' }),
      i => {
        if (i === 0) { const r = Math.random; Math.random = () => 0; hooks.attemptTakedown(A, D); Math.random = r; } // the shot always finishes
        if (i > secs(4.5) && i % 8 === 0) { hooks.groundMash(D); hooks.groundMash(A); hooks.mash(D); }
      });
  };
  for (const range of reduced ? [0.8, 1.0] : [0.7, 0.8, 0.9, 1.0, 1.1]) for (const att of ['you', 'cpu']) td(att, null, range, null);
  td('you', null, 0.9, 'block');
  // A takedown defended 0.1, 0.2, 0.4 and 0.6 s into the shot, each way: the exchange, then both back at distance.
  for (const t of [0.1, 0.2, 0.4, 0.6]) for (const att of ['you', 'cpu']) {
    const A = att === 'you' ? you : cpu, D = att === 'you' ? cpu : you;
    add('defended', `${att}@${t}`, secs(5), () => L.prepare({ seed: 1, range: 0.9, practice: 'still' }), i => {
      if (i === 0) { const r = Math.random; Math.random = () => 0; hooks.attemptTakedown(A, D); Math.random = r; }
      if (i === Math.round(t * 60)) hooks.defendShot(D, A);
    });
  }
  // Knockdowns, get-ups and a knockout.
  for (const [victim, name] of [[cpu, 'cpu'], [you, 'you']]) {
    add('knockdown', name, secs(7), () => L.prepare({ seed: 1, range: 1.0, practice: 'still' }), i => {
      if (i === 0) hooks.knockDown(victim, victim === cpu ? you : cpu);
      if (i > secs(1.5) && i % 6 === 0) hooks.mash(victim);
    });
  }
  add('knockout', 'cpu', secs(4), () => L.prepare({ seed: 1, range: 1.0, practice: 'still' }), i => { if (i === 0) hooks.knockOut(you, cpu, false, 1, 'ko'); });
  add('knockout', 'you', secs(4), () => L.prepare({ seed: 1, range: 1.0, practice: 'still' }), i => { if (i === 0) hooks.knockOut(cpu, you, false, 1, 'ko'); });
  // The fence: pinned against it, and strikes thrown there, at a flat and at a post.
  for (const [angle, label] of [[0, 'flat'], [Math.PI / 8, 'post']]) for (const who of ['you', 'cpu']) {
    add('fence', `${label}/${who}`, secs(9), () => {
      L.prepare({ seed: 1, range: 1.0, practice: null });
      const n = [Math.cos(angle), Math.sin(angle)], pinned = who === 'you' ? you : cpu, other = who === 'you' ? cpu : you;
      const at = (f, r) => f.root.position.set(n[0] * r, 0, n[1] * r);
      at(pinned, ROOT_LIMIT - 0.1); at(other, ROOT_LIMIT - 1.1);
      pinned.root.rotation.y = Math.atan2(other.root.position.x - pinned.root.position.x, other.root.position.z - pinned.root.position.z);
      other.root.rotation.y = pinned.root.rotation.y + Math.PI;
      for (const f of [you, cpu]) for (const foot of Object.values(f.feet)) { foot.lock = null; foot.step = null; } // as the game's own move to a spot does (toSpawn)
    }, i => {
      if (who === 'you') { if (i === 0) send('keydown', 'KeyS'); if (i === secs(2)) send('keyup', 'KeyS'); }
      const pool = reduced ? STRIKES_REDUCED : STRIKES;
      if (who === 'you' && i > secs(2) && i % secs(1.1) === 0) hooks.startMove(you, pool[Math.floor(Math.random() * pool.length)]);
    });
  }
  // A scripted player against the live CPU for a while: it closes to fighting range, throws a mix and shoots now and then.
  for (let k = 0; k < (reduced ? 3 : 10); k++) {
    add('fight', `bot${k}`, secs(reduced ? 20 : 60), () => L.prepare({ seed: 1, range: 2.0, practice: null }), i => {
      if (i % 15 !== 0) return;
      const d = L.dist();
      if (d > 1.05) send('keydown', 'KeyW'); else send('keyup', 'KeyW');
      if (you.down) { hooks.mash(you); return; }
      if (you.ground) { hooks.groundMash(you); return; }
      if (d < 1.2 && Math.random() < 0.5) {
        const r = Math.random();
        if (r < 0.08) hooks.attemptTakedown(you, cpu); else hooks.startMove(you, STRIKES[Math.floor(Math.random() * STRIKES.length)]);
      }
    });
  }
  return list;
}
