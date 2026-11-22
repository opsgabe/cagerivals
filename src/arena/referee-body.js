// The referee's body: the fighters' own character kit (Quaternius Universal
// Base Characters, CC0), moved like the fighters by a hidden Mixamo rig that
// the visible body copies every frame (bindRetarget / retarget in
// src/characters/).
//
// He wears no outfit pieces. The base body itself is dressed (dressBody and
// the steps before it): slimmed to an official's build, then each triangle
// sorted by the bone it follows into a fitted black short-sleeved shirt with
// a crew collar, dark slacks with a belt, black shoes or bare skin; the
// clothes are painted into a copy of the skin texture (with a roughness map),
// and the cloth's shape is smoothed (no muscle or toes show through), given
// straight trouser legs and flat soles, and stood off the skin. So he is one
// material, one draw call, plus eyes, brows and hair.
//
// The rig plays a relaxed standing idle. Everything else is laid over that
// every frame as bone overrides:
// - Walking: each foot stays planted on the floor while he moves over it and
//   swings in an arc to its next spot when its turn in the stride comes, in
//   whatever direction he is going (leg IK does the rest), so the feet never
//   slide. Stride length and rhythm follow his speed, the hips bob and the
//   arms swing against the legs. The game's walk clips are all fighters'
//   guard-up walks, which is why the steps are made here.
// - Standing: a slow weight shift from foot to foot and breathing in the chest.
// - Signals (REFEREE_POSES in referee-poses.js): the torso leans, the knees
//   bend (feet held where they are), the head stays level and the arms point
//   where the pose says, blending from one pose to the next.
//
//   const body = await loadRefereeBody({ height, shadows })   // throws on failure
//   group.add(body.object)       a group placed and turned to face +Z ahead
//   body.setPose('observe', 0.18)
//   body.setReach('Left', point)   a raised arm's hand goes to a world point (a winner's wrist); null lets go
//   body.update(dt, { vx, vz })  after placing the group: his velocity on the floor, m/s
//   body.triangles, body.drawCalls
//   body.dispose()
//
// Every override starts from a snapshot of the clip's pose taken this frame,
// never from last frame's result: the animation mixer skips writing a track
// whose value did not change, so a bone the clip holds still would otherwise
// keep (and pile up) every earlier override.

import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { HAIR_COLORS, bindRetarget, loadBody, retarget } from '../characters/base-character.js';
import { twoBoneIK } from '../characters/ik.js';
import { REFEREE_POSES } from './referee-poses.js';

const ASSETS = new URL('../../assets/', import.meta.url).href;
const DRIVER = 'male/Character_Male_34'; // the fighters' animation rig
// The settled end of this clip is a relaxed standing idle; he is held in that
// last frame. (It was once cut out and played back and forth, but the last
// tenth of the clip is only 0.1 s long, so that ping-pong shook the torso, and
// with it the shoulders and hands, 4.7 times a second. The weight shift and the
// breathing below are slow and made here.)
const IDLE = { path: 'stance/Fight_Idle_To_Standing_Idle', from: 0.9 };
// No outfit: the clothes are painted onto the base body itself (dressBody).
const LOOK = {
  body: 'Male', skinTone: 'Light', hair: 'Buzzed', hairColor: HAIR_COLORS.Black,
  outfit: 'Fight shorts', shorts: '#1b1c20',
};
// What each part wears: sRGB colour, roughness, how far the cloth stands off
// the skin (metres) and how much fabric grain is painted in.
// `smooth`: rounds of smoothing that take the body's muscle and toes out of
// the cloth's shape.
const CLOTH = {
  shirt: { color: '#121316', roughness: 0.64, off: 0.008, grain: 7, smooth: 6 },
  trousers: { color: '#1b1c20', roughness: 0.8, off: 0.01, grain: 6, smooth: 10 },
  shoes: { color: '#0b0b0c', roughness: 0.4, off: 0.005, grain: 2, smooth: 24 },
  belt: { color: '#060607', roughness: 0.35, off: 0.01, grain: 1, smooth: 10 },
  collar: { color: '#1a1b1f', roughness: 0.7, off: 0.008, grain: 5, smooth: 6 },
};
// A shirt is not skin-tight: the sleeves stand off a little more, and the
// shirt hangs looser toward the waist (metres, added to the shirt's `off`).
// `wider`: across the body the shirt is that much wider at the waist (a share
// of its width there), less up to the chest and down to the hips, so it falls
// straight from the chest instead of following a fighter's narrow waist.
const LOOSE = { sleeve: 0.008, waist: 0.014, chest: 0.55, wider: 0.08, hips: 0.02 };
const HEM = 0.06; // straight trouser legs: at least this far (metres) round the shin at the ankle
const SKIN_ROUGHNESS = 0.72;
// Where the clothes end, along the bones: the sleeve halfway down the upper
// arm, the collar at the base of the neck and the waistband above the hips,
// the last two as shares of the pelvis to neck length.
const SLEEVE = 0.5;
const COLLAR = 0.06;
const WAIST = 0.2;
// An official, not a fighter: the kit body is thinned toward each bone's line
// (1 keeps it, 0.8 takes a fifth off the thickness).
const SLIM = {
  upperarm: 0.78, lowerarm: 0.84, hand: 0.95, clavicle: 0.8, spine_03: 0.92, spine_02: 0.95, neck_01: 0.9,
};
// Steps. A stride (two steps) is `step(speed)` metres long; a foot spends
// `swing` of it in the air, lifted `lift` at most, and lands `ahead` (seconds
// of travel, at most `reach` metres) in front of the spot under its hip.
// Standing, a foot further than `settle` from that spot steps back under him.
// The legs are nearly straight in the idle, so a foot reaches little further
// than `reach` from under the hip; the hips dip `bob` (per metre of stride)
// when both feet are down, as in a real walk, which is what lets them reach.
const GAIT = {
  step: (v) => THREE.MathUtils.clamp(0.3 + 0.42 * v, 0.3, 0.95),
  swing: 0.4, lift: 0.07, reach: 0.27, settle: 0.09, settleTime: 0.32,
  moving: 0.12, // m/s; slower than this he is standing
  drop: 0.012, // the hips this much lower at a full walk
  bob: 0.034,
};
const SIDES = [['Left', 1], ['Right', -1]];
const X = new THREE.Vector3(1, 0, 0);

const smooth = (t) => t * t * (3 - 2 * t);

