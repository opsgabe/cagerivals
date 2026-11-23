// The rooftop the fighter stands on (Lobby v2 step V2, docs/UI-GYM-HUB.md D67): a concrete roof under a night sky, a lit round
// platform under the hero with a glowing rim, a low parapet behind him, a ring corner and a heavy bag as smaller dressing at the
// sides, and the lights. Built from boxes, cylinders and a few textures drawn on canvases at load, so there are no asset files.
// The sky, the skylines, the moon, the beams and the dust are gym-backdrop.js. Metres; the fighter stands at the origin on the
// platform's top (y = 0) facing +z and the camera is in front of him.
//
//   const room = createGymRoom({ tier, shadows: renderer.shadowMap.enabled });
//   scene.add(room.group);               // the lights are in the group too
//   room.update(dt, { bagActive: true }); // once per drawn frame; no allocation
//   room.dispose();                      // geometry, materials and canvas textures
//
// The light count is fixed per tier (high 5, medium 4, lite 2) so the shaders never rebuild when the player changes a
// setting; "Shadows" only flips castShadow.

import * as THREE from 'three';
import { mergeStatic } from '../merge-static.js';
import { sequence } from './gym-backdrop.js';

/** The exposure and glow the gym is lit for. The stage sets them while it draws and puts the arena's back after. */
export const GYM_LIGHTING = Object.freeze({
  exposure: 1.05, bloomStrength: 0.6, bloomRadius: 0.55, bloomThreshold: 1.1, environmentIntensity: 0.3,
});

/** The roof: where the floor is (a little under the platform's top, which is the fighter's floor) and where the parapet stands. */
export const ROOF = Object.freeze({ floorY: -0.08, parapetZ: -9, parapetTop: 0.7, size: 44 });
/** The platforms: the hero's, and the smaller one under each party member (largest radius in metres; the stage makes them smaller when the free width is narrow, D85). */
export const PLATFORM = Object.freeze({ hero: 0.66, pair: 0.54 });
/** Where the neon sign hangs on the parapet, in metres right of the middle: in view on a wide window, beyond its edge on a tall one. */
export const SIGN_X = Object.freeze({ wide: 1.8, tall: 3.6 });
/**
 * The empty pedestal beside the hero when a party has a free slot (Lobby v2, D95): metres from the middle, metres behind the hero's
 * line (negative z is away from the camera), and its radius. It is dimmer than a lit platform (nobody stands on it), smaller and
 * further back, so it reads as a slot and not as a second hero; the page lays the "+ Invite" tag over it.
 */
export const GHOST = Object.freeze({ x: 0.8, z: -1.1, radius: 0.32, tagHeight: 0.1, glow: 0.3 });

const COLOR = {
  concrete: '#293050', parapet: '#141830', metal: '#1a1f3c', trim: '#a8232b', rimLight: '#6fe8ff',
};

const BLOB = { size: 1.2, opacity: 0.45 };

