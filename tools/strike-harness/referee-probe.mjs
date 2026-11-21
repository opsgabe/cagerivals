#!/usr/bin/env node
// Referee hands probe: where his hands are and how they move while he stands, watches and walks, on the real
// character body (src/arena/referee-body.js) run headless. Hand positions are in the body's own frame (origin on the
// floor, +Z the way he faces), so walking and turning in the arena do not count as hand motion.
//
//   node tools/strike-harness/referee-probe.mjs [fps ...]     the table for 30, 60 and 144 fps (or the ones named)
//   node tools/strike-harness/referee-probe.mjs --body=<module url or path> ...   the same for another copy of the body
//
// The states are driven the way the referee drives his body (referee.js): a pose, a velocity and a facing that he
// has; `watch` is the pose for bending over a downed fighter, `observe` the one for walking round a fight.
import { pathToFileURL } from 'node:url';
import { installNodeEnv } from './node-env.mjs';

installNodeEnv();
const THREE = await import('three');

export const STATES = {
  stand: { pose: 'stand', speed: 0, spin: 0 },
  observe: { pose: 'observe', speed: 0, spin: 0 },
  'observe-walk': { pose: 'observe', speed: 1.6, spin: 0 }, // the walk speed (SPEED.walk in referee.js)
  'observe-turn': { pose: 'observe', speed: 0, spin: 1.5 }, // rad/s, a quarter of the fastest he turns
  watch: { pose: 'watch', speed: 0, spin: 0 },
};

export async function loadBody(module = '../../src/arena/referee-body.js') {
  const url = /^(file|https?):/.test(module) ? module : module.startsWith('.') ? new URL(module, import.meta.url).href : pathToFileURL(module).href;
  const { loadRefereeBody } = await import(url);
  const body = await loadRefereeBody({ height: 1.78, shadows: false });
  const bones = {};
  body.object.children[0].traverse((o) => { if (o.isBone) bones[o.name.replace(/^mixamorig:?/, '')] = o; });
  return { body, bones };
}

// Amplitude (metres) of the strongest line of one axis between `lo` and `hi` Hz, and the rms over the band of all
// three axes (a Hann-windowed DFT of the position, the mean taken out).
export function band(series, fps, lo, hi) {
  const dt = 1 / fps;
  let power = 0;
  let peak = 0;
  for (let k = 0; k < 3; k++) {
    const x = series.map((s) => s[k]);
    const n = x.length;
    const mean = x.reduce((a, b) => a + b, 0) / n;
    const w = x.map((v, i) => (v - mean) * (1 - Math.cos((2 * Math.PI * i) / (n - 1))));
    for (let f = lo; f < Math.min(hi, fps / 2); f += 0.1) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < n; i++) {
        const a = 2 * Math.PI * f * i * dt;
        re += w[i] * Math.cos(a);
        im += w[i] * Math.sin(a);
      }
      const amp = (2 * Math.hypot(re, im)) / n;
      power += (amp * amp) / 2 * 0.1 * n * dt;
      peak = Math.max(peak, amp);
    }
  }
  return { rms: Math.sqrt(power), line: peak };
}

// What is left of a walking hand's motion once everything that repeats with the stride is taken out: the hand follows
// the stride (its swing, the bob of the shoulders), so its position is a sum of sines at multiples of the stride
// rate (plus a cubic for the slow drift of the breathing), fitted here by least squares with the rate scanned over
// [lo, hi] Hz. The rms (metres, three axes) that does not fit is the shake, whatever its frequency.
export function strideResidual(series, fps, [lo, hi] = [1.1, 2.4], harmonics = 8) {
  const n = series.length;
  const dt = 1 / fps;
  const m = 3 + 2 * harmonics + 1; // a cubic (4 terms: 1, t, t^2, t^3 in the first columns), then the harmonics
  const base = 4;
  const design = (f0) => Array.from({ length: n }, (_, i) => {
    const row = new Float64Array(m);
    const tau = (2 * i) / (n - 1) - 1;
    for (let k = 0; k < base; k++) row[k] = tau ** k;
    for (let h = 1; h <= harmonics; h++) {
      row[base + 2 * h - 2] = Math.cos(2 * Math.PI * h * f0 * i * dt);
      row[base + 2 * h - 1] = Math.sin(2 * Math.PI * h * f0 * i * dt);
    }
    return row;
  });
  const solve = (a, b) => { // Gauss elimination with pivoting, on a copy
    const N = b.length;
    const A = a.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < N; c++) {
      let p = c;
      for (let r = c + 1; r < N; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = c + 1; r < N; r++) {
        const k = A[r][c] / (A[c][c] || 1e-12);
        for (let j = c; j <= N; j++) A[r][j] -= k * A[c][j];
      }
    }
    const x = new Float64Array(N);
    for (let r = N - 1; r >= 0; r--) {
      let v = A[r][N];
      for (let j = r + 1; j < N; j++) v -= A[r][j] * x[j];
      x[r] = v / (A[r][r] || 1e-12);
    }
    return x;
  };
  const misfit = (f0) => {
    const X = design(f0);
    const gram = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => { let v = 0; for (let r = 0; r < n; r++) v += X[r][i] * X[r][j]; return v; }));
    let sum = 0;
    for (let k = 0; k < 3; k++) {
      const y = series.map((s) => s[k]);
      const rhs = Array.from({ length: m }, (_, i) => { let v = 0; for (let r = 0; r < n; r++) v += X[r][i] * y[r]; return v; });
      const coef = solve(gram, rhs);
      for (let r = 0; r < n; r++) { let fit = 0; for (let i = 0; i < m; i++) fit += X[r][i] * coef[i]; sum += (y[r] - fit) ** 2; }
    }
    return sum;
  };
  let best = Infinity;
  let bestF = lo;
  for (let f0 = lo; f0 <= hi + 1e-9; f0 += 0.02) {
    const sum = misfit(f0);
    if (sum < best) { best = sum; bestF = f0; }
  }
  // Refine: the stride rate has to be right to a few thousandths of a hertz over a few seconds.
  for (let step = 0.01; step > 0.0004; step /= 2) {
    for (const f0 of [bestF - step, bestF + step]) {
      const sum = misfit(f0);
      if (sum < best) { best = sum; bestF = f0; }
    }
  }
  return { rms: Math.sqrt(best / n), strideHz: bestF };
}