let loader = null;
function getLoader() {
  if (loader) return loader;
  // The FBX files embed texture paths from the artist's machine: the kit's own
  // maps are replaced in code, the rest are in the characters' texture folder.
  const manager = new THREE.LoadingManager();
  const blank = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  manager.setURLModifier((url) => {
    if (!/\.(png|jpe?g|tga)$/i.test(url)) return url;
    const file = decodeURIComponent(url).split(/[\\/]/).pop();
    return file.startsWith('T_') ? blank : `${ASSETS}textures/characters/${file}`;
  });
  loader = new FBXLoader(manager);
  return loader;
}

// The body's own bind-space frame: bone positions by name, and the spine's
// direction (the files are not all Y-up).
function bindFrame(mesh) {
  const { bones, boneInverses } = mesh.skeleton;
  const names = bones.map((b) => b.name.replace(/^.*:/, ''));
  const at = names.map((_, i) => new THREE.Vector3().setFromMatrixPosition(boneInverses[i].clone().invert()));
  const byName = (name) => at[names.indexOf(name)] ?? null;
  const pelvis = byName('pelvis');
  const neck = byName('neck_01');
  const spineLength = neck.distanceTo(pelvis);
  const up = neck.clone().sub(pelvis).normalize();
  return { names, at, byName, pelvis, neck, spineLength, up };
}

const REGION = { skin: 0, shirt: 1, trousers: 2, shoes: 3, belt: 4 };
const CLOTH_OF = [null, 'shirt', 'trousers', 'shoes', 'belt'];
const HEM_KIND = { none: 0, collar: 1, sleeve: 2 };
const COLLAR_BAND = 0.02; // metres of ribbed collar

// What each triangle wears, from the bone its corners mostly follow and where
// they sit along it (as the old baked figure was dressed). A triangle with
// any cloth corner wears cloth, so no hem is left as a pale wedge. Corners
// by the collar and the sleeves also get how far they are past the hem
// (`hem`, negative on the cloth's side), so the hem can be painted as a clean
// line through the triangles instead of following their edges.
function sortBody(mesh, frame) {
  const position = mesh.geometry.attributes.position;
  const skinIndex = mesh.geometry.attributes.skinIndex;
  const skinWeight = mesh.geometry.attributes.skinWeight;
  const v = new THREE.Vector3();
  const corner = new Uint8Array(position.count);
  const hem = new Float32Array(position.count).fill(NaN);
  const hemKind = new Uint8Array(position.count);
  for (let i = 0; i < position.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
    const bone = skinIndex.getComponent(i, best);
    const n = frame.names[bone] ?? '';
    v.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix);
    const height = v.clone().sub(frame.pelvis).dot(frame.up) / frame.spineLength; // 0 hips, 1 neck
    let region = REGION.skin;
    if (/^(foot|ball)_/.test(n)) region = REGION.shoes;
    else if (/^(thigh|calf)_/.test(n)) region = REGION.trousers;
    else if (/^(pelvis|spine_0\d)$/.test(n)) region = height < WAIST ? REGION.trousers : REGION.shirt;
    else if (/^clavicle_/.test(n)) region = REGION.shirt;
    else if (n === 'neck_01') {
      hem[i] = (height - 1 - COLLAR) * frame.spineLength; // bind units, about metres
      hemKind[i] = HEM_KIND.collar;
      region = hem[i] < 0 ? REGION.shirt : REGION.skin;
    } else if (/^upperarm_[lr]$/.test(n)) {
      const shoulder = frame.at[bone];
      const elbow = frame.byName(`lowerarm_${n.slice(-1)}`);
      const along = elbow.clone().sub(shoulder);
      hem[i] = (v.clone().sub(shoulder).dot(along) / along.lengthSq() - SLEEVE) * along.length();
      hemKind[i] = HEM_KIND.sleeve;
      region = hem[i] < 0 ? REGION.shirt : REGION.skin;
    }
    corner[i] = region;
  }
  const triangles = new Uint8Array(position.count / 3);
  for (let t = 0; t < triangles.length; t++) {
    const kinds = [corner[t * 3], corner[t * 3 + 1], corner[t * 3 + 2]];
    const cloth = kinds.filter((r) => r !== REGION.skin);
    const pool = cloth.length ? cloth : kinds;
    triangles[t] = pool.find((r) => pool.filter((q) => q === r).length > 1) ?? pool[0];
  }
  // A belt: the trousers' triangles along the shirt's hem. (Corners meet by
  // place, not index.)
  const key = (i) => `${Math.round(position.getX(i) * 4000)},${Math.round(position.getY(i) * 4000)},${Math.round(position.getZ(i) * 4000)}`;
  const touching = new Map();
  for (let i = 0; i < position.count; i++) {
    const k = key(i);
    touching.set(k, (touching.get(k) ?? 0) | (1 << triangles[Math.floor(i / 3)]));
  }
  const near = (t, region) => [0, 1, 2].some((c) => touching.get(key(t * 3 + c)) & (1 << region));
  const edge = new Uint8Array(triangles.length);
  for (let t = 0; t < triangles.length; t++) {
    if (triangles[t] === REGION.trousers && near(t, REGION.shirt)) edge[t] = REGION.belt;
  }
  for (let t = 0; t < triangles.length; t++) if (edge[t]) triangles[t] = edge[t];
  // Past-the-hem for every corner of a shirt triangle at a hem: a corner
  // with none of its own counts as well inside the cloth.
  for (let t = 0; t < triangles.length; t++) {
    if (triangles[t] !== REGION.shirt) continue;
    const ids = [t * 3, t * 3 + 1, t * 3 + 2];
    if (!ids.some((i) => hemKind[i])) continue;
    const kind = hemKind[ids.find((i) => hemKind[i])];
    for (const i of ids) {
      if (!Number.isNaN(hem[i])) continue;
      hem[i] = corner[i] === REGION.skin ? 0.05 : -0.05;
      hemKind[i] = kind;
    }
  }
  return { triangles, hem, hemKind };
}

// Cuts a polygon (points { x, y, s }) to the part where s is below `limit`
// (or above it, with `above`).
function clipPolygon(points, limit, above = false) {
  const inside = (p) => (above ? p.s >= limit : p.s <= limit);
  const out = [];
  for (let k = 0; k < points.length; k++) {
    const a = points[k];
    const b = points[(k + 1) % points.length];
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b)) {
      const f = (limit - a.s) / (b.s - a.s);
      out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, s: limit });
    }
  }
  return out;
}