function canvas(size, draw) {
  const [w, h] = Array.isArray(size) ? size : [size, size];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Roofing concrete: speckle, panel seams every quarter, a few stains. Tiled across the roof.
function roofTexture(size) {
  return canvas(size, (g, w, h) => {
    const random = sequence(2024);
    g.fillStyle = COLOR.concrete;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < w * 0.9; i++) {
      const light = random() < 0.5;
      g.fillStyle = light ? 'rgba(255, 255, 255, 0.045)' : 'rgba(0, 0, 0, 0.09)';
      g.fillRect(random() * w, random() * h, 1 + random() * 2, 1 + random() * 2);
    }
    for (let i = 0; i < 7; i++) {
      const x = random() * w;
      const y = random() * h;
      const r = w * (0.06 + random() * 0.12);
      const stain = g.createRadialGradient(x, y, 0, x, y, r);
      stain.addColorStop(0, 'rgba(10, 12, 30, 0.22)');
      stain.addColorStop(1, 'rgba(10, 12, 30, 0)');
      g.fillStyle = stain;
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    g.fillStyle = 'rgba(8, 10, 26, 0.55)';
    for (let i = 0; i < 4; i++) {
      g.fillRect(0, (i * h) / 4, w, 2);
      g.fillRect((i * w) / 4, 0, 2, h);
    }
  });
}

// The parapet's face: a coping along the top, a seam every quarter, and a red stripe at the foot (the gym's own trim). Tiled along it.
function parapetTexture(size) {
  return canvas([size, size / 2], (g, w, h) => {
    g.fillStyle = COLOR.parapet;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(120, 140, 220, 0.16)';
    g.fillRect(0, 0, w, h * 0.12);
    g.fillStyle = 'rgba(0, 0, 10, 0.5)';
    for (let i = 0; i < 4; i++) g.fillRect((i * w) / 4, h * 0.12, 3, h * 0.88);
    g.fillStyle = COLOR.trim;
    g.fillRect(0, h * 0.86, w, h * 0.07);
  });
}

// The platform's top: a dark disc with a bright rim, an inner octagon (the cage) and a faint ring. Used as the colour map and
// as the emissive map, so the rim and the lines glow and the rest stays dark.
function platformTexture(size) {
  return canvas(size, (g, w) => {
    const c = w / 2;
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, w);
    const disc = g.createRadialGradient(c, c, 0, c, c, c);
    disc.addColorStop(0, '#2b3358');
    disc.addColorStop(0.85, '#1c2242');
    disc.addColorStop(1, '#151a36');
    g.fillStyle = disc;
    g.beginPath();
    g.arc(c, c, c * 0.985, 0, Math.PI * 2);
    g.fill();
    // The rim: a thick bright ring at the edge with a soft inner glow.
    const glow = g.createRadialGradient(c, c, c * 0.8, c, c, c * 0.97);
    glow.addColorStop(0, 'rgba(111, 232, 255, 0)');
    glow.addColorStop(1, 'rgba(111, 232, 255, 0.45)');
    g.fillStyle = glow;
    g.beginPath();
    g.arc(c, c, c * 0.97, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = COLOR.rimLight;
    g.lineWidth = Math.max(3, w * 0.022);
    g.beginPath();
    g.arc(c, c, c * 0.935, 0, Math.PI * 2);
    g.stroke();
    // The cage: an octagon inside, and a thin ring between.
    g.strokeStyle = 'rgba(111, 232, 255, 0.5)';
    g.lineWidth = Math.max(1.5, w * 0.006);
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      g.lineTo(c + Math.cos(a) * c * 0.62, c + Math.sin(a) * c * 0.62);
    }
    g.closePath();
    g.stroke();
    g.strokeStyle = 'rgba(111, 232, 255, 0.22)';
    g.beginPath();
    g.arc(c, c, c * 0.8, 0, Math.PI * 2);
    g.stroke();
  });
}

// What a platform casts on the roof around it: a soft round glow, as a white disc that is tinted by the material.
function glowTexture() {
  return canvas(128, (g, w) => {
    const radial = g.createRadialGradient(w / 2, w / 2, w * 0.2, w / 2, w / 2, w / 2);
    radial.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
    radial.addColorStop(0.5, 'rgba(255, 255, 255, 0.28)');
    radial.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = radial;
    g.fillRect(0, 0, w, w);
  });
}

// A neon sign: strokes on black. Used as the emissive map, so only the strokes glow.
function neonTexture(text) {
  return canvas([512, 128], (g, w, h) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    let size = Math.round(h * 0.62);
    g.font = `700 ${size}px "Barlow Condensed", "Roboto Condensed", "Arial Narrow", sans-serif`;
    const wide = g.measureText(text).width; // a browser has the width; the node stand-in says 0
    if (wide > w * 0.88) {
      size = Math.floor((size * w * 0.88) / wide);
      g.font = `700 ${size}px "Barlow Condensed", "Roboto Condensed", "Arial Narrow", sans-serif`;
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 5;
    g.shadowColor = '#ff3d8b';
    g.shadowBlur = 16;
    g.strokeStyle = '#ff8cbc';
    g.strokeText(text, w / 2, h * 0.52);
    g.fillStyle = '#ff6fa8';
    g.fillText(text, w / 2, h * 0.52);
  });
}

