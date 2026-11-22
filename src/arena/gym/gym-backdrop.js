// What stands behind the hero: a fight-night sky over a city (Lobby v2 step V2, docs/UI-GYM-HUB.md D67). A gradient dome, two
// skylines drawn on canvases at load (lit windows, stars, a gap for the moon), a moon with a halo, a few spotlight beams, and
// dust in the light. Nothing is loaded from a file. Metres; the camera looks level from about (0, 1, 4) toward -z.
//
//   const backdrop = createGymBackdrop({ tier });
//   scene.add(backdrop.group);
//   scene.background = backdrop.color;      // the colour --cr-gym-backdrop in gym.css must match
//   scene.fog = backdrop.fog;               // set before the scene's shaders compile
//   backdrop.setView(width / height);       // the moon stands at the same place on the screen on a wide window and a phone
//   backdrop.update(dt, { seconds, reduced });
//   backdrop.dispose();                     // geometry, materials and canvas textures
//
// Cost, by tier (draw calls / canvas textures): high and medium 6 (sky, moon, two skylines, beams, dust) / 4; lite 3 (sky,
// moon, one skyline) / 2. The
// dome, the skylines and the moon are drawn first, behind everything, and write no depth. The beams and the motes are
// additive and light up nothing: the scene's real lights are the room's (a fixed number per tier).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** The colours the page repeats: gym.css `--cr-gym-backdrop` is `backdrop`, the veil and the boot skeleton paint the same sky. */
export const GYM_SKY = Object.freeze({
  backdrop: '#0d1335',
  fog: '#1b2253',
  /** Sky, by elevation above the camera's horizon in degrees (the camera sees about -15 to +15). */
  stops: Object.freeze([
    [-90, '#080b22'], [-10, '#14163c'], [0, '#8c3f70'], [4, '#4d3380'], [8, '#24307f'], [14, '#172872'], [30, '#0d1650'], [90, '#050820'],
  ]),
});

/** Radii of the layers, outward: the moon is behind every skyline, the dome behind the moon. Camera far must exceed DOME. */
export const LAYERS = Object.freeze({
  near: { radius: 22, arc: 84, bottom: -2, top: 9 },
  far: { radius: 30, arc: 130, bottom: -2, top: 9 },
  moon: 38,
  dome: 46,
});
const EYE_HEIGHT = 1;

// Where the moon stands: its angular radius, its height above the horizon, and how far across the screen (0 the middle, 1 the
// edge) it is, whatever the shape of the window.
export const MOON = Object.freeze({ radius: 2.8, elevation: 5.3, across: 0.46, halo: 2.4 });

/** How far the camera is from the middle of the layers (its distance from the hero): the layers are seen from this far in front of their centre. */
const CAMERA_BACK = 4.1;
/** What share (0..1) of a layer's texture height reaches `degrees` above the horizon at the camera's eye height. */
export function heightShare(degrees, layer) {
  const { radius, bottom, top } = LAYERS[layer];
  return Math.min(1, Math.max(0, (EYE_HEIGHT + Math.tan((degrees * Math.PI) / 180) * (radius + CAMERA_BACK) - bottom) / (top - bottom)));
}
// The buildings' tops, as how high they stand above the horizon the camera sees (degrees): typical blocks, the odd tower, and the valley under the moon.
const SKYLINE = Object.freeze({
  near: { low: 1.6, high: 4.4, tower: 7.4, valley: 1.8 },
  far: { low: 2.6, high: 5.4, tower: 8.6, valley: 2.6 },
});

const BEAM_OPACITY = 0.65; // of the cone's brightest point; the beams are additive

const BUDGET = {
  high: { near: [1024, 512], far: [512, 256], moon: 256, motes: 120, beams: true, far_layer: true },
  medium: { near: [1024, 512], far: [512, 256], moon: 256, motes: 70, beams: true, far_layer: true },
  lite: { near: [512, 256], far: null, moon: 128, motes: 0, beams: false, far_layer: false },
};