// Thinner arms, shoulders and chest: each vertex moves toward the lines of the
// bones it follows, by how much those bones are slimmed.
function slimBody(mesh, frame) {
  const position = mesh.geometry.attributes.position;
  const skinIndex = mesh.geometry.attributes.skinIndex;
  const skinWeight = mesh.geometry.attributes.skinWeight;
  // Each slimmed bone's line runs to the next bone along the limb or spine.
  const next = (n) => {
    const side = n.slice(-2);
    if (/^clavicle_/.test(n)) return `upperarm${side}`;
    if (/^upperarm_/.test(n)) return `lowerarm${side}`;
    if (/^lowerarm_/.test(n)) return `hand${side}`;
    if (/^hand_/.test(n)) return `middle_01${side}`;
    return { spine_02: 'spine_03', spine_03: 'neck_01', neck_01: 'Head' }[n] ?? null;
  };
  const lines = frame.names.map((n, i) => {
    const keep = SLIM[n.replace(/_[lr]$/, '')];
    const end = keep ? frame.byName(next(n)) : null;
    if (!end || end.distanceTo(frame.at[i]) < 1e-4) return null;
    return { line: new THREE.Line3(frame.at[i], end), keep };
  });
  // Not mesh.bindMatrixInverse: in the attached bind mode it follows the
  // mesh's world matrix, which no longer matches once he has been sized.
  const inverse = mesh.bindMatrix.clone().invert();
  const v = new THREE.Vector3();
  const q = new THREE.Vector3();
  const move = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix);
    move.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k);
      const l = lines[skinIndex.getComponent(i, k)];
      if (!w || !l) continue;
      l.line.closestPointToPoint(v, true, q);
      move.addScaledVector(q.sub(v), (1 - l.keep) * w);
    }
    v.add(move).applyMatrix4(inverse);
    position.setXYZ(i, v.x, v.y, v.z);
  }
  position.needsUpdate = true;
}

// The cloth's shape. Corners in the same place are moved together (the
// file's triangles do not share corners), so no seam opens:
// - trouser legs widen to straight legs below the knee;
// - the cloth is smoothed (Taubin: no shrinking), which takes the body's
//   muscle out of the shirt and trousers and the toes out of the shoes; a
//   corner on a hem, beside bare skin, stays put;
// - the shoes get a flat sole;
// - the cloth stands off the skin by its `off`, along its new, smooth normals.
// `scale`: metres per unit of the file.
function drapeCloth(mesh, triangles, frame, scale) {
  const position = mesh.geometry.attributes.position;
  const normal = mesh.geometry.attributes.normal;
  const skinIndex = mesh.geometry.attributes.skinIndex;
  const skinWeight = mesh.geometry.attributes.skinWeight;
  const unit = 1 / scale;
  const key = (i) => `${Math.round(position.getX(i) * scale * 4000)},${Math.round(position.getY(i) * scale * 4000)},${Math.round(position.getZ(i) * scale * 4000)}`;
  const spots = []; // { p, cloth, fixed, corners, links }
  const spotOf = new Int32Array(position.count);
  const byKey = new Map();
  for (let i = 0; i < position.count; i++) {
    const k = key(i);
    let id = byKey.get(k);
    if (id === undefined) {
      id = spots.length;
      byKey.set(k, id);
      spots.push({ p: new THREE.Vector3().fromBufferAttribute(position, i), cloth: null, fixed: false, corners: [], links: new Set() });
    }
    spotOf[i] = id;
    const spot = spots[id];
    spot.corners.push(i);
    const cloth = CLOTH_OF[triangles[Math.floor(i / 3)]];
    if (!cloth) spot.fixed = true;
    else if (!spot.cloth || CLOTH[cloth].smooth > CLOTH[spot.cloth].smooth) spot.cloth = cloth;
  }
  for (let t = 0; t < position.count; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = spotOf[t + k];
      const b = spotOf[t + ((k + 1) % 3)];
      if (a !== b) {
        spots[a].links.add(b);
        spots[b].links.add(a);
      }
    }
  }
  const dressed = spots.filter((s) => s.cloth);

  // Straight trouser legs: round each shin, out to HEM at the ankle.
  const v = new THREE.Vector3();
  const q = new THREE.Vector3();
  for (const side of ['l', 'r']) {
    const knee = frame.byName(`calf_${side}`);
    const ankle = frame.byName(`foot_${side}`);
    if (!knee || !ankle) continue;
    const shin = new THREE.Line3(knee, ankle);
    const calf = frame.names.indexOf(`calf_${side}`);
    for (const spot of dressed) {
      if (spot.cloth !== 'trousers' || spot.fixed) continue;
      const i = spot.corners[0];
      let w = 0;
      for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === calf) w += skinWeight.getComponent(i, k);
      if (w < 0.5) continue;
      v.copy(spot.p).applyMatrix4(mesh.bindMatrix);
      const t = shin.closestPointToPointParameter(v, true);
      shin.at(t, q);
      const out = v.clone().sub(q);
      const least = HEM * unit * smooth(t);
      if (out.length() < least) {
        out.setLength(least);
        spot.p.copy(q.add(out)).applyMatrix4(mesh.bindMatrix.clone().invert());
      }
    }
  }

  // The waist filled out across the body (not the arms).
  const shoulders = ['upperarm_l', 'upperarm_r'].map((n) => frame.byName(n));
  const across = shoulders[0].clone().sub(shoulders[1]);
  across.addScaledVector(frame.up, -across.dot(frame.up)).normalize();
  const arms = new Set(['upperarm_l', 'upperarm_r'].map((n) => frame.names.indexOf(n)));
  for (const spot of dressed) {
    if (spot.fixed) continue;
    const i = spot.corners[0];
    let arm = 0;
    for (let k = 0; k < 4; k++) if (arms.has(skinIndex.getComponent(i, k))) arm += skinWeight.getComponent(i, k);
    if (arm > 0.3) continue;
    v.copy(spot.p).applyMatrix4(mesh.bindMatrix).sub(frame.pelvis);
    const h = v.dot(frame.up) / frame.spineLength;
    const k = LOOSE.wider * THREE.MathUtils.clamp((LOOSE.chest - h) / (LOOSE.chest - WAIST), 0, 1)
      * THREE.MathUtils.clamp((h - LOOSE.hips) / (WAIST - LOOSE.hips), 0, 1);
    if (k > 0) spot.p.applyMatrix4(mesh.bindMatrix).addScaledVector(across, v.dot(across) * k).applyMatrix4(mesh.bindMatrix.clone().invert());
  }

  // Smoothing.
  const most = Math.max(...Object.values(CLOTH).map((c) => c.smooth));
  const next = dressed.map((s) => s.p.clone());
  for (let round = 0; round < most * 2; round++) {
    const factor = round % 2 ? -0.53 : 0.5;
    dressed.forEach((spot, n) => {
      next[n].copy(spot.p);
      if (spot.fixed || round >= CLOTH[spot.cloth].smooth * 2 || !spot.links.size) return;
      v.set(0, 0, 0);
      for (const id of spot.links) v.add(spots[id].p);
      v.multiplyScalar(1 / spot.links.size).sub(spot.p);
      next[n].addScaledVector(v, factor);
    });
    dressed.forEach((spot, n) => spot.p.copy(next[n]));
  }

  // Flat soles: the lowest part of each shoe pressed level.
  const inverse = mesh.bindMatrix.clone().invert();
  const height = (p) => v.copy(p).applyMatrix4(mesh.bindMatrix).sub(frame.pelvis).dot(frame.up);
  const shoes = dressed.filter((s) => s.cloth === 'shoes');
  if (shoes.length) {
    const sole = Math.min(...shoes.map((s) => height(s.p)));
    for (const spot of shoes) {
      const h = height(spot.p);
      if (h < sole + 0.018 * unit) spot.p.applyMatrix4(mesh.bindMatrix).addScaledVector(frame.up, sole - h).applyMatrix4(inverse);
    }
  }

  // Smooth normals for the cloth from its new shape, then the push.
  const face = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const normals = spots.map(() => new THREE.Vector3());
  for (let t = 0; t < position.count; t += 3) {
    const [a, b, c] = [spots[spotOf[t]].p, spots[spotOf[t + 1]].p, spots[spotOf[t + 2]].p];
    face.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a)); // area-weighted
    for (let k = 0; k < 3; k++) normals[spotOf[t + k]].add(face);
  }
  // The file's winding may face either way: match the file's own normals.
  let agree = 0;
  for (let i = 0; i < position.count; i += 7) agree += normals[spotOf[i]].dot(v.fromBufferAttribute(normal, i));
  const sign = agree < 0 ? -1 : 1;
  const upperarm = new Set(['upperarm_l', 'upperarm_r'].map((n) => frame.names.indexOf(n)));
  const loose = (spot) => {
    if (spot.cloth !== 'shirt') return 0;
    const i = spot.corners[0];
    let arm = 0;
    for (let k = 0; k < 4; k++) if (upperarm.has(skinIndex.getComponent(i, k))) arm += skinWeight.getComponent(i, k);
    const h = height(spot.p) / frame.spineLength; // 0 hips, 1 neck
    const waist = 1 - THREE.MathUtils.clamp((h - WAIST) / (LOOSE.chest - WAIST), 0, 1);
    return arm * LOOSE.sleeve + (1 - arm) * waist * LOOSE.waist;
  };
  spots.forEach((spot, id) => {
    if (!spot.cloth) return;
    const n = normals[id].normalize().multiplyScalar(sign);
    if (!spot.fixed) spot.p.addScaledVector(n, (CLOTH[spot.cloth].off + loose(spot)) * unit);
    for (const i of spot.corners) {
      position.setXYZ(i, spot.p.x, spot.p.y, spot.p.z);
      // A hem corner keeps the skin's normal on the skin's side.
      if (!spot.fixed || CLOTH_OF[triangles[Math.floor(i / 3)]]) normal.setXYZ(i, n.x, n.y, n.z);
    }
  });
  position.needsUpdate = true;
  normal.needsUpdate = true;
}

