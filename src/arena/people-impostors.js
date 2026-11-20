// The distant crowd: one flat card per occupied seat.
//
// At load time every figure is drawn once from eight directions round it into
// one picture sheet. At run time each card turns to face the camera about its
// vertical axis and its shader picks the picture taken from the direction the
// camera is in, so a seated person looks right from the front, the side and
// behind. The cards use a lit material, so they are as dark or bright as the
// scene's lights make them and never glow.
//
// buildImpostors({ renderer, figures, atlas, groups }) returns
//   { meshes, count, setBrightness(level) } or null when there is nothing to draw.
//   renderer: the game's renderer; without one (no WebGL) there are no cards
//   figures: [{ character, pose, yaw }] to photograph (people-bake.js)
//   groups:  { name: [{ x, y, z, yaw, kind, id, figure? }] } the occupied seats, split
//            into the sets that must be shown and hidden separately. Each set
//            becomes one mesh in `meshes` under the same name; all of them
//            share one material and one picture sheet.

import * as THREE from 'three';
import { CHAIR } from './chairs.js';
import { bakeFigure } from './people-bake.js';

const DIRECTIONS = 8;
const PER_BAND = 2; // figures side by side in one row of the sheet
// Every crowd figure is photographed, so a card standing in for a detailed
// spectator shows the same person. Cards without a set figure pick one of the
// first HASH_FIGURES, as the distant crowd always has.
const MAX_FIGURES = 25;
const HASH_FIGURES = 20;
const CELL_W = 96;
const CELL_H = 192;
// Size of a card in metres, and the point of the figure its picture is centred on.
const CARD_W = 0.76;
const CARD_H = 1.52;
const CENTRE = new THREE.Vector3(0, 0.73, 0.1);
const ELEVATION = 0.2; // the pictures are taken from slightly above
// Each card stands this far toward the camera from its seat's origin, which
// puts it in front of the seat cushion and behind the chair back.
const TOWARD_CAMERA = 0.24;

function hash(n, salt = 0) {
  const s = Math.sin(n * 127.1 + salt * 311.7 + 1.3) * 43758.5453;
  return s - Math.floor(s);
}