function blobTexture() {
  return canvas(128, (g, w, h) => {
    const radial = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    radial.addColorStop(0, 'rgba(0, 0, 0, 1)');
    radial.addColorStop(0.55, 'rgba(0, 0, 0, 0.55)');
    radial.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.fillStyle = radial;
    g.fillRect(0, 0, w, h);
  });
}

/**
 * @param {object} options
 * @param {{ label?: string }} options.tier  a quality tier (src/quality.js)
 * @param {boolean} [options.shadows]  whether the renderer draws shadows at all (the Shadows setting resolved)
 */
export function createGymRoom({ tier, shadows = false }) {
  const lite = tier.label === 'lite';
  const high = tier.label === 'high';
  const texSize = lite ? 256 : high ? 1024 : 512;
  const group = new THREE.Group();
  group.name = 'gym-room';
  const owned = { textures: [], materials: [], geometries: [] };
  const own = (kind, thing) => { owned[kind].push(thing); return thing; };
  const tex = (texture) => own('textures', texture);
  const standard = (parameters) => own('materials', new THREE.MeshStandardMaterial(parameters));
  const basic = (parameters) => own('materials', new THREE.MeshBasicMaterial(parameters));
  const box = (w, h, d) => own('geometries', new THREE.BoxGeometry(w, h, d));
  const mesh = (geometry, material, x, y, z, parent = group) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const { floorY } = ROOF;
  const NEON = high ? 2.4 : 1.6;
  const RIM_GLOW = high ? 1.3 : 1.9; // without the glow pass the rim has to carry itself

  // ---- The roof ----
  const roofMap = tex(roofTexture(texSize));
  roofMap.wrapS = roofMap.wrapT = THREE.RepeatWrapping;
  roofMap.repeat.set(ROOF.size / 4, ROOF.size / 4);
  const floor = mesh(own('geometries', new THREE.PlaneGeometry(ROOF.size, ROOF.size)), standard({ map: roofMap, roughness: 0.78, metalness: 0.05 }), 0, floorY, ROOF.parapetZ + ROOF.size / 2 - 1);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;

  // The parapet along the back, with a lit strip along its top edge; and a faint octagon painted on the roof round the hero.
  const parapetHeight = ROOF.parapetTop - floorY;
  const parapetMap = tex(parapetTexture(lite ? 128 : 256));
  parapetMap.wrapS = THREE.RepeatWrapping;
  parapetMap.repeat.set(ROOF.size / 4, 1);
  mesh(box(ROOF.size, parapetHeight, 0.4), standard({ map: parapetMap, roughness: 0.9 }), 0, floorY + parapetHeight / 2, ROOF.parapetZ);
  mesh(box(ROOF.size, 0.035, 0.06), basic({ color: new THREE.Color(0.35, 0.62, 1.4) }), 0, ROOF.parapetTop + 0.018, ROOF.parapetZ + 0.18);
  const octagon = mesh(own('geometries', new THREE.RingGeometry(3.2, 3.27, 8, 1, Math.PI / 8)), basic({
    color: 0x8fb4ff, transparent: true, opacity: 0.3, depthWrite: false,
  }), 0, floorY + 0.004, 0);
  octagon.rotation.x = -Math.PI / 2;

  // ---- The platform: a plinth, a top with the lit rim, and a glow on the roof round it. Shared by every platform made. ----
  const rimMap = tex(platformTexture(high ? 1024 : 512));
  const topMaterial = standard({
    map: rimMap, emissiveMap: rimMap, emissive: 0xffffff, emissiveIntensity: RIM_GLOW, roughness: 0.45, metalness: 0.3,
  });
  const plinthMaterial = standard({
    color: COLOR.metal, emissive: 0x0b4a5e, emissiveIntensity: high ? 0.5 : 0.9, roughness: 0.5, metalness: 0.6,
  });
  const glowMaterial = basic({
    map: tex(glowTexture()), color: COLOR.rimLight, transparent: true, opacity: high ? 0.3 : 0.5, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const plinthGeometry = own('geometries', new THREE.CylinderGeometry(1, 1.05, -floorY, lite ? 32 : 48, 1, true));
  const topGeometry = own('geometries', new THREE.CircleGeometry(1, lite ? 32 : 64));
  const glowGeometry = own('geometries', new THREE.PlaneGeometry(1, 1));
  const platforms = [];
  // The empty pedestal's materials: the same maps and shaders as the lit platform (so no new program), dimmer. Made the first time a
  // platform asks for them, so a room that never shows an empty slot owns nothing more.
  let dimMaterials = null;
  const dim = () => {
    dimMaterials ??= {
      top: standard({
        map: rimMap, emissiveMap: rimMap, emissive: 0xffffff, emissiveIntensity: RIM_GLOW * GHOST.glow, roughness: 0.45, metalness: 0.3,
      }),
      plinth: standard({
        color: COLOR.metal, emissive: 0x0b4a5e, emissiveIntensity: (high ? 0.5 : 0.9) * GHOST.glow, roughness: 0.5, metalness: 0.6,
      }),
    };
    return dimMaterials;
  };

  // ---- Ring corner, smaller, at the right: an apron with a post at its near corner and ropes along two sides ----
  const ring = new THREE.Group();
  group.add(ring);
  const apronW = 2.4;
  mesh(box(apronW, 0.9, apronW), standard({ color: '#3a1519', roughness: 0.8 }), 0, 0.45, 0, ring);
  mesh(box(apronW + 0.02, 0.06, apronW + 0.02), standard({ color: '#d7d9de', roughness: 0.6 }), 0, 0.82, 0, ring);
  mesh(box(apronW, 0.04, apronW), standard({ color: '#2d3a64', roughness: 0.75 }), 0, 0.92, 0, ring);
  const post = new THREE.Vector3(-apronW / 2 + 0.12, 0.9, apronW / 2 - 0.12);
  const postMat = standard({ color: '#2a2c33', roughness: 0.5, metalness: 0.5 });
  const ropeMat = standard({ color: '#d63a44', roughness: 0.5 });
  const padMat = standard({ color: '#d63a44', roughness: 0.7 });
  const corners = [post, new THREE.Vector3(apronW / 2 - 0.12, 0.9, post.z), new THREE.Vector3(post.x, 0.9, -apronW / 2 + 0.12)];
  for (const c of corners) {
    mesh(own('geometries', new THREE.CylinderGeometry(0.05, 0.05, 1.3, 10)), postMat, c.x, c.y + 0.65, c.z, ring);
    mesh(box(0.14, 0.18, 0.14), padMat, c.x, c.y + 0.5, c.z, ring);
  }
  const rope = (from, to, y) => {
    const length = from.distanceTo(to);
    const m = mesh(own('geometries', new THREE.CylinderGeometry(0.022, 0.022, length, 6)), ropeMat, (from.x + to.x) / 2, from.y + y, (from.z + to.z) / 2, ring);
    m.rotation.set(0, 0, Math.PI / 2);
    if (Math.abs(from.x - to.x) < 1e-6) m.rotation.set(Math.PI / 2, 0, 0);
    m.castShadow = true;
  };
  for (const y of [0.4, 0.75, 1.1]) {
    rope(post, corners[1], y);
    rope(post, corners[2], y);
  }
  // Merged while it still stands at the origin (a merge bakes the world matrix in), then moved and made smaller.
  mergeStatic(ring);
  ring.position.set(3.4, floorY, -3.1);
  ring.rotation.y = -0.45;
  ring.scale.setScalar(0.62);

  // ---- Heavy bag on a stand, smaller, at the left ----
  const bagStand = new THREE.Group();
  bagStand.position.set(-2.5, floorY, -2.7);
  bagStand.rotation.y = 0.3;
  bagStand.scale.setScalar(0.7);
  group.add(bagStand);
  const standMat = standard({ color: '#23273f', roughness: 0.5, metalness: 0.6 });
  mesh(box(0.9, 0.06, 0.7), standMat, 0, 0.03, 0, bagStand);
  mesh(own('geometries', new THREE.CylinderGeometry(0.05, 0.06, 2.5, 10)), standMat, -0.3, 1.25, 0, bagStand);
  mesh(box(0.9, 0.07, 0.07), standMat, 0.12, 2.5, 0, bagStand);
  const bagPivot = new THREE.Group();
  bagPivot.position.set(0.4, 2.48, 0);
  bagStand.add(bagPivot);
  const chainMat = standard({ color: '#8c929c', roughness: 0.4, metalness: 0.8 });
  const chainLength = 2.48 - 1.15 - 0.45;
  mesh(own('geometries', new THREE.CylinderGeometry(0.012, 0.012, chainLength, 6)), chainMat, 0, -chainLength / 2, 0, bagPivot);
  const bagMat = standard({ color: '#7b2a22', roughness: 0.5, metalness: 0.05 });
  const bagY = -chainLength - 0.575;
  const bag = mesh(own('geometries', new THREE.CylinderGeometry(0.17, 0.17, 1.15, lite ? 12 : 20)), bagMat, 0, bagY, 0, bagPivot);
  bag.castShadow = true;
  const capMat = standard({ color: '#1b1b1d', roughness: 0.7 });
  mesh(own('geometries', new THREE.CylinderGeometry(0.11, 0.17, 0.1, 12)), capMat, 0, bagY + 0.62, 0, bagPivot);
  mesh(own('geometries', new THREE.CylinderGeometry(0.17, 0.17, 0.06, 12)), capMat, 0, bagY - 0.6, 0, bagPivot);

  // ---- A neon sign on the face of the parapet, right of the middle (1.8 m, so the friends column of a 1366 px screen and up does not cover it, D99) ----
  const neonMaterial = own('materials', new THREE.MeshStandardMaterial({
    color: '#000000', emissive: '#ffffff', emissiveMap: tex(neonTexture('FIGHT NIGHT')), emissiveIntensity: NEON, roughness: 1,
  }));
  const sign = mesh(own('geometries', new THREE.PlaneGeometry(2.2, 0.55)), neonMaterial, SIGN_X.wide, floorY + parapetHeight * 0.55, ROOF.parapetZ + 0.205);

  // ---- Lights: a fixed number per tier ----
  const hemi = new THREE.HemisphereLight(0x8aa4ff, 0x1c1d38, 0.4); // moonlit sky over a dark roof
  const key = new THREE.SpotLight(0xffc88a, 85, 14, 0.62, 0.55, 2); // about 3000 K, from the upper left front
  key.position.set(-2.6, 3.0, 3.2);
  key.target.position.set(0, 1.0, 0);
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 1.5;
  key.shadow.camera.far = 12;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  group.add(hemi, key, key.target);
  const lights = { hemi, key, rim: null, fill: null, lamp: null };
  if (!lite) {
    lights.rim = new THREE.DirectionalLight(0x8fb4ff, 2.0); // the moon, from behind right, for separation
    lights.rim.position.set(2.5, 2.6, -3);
    lights.rim.target.position.set(0, 1.0, 0);
    lights.fill = new THREE.DirectionalLight(0xffe7cf, 0.45);
    lights.fill.position.set(3, 1.5, 3);
    group.add(lights.rim, lights.rim.target, lights.fill);
  }
  if (high) {
    lights.lamp = new THREE.PointLight(0x58e0ff, 2.4, 3.4, 2); // the platform lights his legs from below, from the front
    lights.lamp.position.set(0, 0.08, 1.2);
    group.add(lights.lamp);
  }

  // ---- Blob shadows, for when the renderer draws no real ones ----
  const blobMap = tex(blobTexture());
  const blobMat = own('materials', new THREE.MeshBasicMaterial({
    map: blobMap, transparent: true, opacity: BLOB.opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  }));
  const blobGeometry = own('geometries', new THREE.PlaneGeometry(BLOB.size, BLOB.size));
  const blobs = [];

  let sway = 0;
  let shadowsOn = false;
  function setShadows(on) {
    shadowsOn = Boolean(on);
    key.castShadow = shadowsOn;
    for (const blob of blobs) blob.visible = !shadowsOn;
  }
  setShadows(shadows);

  return {
    group,
    lights,
    /**
     * A lit round platform at (x, z): the hero's, or a smaller one for a party member. A group: move it by `position.x`, size it by `scale` (x and z).
     * With `dim` it is the empty pedestal of a free party slot: the same shape, less light, and no glow on the roof round it.
     */
    addPlatform(x = 0, z = 0, radius = PLATFORM.hero, { dim: empty = false } = {}) {
      const platform = new THREE.Group();
      platform.name = empty ? 'gym-platform-empty' : 'gym-platform';
      platform.position.set(x, 0, z);
      platform.scale.set(radius, 1, radius);
      const plinth = new THREE.Mesh(plinthGeometry, empty ? dim().plinth : plinthMaterial);
      plinth.position.y = floorY / 2;
      plinth.receiveShadow = true;
      const top = new THREE.Mesh(topGeometry, empty ? dim().top : topMaterial);
      top.rotation.x = -Math.PI / 2;
      top.position.y = 0;
      top.receiveShadow = true;
      platform.add(plinth, top);
      if (!empty) {
        const glow = new THREE.Mesh(glowGeometry, glowMaterial);
        glow.rotation.x = -Math.PI / 2;
        glow.position.y = floorY + 0.006;
        glow.scale.set(3.6, 3.6, 1);
        platform.add(glow);
      }
      group.add(platform);
      platforms.push(platform);
      return platform;
    },
    /** Takes a platform made by addPlatform away again (a partner left); its geometry and materials are the room's and stay. */
    removePlatform(platform) {
      const at = platforms.indexOf(platform);
      if (at !== -1) platforms.splice(at, 1);
      group.remove(platform);
    },
    /** Meshes under a fighter at (x, z); hidden while real shadows are on. */
    addBlob(x = 0, z = 0) {
      const blob = new THREE.Mesh(blobGeometry, blobMat);
      blob.rotation.x = -Math.PI / 2;
      blob.position.set(x, 0.006, z);
      blob.visible = !shadowsOn;
      group.add(blob);
      blobs.push(blob);
      return blob;
    },
    /** Takes a blob made by addBlob away again (a partner left); its geometry and material are the room's and stay. */
    removeBlob(blob) {
      const at = blobs.indexOf(blob);
      if (at !== -1) blobs.splice(at, 1);
      group.remove(blob);
    },
    /** The window's shape: the neon sign stands right of the middle on a wide window and out of sight on a tall one, where it would be cut in half by the edge (D99). */
    setView(aspect) {
      sign.position.x = aspect < 1 ? SIGN_X.tall : SIGN_X.wide;
    },
    setShadows,
    get shadows() { return shadowsOn; },
    get platformCount() { return platforms.length; },
    /** The materials to rebuild when the Shadows setting flips (their programs were made for the old flag). */
    get materials() { return owned.materials; },
    /** The lights that count toward the tier's fixed number, for tests. */
    get lightCount() { return Object.values(lights).filter(Boolean).length; },
    /** What it owns, for the leak test. */
    get owned() { return { geometries: owned.geometries.length, materials: owned.materials.length, textures: owned.textures.length }; },
    /**
     * Once per drawn frame. The bag sways while the heavy bag clip plays and settles when it ends; with motion
     * reduced it stays still. The platform's rim breathes a little.
     */
    update(dt, { bagActive = false, reduced = false, seconds = 0 } = {}) {
      if (lite || reduced) {
        sway = 0;
      } else {
        const want = bagActive ? 1 : 0;
        sway += (want - sway) * Math.min(1, dt * 2.5);
      }
      bagPivot.rotation.z = Math.sin(seconds * 1.7) * 0.05 * sway;
      bagPivot.rotation.x = Math.sin(seconds * 1.3 + 1) * 0.025 * sway;
      topMaterial.emissiveIntensity = RIM_GLOW + (reduced ? 0 : Math.sin(seconds * 1.4) * 0.12);
      if (neonMaterial) neonMaterial.emissiveIntensity = NEON + (reduced ? 0 : Math.sin(seconds * 3.1) * 0.12);
    },
    dispose() {
      group.removeFromParent();
      // merged meshes made after construction own geometries the lists do not know: walk the group too.
      group.traverse((object) => {
        if (object.geometry) object.geometry.dispose();
      });
      for (const g of owned.geometries) g.dispose();
      for (const m of owned.materials) m.dispose();
      for (const t of owned.textures) t.dispose();
      owned.geometries.length = owned.materials.length = owned.textures.length = 0;
      blobs.length = 0;
      platforms.length = 0;
    },
  };
}