// A tile of fine fabric grain around `hex`, for painting cloth.
function grainTile(g, hex, amount) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 32;
  const t = tile.getContext('2d');
  const base = new THREE.Color(hex);
  const image = t.createImageData(32, 32);
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 32 * 32; i++) {
    // Mostly noise, a little of a diagonal twill.
    const x = i % 32;
    const y = Math.floor(i / 32);
    const n = (random() - 0.5) * amount + ((x + y) % 4 < 2 ? amount * 0.25 : -amount * 0.25);
    image.data[i * 4] = Math.max(0, Math.min(255, base.r * 255 + n));
    image.data[i * 4 + 1] = Math.max(0, Math.min(255, base.g * 255 + n));
    image.data[i * 4 + 2] = Math.max(0, Math.min(255, base.b * 255 + n));
    image.data[i * 4 + 3] = 255;
  }
  t.putImageData(image, 0, 0);
  return g.createPattern(tile, 'repeat');
}

// Paints the clothes into a copy of the body's skin texture (by each
// triangle's place in it), and a roughness map to go with it, so the dressed
// body is still one material and one draw call.
function dressBody(mesh, { triangles, hem, hemKind }) {
  const source = mesh.material.map.image;
  const w = source.width;
  const h = source.height;
  const colour = document.createElement('canvas');
  colour.width = w;
  colour.height = h;
  const g = colour.getContext('2d');
  g.drawImage(source, 0, 0);
  const rough = document.createElement('canvas');
  rough.width = w;
  rough.height = h;
  const r = rough.getContext('2d');
  const grey = (x) => `rgb(${Math.round(x * 255)}, ${Math.round(x * 255)}, ${Math.round(x * 255)})`;
  r.fillStyle = grey(SKIN_ROUGHNESS);
  r.fillRect(0, 0, w, h);
  const uv = mesh.geometry.attributes.uv;
  const paints = Object.fromEntries(Object.entries(CLOTH).map(([name, c]) => [name, grainTile(g, c.color, c.grain)]));
  for (const ctx of [g, r]) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.5; // over the seams between pieces of the texture, so no skin shows along them
  }
  const draw = (points, cloth, outline) => {
    if (points.length < 3) return;
    g.fillStyle = g.strokeStyle = paints[cloth];
    r.fillStyle = r.strokeStyle = grey(CLOTH[cloth].roughness);
    for (const ctx of [g, r]) {
      ctx.beginPath();
      points.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.fill();
      if (outline) ctx.stroke();
    }
  };
  // A triangle's corners in the texture. Its pieces of texture can wrap past
  // the edge; each triangle is drawn where its first corner is.
  const cornersOf = (t) => {
    const u0 = Math.floor(uv.getX(t * 3));
    const v0 = Math.floor(uv.getY(t * 3));
    return [0, 1, 2].map((k) => {
      const i = t * 3 + k;
      return { x: (uv.getX(i) - u0) * w, y: (1 - (uv.getY(i) - v0)) * h, s: hem[i] };
    });
  };
  for (let t = 0; t < triangles.length; t++) {
    const cloth = CLOTH_OF[triangles[t]];
    if (!cloth) continue;
    const points = cornersOf(t);
    const kind = hemKind[t * 3];
    if (cloth !== 'shirt' || !kind) {
      draw(points, cloth, true);
      continue;
    }
    // At a hem: cloth up to the line, and at the neck a ribbed band below it.
    const inside = clipPolygon(points, 0);
    if (inside.length === 3 && inside.every((p, k) => p === points[k])) draw(points, 'shirt', true);
    else draw(inside, 'shirt', false);
    if (kind === HEM_KIND.collar) draw(clipPolygon(inside, -COLLAR_BAND, true), 'collar', false);
  }
  const map = new THREE.CanvasTexture(colour);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const roughnessMap = new THREE.CanvasTexture(rough);
  return { map, roughnessMap };
}

