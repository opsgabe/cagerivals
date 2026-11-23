// The gym camera as pure functions, like placeMenuOrbit in src/shell/walkout-camera.js: a pose is a distance and a
// target height for a 1.8 m fighter, placeGymCamera puts a camera there for a given moment, and fitOffset works out
// how far the picture is slid so the fighter sits in the part of the screen no panel covers. Nothing here keeps state
// between calls or touches the page, so a test can replay a drift or check a fit at any size.
//
// The camera looks level at the fighter's axis (a vertical field of view of 30 degrees), so a standing fighter at
// distance d fills 1.8 / (2 d tan 15) of the view height on his own axis. In his guard (the bounce idle, what the picture
// shows) his head is lower, GUARD_FACTOR of his standing height, and the nearer parts of him (the face, the toes) reach a
// little past the axis in the picture (NEAR). "Hero" below means the fighter as shown in that guard, head to lowest toe as
// a viewer sees him (Lobby v2, docs/UI-GYM-HUB.md 2.5 and D62 to D66).

import { easeInOut } from '../../shell/walkout-camera.js';

export const GYM_FOV = 30;
/** A pose's numbers are for this height; a taller or shorter fighter scales them so the framing is the same. */
export const REFERENCE_HEIGHT = 1.8;
/**
 * How tall he stands in the guard of the bounce idle, as a share of his standing height: the top of his head is at 1.55
 * to 1.58 m for a 1.8 m fighter. Measured on the shipped clip with the page's own measurement (docs/UI-GYM-HUB.md D64);
 * the hero fractions of the tests are computed with it.
 */
export const GUARD_FACTOR = 0.87;
/**
 * In the picture the face and the toes are nearer the lens than his axis, so he reaches past the axis: his highest point
 * stands this much (divided by the pose's distance in metres) of his axis height above the head's axis point, and the
 * lowest toe this much below the foot's. Measured with the page's own measurement at 4 m (D64): 1.4 and 6.7 percent, so 0.056
 * and 0.268 over the distance; the old 5 m pose then gives 62.2 percent against 61.9 measured by hand on its screenshot.
 */
export const NEAR = Object.freeze({ head: 0.056, feet: 0.268 });
/** The hero's share of the view height that Lobby v2 asks for (D62), head to lowest toe in guard as a viewer sees him: never below the first, never above the second. */
export const HERO_SHARE = Object.freeze({ min: 0.72, max: 0.8 });
/** On a screen at least this wide the hero stands this share of the width right of the middle, so the rail does not crowd him (D65). The same 4vw is `--cr-hero-shift` in src/ui/gym.css. */
export const HERO_SHIFT = Object.freeze({ share: 0.04, minWidth: 1100 });
/**
 * In his guard the hero leans: his lead hand and shoulder reach out on the left of the picture, so the box round him (head to
 * toes, hands to the back foot) is centred this share of his height (px) left of his own axis. On a screen too narrow for the
 * right shift above, the picture is slid right by that much so the fighter, as seen, is centred and not his axis. Measured on
 * the page, the mean over the bounce idle at 844x390 and 390x844: 0.03 to 0.05; 0.04 is used (D73).
 */
export const HERO_LEAN = 0.04;
/** Pixels of air kept between the hero and the bar, and the hero and the stack, when the pose is pulled back to fit between them. */
export const BAND_AIR = 8;
/** What is kept over a lone hero's platform and under his head besides the headroom (`rect.head`): the model of his head is within about 5 px of the real one, so 5 px in all (2.5 each side once centred). Two fighters keep BAND_AIR times 2.25. */
export const SOLO_AIR = 5;
/**
 * The platform the hero stands on, as the fit sees it (Lobby v2 repair, D85). The whole of it must show, front rim and skirt
 * included: `panel` pixels clear of any panel (the name and party stack, the rail, the sheet) and `edge` pixels of the window's
 * own edge. The skirt is the plinth under the rim, `drop` metres tall and `skirt` times as wide at the roof as at the rim
 * (the numbers of ROOF and the plinth geometry in gym-room.js; a test pins them together).
 */