// Draws the picture sheet and returns it as an ordinary canvas texture. The
// drawing is done by a short-lived renderer of its own, so the game's
// renderer is never disturbed in the middle of its work and the sheet does
// not depend on a render target that a lost graphics context would empty.
function photograph(figures, atlas) {
  const bands = Math.ceil(figures.length / PER_BAND);
  const width = PER_BAND * DIRECTIONS * CELL_W;
  const height = bands * CELL_H;
  const painter = new THREE.WebGLRenderer({ alpha: true, antialias: false });
  painter.setPixelRatio(1);
  painter.setSize(width, height, false);
  painter.setClearColor(0x000000, 0);
  painter.autoClear = false;

  const scene = new THREE.Scene();
  // Soft light from above and in front, enough to show form without baking in
  // a strong direction. The amounts keep a white shirt just under full white.
  scene.add(new THREE.AmbientLight(0xffffff, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(0.2, 1, 0.7);
  scene.add(sun);
  const material = new THREE.MeshLambertMaterial({ map: atlas.texture });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const camera = new THREE.OrthographicCamera(-CARD_W / 2, CARD_W / 2, CARD_H / 2, -CARD_H / 2, 0.1, 20);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    painter.clear(true, true, true);
    painter.setScissorTest(true);
    figures.forEach((figure, n) => {
      const geometry = bakeFigure(figure.character, figure.pose, {
        yaw: figure.yaw, pitch: -0.05, cell: atlas.cells.get(figure.character.name),
      });
      mesh.geometry = geometry;
      for (let d = 0; d < DIRECTIONS; d++) {
        const angle = (d / DIRECTIONS) * Math.PI * 2;
        const flat = Math.cos(ELEVATION) * 6;
        camera.position.set(Math.sin(angle) * flat, Math.sin(ELEVATION) * 6, Math.cos(angle) * flat).add(CENTRE);
        camera.lookAt(CENTRE);
        const x = ((n % PER_BAND) * DIRECTIONS + d) * CELL_W;
        const y = Math.floor(n / PER_BAND) * CELL_H;
        painter.setViewport(x, y, CELL_W, CELL_H);
        painter.setScissor(x, y, CELL_W, CELL_H);
        painter.render(scene, camera);
      }
      geometry.dispose();
    });
    // Copied at once, while the painter still holds the finished picture.
    canvas.getContext('2d').drawImage(painter.domElement, 0, 0);
  } finally {
    material.dispose();
    painter.dispose();
    painter.forceContextLoss();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return { texture, bands };
}

// One quad, repeated per seat. Its corners are placed by the shader from the
// uv, so any pass that does not run that shader draws nothing.
function cardMesh(seats, material, figureCount, shownCount, name) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const count = seats.length;
  const seat = new Float32Array(count * 4);
  const look = new Float32Array(count * 3);
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  // Where the picture's centre line meets the floor, below the card's middle.
  const sink = CENTRE.y - CARD_H / 2;
  seats.forEach((s, i) => {
    const scale = 0.95 + hash(s.id, 21) * 0.1;
    const y = s.y + (CHAIR[s.kind]?.seatHeight ?? CHAIR.ringside.seatHeight) - CHAIR.ringside.seatHeight + sink;
    seat.set([s.x, y, s.z, s.yaw + (hash(s.id, 22) - 0.5) * 0.2], i * 4);
    const figure = Number.isInteger(s.figure) && s.figure < shownCount ? s.figure : Math.floor(hash(s.id, 23) * figureCount) % figureCount;
    look.set([figure, scale, 0.72 + hash(s.id, 24) * 0.28], i * 3);
    box.expandByPoint(p.set(s.x, s.y, s.z));
  });
  geometry.setAttribute('aSeat', new THREE.InstancedBufferAttribute(seat, 4));
  geometry.setAttribute('aLook', new THREE.InstancedBufferAttribute(look, 3));
  geometry.instanceCount = count;
  box.expandByScalar(2);
  geometry.boundingBox = box;
  geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.keepSeparate = true;
  return mesh;
}

export function buildImpostors({ renderer, figures, atlas, groups }) {
  const shown = figures.slice(0, MAX_FIGURES);
  const sets = Object.entries(groups ?? {}).filter(([, seats]) => seats.length > 0);
  if (!renderer || shown.length === 0 || sets.length === 0) return null;
  const sheet = photograph(shown, atlas);

  const brightness = { value: 1 };
  const material = new THREE.MeshLambertMaterial({ map: sheet.texture, alphaTest: 0.42 });
  const glsl = (n) => n.toFixed(6);
  const step = glsl((Math.PI * 2) / DIRECTIONS);
  const slots = glsl(PER_BAND * DIRECTIONS);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCrowdBrightness = brightness;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aSeat;
        attribute vec3 aLook;
        varying float vCrowdShade;`)
      // The card catches light like a surface tilted up and toward the cage.
      .replace('#include <beginnormal_vertex>', `
        vec3 objectNormal = normalize(vec3(sin(aSeat.w) * 0.6, 0.8, cos(aSeat.w) * 0.6));`)
      .replace('#include <begin_vertex>', `
        vec3 crowdEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz - aSeat.xyz;
        vec2 crowdFlat = normalize(crowdEye.xz + vec2(0.0, 0.0001));
        vec3 transformed = aSeat.xyz
          + vec3(crowdFlat.y, 0.0, -crowdFlat.x) * (uv.x - 0.5) * ${glsl(CARD_W)} * aLook.y
          + vec3(0.0, uv.y * ${glsl(CARD_H)} * aLook.y, 0.0)
          + vec3(crowdFlat.x, 0.0, crowdFlat.y) * ${glsl(TOWARD_CAMERA)};
        vCrowdShade = aLook.z;`)
      // Which picture: the direction to the camera, relative to the way the seat faces.
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        float crowdTurn = atan(crowdEyeFlat().x, crowdEyeFlat().y) - aSeat.w;
        float crowdColumn = mod(floor(crowdTurn / ${step} + 0.5), ${glsl(DIRECTIONS)});
        float crowdSlot = mod(aLook.x, ${glsl(PER_BAND)}) * ${glsl(DIRECTIONS)} + crowdColumn;
        float crowdBand = floor(aLook.x / ${glsl(PER_BAND)});
        vec2 crowdUv = clamp(uv, vec2(0.01, 0.005), vec2(0.99, 0.995));
        vMapUv = vec2((crowdSlot + crowdUv.x) / ${slots}, (crowdBand + crowdUv.y) / ${glsl(sheet.bands)});`)
      .replace('void main() {', `
        vec2 crowdEyeFlat() {
          return ((inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz - aSeat.xyz).xz + vec2(0.0, 0.0001);
        }
        void main() {`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uCrowdBrightness;\nvarying float vCrowdShade;')
      // The sheet's colours are weighted by coverage; undo that at soft edges.
      .replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb = diffuseColor.rgb / max(diffuseColor.a, 0.08) * vCrowdShade * uCrowdBrightness;`);
  };

  const meshes = {};
  let count = 0;
  for (const [name, seats] of sets) {
    meshes[name] = cardMesh(seats, material, Math.min(shown.length, HASH_FIGURES), shown.length, `people-distant-${name}`);
    count += seats.length;
  }
  return {
    meshes,
    count,
    setBrightness(level) { brightness.value = level; },
  };
}