// A clip fitted to the rig: rotations kept, hip height scaled to this body,
// the hips held over the spot (the referee moves himself), only the part from
// `from` (a share of its length) on.
function fitClip(clip, hipsName, hipScale, from = 0) {
  const tracks = [];
  for (const source of clip.tracks) {
    if (source.name.endsWith('.scale')) continue;
    let track = source.clone();
    if (from > 0) {
      track = track.trim(clip.duration * from, clip.duration);
      track.shift(-clip.duration * from);
    }
    if (track.name.endsWith('.position')) {
      if (!track.name.startsWith(`${hipsName}.`)) continue;
      const v = track.values;
      for (let i = 0; i < v.length; i += 3) {
        v[i] = 0;
        v[i + 1] *= hipScale;
        v[i + 2] = 0;
      }
    }
    tracks.push(track);
  }
  return new THREE.AnimationClip(clip.name, clip.duration * (1 - from), tracks);
}

// The pose as numbers, so two can be blended.
function poseState(name) {
  const pose = REFEREE_POSES[name] ?? REFEREE_POSES.stand;
  const arms = {};
  for (const [side, sign] of SIDES) {
    const arm = pose.arms?.[side];
    arms[side] = arm
      ? {
        w: 1,
        upper: new THREE.Vector3(sign * arm.upper[0], arm.upper[1], arm.upper[2]).normalize(),
        fore: new THREE.Vector3(sign * arm.fore[0], arm.fore[1], arm.fore[2]).normalize(),
      }
      : { w: 0, upper: null, fore: null };
  }
  return { lean: pose.lean ?? 0, crouch: pose.crouch ?? 0, nod: pose.nod ?? 0, arms };
}

const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();
const qc = new THREE.Quaternion();
const qr = new THREE.Quaternion(); // the rotation handed to rotateWorldBy
const va = new THREE.Vector3();
const vb = new THREE.Vector3();
const vc = new THREE.Vector3();

function slerpDir(a, b, t, out) {
  qa.setFromUnitVectors(a, b);
  qb.identity().slerp(qa, t);
  return out.copy(a).applyQuaternion(qb);
}

