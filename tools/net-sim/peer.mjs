// One side of a simulated online fight, run as a child process by tools/net-sim.mjs: the real createFight with a fake transport
// whose messages go to the parent (which delays, jitters and drops them) and the parent's keys come back in. Fight state lives at
// module level, so each side needs its own process.
import { installNodeEnv } from '../strike-harness/node-env.mjs';
installNodeEnv();
console.warn = () => {};
const role = process.argv[2];
const THREE = await import('three');
const { createFight } = await import('../../src/gameplay/fight.js');
const handlers = new Set(), closers = new Set();
const net = {
  role, open: true,
  send: (kind, msg) => process.send({ type: 'net', kind, msg }),
  onMessage: cb => (handlers.add(cb), () => handlers.delete(cb)),
  onClose: cb => (closers.add(cb), () => closers.delete(cb)),
};
const key = (type, code) => { const e = new Event(type); e.code = code; e.repeat = false; e.preventDefault = () => {}; window.dispatchEvent(e); };
process.on('message', m => {
  if (m.type === 'net') for (const h of handlers) h(m.kind, m.msg);
  else if (m.type === 'key') key(m.down ? 'keydown' : 'keyup', m.code);
  else if (m.type === 'close') for (const c of closers) c();
  else if (m.type === 'stop') process.exit(0);
});
const fight = createFight({ scene: new THREE.Scene(), net });
while (fight.getState().phase === 'loading') await new Promise(r => setTimeout(r, 25));
const P = new THREE.Vector3();
const where = f => { f.root.updateMatrixWorld(true); return [f.bones.Hips, f.bones.LeftHand, f.bones.RightHand].flatMap(b => b.getWorldPosition(P).toArray().map(v => Math.round(v * 1000) / 1000)); };
let last = performance.now();
process.send({ type: 'ready' });
setInterval(() => {
  const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
  fight.update(dt);
  const fs = window.cageRivals.fighters();
  if (fs.length === 2) process.send({ type: 'frame', fighters: fs.map(where), st: { phase: fight.getState().phase, hp: fight.getState().fighters.map(f => Math.round(f.health * 10) / 10) } });
}, 1000 / 60);
