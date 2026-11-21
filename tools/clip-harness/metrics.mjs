// Pure maths for the clip harness: numbers in, numbers out (no three.js, no fight module), so the tests can use them directly.

export const DEG = 180 / Math.PI;

// Distance from point p to the segment a-b.
export function pointSegment(px, py, pz, ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len2 = dx * dx + dy * dy + dz * dz;
  let t = len2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + dx * t - px, y = ay + dy * t - py, z = az + dz * t - pz;
  return Math.sqrt(x * x + y * y + z * z);
}

// The point of segment a-b closest to p.
export function closestOnSegment(px, py, pz, a, b, out = [0, 0, 0]) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len2 = dx * dx + dy * dy + dz * dz;
  let t = len2 > 1e-12 ? ((px - a[0]) * dx + (py - a[1]) * dy + (pz - a[2]) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  out[0] = a[0] + dx * t; out[1] = a[1] + dy * t; out[2] = a[2] + dz * t;
  return out;
}

// A torso is wider than it is deep: horizontal offset from an axis point, split into across (right of the facing) and along it.
export const acrossAlong = (vx, vz, yaw) => [vx * Math.cos(yaw) - vz * Math.sin(yaw), vx * Math.sin(yaw) + vz * Math.cos(yaw)];

// How far point p is inside a capsule (axis a-b, radius r), metres, measured inward along the line from the axis. Negative: outside by that much.
// A capsule with rx (across), rz (along the facing, at cap.yaw) and ry is an ellipsoid-ended one: the torso's real width and depth.
export function capsuleDepth(p, cap) {
  if (!cap.rx) return cap.r - pointSegment(p[0], p[1], p[2], cap.a[0], cap.a[1], cap.a[2], cap.b[0], cap.b[1], cap.b[2]);
  const q = closestOnSegment(p[0], p[1], p[2], cap.a, cap.b, _q), vx = p[0] - q[0], vy0 = p[1] - q[1], vz = p[2] - q[2];
  let lat, fwd, vy;
  if (cap.frame) { // the torso's own axes (a lying or leaning body): across, along the facing, and up the spine
    const { lat: l, fwd: f, up: u } = cap.frame;
    lat = vx * l[0] + vy0 * l[1] + vz * l[2]; fwd = vx * f[0] + vy0 * f[1] + vz * f[2]; vy = vx * u[0] + vy0 * u[1] + vz * u[2];
  } else { [lat, fwd] = acrossAlong(vx, vz, cap.yaw); vy = vy0; }
  const d = Math.sqrt(lat * lat + fwd * fwd + vy * vy);
  if (d < 1e-9) return Math.min(cap.rx, cap.rz);
  const radius = 1 / Math.sqrt((lat / d / cap.rx) ** 2 + (fwd / d / cap.rz) ** 2 + (vy / d / cap.ry) ** 2);
  return radius - d;
}
const _q = [0, 0, 0];

// Angle between two rotations given as {x, y, z, w} (radians, 0 to pi).
export function quatAngle(q0, q1) {
  const dot = Math.abs(q0.x * q1.x + q0.y * q1.y + q0.z * q1.z + q0.w * q1.w);
  return 2 * Math.acos(Math.min(1, dot));
}

// Percentile of an array (0 to 100), nearest rank; NaN-free input.
export function percentile(values, p) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}

// Deepest of a set of points in a set of capsules: { depth, point index, capsule index }; depth is negative when none is inside.
export function deepest(points, count, caps) {
  let best = { depth: -Infinity, i: -1, c: -1 };
  const p = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    p[0] = points[i * 3]; p[1] = points[i * 3 + 1]; p[2] = points[i * 3 + 2];
    for (let c = 0; c < caps.length; c++) {
      const d = capsuleDepth(p, caps[c]);
      if (d > best.depth) best = { depth: d, i, c };
    }
  }
  return best;
}

// The region a bone belongs to, from its Mixamo (driver rig) name; the same names whatever the kit calls its bones.
export function regionOf(name) {
  const side = name.startsWith('Left') ? 'L' : name.startsWith('Right') ? 'R' : '';
  const base = name.replace(/^(Left|Right)/, '');
  if (/^Hand/.test(base)) return `hand${side}`;
  if (base === 'ForeArm') return `forearm${side}`;
  if (base === 'Arm') return `upperArm${side}`;
  if (base === 'Shoulder') return `shoulder${side}`;
  if (base === 'UpLeg') return `thigh${side}`;
  if (base === 'Leg') return `shin${side}`;
  if (base === 'Foot' || base === 'ToeBase' || base === 'Toe_End') return `foot${side}`;
  if (base === 'Head') return 'head';
  if (base === 'Neck') return 'neck';
  if (/^(Hips|Spine|Spine1|Spine2)$/.test(base)) return 'torso';
  return 'other';
}