export async function loadRefereeBody({ height = 1.78, shadows = true } = {}) {
  const fbx = getLoader();
  const [driver, look, idleFile] = await Promise.all([
    fbx.loadAsync(`${ASSETS}models/characters/${DRIVER}.fbx`),
    loadBody(fbx, LOOK),
    fbx.loadAsync(`${ASSETS}animations/${IDLE.path}.fbx`),
  ]);
  const idleClip = idleFile.animations[0];
  if (!idleClip) throw new Error(`${IDLE.path}: no animation`);

  const owned = new Set(); // what dispose() frees
  const bones = {};
  driver.traverse((o) => {
    if (o.isBone) bones[o.name.replace(/^mixamorig:?/, '')] = o;
    if (o.isSkinnedMesh) {
      o.visible = false;
      owned.add(o.geometry);
      for (const m of [o.material].flat()) owned.add(m);
    }
  });
  for (const k of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand',
    'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot']) {
    if (!bones[k]) throw new Error(`${DRIVER}: missing bone ${k}`);
  }
  driver.animations = [];

  // ---- size, as the fighters are ----
  const meshes = [];
  look.obj.traverse((o) => o.isSkinnedMesh && meshes.push(o));
  const fit = (obj, scaleOnly) => {
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    const h = box.max.y - box.min.y;
    if (scaleOnly) obj.scale.setScalar(height / h);
    else obj.scale.multiplyScalar(height / h);
    obj.position.y -= box.min.y * (height / h);
  };
  fit(driver, true);
  fit(look.obj, false);
  const object = new THREE.Group();
  object.name = 'referee-body';
  object.add(driver, look.obj);
  object.updateMatrixWorld(true);

  // ---- dress him: slimmer, clothes painted on and standing off the skin ----
  const body = look.mesh;
  for (const mesh of meshes) {
    owned.add(mesh.geometry);
    owned.add(mesh.material); // eyes, brows and hair keep their (shared, cached) textures
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
  }
  {
    const frame = bindFrame(body);
    const sorted = sortBody(body, frame);
    const { triangles } = sorted;
    slimBody(body, frame);
    drapeCloth(body, triangles, frame, body.getWorldScale(va).x);
    const { map, roughnessMap } = dressBody(body, sorted);
    owned.add(body.material.map); // the plain skin texture, made for this body alone
    owned.add(map);
    owned.add(roughnessMap);
    body.material.map.dispose();
    body.material.map = map;
    body.material.roughnessMap = roughnessMap;
    body.material.roughness = 1;
    body.material.metalness = 0;
    body.material.name = 'referee-body';
    body.material.needsUpdate = true;
    body.geometry.computeBoundingSphere();
  }

  const vp = new THREE.Vector3();
  const vertexY = (i) => body.getVertexPosition(i, vp).applyMatrix4(body.matrixWorld).y;
  const count = body.geometry.attributes.position.count;
  let lowest = Infinity;
  for (let i = 0; i < count; i++) lowest = Math.min(lowest, vertexY(i));
  const sole = [];
  for (let i = 0; i < count; i++) if (vertexY(i) < lowest + 0.03) sole.push(i);
  const soleLift = 0; // the shoes are painted on: the sole is the body's
  const retargeter = bindRetarget(bones, look.bones);
  object.updateMatrixWorld(true);

  // Rest (T-pose) frames of the arm bones, in the body's own frame (+Z ahead, +X his left).
  const rest = {};
  for (const [side] of SIDES) {
    const arm = bones[`${side}Arm`];
    const fore = bones[`${side}ForeArm`];
    const hand = bones[`${side}Hand`];
    rest[side] = {
      upperDir: fore.getWorldPosition(new THREE.Vector3()).sub(arm.getWorldPosition(va)).normalize(),
      upperQuat: arm.getWorldQuaternion(new THREE.Quaternion()),
      foreLocal: fore.quaternion.clone(),
      // the bone's own axis toward its child, for aiming the forearm
      foreAxis: hand.position.clone().normalize(),
    };
  }

  // ---- the idle ----
  const hipsName = bones.Hips.name;
  const idleHips = idleClip.tracks.find((t) => t.name === `${hipsName}.position`);
  let hipScale = idleHips ? bones.Hips.position.y / idleHips.values[idleHips.values.length - 2] : 1;
  {
    // Scale the hip height until the lowest sole rests on the floor.
    const trial = fitClip(idleClip, hipsName, hipScale, IDLE.from);
    const mixer = new THREE.AnimationMixer(driver);
    const action = mixer.clipAction(trial).play();
    const base = driver.getWorldPosition(va).y;
    let low = Infinity;
    let hipY = 0;
    for (let i = 0; i <= 8; i++) {
      action.time = (trial.duration * i) / 8;
      mixer.update(0);
      object.updateMatrixWorld(true);
      retarget(retargeter);
      const y = sole.reduce((lo, v) => Math.min(lo, vertexY(v)), Infinity);
      if (y < low) {
        low = y;
        hipY = bones.Hips.getWorldPosition(vb).y - base;
      }
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(driver);
    hipScale *= (hipY - (low - soleLift)) / hipY;
  }
  const mixer = new THREE.AnimationMixer(driver);
  const idle = mixer.clipAction(fitClip(idleClip, hipsName, hipScale, IDLE.from));
  idle.play();
  idle.paused = true; // held on the clip's last frame, the settled pose
  idle.time = idle.getClip().duration;

  // ---- what the overrides touch: snapshot of the clip's values each frame ----
  const touched = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
    'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot',
    'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm'].map((k) => bones[k]);
  const clipQuat = touched.map((b) => b.quaternion.clone());
  const clipHips = bones.Hips.position.clone();
  const restoreClip = () => {
    touched.forEach((b, i) => b.quaternion.copy(clipQuat[i]));
    bones.Hips.position.copy(clipHips);
  };
  const saveClip = () => {
    touched.forEach((b, i) => clipQuat[i].copy(b.quaternion));
    clipHips.copy(bones.Hips.position);
  };

  // ---- pose blending ----
  let from = poseState('stand');
  let to = from;
  let blend = 1;
  let blendTime = 0.18;
  let poseName = 'stand';
  const now = poseState('stand'); // the blended pose of this frame
  function mix(t) {
    const k = smooth(t);
    now.lean = from.lean + (to.lean - from.lean) * k;
    now.crouch = from.crouch + (to.crouch - from.crouch) * k;
    now.nod = from.nod + (to.nod - from.nod) * k;
    for (const [side] of SIDES) {
      const a = from.arms[side];
      const b = to.arms[side];
      const out = now.arms[side];
      out.w = a.w + (b.w - a.w) * k;
      const ua = a.upper ?? b.upper;
      const ub = b.upper ?? a.upper;
      const fa = a.fore ?? b.fore;
      const fb = b.fore ?? a.fore;
      if (!ua) { out.upper = null; out.fore = null; continue; }
      out.upper = slerpDir(ua, ub, k, out.upper ?? new THREE.Vector3());
      out.fore = slerpDir(fa, fb, k, out.fore ?? new THREE.Vector3());
    }
  }
  function setPose(name, seconds = 0.18) {
    if (name === poseName) return;
    poseName = name;
    mix(Math.min(blend, 1)); // `now` is where he is
    from = {
      lean: now.lean, crouch: now.crouch, nod: now.nod,
      arms: Object.fromEntries(SIDES.map(([side]) => {
        const a = now.arms[side];
        return [side, { w: a.w, upper: a.upper?.clone() ?? null, fore: a.fore?.clone() ?? null }];
      })),
    };
    to = poseState(name);
    blend = seconds > 0 ? 0 : 1;
    blendTime = Math.max(seconds, 1e-3);
    mix(blend);
  }

  // ---- reaching ----
  // While a reach is set, the arm of that side that a pose raises (raiseLeft, raiseRight) goes to the point instead
  // of straight up: upper arm and forearm are aimed at an elbow below the line from the shoulder to the point,
  // as far as the arm is long, then eased in and out. The point is in the world (the winner's wrist).
  const reach = { side: null, point: new THREE.Vector3(), on: false };
  let reachWeight = 0;
  function setReach(sideName, point) {
    if (!point) {
      reach.on = false;
      return;
    }
    reach.side = sideName;
    reach.point.set(point.x, point.y, point.z);
    reach.on = true;
  }

  // ---- steps ----
  // Each foot is planted (`lock`, held still in the world) or swinging to its
  // next spot. `home` is where the idle puts the foot this frame: under him.
  const gait = {
    phase: 0, // through one stride, 0 to 1; the left foot swings from 0, the right from 0.5
    pace: 0, // 0 standing to 1 walking, eased
    stride: 0.5,
    started: false,
    feet: SIDES.map(() => ({
      lock: new THREE.Vector3(), lockQuat: new THREE.Quaternion(),
      home: new THREE.Vector3(), homeQuat: new THREE.Quaternion(),
      at: new THREE.Vector3(), atQuat: new THREE.Quaternion(), // where it is this frame
      swing: null,
    })),
  };
  const vel = new THREE.Vector3();
  const lead = new THREE.Vector3();

  function startSwing(foot, seconds) {
    foot.swing = { from: foot.lock.clone(), fromQuat: foot.lockQuat.clone(), t: 0, dur: Math.max(seconds, 0.12) };
  }

  function stepFeet(dt) {
    const speed = Math.hypot(vel.x, vel.z);
    const moving = speed > GAIT.moving;
    gait.pace += ((moving ? Math.min(1, speed / 1.4) : 0) - gait.pace) * (1 - Math.exp(-8 * dt));
    const [left, right] = gait.feet;
    // Put down where the idle has them: at the start, or after a jump (reset()).
    const far = (f) => Math.hypot(f.lock.x - f.home.x, f.lock.z - f.home.z) > 1.2;
    if (!gait.started || far(left) || far(right)) {
      for (const f of gait.feet) {
        f.lock.copy(f.home);
        f.lockQuat.copy(f.homeQuat);
        f.swing = null;
      }
      gait.started = true;
    }
    if (moving) {
      gait.stride = GAIT.step(speed);
      const cycle = gait.stride / speed;
      const before = gait.phase;
      gait.phase = (gait.phase + dt / cycle) % 1;
      const crossed = (mark) => (before <= gait.phase ? before < mark && gait.phase >= mark : before < mark || gait.phase >= mark);
      gait.feet.forEach((f, i) => {
        if (!f.swing && crossed(i * 0.5)) startSwing(f, GAIT.swing * cycle);
      });
      // A sudden turn can leave a planted foot out of reach: it steps at once.
      for (const f of gait.feet) {
        const other = f === left ? right : left;
        if (!f.swing && !other.swing && f.lock.distanceTo(f.home) > GAIT.reach * 1.8) startSwing(f, GAIT.swing * cycle);
      }
      // The foot lands ahead of where its hip will be, so it passes under the
      // hip in the middle of its time on the floor.
      lead.copy(vel).multiplyScalar(((1 - GAIT.swing) * cycle) / 2);
      if (lead.length() > GAIT.reach) lead.setLength(GAIT.reach);
    } else {
      lead.set(0, 0, 0);
      // Standing: a foot left out of place (or turned) steps back under him, one at a time.
      if (!left.swing && !right.swing) {
        const off = (f) => Math.hypot(f.lock.x - f.home.x, f.lock.z - f.home.z) + f.lockQuat.angleTo(f.homeQuat) * 0.12;
        const worst = off(left) >= off(right) ? left : right;
        if (off(worst) > GAIT.settle) startSwing(worst, GAIT.settleTime);
      }
    }
    for (const f of gait.feet) {
      if (f.swing) {
        const sw = f.swing;
        sw.t += dt;
        const k = Math.min(1, sw.t / sw.dur);
        // Where it will land: ahead of the spot under the hip by then.
        vc.copy(f.home).addScaledVector(vel, Math.max(0, sw.dur - sw.t)).add(lead);
        const e = smooth(k);
        f.at.lerpVectors(sw.from, vc, e);
        f.at.y = sw.from.y + (f.home.y - sw.from.y) * e
          + Math.sin(Math.PI * k) * GAIT.lift * THREE.MathUtils.clamp(sw.from.distanceTo(vc) / 0.4, 0.35, 1);
        f.atQuat.slerpQuaternions(sw.fromQuat, f.homeQuat, e);
        if (k >= 1) {
          f.lock.copy(vc);
          f.lock.y = f.home.y;
          f.lockQuat.copy(f.homeQuat);
          f.swing = null;
        }
      } else {
        f.at.copy(f.lock);
        f.at.y = f.home.y;
        f.atQuat.copy(f.lockQuat);
      }
    }
  }

  // ---- per frame ----
  let time = 0;
  const bodyQuat = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3(); // his left
  const forward = new THREE.Vector3();
  const target = new THREE.Quaternion();
  const bent = new THREE.Quaternion();
  const clipFore = new THREE.Quaternion();

  function rotateWorldBy(bone, q) {
    bone.getWorldQuaternion(qc);
    bone.parent.getWorldQuaternion(qa);
    bone.quaternion.copy(qa.invert().multiply(qb.copy(q).multiply(qc)));
    bone.updateMatrixWorld(true);
  }

  function setWorld(bone, q, weight = 1) {
    bone.parent.getWorldQuaternion(qa);
    qb.copy(qa.invert()).multiply(q);
    if (weight >= 1) bone.quaternion.copy(qb);
    else bone.quaternion.slerp(qb, weight);
    bone.updateMatrixWorld(true);
  }

  // The body-frame directions of his upper arm and forearm that put the wrist on the reach point (as near as the arm
  // is long), the elbow below the line to it and a little out.
  const reachUpper = new THREE.Vector3();
  const reachFore = new THREE.Vector3();
  const mixUpper = new THREE.Vector3();
  const mixFore = new THREE.Vector3();
  const rs = new THREE.Vector3();
  const re = new THREE.Vector3();
  const rw = new THREE.Vector3();
  const rd = new THREE.Vector3();
  const rp = new THREE.Vector3();
  const rq = new THREE.Quaternion();
  function reachDirections(name, sign) {
    bones[`${name}Arm`].getWorldPosition(rs);
    bones[`${name}ForeArm`].getWorldPosition(re);
    bones[`${name}Hand`].getWorldPosition(rw);
    const a = rs.distanceTo(re);
    const b = re.distanceTo(rw);
    rd.subVectors(reach.point, rs);
    const far = rd.length();
    rd.multiplyScalar(1 / (far || 1));
    const d = THREE.MathUtils.clamp(far, Math.abs(a - b) + 1e-3, (a + b) * 0.999);
    const x = (a * a - b * b + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, a * a - x * x));
    rp.set(0, -1, 0).addScaledVector(side, 0.5 * sign);
    rp.addScaledVector(rd, -rp.dot(rd));
    if (rp.lengthSq() < 1e-6) rp.copy(side).multiplyScalar(sign).addScaledVector(rd, -side.dot(rd) * sign);
    rp.normalize();
    re.copy(rs).addScaledVector(rd, x).addScaledVector(rp, h); // the elbow
    rw.copy(rs).addScaledVector(rd, d); // the wrist, as far as it reaches
    rq.copy(bodyQuat).invert();
    reachUpper.subVectors(re, rs).normalize().applyQuaternion(rq);
    reachFore.subVectors(rw, re).normalize().applyQuaternion(rq);
  }

  function overlay(dt) {
    object.getWorldQuaternion(bodyQuat);
    side.copy(X).applyQuaternion(bodyQuat);
    forward.set(0, 0, 1).applyQuaternion(bodyQuat);

    // Where the idle has the feet, before the hips move, then the steps.
    SIDES.forEach(([name], i) => {
      bones[`${name}Foot`].getWorldPosition(gait.feet[i].home);
      bones[`${name}Foot`].getWorldQuaternion(gait.feet[i].homeQuat);
    });
    stepFeet(dt);

    // The hips: lower for bent knees and when walking (bobbing with the
    // steps, over the foot on the floor); standing, a slow weight shift.
    const p = gait.pace;
    const still = 1 - p;
    const phase = gait.phase;
    const bob = GAIT.bob * gait.stride * p * 0.5 * (1 - Math.cos(4 * Math.PI * (phase - 0.2)));
    const drop = height * 0.5 * (1 - Math.cos(now.crouch)) * 1.15 + now.lean * 0.012 + GAIT.drop * p + bob;
    const sway = Math.sin(time * 0.8) * 0.014 * still - Math.sin(2 * Math.PI * phase) * 0.018 * p;
    const settle = (0.5 + 0.5 * Math.sin(time * 1.6 + 1)) * 0.004 * still;
    const back = now.crouch * 0.06 + now.lean * 0.03;
    bones.Hips.getWorldPosition(va);
    va.addScaledVector(up, -(drop + settle));
    va.addScaledVector(side, sway);
    va.addScaledVector(forward, -back);
    bones.Hips.position.copy(bones.Hips.parent.worldToLocal(va));
    bones.Hips.updateMatrixWorld(true);
    SIDES.forEach(([name], i) => {
      const f = gait.feet[i];
      twoBoneIK(bones[`${name}UpLeg`], bones[`${name}Leg`], bones[`${name}Foot`], f.at, 1, forward);
      setWorld(bones[`${name}Foot`], f.atQuat);
    });

    // Torso forward, chest breathing; the head brought back up to look ahead.
    const breathe = Math.sin(time * 1.45) * 0.012 * (1 - p * 0.5);
    const lean = now.lean + 0.04 * p;
    rotateWorldBy(bones.Spine, qr.setFromAxisAngle(side, lean * 0.3));
    rotateWorldBy(bones.Spine1, qr.setFromAxisAngle(side, lean * 0.35));
    rotateWorldBy(bones.Spine2, qr.setFromAxisAngle(side, lean * 0.35 - breathe));
    rotateWorldBy(bones.Neck, qr.setFromAxisAngle(side, -lean * 0.5 + now.nod * 0.4 + breathe * 0.5));
    rotateWorldBy(bones.Head, qr.setFromAxisAngle(side, -lean * 0.38 + now.nod * 0.6 + breathe * 0.5));

    for (const [name, sign] of SIDES) {
      const arm = now.arms[name];
      const upper = bones[`${name}Arm`];
      const fore = bones[`${name}ForeArm`];
      // Hanging arms swing against the legs: the left arm is back while the
      // left foot swings forward.
      const free = 1 - (arm.upper ? arm.w : 0);
      if (free > 1e-3) {
        // Standing, a hanging arm drifts a little, slowly and out of step with the other (a function of time,
        // so it is the same at any frame rate).
        const drift = Math.sin(time * 1.7 + (sign > 0 ? 0 : 2.4)) * 0.03 * still * free;
        rotateWorldBy(upper, qr.setFromAxisAngle(side, drift));
      }
      if (free > 1e-3 && p > 1e-3) {
        const ahead = 0.2 * p * free * (sign > 0 ? -1 : 1) * Math.cos(2 * Math.PI * (phase - 0.2));
        rotateWorldBy(upper, qr.setFromAxisAngle(side, -ahead));
        // The elbow bends most with the arm forward: linear in the swing (a max(0, ahead) here had a corner at
        // every crossing of the arm past the hip, a jolt in the hand).
        rotateWorldBy(fore, qr.setFromAxisAngle(side, -(0.12 + (ahead + 0.2 * p * free) * 0.3) * p * free));
      }
      if (!arm.upper || arm.w <= 1e-3) continue;
      // The pose's arm: the upper arm turned from its rest direction to the
      // pose's, the forearm bent from straight to its own; over the idle's arm.
      const r = rest[name];
      let aimUpper = arm.upper;
      let aimFore = arm.fore;
      if (reach.side === name && reachWeight > 1e-3) {
        reachDirections(name, sign);
        aimUpper = slerpDir(arm.upper, reachUpper, reachWeight, mixUpper);
        aimFore = slerpDir(arm.fore, reachFore, reachWeight, mixFore);
      }
      vb.copy(aimUpper).applyQuaternion(bodyQuat);
      qc.setFromUnitVectors(va.copy(r.upperDir).applyQuaternion(bodyQuat), vb);
      target.copy(qc).multiply(qa.copy(bodyQuat).multiply(r.upperQuat));
      setWorld(upper, target, arm.w);
      clipFore.copy(fore.quaternion);
      fore.quaternion.copy(r.foreLocal);
      fore.updateMatrixWorld(true);
      fore.getWorldQuaternion(qc);
      va.copy(r.foreAxis).applyQuaternion(qc);
      vc.copy(aimFore).applyQuaternion(bodyQuat);
      bent.setFromUnitVectors(va, vc).multiply(qc);
      fore.quaternion.copy(clipFore);
      setWorld(fore, bent, arm.w);
    }
  }

  // `motion.vx, motion.vz`: his velocity on the floor (m/s). Call after the
  // group he is in has been placed for this frame.
  function update(dt, motion = {}) {
    time += dt;
    if (blend < 1) {
      blend = Math.min(1, blend + dt / blendTime);
      mix(blend);
    }
    vel.set(motion.vx ?? 0, 0, motion.vz ?? 0);
    reachWeight += ((reach.on ? 1 : 0) - reachWeight) * (1 - Math.exp(-12 * dt));
    if (!reach.on && reachWeight < 1e-3) reach.side = null;
    restoreClip();
    mixer.update(dt);
    object.updateMatrixWorld(true);
    saveClip();
    overlay(dt);
    retarget(retargeter);
  }

  update(0);
  let triangles = 0;
  let drawCalls = 0;
  for (const mesh of meshes) {
    const g = mesh.geometry;
    triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
    drawCalls += Array.isArray(mesh.material) ? Math.max(1, g.groups.length) : 1;
  }

  return {
    object,
    get pose() { return poseName; },
    triangles,
    drawCalls,
    setPose,
    setReach,
    update,
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(driver);
      object.removeFromParent();
      for (const item of owned) item?.dispose?.();
      owned.clear();
    },
  };
}