// One state at one frame rate. `lead` seconds settle (steps, the weight shift), then `seconds` are measured.
export function measureState({ body, bones }, name, fps, { seconds = 4, lead = 2 } = {}) {
  const st = STATES[name];
  const dt = 1 / fps;
  body.setPose(st.pose, 0);
  const object = body.object;
  const rows = [];
  for (let i = 0; i < Math.round((lead + seconds) * fps); i++) {
    object.rotation.y += st.spin * dt;
    object.position.x += st.speed * Math.sin(object.rotation.y) * dt;
    object.position.z += st.speed * Math.cos(object.rotation.y) * dt;
    object.updateMatrixWorld(true);
    body.update(dt, { vx: st.speed * Math.sin(object.rotation.y), vz: st.speed * Math.cos(object.rotation.y) });
    object.updateMatrixWorld(true);
    if (i < lead * fps) continue;
    const inverse = new THREE.Matrix4().copy(object.matrixWorld).invert();
    const at = (bone) => bone.getWorldPosition(new THREE.Vector3()).applyMatrix4(inverse);
    rows.push({ Left: at(bones.LeftHand), Right: at(bones.RightHand), hips: at(bones.Hips), neck: at(bones.Neck) });
  }
  const sides = {};
  for (const side of ['Left', 'Right']) {
    let step = 0;
    let acc = 0;
    let above = -Infinity;
    for (let i = 0; i < rows.length; i++) {
      above = Math.max(above, rows[i][side].y - rows[i].hips.y);
      if (i > 0) step = Math.max(step, rows[i][side].distanceTo(rows[i - 1][side]));
      if (i > 1) acc = Math.max(acc, rows[i][side].clone().addScaledVector(rows[i - 1][side], -2).add(rows[i - 2][side]).length() / (dt * dt));
    }
    const series = rows.map((r) => r[side].toArray());
    sides[side] = {
      aboveHips: above, // the highest the hand gets over the pelvis, metres
      step, // the largest move in one frame, metres
      speed: step * fps, // m/s
      acceleration: acc, // m/s^2, the largest second difference: a corner or a tremor shows here, and grows with the frame rate
      tremor: band(series, fps, 3.5, 9), // rms (m) of the hand's motion between 3.5 and 9 Hz, and the strongest line in it
      shake: name === 'observe-walk' ? strideResidual(series, fps) : null, // walking: what does not repeat with the stride
    };
  }
  const neck = rows.reduce((a, r) => a + (r.neck.y - r.hips.y), 0) / rows.length;
  return { name, fps, neckAboveHips: neck, ...sides };
}

export function measureAll(loaded, fps, options) {
  return Object.keys(STATES).map((name) => measureState(loaded, name, fps, options));
}

// A pose held for `seconds`: the hands, the shoulder and the neck in the body's own frame, relative to the hips.
export function holdPose({ body, bones }, pose, seconds = 1.5) {
  body.object.position.set(0, 0, 0);
  body.object.rotation.set(0, 0, 0);
  body.setPose(pose, 0);
  for (let i = 0; i < seconds * 60; i++) body.update(1 / 60, { vx: 0, vz: 0 });
  body.object.updateMatrixWorld(true);
  const inverse = new THREE.Matrix4().copy(body.object.matrixWorld).invert();
  const local = (bone) => bone.getWorldPosition(new THREE.Vector3()).applyMatrix4(inverse);
  const hips = local(bones.Hips);
  const at = (bone) => local(bone).sub(hips);
  return { Left: at(bones.LeftHand), Right: at(bones.RightHand), shoulder: at(bones.LeftArm), neck: at(bones.Neck) };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const body = process.argv.find((a) => a.startsWith('--body='))?.slice(7);
  const rates = process.argv.slice(2).filter((a) => !a.startsWith('--')).map(Number);
  const loaded = await loadBody(body);
  const mm = (v, d = 1) => (v * 1000).toFixed(d);
  for (const fps of rates.length ? rates : [30, 60, 144]) {
    for (const r of measureAll(loaded, fps)) {
      const l = r.Left;
      console.log(`${r.name.padEnd(13)} ${String(fps).padStart(3)} fps  hand over pelvis ${mm(l.aboveHips, 0).padStart(4)} mm (neck ${mm(r.neckAboveHips, 0)})  step ${mm(l.step, 2).padStart(6)} mm/frame = ${l.speed.toFixed(2)} m/s  acc ${l.acceleration.toFixed(1).padStart(5)} m/s2  tremor 3.5-9 Hz rms ${mm(l.tremor.rms, 2)} mm, line ${mm(l.tremor.line, 2)} mm${l.shake ? `, shake off the stride (${l.shake.strideHz.toFixed(2)} Hz) ${mm(l.shake.rms, 2)} mm` : ''}`);
    }
  }
}