/** A small deterministic random sequence (mulberry32), so a texture is the same on every load and in every test. */
export function sequence(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The texture x (0..1) of a direction `azimuth` degrees right of straight ahead, on a band of `arc` degrees seen from inside
 * a cylinder: a cylinder's u runs against the view, so the right of the picture is the small end of the texture.
 */
export const azimuthToU = (azimuth, arc) => 0.5 - azimuth / arc;

/** The elevation in degrees above the camera's horizon of a world height at `radius`, as the camera at EYE_HEIGHT sees it. */
export const elevationOf = (y, radius) => (Math.atan2(y - EYE_HEIGHT, radius) * 180) / Math.PI;

/** On a narrow window the moon is smaller, or it would fill the width of a phone held upright. */
export const moonScale = (aspect) => Math.min(1, 0.45 + 0.4 * Math.max(0, aspect));

/** Where, in azimuth and elevation (degrees), the moon stands for a window `aspect` times as wide as it is tall. */
export function moonDirection(aspect) {
  const tanHalf = Math.tan((15 * Math.PI) / 180); // the lens is 30 degrees tall
  const azimuth = (Math.atan(MOON.across * tanHalf * Math.max(0.2, aspect)) * 180) / Math.PI;
  return { azimuth, elevation: MOON.elevation };
}

/**
 * The skyline: buildings side by side across the texture, each with a width, a height (both in texture pixels), a tone and a
 * grid of windows, and the stars above them. The same seed and size always give the same picture. `moonU` is where the moon
 * hangs (texture x, 0..1): the buildings near it stay low so the moon has sky.
 */
export function skylineSpec({
  seed, width, height, layer = 'near', moonU = 0.3,
}) {
  const random = sequence(seed);
  const near = layer === 'near';
  const buildings = [];
  const unit = width / 1024; // the numbers below are for a 1024 wide picture
  const row = 7 * (height / 512); // a storey, in pixels
  const cell = 4 * unit; // a window bay, in pixels
  const range = SKYLINE[layer] ?? SKYLINE.near;
  const lowest = heightShare(range.low, layer);
  const highest = heightShare(range.high, layer);
  const tower = heightShare(range.tower, layer);
  const valley = heightShare(range.valley, layer);
  let x = -20 * unit;
  while (x < width) {
    const w = (near ? 40 + random() * 64 : 34 + random() * 56) * unit;
    const centre = (x + w / 2) / width;
    // The height: low blocks, the odd tower, and a valley under the moon so it has sky.
    const gap = Math.abs(centre - moonU);
    let share = random() < 0.2 ? highest + random() * (tower - highest) : lowest + random() * (highest - lowest);
    if (gap < 0.12) share = Math.min(share, valley);
    const h = share * height;
    buildings.push({
      x, w, h,
      tone: random(),
      cols: Math.max(2, Math.floor(w / cell)),
      rows: Math.max(2, Math.floor((h - 6) / row)),
      lit: random() < 0.25 ? 0.04 + random() * 0.08 : (near ? 0.22 + random() * 0.3 : 0.08 + random() * 0.1),
      spire: random() < 0.25 ? 0.03 + random() * 0.05 : 0,
      beacon: near && random() < 0.3,
      seed: Math.floor(random() * 1e9),
    });
    x += w + (random() < 0.3 ? random() * 8 * unit : 0);
  }
  const stars = [];
  const count = near ? Math.round(90 * unit * unit * 2) : 0;
  for (let i = 0; i < count; i++) {
    const sx = random() * width;
    const sy = random() * height * (1 - tower) * 0.9;
    // None under the moon's halo.
    if (Math.abs(sx / width - moonU) < 0.1) continue;
    stars.push({ x: sx, y: sy, r: (random() < 0.1 ? 1.3 : 0.7) * Math.max(1, unit), a: 0.35 + random() * 0.6 });
  }
  return { seed, layer, width, height, buildings, stars, moonU };
}

const WINDOW_TONES = ['#ffd89a', '#ffd89a', '#ffe9bd', '#9fdcff', '#ff9ec7'];

/** Draws a skyline spec on a 2D context. Transparent above the buildings, so the dome shows through. */
export function drawSkyline(g, w, h, spec) {
  g.clearRect(0, 0, w, h);
  const near = spec.layer === 'near';
  for (const s of spec.stars) {
    g.fillStyle = `rgba(226, 236, 255, ${s.a})`;
    g.beginPath();
    g.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    g.fill();
  }
  for (const b of spec.buildings) {
    const top = h - b.h;
    const body = g.createLinearGradient(0, top, 0, h);
    if (near) {
      body.addColorStop(0, b.tone < 0.5 ? '#171c4a' : '#1d1f50');
      body.addColorStop(0.55, '#0f1338');
      body.addColorStop(1, '#241a4a');
    } else {
      body.addColorStop(0, '#34397a');
      body.addColorStop(1, '#4a3a86');
    }
    g.fillStyle = body;
    g.fillRect(b.x, top, b.w, b.h);
    // A rim of moonlight on the roof and on the left edge.
    g.fillStyle = near ? 'rgba(150, 175, 255, 0.35)' : 'rgba(170, 190, 255, 0.18)';
    g.fillRect(b.x, top, b.w, Math.max(1.5, h / 256));
    if (b.spire > 0) {
      g.fillStyle = near ? '#171c4a' : '#34397a';
      g.fillRect(b.x + b.w * 0.48, top - b.spire * h, Math.max(1.5, b.w * 0.04), b.spire * h);
    }
    if (b.beacon) {
      const bx = b.x + b.w * 0.5;
      const by = top - b.spire * h - 2;
      const glow = g.createRadialGradient(bx, by, 0, bx, by, 7);
      glow.addColorStop(0, 'rgba(255, 70, 70, 0.95)');
      glow.addColorStop(1, 'rgba(255, 70, 70, 0)');
      g.fillStyle = glow;
      g.fillRect(bx - 7, by - 7, 14, 14);
    }
    // Windows: a grid of small lit cells, most dark.
    const random = sequence(b.seed);
    const cw = b.w / b.cols;
    const ch = (b.h - 6) / b.rows;
    for (let r = 0; r < b.rows; r++) {
      for (let c = 0; c < b.cols; c++) {
        if (random() > b.lit) continue;
        const tone = WINDOW_TONES[Math.floor(random() * WINDOW_TONES.length)];
        g.globalAlpha = near ? 0.5 + random() * 0.4 : 0.4;
        g.fillStyle = tone;
        g.fillRect(b.x + c * cw + cw * 0.25, top + 5 + r * ch + ch * 0.22, cw * 0.5, ch * 0.5);
      }
    }
    g.globalAlpha = 1;
  }
  if (near) {
    // A soft copy over the sharp picture: the lit windows glow a little (a browser without canvas filters just draws it twice).
    g.save();
    g.filter = 'blur(1.2px)';
    g.globalAlpha = 0.6;
    g.drawImage(g.canvas, 0, 0);
    g.restore();
  }
  // The haze the city stands in: warm and violet at the foot, clear above.
  const haze = g.createLinearGradient(0, h * 0.42, 0, h);
  haze.addColorStop(0, 'rgba(120, 70, 150, 0)');
  haze.addColorStop(1, near ? 'rgba(190, 90, 140, 0.45)' : 'rgba(190, 90, 140, 0.6)');
  g.fillStyle = haze;
  g.fillRect(0, h * 0.42, w, h * 0.58);
}

/** The moon on a square: a soft halo, then the disc with a few darker seas. */
export function drawMoon(g, size) {
  g.clearRect(0, 0, size, size);
  const c = size / 2;
  const disc = c / MOON.halo; // the disc's radius in pixels, the halo reaches the edge of the picture
  const halo = g.createRadialGradient(c, c, disc * 0.6, c, c, c);
  halo.addColorStop(0, 'rgba(165, 195, 255, 0.55)');
  halo.addColorStop(0.35, 'rgba(120, 150, 240, 0.22)');
  halo.addColorStop(1, 'rgba(90, 120, 230, 0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, size, size);
  const face = g.createRadialGradient(c - disc * 0.25, c - disc * 0.25, disc * 0.1, c, c, disc);
  face.addColorStop(0, '#fbfdff');
  face.addColorStop(1, '#cfd9f3');
  g.fillStyle = face;
  g.beginPath();
  g.arc(c, c, disc, 0, Math.PI * 2);
  g.fill();
  const random = sequence(77);
  g.save();
  g.beginPath();
  g.arc(c, c, disc, 0, Math.PI * 2);
  g.clip();
  for (let i = 0; i < 9; i++) {
    const a = random() * Math.PI * 2;
    const d = random() * disc * 0.7;
    const r = disc * (0.1 + random() * 0.2);
    const x = c + Math.cos(a) * d;
    const y = c + Math.sin(a) * d;
    const sea = g.createRadialGradient(x, y, 0, x, y, r);
    sea.addColorStop(0, 'rgba(110, 128, 185, 0.5)');
    sea.addColorStop(1, 'rgba(120, 138, 190, 0)');
    g.fillStyle = sea;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  g.restore();
}

function canvasTexture(size, draw) {
  const [w, h] = Array.isArray(size) ? size : [size, size];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** The sky: a sphere seen from inside, coloured by the elevation of each vertex. */
function domeGeometry(lite) {
  const geometry = new THREE.SphereGeometry(LAYERS.dome, lite ? 16 : 32, lite ? 12 : 24);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const stops = GYM_SKY.stops.map(([deg, hex]) => [deg, new THREE.Color(hex)]);
  const out = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const deg = (Math.asin(THREE.MathUtils.clamp(position.getY(i) / LAYERS.dome, -1, 1)) * 180) / Math.PI;
    let k = 1;
    while (k < stops.length - 1 && deg > stops[k][0]) k++;
    const [d0, c0] = stops[k - 1];
    const [d1, c1] = stops[k];
    out.copy(c0).lerp(c1, THREE.MathUtils.clamp((deg - d0) / (d1 - d0), 0, 1));
    colors.set([out.r, out.g, out.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** A band of a cylinder, `arc` degrees wide, from world height `bottom` to `top`, centred on straight ahead (-z), seen from inside. */
function bandGeometry({ radius, arc, bottom, top }) {
  const theta = (arc * Math.PI) / 180;
  const geometry = new THREE.CylinderGeometry(radius, radius, top - bottom, Math.max(16, Math.round(arc / 2.5)), 1, true, Math.PI - theta / 2, theta);
  geometry.translate(0, (top + bottom) / 2, 0);
  return geometry;
}

/** The beams of light: cones from high up behind the hero down to the floor around him, merged into one mesh. */
function beamGeometry() {
  const up = new THREE.Vector3(0, 1, 0);
  const parts = [];
  for (const [from, to] of [
    [[-4.2, 9, -7], [-0.5, 0, -1.0]],
    [[4.4, 9, -7], [0.5, 0, -1.0]],
  ]) {
    const apex = new THREE.Vector3(...from);
    const base = new THREE.Vector3(...to);
    const axis = base.clone().sub(apex); // from the lamp down to the floor
    const length = axis.length();
    const cone = new THREE.CylinderGeometry(0.04, 0.1 + length * 0.07, length, 20, 1, true);
    cone.applyMatrix4(new THREE.Matrix4().compose(apex.clone().add(base).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(up, axis.normalize().negate()), new THREE.Vector3(1, 1, 1)));
    parts.push(cone);
  }
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

/**
 * @param {object} options
 * @param {{ label?: string }} options.tier  a quality tier (src/quality.js)
 */
export function createGymBackdrop({ tier }) {
  const budget = BUDGET[tier?.label] ?? BUDGET.medium;
  const lite = tier?.label === 'lite';
  const group = new THREE.Group();
  group.name = 'gym-backdrop';
  const owned = { textures: [], materials: [], geometries: [] };
  const own = (kind, thing) => { owned[kind].push(thing); return thing; };
  const add = (mesh, order) => {
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };

  // ---- Sky ----
  const sky = new THREE.Mesh(
    own('geometries', domeGeometry(lite)),
    own('materials', new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false })),
  );
  sky.name = 'gym-sky';
  add(sky, -40);

  // ---- The moon ----
  const moonU = azimuthToU(moonDirection(16 / 9).azimuth, LAYERS.near.arc);
  const moonTexture = own('textures', canvasTexture(budget.moon, (g, w) => drawMoon(g, w)));
  const moonMaterial = own('materials', new THREE.MeshBasicMaterial({
    map: moonTexture, transparent: true, depthWrite: false, fog: false, toneMapped: false,
  }));
  moonMaterial.color.setScalar(1.15); // past the glow's threshold: on the high tier the halo blooms
  const moonSize = (2 * LAYERS.moon * Math.tan((MOON.radius * Math.PI) / 180)) * MOON.halo;
  const moon = add(new THREE.Mesh(own('geometries', new THREE.PlaneGeometry(moonSize, moonSize)), moonMaterial), -30);
  moon.name = 'gym-moon';

  // ---- Skylines ----
  const layers = [];
  const skyline = (key, size, seed, order) => {
    const spec = LAYERS[key];
    const texture = own('textures', canvasTexture(size, (g, w, h) => drawSkyline(g, w, h, skylineSpec({
      seed, width: w, height: h, layer: key, moonU: azimuthToU(moonDirection(16 / 9).azimuth, spec.arc),
    }))));
    const material = own('materials', new THREE.MeshBasicMaterial({
      map: texture, transparent: true, depthWrite: false, side: THREE.BackSide, fog: false,
    }));
    const mesh = add(new THREE.Mesh(own('geometries', bandGeometry(spec)), material), order);
    mesh.name = `gym-skyline-${key}`;
    layers.push(mesh);
    return mesh;
  };
  if (budget.far) skyline('far', budget.far, 4107, -20);
  skyline('near', budget.near, 9051, -10);

  // ---- Spotlight beams ----
  let beams = null;
  let beamMaterial = null;
  if (budget.beams) {
    // Soft at the sides (bright where the cone faces the camera, gone where it turns edge-on) and gone at the floor, so a beam reads
    // as light in dusty air and not as a pane of glass. Unlit: it adds colour to what is behind it and lights nothing.
    beamMaterial = own('materials', new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0x7fb4ff) }, uOpacity: { value: BEAM_OPACITY } },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vView;
        varying float vAlong;
        void main() {
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-view.xyz);
          vAlong = uv.y;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec3 vNormal;
        varying vec3 vView;
        varying float vAlong;
        void main() {
          float face = abs(dot(normalize(vNormal), normalize(vView)));
          float alpha = pow(face, 1.6) * uOpacity * smoothstep(0.0, 0.18, vAlong) * (0.35 + 0.65 * (1.0 - vAlong));
          gl_FragColor = vec4(uColor * alpha, alpha);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    beams = add(new THREE.Mesh(own('geometries', beamGeometry()), beamMaterial), 5);
    beams.name = 'gym-beams';
  }

  // ---- Dust in the light ----
  let motes = null;
  let moteState = null;
  const moteCount = budget.motes;
  if (moteCount > 0) {
    const random = sequence(31337);
    const positions = new Float32Array(moteCount * 3);
    moteState = { speed: new Float32Array(moteCount), phase: new Float32Array(moteCount), home: new Float32Array(moteCount) };
    for (let i = 0; i < moteCount; i++) {
      positions[i * 3] = (random() - 0.5) * 6.4;
      positions[i * 3 + 1] = 0.1 + random() * 3.3;
      positions[i * 3 + 2] = -5 + random() * 5.8;
      moteState.speed[i] = 0.03 + random() * 0.07;
      moteState.phase[i] = random() * Math.PI * 2;
      moteState.home[i] = positions[i * 3];
    }
    const geometry = own('geometries', new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const sprite = own('textures', canvasTexture(32, (g, w) => {
      const dot = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      dot.addColorStop(0, 'rgba(255, 255, 255, 1)');
      dot.addColorStop(1, 'rgba(255, 255, 255, 0)');
      g.fillStyle = dot;
      g.fillRect(0, 0, w, w);
    }));
    motes = add(new THREE.Points(geometry, own('materials', new THREE.PointsMaterial({
      map: sprite, color: 0xbfdcff, size: 0.055, sizeAttenuation: true, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false,
    }))), 6);
    motes.name = 'gym-motes';
  }

  const fog = new THREE.Fog(GYM_SKY.fog, 8, 36);
  const color = new THREE.Color(GYM_SKY.backdrop);

  const placeMoon = (aspect) => {
    const { azimuth, elevation } = moonDirection(aspect);
    const a = (azimuth * Math.PI) / 180;
    const e = (elevation * Math.PI) / 180;
    moon.position.set(Math.sin(a) * Math.cos(e) * LAYERS.moon, EYE_HEIGHT + Math.sin(e) * LAYERS.moon, -Math.cos(a) * Math.cos(e) * LAYERS.moon);
    moon.lookAt(0, EYE_HEIGHT, 0);
    moon.scale.setScalar(moonScale(aspect));
  };
  placeMoon(16 / 9);
  
  return {
    group,
    fog,
    color,
    /** Everything it draws, by name: tests and the statistics line. */
    get parts() { return group.children.map((c) => c.name); },
    get moteCount() { return moteCount; },
    get beams() { return beams !== null; },
    get layerCount() { return layers.length; },
    /** The window's shape changed (width over height): the moon keeps its place on the screen. */
    setView(aspect) {
      if (Number.isFinite(aspect) && aspect > 0) placeMoon(aspect);
    },
    /** Once per drawn frame; no allocation. With motion reduced the dust and the beams stand still. */
    update(dt, { seconds = 0, reduced = false } = {}) {
      if (beamMaterial) beamMaterial.uniforms.uOpacity.value = BEAM_OPACITY * (reduced ? 1 : 0.9 + Math.sin(seconds * 0.9) * 0.1);
      if (!motes || reduced) return;
      const position = motes.geometry.getAttribute('position');
      const a = position.array;
      for (let i = 0; i < moteCount; i++) {
        const y = a[i * 3 + 1] + moteState.speed[i] * dt;
        a[i * 3 + 1] = y > 3.4 ? 0.1 : y;
        a[i * 3] = moteState.home[i] + Math.sin(seconds * 0.4 + moteState.phase[i]) * 0.12;
      }
      position.needsUpdate = true;
    },
    dispose() {
      group.removeFromParent();
      for (const g of owned.geometries) g.dispose();
      for (const m of owned.materials) m.dispose();
      for (const t of owned.textures) t.dispose();
      owned.geometries.length = owned.materials.length = owned.textures.length = 0;
    },
    /** What it owns, for the leak test. */
    get owned() { return { geometries: owned.geometries.length, materials: owned.materials.length, textures: owned.textures.length }; },
  };
}