export const FOOTING = Object.freeze({ skirt: 1.05, drop: 0.08, panel: 24, edge: 12 });
/** The slow side-to-side drift: plus or minus this many degrees of yaw, one cycle in this many seconds. */
export const DRIFT = { degrees: 6, seconds: 24 };
/** Seconds a move between two poses takes. */
export const MOVE_SECONDS = 0.65;

/**
 * Camera poses (spec 6.2). distance and height are metres for a 1.8 m fighter; drift says whether the slow yaw plays.
 * `full` says the pose shows the whole fighter, so fitPose may pull it back to fit. `gym` and `social` are 4.1 m since
 * Lobby v2 (D62: 5.0 m made him 62 percent of the view in guard); the rest are the table the later tabs and the
 * Customize categories pick from. `platform` is 1 on the poses that show his platform whole (the fit keeps all of it in the
 * picture, FOOTING) and 0 where it does not matter; a move between the two blends it.
 */
export const POSES = Object.freeze({
  gym: { distance: 4.1, height: 1.0, drift: true, full: true, platform: 1 },
  social: { distance: 4.1, height: 1.0, drift: true, full: true, platform: 1 },
  career: { distance: 5.6, height: 1.0, drift: true, full: true },
  shop: { distance: 4.2, height: 1.0, drift: false, full: true },
  body: { distance: 4.2, height: 1.0, drift: false, full: true },
  skin: { distance: 2.2, height: 1.45, drift: false, full: false },
  shorts: { distance: 2.6, height: 0.95, drift: false, full: false },
  gloves: { distance: 2.2, height: 1.25, drift: false, full: false },
});

/** The poses that show the whole fighter, which the fit rule checks. */
export const FULL_BODY = Object.freeze(['gym', 'social', 'career', 'shop', 'body']);

const TAN = Math.tan((GYM_FOV * Math.PI) / 360);

/** A pose by name; an unknown name is the gym pose. */
export const poseNamed = (name) => POSES[name] ?? POSES.gym;

/**
 * A pose part-way between two, eased like the walkout's moves. t is clamped to 0..1.
 * Drift is kept only while both ends have it; a move to a still pose stills the drift first.
 */
export function blendPoses(from, to, t) {
  const k = easeInOut(t);
  return {
    distance: from.distance + (to.distance - from.distance) * k,
    height: from.height + (to.height - from.height) * k,
    drift: from.drift && to.drift ? true : (k < 0.5 ? from.drift : to.drift),
    full: k < 0.5 ? from.full : to.full,
    platform: (from.platform ?? 0) + ((to.platform ?? 0) - (from.platform ?? 0)) * k,
  };
}

/** The yaw in radians the drift gives at `seconds`; zero when the pose has no drift or motion is reduced. */
export function driftYaw(pose, seconds, reduced = false) {
  if (reduced || !pose.drift) return 0;
  return Math.sin((seconds / DRIFT.seconds) * Math.PI * 2) * DRIFT.degrees * (Math.PI / 180);
}

/**
 * Puts `camera` on the pose at `seconds` (the time since the gym opened, which drives the drift) for a fighter of
 * `fighterHeight` metres. It sets the position and the look-at point and leaves the lens and the view offset alone.
 * @param {{ position: { set(x: number, y: number, z: number): void }, lookAt(x: number, y: number, z: number): void }} camera
 * @param {{ distance: number, height: number, drift?: boolean }} pose
 * @param {number} seconds
 * @param {{ reduced?: boolean, fighterHeight?: number }} [options]
 */
export function placeGymCamera(camera, pose, seconds, { reduced = false, fighterHeight = REFERENCE_HEIGHT } = {}) {
  const scale = Number.isFinite(fighterHeight) && fighterHeight > 0 ? fighterHeight / REFERENCE_HEIGHT : 1;
  const distance = pose.distance * scale;
  const height = pose.height * scale;
  const yaw = driftYaw(pose, seconds, reduced);
  camera.position.set(Math.sin(yaw) * distance, height, Math.cos(yaw) * distance);
  camera.lookAt(0, height, 0);
}

