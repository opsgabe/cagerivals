// Follows both legs of both fighters frame by frame through one clip-harness scenario: the planter's state, how far the
// locked foot is from the hip against the leg's length, the knee angle, the foot's travel in the world and the biggest
// leg-bone turn in the frame. For finding why a leg pops or a planted foot slides (docs/clip-harness.md).
//   node tools/strike-harness/leg-probe.mjs <scenario id> [from frame] [to frame]
import { openLab, buildScenarios } from '../clip-harness/runner.mjs';

const [id, from = '0', to = '9999'] = process.argv.slice(2);
const lab = await openLab({ variety: 'off', without: process.env.WITHOUT ?? '' }); // WITHOUT=inertia,pops,... turns fight passes off
const sc = buildScenarios(lab, { reduced: false }).find(s => s.id === id);
if (!sc) throw new Error(`no scenario ${id}`);
const { THREE, fight, you, cpu, dt } = lab, V = () => new THREE.Vector3();
const LEG = { left: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], right: ['RightUpLeg', 'RightLeg', 'RightFoot'] };
const prev = new Map();
const deg = r => Math.round(r * 1800 / Math.PI) / 10, cm = m => Math.round(m * 1000) / 10;
function row(f, who, t) {
  const out = [`${t}`.padStart(4), who, (f.move?.anim ?? f.current ?? '').padEnd(13), `root ${cm(f.root.position.x)},${cm(f.root.position.z)} hipY ${cm(f.bones.Hips.getWorldPosition(V()).y)}`];
  for (const side of ['left', 'right']) {
    const [u, l, e] = LEG[side].map(n => f.bones[n]), p = LEG[side].map(n => f.bones[n].getWorldPosition(V()));
    const len = p[0].distanceTo(p[1]) + p[1].distanceTo(p[2]), reachNow = p[0].distanceTo(p[2]);
    const knee = Math.PI - V().subVectors(p[0], p[1]).angleTo(V().subVectors(p[2], p[1]));
    const pl = f.feet[side], lockR = pl.lock ? Math.hypot(p[0].x - pl.lock.x, p[0].y - pl.lock.y, p[0].z - pl.lock.z) / len : null;
    const k = `${who}${side}`, was = prev.get(k), qs = [u, l, e].map(b => b.quaternion.clone());
    const turn = was ? Math.max(...qs.map((q, i) => q.angleTo(was.q[i]))) : 0, travel = was ? Math.hypot(p[2].x - was.foot.x, p[2].z - was.foot.z) : 0;
    prev.set(k, { q: qs, foot: p[2] });
    out.push(`${side[0]}: w${pl.weight.toFixed(2)} ${pl.step ? 'STEP' : pl.lock ? 'lock' : 'free'} lock/leg ${lockR?.toFixed(3) ?? '-'} reach ${(reachNow / len).toFixed(3)} footY ${cm(p[2].y)} lockY ${pl.lock ? cm(pl.lock.y) : "-"} knee ${deg(knee)} turn ${deg(turn)} slide ${cm(travel)} vel ${pl.vel.length().toFixed(2)} k ${pl.step ? pl.step.t.toFixed(2) : "-"} anim ${cm(pl.prev.x)},${cm(pl.prev.z)} lock ${pl.lock ? cm(pl.lock.x) + "," + cm(pl.lock.z) : "-"} from ${pl.step ? cm(pl.step.from.x) + "," + cm(pl.step.from.z) : "-"}`);
  }
  return out.join(' | ');
}
Math.random = (await import('./grid.mjs')).mulberry32(sc.seed ?? 1);
sc.setup();
for (let i = 0; i < 2; i++) fight.update(dt);
for (let i = 0; i < sc.frames; i++) {
  sc.drive?.(i); fight.update(dt);
  if (i >= +from && i <= +to) for (const [f, w] of [[you, 'you'], [cpu, 'cpu']]) console.log(row(f, w, i));
}
process.exit(0);
