// Shared layout maths for everything on the event floor, so the seats, the
// barricades, the ringside furniture and the people all agree on positions.
// Angles are in degrees from +X toward +Z, with the cage at the origin.

const RAD = Math.PI / 180;

// A point on one side of the cage: `distance` out along the side's normal and
// `along` sideways (counter-clockwise seen from above). `yaw` turns an object
// whose local +Z is "forward" so that it faces the cage.
export function sidePoint(angle, distance, along = 0) {
  const nx = Math.cos(angle * RAD);
  const nz = Math.sin(angle * RAD);
  return {
    x: nx * distance - nz * along,
    z: nz * distance + nx * along,
    nx,
    nz,
    yaw: Math.atan2(-nx, -nz),
  };
}

// Yaw that makes local +Z point from (x, z) toward the cage centre.
export function yawToCage(x, z) {
  return Math.atan2(-x, -z);
}

// The walkout aisle: a straight run from the foot of the gate steps to the
// tunnel mouth at the floor edge.
export function walkoutAisle(cfg) {
  const gate = cfg.cage.gateFlats[0] * 45;
  const start = sidePoint(gate, cfg.ringside.aisleInner + cfg.cage.stepRun);
  const end = { x: cfg.walkout.x, z: cfg.floor.halfZ };
  const length = Math.hypot(end.x - start.x, end.z - start.z);
  const dx = (end.x - start.x) / length;
  const dz = (end.z - start.z) / length;
  return {
    start: { x: start.x, z: start.z },
    end,
    length,
    dx,
    dz,
    yaw: Math.atan2(dx, dz), // local +Z along the aisle, toward the tunnel
    halfWidth: cfg.walkout.aisleHalfWidth,
  };
}

// Shortest distance from a floor point to the aisle's centre line.
export function distanceToAisle(aisle, x, z) {
  const px = x - aisle.start.x;
  const pz = z - aisle.start.z;
  const t = Math.max(0, Math.min(aisle.length, px * aisle.dx + pz * aisle.dz));
  return Math.hypot(px - aisle.dx * t, pz - aisle.dz * t);
}

// Corner points of the barricade ring: a square with its corners cut off.
export function barrierRing(cfg) {
  const b = cfg.ringside.barrier;
  const c = b - cfg.ringside.chamfer;
  return [
    [c, b], [-c, b], [-b, c], [-b, -c], [-c, -b], [c, -b], [b, -c], [b, c],
  ].map(([x, z]) => ({ x, z }));
}

// Positions of every ringside desk and of the chairs behind it.
export function deskLayout(cfg) {
  const r = cfg.ringside;
  return r.desks.map((desk) => {
    const centre = sidePoint(desk.side, r.deskLine, desk.along);
    const chairs = [];
    for (let i = 0; i < desk.seats; i++) {
      const offset = (i - (desk.seats - 1) / 2) * (desk.length / desk.seats);
      const p = sidePoint(desk.side, r.chairLine, desk.along + offset);
      chairs.push({ x: p.x, z: p.z, yaw: p.yaw, offset });
    }
    return { ...desk, x: centre.x, z: centre.z, yaw: centre.yaw, chairs };
  });
}

// Centre of each raised camera platform, facing the cage.
export function cameraPlatformLayout(cfg) {
  return cfg.ringside.cameraPlatforms.map((p) => {
    const at = sidePoint(p.angle, p.distance);
    return { ...p, x: at.x, z: at.z, yaw: at.yaw };
  });
}