/**
 * Where a point on the fighter's axis, `y` metres above the floor, lands on the screen, in pixels from the top, for a
 * viewport `viewportHeight` tall, before any view offset. The camera looks level at the pose's height from the
 * pose's distance (the drift moves it sideways, not nearer, so it does not change this much).
 */
export function projectY(pose, y, viewportHeight, fighterHeight = REFERENCE_HEIGHT) {
  const scale = fighterHeight / REFERENCE_HEIGHT;
  const above = (y - pose.height * scale) / (pose.distance * scale * TAN); // -1..1 over the view height
  return viewportHeight / 2 - above * (viewportHeight / 2);
}

/**
 * The screen rectangle the fighter is placed in, from the sizes of the bars. `top`, `bottom`, `left` and `right` are
 * how much of each edge is taken for certain: a panel's side, a sheet across the foot of a phone held upright, a top bar
 * that must not be covered. `bar` and `stack` are taken only if there is room (Lobby v2, D63): the translucent top bar
 * and the name and party stack lie over the picture, so a hero tall enough to need the room is not made smaller for
 * them, and one that fits is kept clear of both. Both are 0 when a caller does not say. `head` is more room kept clear under
 * the bar, over his head (sky, not hair against the bar: the reference lobby has air above the hero); it is part of the bar's
 * share, so it is given up with the bar, and 0 when a caller does not say (Lobby v2 repair).
 */
export function freeRect(width, height, {
  top = 0, bottom = 0, left = 0, right = 0, bar = 0, stack = 0, air = 0, reachLeft = left, head = 0,
} = {}) {
  return {
    left, right: Math.max(left, width - right), top, bottom: Math.max(top, height - bottom), bar, stack, air, reachLeft, head,
  };
}

/**
 * The band the hero's `heroPx` of height is centred in: under the bar and above the stack if he fits between them, else
 * up under the translucent bar (his head is never behind its words for long, the name strip over his shins would be worse),
 * else the whole rectangle with the stack over his feet. A rectangle with no `bar` and `stack` is the band itself. `air` is
 * kept clear above the stack when the platform is part of what is centred (see FOOTING); it is 0 for a hero alone.
 */
export function heroBand(rect, heroPx, air = 0) {
  const bar = rect.bar ?? 0;
  const stack = (rect.stack ?? 0) + air;
  const tries = [[rect.top + bar + (rect.head ?? 0), rect.bottom - stack], [rect.top, rect.bottom - stack], [rect.top, rect.bottom]];
  for (const [top, bottom] of tries) if (bottom - top >= heroPx) return { top, bottom };
  return { top: tries[2][0], bottom: tries[2][1] };
}

/**
 * How many pixels to slide the picture so the fighter, head to feet, is centred in the free rectangle (and the
 * middle of the view is centred sideways). Returned as { x, y } for camera.setViewOffset(w, h, -x, -y, w, h).
 * The pose is looked at from the front, so the head and the feet are on one vertical line through the screen centre.
 * The head is the head in his guard (GUARD_FACTOR of his height), what the picture shows, and a full-body pose is
 * centred in the band `heroBand` picks. A close-up shows only part of him: the part that is in the picture is what gets
 * centred, in the rectangle less the bar and the stack, so the point the camera looks at (the hands, the hips) lands in
 * the middle of the free rectangle, and a move from a full-body pose to a close-up slides smoothly (the head and feet
 * leave the picture one after the other).
 */
