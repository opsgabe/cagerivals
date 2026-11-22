// The gym camera as pure functions, like placeMenuOrbit in src/shell/walkout-camera.js: a pose is a distance and a
// target height for a 1.8 m fighter, placeGymCamera puts a camera there for a given moment, and fitOffset works out
// how far the picture is slid so the fighter sits in the part of the screen no panel covers. Nothing here keeps state
// between calls or touches the page, so a test can replay a drift or check a fit at any size.
//
// The camera looks level at the fighter's axis (a vertical field of view of 30 degrees), so a fighter at distance d
// fills 1.8 / (2 d tan 15) of the view height: 67 percent at 5 m.

import { easeInOut } from '../../shell/walkout-camera.js';

export const GYM_FOV = 30;
/** A pose's numbers are for this height; a taller or shorter fighter scales them so the framing is the same. */
export const REFERENCE_HEIGHT = 1.8;
/** The slow side-to-side drift: plus or minus this many degrees of yaw, one cycle in this many seconds. */
export const DRIFT = { degrees: 6, seconds: 24 };
/** Seconds a move between two poses takes. */
export const MOVE_SECONDS = 0.65;

/**
 * Camera poses (spec 6.2). distance and height are metres for a 1.8 m fighter; drift says whether the slow yaw plays.
 * `full` says the pose shows the whole fighter, so fitPose may pull it back to fit. Only `gym` is used in step 1; the
 * rest are the table the later tabs and the Customize categories pick from.
 */
export const POSES = Object.freeze({
  gym: { distance: 5.0, height: 1.0, drift: true, full: true },
  social: { distance: 5.0, height: 1.0, drift: true, full: true },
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
 * The screen rectangle that no panel covers, from the sizes of the bars: the top bar, the strip along the bottom
 * where the fighter's name sits, and any side a panel takes (the friends drawer, the item grid).
 */
export function freeRect(width, height, { top = 0, bottom = 0, left = 0, right = 0 } = {}) {
  return { left, right: Math.max(left, width - right), top, bottom: Math.max(top, height - bottom) };
}

/**
 * How many pixels to slide the picture so the fighter, head to feet, is centred in the free rectangle (and the
 * middle of the view is centred sideways). Returned as { x, y } for camera.setViewOffset(w, h, -x, -y, w, h).
 * The pose is looked at from the front, so the head and the feet are on one vertical line through the screen centre.
 * A close-up shows only part of him: the part that is in the picture is what gets centred, so the point the camera
 * looks at (the hands, the hips) lands in the middle of the free rectangle, and a move from a full-body pose to a
 * close-up slides smoothly (the head and feet leave the picture one after the other).
 */
export function fitOffset(pose, width, height, rect, fighterHeight = REFERENCE_HEIGHT) {
  const head = projectY(pose, fighterHeight, height, fighterHeight);
  const feet = projectY(pose, 0, height, fighterHeight);
  const shownTop = Math.max(head, 0);
  const shownBottom = Math.min(feet, height);
  return {
    x: (rect.left + rect.right) / 2 - width / 2,
    y: (rect.top + rect.bottom) / 2 - (shownTop + shownBottom) / 2,
  };
}

/**
 * A full-body pose pulled back, when it has to be, so the fighter is no taller than `share` of the free rectangle: a
 * phone held upright has a tall, narrow picture and little room between the top bar and the rail. Close-ups and poses
 * that already fit come back as they are.
 *
 * `span` is how wide, in metres at the pose's own scale, what must be in the picture is (0 for one fighter, whose width
 * never decides: he is far narrower than he is tall). Two fighters side by side are about 2.5 m across, and a free area
 * with a panel at the side can be narrower than that at the distance that fits their height, so the pose goes back
 * until the span fits the free width as well. Whichever of the two needs more distance wins.
 */
export function fitPose(pose, height, rect, share = 0.92, span = 0) {
  if (!pose.full) return pose;
  const available = Math.max(1, rect.bottom - rect.top) * share;
  const shown = (REFERENCE_HEIGHT / (2 * pose.distance * TAN)) * height; // the fighter's height in pixels
  let distance = shown > available ? pose.distance * (shown / available) : pose.distance;
  if (span > 0) {
    const room = Math.max(1, rect.right - rect.left) * share;
    // px per metre is height / (2 d TAN), so the span is span * height / (2 d TAN) wide: that must be at most `room`.
    distance = Math.max(distance, (span * height) / (2 * TAN * room));
  }
  return distance === pose.distance ? pose : { ...pose, distance };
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
