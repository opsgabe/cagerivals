// The gym the fighter stands in: a small room built from boxes, cylinders and a few textures drawn on canvases at load,
// so there are no new asset files. Back wall with three mirror panels and a banner, lockers along the left wall, a heavy
// bag on a chain, the corner of a ring on the right, warm light from the upper left and a cooler rim from behind.
// Metres; the fighter stands at the origin facing +z and the camera is in front of him.
//
//   const room = createGymRoom({ tier, shadows: renderer.shadowMap.enabled });
//   scene.add(room.group);               // the lights are in the group too
//   room.update(dt, { bagActive: true }); // once per drawn frame; no allocation
//   room.dispose();                      // geometry, materials and canvas textures
//
// The mirrors are baked pictures of the room, not live reflections: the Reflector addon is not part of the vendored
// three.js. The light count is fixed per tier (high 5, medium 4, lite 2) so the shaders never rebuild when the
// player changes a setting; "Shadows" only flips castShadow.

import * as THREE from 'three';
import { mergeStatic } from '../merge-static.js';

/** The exposure and glow the gym is lit for. The stage sets them while it draws and puts the arena's back after. */
export const GYM_LIGHTING = Object.freeze({
  exposure: 1.05, bloomStrength: 0.55, bloomRadius: 0.5, bloomThreshold: 1.1, environmentIntensity: 0.35,
});

// The room: x is across, z is toward the camera. The width is what the camera at 5 m can see of the side walls; a wider
// room would have its walls out of the picture.
export const ROOM = Object.freeze({ width: 6.4, depth: 7, height: 3.2 });
const BACK = -ROOM.depth / 2; // z of the back wall
const SIDE = ROOM.width / 2;

// Colours: warm wood and leather against cool walls, so the fighter's skin stays the warmest thing in the picture.
const COLOR = {
  back: '#262a33', side: '#2d2b2c', ceiling: '#17181c', wood: '#8d6139', trim: '#a8232b', metal: '#4b525e', background: '#0f1013',
};

const BLOB = { size: 1.2, opacity: 0.55 };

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

// Wood boards: planks with a grain of thin darker lines, tiled across the floor.
function floorTexture(size) {
  return canvas(size, (g, w, h) => {
    const planks = 8;
    const ph = h / planks;
    for (let i = 0; i < planks; i++) {
      const lift = ((i * 37) % 11) / 11 - 0.5;
      g.fillStyle = `hsl(28 ${38 + lift * 8}% ${31 + lift * 7}%)`;
      g.fillRect(0, i * ph, w, ph);
      for (let k = 0; k < 14; k++) {
        const y = i * ph + ((k * 53 + i * 17) % 100) / 100 * ph;
        g.fillStyle = `rgba(0, 0, 0, ${0.05 + ((k * 7) % 5) * 0.012})`;
        g.fillRect(0, y, w, 1);
      }
      g.fillStyle = 'rgba(0, 0, 0, 0.45)';
      g.fillRect(0, i * ph, w, 2);
      const cut = ((i * 211) % 100) / 100 * w;
      g.fillRect(cut, i * ph, 2, ph);
    }
  });
}

// A locker door: a vent grille at the top and the bottom, a handle, a number plate.
function lockerTexture(size) {
  return canvas([size / 2, size], (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#59616d');
    grad.addColorStop(0.5, '#6a727e');
    grad.addColorStop(1, '#4e5560');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(0, 0, 0, 0.55)';
    for (const top of [0.08, 0.84]) {
      for (let i = 0; i < 7; i++) g.fillRect(w * 0.18, h * (top + i * 0.0175), w * 0.64, h * 0.008);
    }
    g.fillStyle = '#c9ccd2';
    g.fillRect(w * 0.68, h * 0.46, w * 0.09, h * 0.07);
    g.fillStyle = '#2a2d33';
    g.fillRect(w * 0.36, h * 0.26, w * 0.28, h * 0.05);
    g.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, w - 3, h - 3);
  });
}