export function fitOffset(pose, width, height, rect, fighterHeight = REFERENCE_HEIGHT, radius = 0) {
  const { head, feet, base } = heroSpan(pose, height, fighterHeight, radius);
  const x = (rect.left + rect.right) / 2 - width / 2 + (pose.full ? heroLean(width, feet - head) : 0);
  if (pose.full) {
    // With a platform under him (`radius` above 0) it is the head to the platform's front that is centred, with `rect.air` kept clear below.
    const band = heroBand(rect, base - head, radius > 0 ? rect.air ?? 0 : 0);
    return { x, y: (band.top + band.bottom) / 2 - (head + base) / 2 };
  }
  const top = rect.top + (rect.bar ?? 0);
  const bottom = rect.bottom - (rect.stack ?? 0);
  const shownTop = Math.max(head, 0);
  const shownBottom = Math.min(feet, height);
  return { x, y: (top + Math.max(top, bottom)) / 2 - (shownTop + shownBottom) / 2 };
}

/**
 * Where the hero's highest point and lowest toe land on the screen, in pixels from the top before any view offset: the
 * head in his guard (GUARD_FACTOR of his height) and the foot on his axis, pushed out by NEAR for what is nearer the lens.
 */
export function heroSpan(pose, viewportHeight, fighterHeight = REFERENCE_HEIGHT, radius = 0) {
  const head = projectY(pose, fighterHeight * GUARD_FACTOR, viewportHeight, fighterHeight);
  const feet = projectY(pose, 0, viewportHeight, fighterHeight);
  const axis = feet - head;
  const toe = feet + (NEAR.feet / pose.distance) * axis;
  // `base` is where what he stands on ends: the lowest toe, or the front of a platform of `radius` metres under him if that is lower.
  return {
    head: head - (NEAR.head / pose.distance) * axis,
    feet: toe,
    base: radius > 0 ? Math.max(toe, footingFront(pose, viewportHeight, radius, fighterHeight)) : toe,
  };
}

/**
 * Where the lowest point of a platform of `radius` metres under the hero lands on the screen, in pixels from the top before any
 * view offset: the front of the rim or the foot of the skirt under it, whichever is lower. The camera looks level, so a point
 * on the roof lands by how far it is from the lens along the view and how far under the lens it is, nothing else.
 */
export function footingFront(pose, viewportHeight, radius, fighterHeight = REFERENCE_HEIGHT) {
  const scale = fighterHeight / REFERENCE_HEIGHT;
  const distance = pose.distance * scale;
  const level = pose.height * scale; // the lens is this far above the platform's top
  const at = (under, depth) => (viewportHeight / 2) * (1 + (level + under) / (depth * TAN));
  return Math.max(at(0, distance - radius), at(FOOTING.drop, distance - FOOTING.skirt * radius));
}

/**
 * How big the hero's platform may be, in metres: `max`, or less when the free width is narrow. Its width on the screen (the skirt
 * is the widest part) stays `FOOTING.panel` pixels clear of the panels at each side of the free rectangle, `FOOTING.edge` of the
 * window's own edge. Never below `min`: a pedestal smaller than the fighter's feet would look like a plate. Platforms centred
 * `spread` metres either side of the middle (a party's two) take that much of the width as well.
 */
export function footingRadius(pose, width, height, rect, fighterHeight = REFERENCE_HEIGHT, max = 1, min = 0.5, spread = 0) {
  const scale = fighterHeight / REFERENCE_HEIGHT;
  const perMetre = height / (2 * pose.distance * scale * TAN);
  const { head, feet } = heroSpan(pose, height, fighterHeight);
  // Where the platform's middle is: the middle of the free width, slid by the lean of his guard. How far each way it may reach is
  // what lies at that side: the free rectangle's edge (a panel, or the window's own edge), and on the left `reachLeft`, the rail's
  // edge, which can be further right than the room the hero is centred in (a screen too narrow for the shift of D65).
  const centre = (rect.left + rect.right) / 2 + (pose.full ? heroLean(width, feet - head) : 0);
  const reachLeft = Math.max(rect.left, rect.reachLeft ?? 0);
  const marginLeft = reachLeft > 0 ? FOOTING.panel : FOOTING.edge;
  const marginRight = rect.right < width ? FOOTING.panel : FOOTING.edge;
  // (4 px more: the camera drifts six degrees either way, which moves a platform out to the side of the middle by that much.)
  const room = Math.min(centre - reachLeft - marginLeft, rect.right - centre - marginRight) - (spread > 0 ? 4 : 0);
  // A circle's silhouette is widest a little nearer the lens than its middle, where the picture is a little bigger: by the
  // factor 1 / sqrt(1 - (r / distance) squared), worked out for the biggest platform so it is never short.
  const q = (FOOTING.skirt * max) / (pose.distance * scale);
  const widest = 1 / Math.sqrt(Math.max(0.01, 1 - q * q));
  // `spread` metres: how far a second platform stands out to each side of the middle (a party's two pedestals).
  return Math.min(max, Math.max(min, (room / (perMetre * widest) - spread) / FOOTING.skirt));
}

