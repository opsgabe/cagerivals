// Two camera moves the page plays on its own: the slow circle round the cage
// behind the menu, and the fighter's walk from the tunnel to the cage gate.
// Each function places a camera for a given moment and keeps nothing between
// calls, so a move can be replayed or tested at any point.

// ---- Menu orbit ------------------------------------------------------------

export const MENU_ORBIT = {
  radius: 17, // metres from the cage centre
  height: 7,
  target: [0, 2.4, 0],
  lapSeconds: 60,
  startAngle: Math.PI * 0.25, // begins over the walkout aisle
};

// Places the camera on the menu's circle. `seconds` is time since the menu opened.
export function placeMenuOrbit(camera, seconds, orbit = MENU_ORBIT) {
  const angle = orbit.startAngle + (seconds / orbit.lapSeconds) * Math.PI * 2;
  camera.position.set(Math.cos(angle) * orbit.radius, orbit.height, Math.sin(angle) * orbit.radius);
  camera.lookAt(orbit.target[0], orbit.target[1], orbit.target[2]);
}

// ---- Walkout ---------------------------------------------------------------

export const WALKOUT = {
  seconds: 7,
  // Floor route as [x, z]: out of the tunnel cut, then down the diagonal aisle
  // to the foot of the gate steps.
  route: [[17, 19], [17, 17], [5.2, 5.2]],
  cornerRadius: 1.2, // how far before and after the tunnel mouth the turn is spread
  eyeHeight: 1.75, // a fighter's eye height on the arena floor
  endHeight: 2.6, // level with a fighter standing in the cage
  riseFrom: 0.55, // the share of the route after which the camera starts to rise
  target: [0, 2.3, 0], // the middle of the cage, at chest height
};

// Slow start, slow finish.
export function easeInOut(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

function routeLength(route) {
  let total = 0;
  for (let i = 1; i < route.length; i++) total += Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]);
  return total;
}

// The point `distance` metres along the route, as [x, z].
function pointOnRoute(route, distance) {
  let left = Math.max(0, distance);
  for (let i = 1; i < route.length; i++) {
    const [ax, az] = route[i - 1];
    const [bx, bz] = route[i];
    const length = Math.hypot(bx - ax, bz - az);
    if (left <= length || i === route.length - 1) {
      const share = Math.min(1, left / length);
      return [ax + (bx - ax) * share, az + (bz - az) * share];
    }
    left -= length;
  }
  return route[route.length - 1];
}

// Places the camera on the walk. `progress` runs from 0 (in the tunnel) to
// 1 (at the gate) in even time; the easing is applied here.
export function placeWalkout(camera, progress, walk = WALKOUT) {
  const eased = easeInOut(progress);
  const total = routeLength(walk.route);
  const distance = eased * total;
  // Averaging a point a little behind and a little ahead rounds the corner.
  const reach = Math.min(walk.cornerRadius, distance, total - distance);
  const [ax, az] = pointOnRoute(walk.route, distance - reach);
  const [bx, bz] = pointOnRoute(walk.route, distance + reach);
  const rise = easeInOut((eased - walk.riseFrom) / (1 - walk.riseFrom));
  const y = walk.eyeHeight + (walk.endHeight - walk.eyeHeight) * rise;
  camera.position.set((ax + bx) / 2, y, (az + bz) / 2);
  camera.lookAt(walk.target[0], walk.target[1], walk.target[2]);
}

// How far through the walk the camera is after `seconds`, from 0 to 1.
export function walkoutProgress(seconds, walk = WALKOUT) {
  return Math.min(1, Math.max(0, seconds / walk.seconds));
}