// The banner above the mirrors.
function bannerTexture(width) {
  return canvas([width, width / 6], (g, w, h) => {
    g.fillStyle = '#13151a';
    g.fillRect(0, 0, w, h);
    g.fillStyle = COLOR.trim;
    g.fillRect(0, h - 6, w, 6);
    g.fillStyle = '#eceef3';
    g.font = `800 ${Math.round(h * 0.66)}px "Barlow Condensed", "Roboto Condensed", "Arial Narrow", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('CAGE RIVALS', w / 2, h * 0.48);
  });
}

// A neon sign: pink strokes on black. Used as the emissive map, so only the strokes glow.
function neonTexture() {
  return canvas([512, 128], (g, w, h) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.font = `700 ${Math.round(h * 0.78)}px "Barlow Condensed", "Roboto Condensed", "Arial Narrow", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 9;
    g.shadowColor = '#ff3d8b';
    g.shadowBlur = 16;
    g.strokeStyle = '#ff8cbc';
    g.strokeText('TRAIN', w / 2, h * 0.52);
    g.fillStyle = '#ff6fa8';
    g.fillText('TRAIN', w / 2, h * 0.52);
  });
}

// What a mirror shows: a soft, cool picture of the opposite wall and the floor with a few warm lights, and a diagonal sheen
// across the glass, slightly blurred.
function mirrorTexture(index) {
  return canvas([256, 213], (g, w, h) => {
    const wall = g.createLinearGradient(0, 0, 0, h);
    wall.addColorStop(0, '#2b3039');
    wall.addColorStop(0.64, '#1d2027');
    wall.addColorStop(0.64, '#3d2a1b');
    wall.addColorStop(1, '#1f150d');
    g.fillStyle = wall;
    g.fillRect(0, 0, w, h);
    for (const [x, y, r] of [[0.25 + index * 0.18, 0.1, 0.22], [0.75 - index * 0.14, 0.14, 0.16]]) {
      const glow = g.createRadialGradient(w * x, h * y, 2, w * x, h * y, w * r);
      glow.addColorStop(0, 'rgba(255, 214, 150, 0.75)');
      glow.addColorStop(1, 'rgba(255, 214, 150, 0)');
      g.fillStyle = glow;
      g.fillRect(0, 0, w, h);
    }
    g.fillStyle = 'rgba(255, 255, 255, 0.09)';
    g.beginPath();
    g.moveTo(w * 0.12, 0);
    g.lineTo(w * 0.4, 0);
    g.lineTo(w * 0.18, h);
    g.lineTo(0, h);
    g.fill();
    g.filter = 'blur(2px)';
    g.drawImage(g.canvas, 0, 0);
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
 * @param {{ lightSet?: string, maxPixelRatio?: number, label?: string }} options.tier  a quality tier (src/quality.js)
 * @param {boolean} [options.shadows]  whether the renderer draws shadows at all (the Shadows setting resolved)
 * @param {boolean} [options.reduced]  no sway and no flicker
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
  const box = (w, h, d) => own('geometries', new THREE.BoxGeometry(w, h, d));
  const mesh = (geometry, material, x, y, z, parent = group) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };

  // ---- The room ----
  const floorMap = tex(floorTexture(texSize));
  floorMap.wrapS = floorMap.wrapT = THREE.RepeatWrapping;
  floorMap.repeat.set(3, 3.5);
  const floor = mesh(own('geometries', new THREE.PlaneGeometry(ROOM.width, ROOM.depth + 3.5)), standard({ map: floorMap, roughness: 0.55 }), 0, 0, 1.75);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;

  const backMat = standard({ color: COLOR.back, roughness: 0.92 });
  const sideMat = standard({ color: COLOR.side, roughness: 0.92 });
  const trimMat = standard({ color: COLOR.trim, roughness: 0.6 });
  mesh(box(ROOM.width, ROOM.height, 0.1), backMat, 0, ROOM.height / 2, BACK - 0.05);
  for (const side of [-1, 1]) mesh(box(0.1, ROOM.height, ROOM.depth), sideMat, side * (SIDE + 0.05), ROOM.height / 2, 0);
  mesh(box(ROOM.width, 0.1, ROOM.depth), standard({ color: COLOR.ceiling, roughness: 1 }), 0, ROOM.height + 0.05, 0);
  // A red stripe along the foot of the walls.
  mesh(box(ROOM.width, 0.14, 0.04), trimMat, 0, 0.07, BACK + 0.02);
  mesh(box(0.04, 0.14, ROOM.depth), trimMat, -SIDE + 0.02, 0.07, 0);
  mesh(box(0.04, 0.14, ROOM.depth), trimMat, SIDE - 0.02, 0.07, 0);

  // ---- Mirrors and banner on the back wall ----
  const frameMat = standard({ color: '#14151a', roughness: 0.4, metalness: 0.4 });
  const panelW = 1.8;
  const panelH = 1.9;
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * (panelW + 0.16);
    mesh(box(panelW + 0.1, panelH + 0.1, 0.03), frameMat, x, 1.25, BACK + 0.015);
    const glass = standard({ map: tex(mirrorTexture(i)), roughness: 0.14, metalness: 0.15, envMapIntensity: 0.6 });
    mesh(own('geometries', new THREE.PlaneGeometry(panelW, panelH)), glass, x, 1.25, BACK + 0.035);
  }
  mesh(own('geometries', new THREE.PlaneGeometry(3.6, 0.6)), standard({ map: tex(bannerTexture(Math.min(1024, texSize * 2))), roughness: 0.85 }), 0, 2.52, BACK + 0.012);

  // ---- Lockers along the left wall, near the back: six, 0.4 wide, 0.5 deep, 1.9 high ----
  // One material for every face, so the six boxes merge into a single mesh below.
  const lockers = new THREE.Group();
  group.add(lockers);
  const door = standard({ map: tex(lockerTexture(texSize / 2)), roughness: 0.5, metalness: 0.6 });
  for (let i = 0; i < 6; i++) {
    const locker = new THREE.Mesh(box(0.5, 1.9, 0.4), door);
    locker.position.set(-SIDE + 0.28, 0.95, BACK + 0.25 + i * 0.4);
    lockers.add(locker);
  }

  // ---- Heavy bag on a chain ----
  const bagPivot = new THREE.Group();
  bagPivot.position.set(-1.55, ROOM.height - 0.02, -0.9);
  group.add(bagPivot);
  const chainMat = standard({ color: '#8c929c', roughness: 0.4, metalness: 0.8 });
  const chainLength = ROOM.height - 1.15 - 0.45 - 0.02;
  mesh(own('geometries', new THREE.CylinderGeometry(0.012, 0.012, chainLength, 6)), chainMat, 0, -chainLength / 2, 0, bagPivot);
  const bagMat = standard({ color: '#7b2a22', roughness: 0.5, metalness: 0.05 });
  const bagY = -chainLength - 0.575;
  const bag = mesh(own('geometries', new THREE.CylinderGeometry(0.17, 0.17, 1.15, lite ? 12 : 20)), bagMat, 0, bagY, 0, bagPivot);
  bag.castShadow = true;
  mesh(own('geometries', new THREE.CylinderGeometry(0.11, 0.17, 0.1, 12)), standard({ color: '#1b1b1d', roughness: 0.7 }), 0, bagY + 0.62, 0, bagPivot);
  mesh(own('geometries', new THREE.CylinderGeometry(0.17, 0.17, 0.06, 12)), standard({ color: '#1b1b1d', roughness: 0.7 }), 0, bagY - 0.6, 0, bagPivot);

  // ---- Ring corner: an apron at 0.9 m with a post at its near-left corner and ropes running along two sides ----
  const ring = new THREE.Group();
  group.add(ring);
  const apronW = 2.4;
  const apronCenter = new THREE.Vector3(SIDE - apronW / 2, 0.45, BACK + apronW / 2);
  mesh(box(apronW, 0.9, apronW), standard({ color: '#3a1519', roughness: 0.8 }), apronCenter.x, apronCenter.y, apronCenter.z, ring);
  mesh(box(apronW + 0.02, 0.06, apronW + 0.02), standard({ color: '#d7d9de', roughness: 0.6 }), apronCenter.x, 0.82, apronCenter.z, ring);
  mesh(box(apronW, 0.04, apronW), standard({ color: '#2d3a64', roughness: 0.75 }), apronCenter.x, 0.92, apronCenter.z, ring);
  const post = new THREE.Vector3(apronCenter.x - apronW / 2 + 0.12, 0.9, apronCenter.z + apronW / 2 - 0.12);
  const postMat = standard({ color: '#2a2c33', roughness: 0.5, metalness: 0.5 });
  const ropeMat = standard({ color: '#d63a44', roughness: 0.5 });
  const padMat = standard({ color: '#d63a44', roughness: 0.7 });
  const corners = [post, new THREE.Vector3(SIDE - 0.12, 0.9, post.z), new THREE.Vector3(post.x, 0.9, BACK + 0.12)];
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

  // ---- Lamps and the neon sign ----
  const lampMat = own('materials', new THREE.MeshStandardMaterial({ color: '#fff0d0', emissive: '#ffd9a0', emissiveIntensity: 2.2, roughness: 0.4 }));
  for (const x of [-1.6, 1.6]) mesh(box(1.1, 0.06, 0.2), lampMat, x, ROOM.height - 0.06, -0.2);
  let neonMaterial = null;
  if (high) {
    neonMaterial = own('materials', new THREE.MeshStandardMaterial({
      color: '#000000', emissive: '#ffffff', emissiveMap: tex(neonTexture()), emissiveIntensity: 3.2, roughness: 1,
    }));
    mesh(own('geometries', new THREE.PlaneGeometry(1.2, 0.3)), neonMaterial, 2.4, 2.45, BACK + 0.02);
  }
  // Props that never move are merged into a few meshes: fewer draw calls for a small gain in memory.
  mergeStatic(lockers);
  mergeStatic(ring);

  // ---- Lights: a fixed number per tier ----
  const hemi = new THREE.HemisphereLight(0xdfe6ff, 0x3a2b20, 0.4);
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
    lights.rim = new THREE.DirectionalLight(0x9db8ff, 1.6); // cooler, from behind right, for separation
    lights.rim.position.set(2.5, 2.6, -3);
    lights.rim.target.position.set(0, 1.0, 0);
    lights.fill = new THREE.DirectionalLight(0xffe7cf, 0.5);
    lights.fill.position.set(3, 1.5, 3);
    group.add(lights.rim, lights.rim.target, lights.fill);
  }
  if (high) {
    lights.lamp = new THREE.PointLight(0xffd9a0, 14, 6, 2);
    lights.lamp.position.set(0, ROOM.height - 0.4, -0.5);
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
    setShadows,
    get shadows() { return shadowsOn; },
    /** The materials to rebuild when the Shadows setting flips (their programs were made for the old flag). */
    get materials() { return owned.materials; },
    /** The lights that count toward the tier's fixed number, for tests. */
    get lightCount() { return Object.values(lights).filter(Boolean).length; },
    /**
     * Once per drawn frame. The bag sways while the heavy bag clip plays and settles when it ends; with motion
     * reduced it stays still.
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
      if (neonMaterial) neonMaterial.emissiveIntensity = reduced ? 3.2 : 3.0 + Math.sin(seconds * 3.1) * 0.15;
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
    },
  };
}