/**
 * A full-body pose pulled back, when it has to be, so the fighter in guard is no taller than `share` of the free
 * rectangle's sure part (its `top` to `bottom`) and fits between the soft `bar` and `stack`: a phone held upright has a tall,
 * narrow picture and little room between the top bar and the rail, and a laptop window that is short has no room for the
 * hero and the name strip both. Close-ups and poses that already fit come back as they are.
 *
 * `span` is how wide, in metres at the pose's own scale, what must be in the picture is (0 for one fighter, whose width
 * never decides: he is far narrower than he is tall). Two fighters side by side are about 2.5 m across, and a free area
 * with a panel at the side can be narrower than that at the distance that fits their height, so the pose goes back
 * until the span fits the free width as well. Whichever of the two needs more distance wins.
 */
export function fitPose(pose, height, rect, share = 0.92, span = 0, radius = 0, fighterHeight = REFERENCE_HEIGHT) {
  if (!pose.full) return pose;
  // Two limits: the sure part with a margin of `share`, and the room between the bar and the stack, which has no margin
  // (they are only kept clear while he fits, and a hero that only just fits stands as tall as the pose says).
  const sure = Math.max(1, rect.bottom - rect.top);
  const air = radius > 0 ? rect.air ?? 0 : 0; // clear of the stack below the platform's front, when there is a platform
  // What is kept between his head and the bar, over his platform's front and the air: the model of his head is within about 5 px
  // of the real one alone and about 8 px when he is turned toward a partner, so a little more than BAND_AIR, and more for two.
  const margin = radius > 0 ? (span > 0 ? BAND_AIR * 2.25 : SOLO_AIR) : BAND_AIR;
  const between = Math.max(1, sure - (rect.bar ?? 0) - (rect.head ?? 0) - (rect.stack ?? 0) - air - margin);
  let distance = pose.distance;
  if (radius > 0) {
    // He and his platform: how tall they are together shrinks as the pose goes back, so the distance that fits is found by halving.
    const block = (d) => { const s = heroSpan({ ...pose, distance: d }, height, fighterHeight, radius); return s.base - s.head; };
    // The share of the sure part is for a hero alone; with his platform the room between the bar and the stack is the rule.
    for (const available of [between]) {
      if (block(distance) <= available) continue;
      let near = distance;
      let far = distance * (block(distance) / available) * 2;
      for (let i = 0; i < 40; i++) {
        const mid = (near + far) / 2;
        if (block(mid) > available) near = mid; else far = mid;
      }
      distance = Math.max(distance, far);
    }
  } else {
    const shown = heroFraction(pose) * height; // the fighter in guard, in pixels
    for (const available of [sure * share, between]) {
      if (shown > available) distance = Math.max(distance, pose.distance * (shown / available));
    }
  }
  if (span > 0) {
    const room = Math.max(1, rect.right - rect.left) * share;
    // px per metre is height / (2 d TAN), so the span is span * height / (2 d TAN) wide: that must be at most `room`.
    distance = Math.max(distance, (span * height) / (2 * TAN * room));
  }
  return distance === pose.distance ? pose : { ...pose, distance };
}

