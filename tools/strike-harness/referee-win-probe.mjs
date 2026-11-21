#!/usr/bin/env node
// Referee result probe: the real fight and the real referee (character body), headless, from a knockout through the
// result pose. Measures where the referee stands, which of his hands is up, and how far it is from the winner's wrist
// (the winner's own wrist nearest him), every frame, plus his clearance from both bodies.
//
//   node tools/strike-harness/referee-win-probe.mjs [seconds] [out.json]   default 10 s after the knockout
//
// The fight is a knockout of the CPU by the player; the camera is the fight's own broadcast camera. Hand positions are
// the wrist bones of the referee's hidden driver rig (the visible body is retargeted onto it) and of the fighters.
import { writeFileSync } from 'node:fs';
import { createRunner } from './runner.mjs';

const r2 = (v, n = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** n) / 10 ** n : null);
// The real cage with its spawn corners (as arena.js reports them), so the referee knows his way round it.
export const ARENA = {
  bounds: { shape: 'octagon', inradius: 4.37, floorY: 0 },
  spawnPoints: { red: { x: -2.17, z: 2.17 }, blue: { x: 2.17, z: -2.17 } },
};
const cfg = (body, weight) => ({
  name: 'W', body, skinTone: 'Tan', hair: 'Buzzed', hairColor: '#222222', beard: false, outfit: 'Fight shorts', height: '1.80', weight, shorts: '#c0182b', gloves: '#1a1a1a',
});

// Runs one result. `setup` places the fighters ({ youAt, cpuAt, youYaw, cpuYaw }); the CPU is knocked out by the player
// (winner 0) or the player by the CPU (winner 1). Returns { frames, winnerHands } with one row per frame.
export async function runResult({ seconds = 10, fps = 60, winner = 0, you: youConfig = cfg('Male', 'Middleweight'), cpu: cpuConfig = cfg('Male', 'Middleweight'),
  youAt = { x: 0, z: 0 }, cpuAt = { x: 0, z: 1.2 }, tier = 'high', every = 1 } = {}) {
  const runner = await createRunner({ fps, arena: ARENA, fighters: [youConfig, cpuConfig] });
  const THREE = await import('three');
  const { createReferee } = await import('../../src/arena/referee.js');
  const { hooks, fight, you, cpu, lab } = runner;
  const referee = createReferee({ arena: ARENA, tier });
  await referee.ready;
  const dt = lab.dt;
  hooks.setTrace(null); fight.reset(); hooks.resetClock();
  const unplant = () => { for (const f of [you, cpu]) for (const foot of Object.values(f.feet)) { foot.lock = null; foot.step = null; foot.weight = 1; foot.hasPrev = false; foot.vel.set(0, 0, 0); } };
  unplant();
  const faceTo = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
  you.root.position.set(youAt.x, 0, youAt.z); you.root.rotation.y = faceTo(youAt, cpuAt);
  cpu.root.position.set(cpuAt.x, 0, cpuAt.z); cpu.root.rotation.y = faceTo(cpuAt, youAt);
  hooks.setPractice('still');
  lab.run(0.5); unplant();
  referee.reset();
  referee.setVisible(true);
  const won = winner === 0 ? you : cpu;
  const lost = winner === 0 ? cpu : you;

  const bonesOf = (root) => { const out = {}; root.traverse((o) => { if (o.isBone) out[o.name.replace(/^mixamorig:?/, '')] = o; }); return out; };
  const refBones = bonesOf(referee.group.children[0].children[0]); // the driver rig
  const v = new THREE.Vector3();
  const at = (bone) => bone.getWorldPosition(new THREE.Vector3());
  const hands = (b) => ({ L: at(b.LeftHand), R: at(b.RightHand) });
  const dist3 = (a, b) => a.distanceTo(b);
  const horiz = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

  const view = () => {
    const state = fight.getState();
    return {
      phase: state.phase,
      fighters: state.fighters.map((f) => ({ x: f.x, z: f.z, down: Boolean(f.down), wrists: f.wrists ?? null })),
      knockdown: state.knockdown ?? null,
      winner: state.winner ?? null,
      roundJustStarted: false,
      roundJustEnded: false,
      camera: fight.camera,
      state,
    };
  };

  hooks.knockOut(won, lost, false, 1.2, 'ko');
  const frames = [];
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) {
    lab.step();
    const view1 = view();
    referee.update(dt, view1);
    if (i % every) continue;
    won.root.updateMatrixWorld(true);
    referee.group.updateMatrixWorld(true);
    const wb = won.bones, lb = lost.bones;
    const wh = hands(wb);
    const rh = hands(refBones);
    // The referee's raised hand is his higher one; the winner's wrist is the one nearest it.
    const up = rh.L.y >= rh.R.y ? 'L' : 'R';
    const raised = rh[up];
    const near = wh.L.distanceTo(raised) <= wh.R.distanceTo(raised) ? 'L' : 'R';
    const refPos = referee.position;
    const winRoot = won.root.position, loseRoot = lost.root.position;
    // Closest horizontal distance of his root to any bone of each fighter (the hands of the winner excepted: he holds the wrist).
    const nearest = (bones, skip = []) => Math.min(...Object.entries(bones).filter(([k]) => !skip.some((s) => k.includes(s))).map(([, b]) => horiz(refPos, b.getWorldPosition(v))));
    const skipHand = ['Hand', 'Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
    frames.push({
      t: r2(i * dt, 3), phase: view1.phase, act: referee.act, pose: referee.pose,
      ref: { x: r2(refPos.x), z: r2(refPos.z) },
      winner: { x: r2(winRoot.x), z: r2(winRoot.z) }, loser: { x: r2(loseRoot.x), z: r2(loseRoot.z) },
      raisedHand: up, raisedY: r2(raised.y), winnerWrist: near, handToHand: r2(dist3(raised, wh[near])),
      handToWinnerWrists: { L: r2(wh.L.distanceTo(raised)), R: r2(wh.R.distanceTo(raised)) },
      winnerWristY: { L: r2(wh.L.y), R: r2(wh.R.y) },
      refToWinner: r2(horiz(refPos, winRoot)), refToLoser: r2(horiz(refPos, loseRoot)),
      refToWinnerBody: r2(nearest(wb, skipHand)), refToLoserBody: r2(nearest(lb)),
      // Where he stands against the way the winner faces (his yaw): `alongWinner` is the share of the distance that is ahead of
      // him (negative: behind), 0 square to his side; `side` is the winner's own side he is on.
      alongWinner: r2(((refPos.x - winRoot.x) * Math.sin(won.root.rotation.y) + (refPos.z - winRoot.z) * Math.cos(won.root.rotation.y)) / (horiz(refPos, winRoot) || 1)),
      side: ((refPos.x - winRoot.x) * Math.cos(won.root.rotation.y) - (refPos.z - winRoot.z) * Math.sin(won.root.rotation.y)) >= 0 ? 'left' : 'right',
    });
  }
  const done = () => { referee.dispose(); runner.dispose(); };
  return { frames, done, referee, won, lost, fight, camera: fight.camera };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const [seconds, out] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const res = await runResult({ seconds: Number(seconds) || 10, every: 6 });
  for (const f of res.frames) console.log(JSON.stringify(f));
  if (out) writeFileSync(out, JSON.stringify(res.frames));
  res.done();
  process.exit(0);
}