/**
 * The whole fit for one frame, the way the stage does it: the pose he is at, the radius of his platform and the slide of the picture.
 * On a pose with a platform (`pose.platform` above 0) the platform is part of what is kept in the picture (D85): the biggest the free
 * width takes (at most `maxRadius`, at least `minRadius`, with `spread` metres more taken by a second platform), then the pose that fits him and it between
 * the bar and the stack with `rect.air` clear below. The pose goes back a little for the platform, so the radius is worked out
 * again for the pose that came out (it can only have grown) and the pose once more. A pose with none is fitted as ever.
 * @returns {{ pose: object, radius: number, offset: { x: number, y: number } }}
 */
export function fitHero(wanted, width, height, rect, {
  fighterHeight = REFERENCE_HEIGHT, span = 0, maxRadius = 1, minRadius = 0.5, spread = 0, share = 0.92,
} = {}) {
  const weight = wanted.platform ?? 0;
  const radiusFor = (pose) => footingRadius(pose, width, height, rect, fighterHeight, maxRadius, minRadius, spread);
  let radius = radiusFor(wanted);
  let pose = fitPose(wanted, height, rect, share, span, radius * weight, fighterHeight);
  if (weight > 0) {
    radius = radiusFor(pose);
    pose = fitPose(wanted, height, rect, share, span, radius * weight, fighterHeight);
  }
  return { pose, radius, offset: fitOffset(pose, width, height, rect, fighterHeight, radius * weight) };
}

/**
 * The share of the view height a fighter in guard fills at a pose (D62), as a viewer sees him: 1.8 m times GUARD_FACTOR over
 * the 2 d tan 15 the view spans at the pose's distance, widened by NEAR. It does not depend on the screen or on the fighter's height, since the pose
 * scales with him. Pulling the pose back (fitPose) lowers it.
 */
export function heroFraction(pose) {
  return ((REFERENCE_HEIGHT * GUARD_FACTOR) / (2 * pose.distance * TAN)) * (1 + (NEAR.head + NEAR.feet) / pose.distance);
}

/** How many pixels the picture is slid right so the hero as seen, not his axis, is centred: `heroPx` of his height times HERO_LEAN on a screen narrower than HERO_SHIFT.minWidth, where he is not shifted right (D73). */
export function heroLean(width, heroPx) {
  return width < HERO_SHIFT.minWidth ? Math.round(HERO_LEAN * heroPx * 10) / 10 : 0;
}

/** How many pixels the hero is moved right of the middle of a screen `width` wide (0 below HERO_SHIFT.minWidth). */
export function heroShift(width) {
  return width >= HERO_SHIFT.minWidth ? Math.round(width * HERO_SHIFT.share) : 0;
}

/** Lens and view offset for a canvas of `width` x `height`: the gym's field of view, and the picture slid by `offset`. */
export function applyLens(camera, width, height, offset = { x: 0, y: 0 }) {
  camera.fov = GYM_FOV;
  camera.aspect = width / Math.max(1, height);
  if (offset.x === 0 && offset.y === 0) camera.clearViewOffset();
  else camera.setViewOffset(width, height, -offset.x, -offset.y, width, height);
  camera.updateProjectionMatrix();
}

/**
 * Remembers which pose the camera is moving to and where it moved from, so a caller asks only "what pose is it at
 * this moment". A move that starts while another is under way starts from where the camera is then.
 * @param {string} [first]  the pose to start on, with no move
 */
export function createPoseTrack(first = 'gym') {
  let from = poseNamed(first);
  let to = from;
  let startedAt = 0;
  let seconds = MOVE_SECONDS;
  const at = (now) => blendPoses(from, to, seconds > 0 ? (now - startedAt) / seconds : 1);
  return {
    at,
    /** Moves to the named pose from `now`; `instant` cuts there (reduced motion, or the first frame). */
    moveTo(name, now, instant = false) {
      from = instant ? poseNamed(name) : at(now);
      to = poseNamed(name);
      startedAt = now;
      seconds = instant ? 0 : MOVE_SECONDS;
    },
    /** True once the move has ended. */
    settled: (now) => seconds === 0 || now - startedAt >= seconds,
  };
}
