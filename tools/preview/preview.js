// Development tool, not loaded by the game. Shows one part of the arena on
// its own under simple lighting, so it can be checked quickly and up close.
//
//   /tools/preview/?scene=<name>            loads ./scenes/<name>.js
//   &cam=x,y,z&target=x,y,z                 camera position and look-at point
//   &light=studio | dark                    bright neutral, or dark with a spot
//   &fov=40  &floor=off  &bg=1b1d22
//
// A scene file exports `build(ctx)`, which may be async and returns either an
// Object3D or { object, camera: { position, target }, update(seconds) }.
// ctx is { THREE, config, brand, materials, path }.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ARENA, BRAND } from '../../src/arena/arena-config.js';
import { createBowlPath } from '../../src/arena/bowl-path.js';
import { createMaterials } from '../../src/arena/materials.js';

const params = new URLSearchParams(window.location.search);
const triple = (name, fallback) => {
  const v = (params.get(name) ?? '').split(',').map(Number);
  return v.length === 3 && !v.some(Number.isNaN) ? v : fallback;
};

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(`#${params.get('bg') ?? '1b1d22'}`);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const dark = params.get('light') === 'dark';
scene.environmentIntensity = dark ? 0.05 : 0.55;
scene.add(new THREE.HemisphereLight(0xdfe6ff, 0x23252b, dark ? 0.08 : 0.9));
const key = dark
  ? new THREE.SpotLight(0xfff4e6, 260, 40, 0.7, 0.5, 2)
  : new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(dark ? 4 : 6, dark ? 11 : 12, dark ? 4 : 8);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
if (!dark) {
  const c = key.shadow.camera;
  c.left = c.bottom = -12;
  c.right = c.top = 12;
  c.far = 50;
}
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.02;
scene.add(key);
if (dark) {
  const wash = new THREE.DirectionalLight(0x4f74d8, 0.8);
  wash.position.set(-30, 45, 40);
  scene.add(wash);
}

if (params.get('floor') !== 'off') {
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),
    new THREE.MeshStandardMaterial({ color: 0x3b3e46, roughness: 0.9 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.001;
  floor.receiveShadow = true;
  scene.add(floor);
}

const camera = new THREE.PerspectiveCamera(Number(params.get('fov')) || 40, window.innerWidth / window.innerHeight, 0.05, 400);
const controls = new OrbitControls(camera, renderer.domElement);

const ctx = {
  THREE,
  config: ARENA,
  brand: BRAND,
  materials: createMaterials(BRAND),
  path: createBowlPath(ARENA.floor),
};

const name = params.get('scene');
if (!/^[a-z0-9-]+$/.test(name ?? '')) throw new Error('Pass ?scene=<name> for a file in tools/preview/scenes/');
const module = await import(`./scenes/${name}.js`);
const built = await module.build(ctx);
const object = built.isObject3D ? built : built.object;
object.traverse((o) => {
  if (o.isMesh) {
    o.castShadow = true;
    o.receiveShadow = true;
  }
});
scene.add(object);

// Default camera: frame the whole object from a three-quarter angle.
const box = new THREE.Box3().setFromObject(object);
const centre = box.getCenter(new THREE.Vector3());
const radius = box.getSize(new THREE.Vector3()).length() / 2 || 1;
const view = built.camera ?? {};
const position = triple('cam', view.position ?? [centre.x + radius * 1.1, centre.y + radius * 0.8, centre.z + radius * 1.4]);
const target = triple('target', view.target ?? centre.toArray());
camera.position.set(...position);
controls.target.set(...target);
controls.update();

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
});

const timer = new THREE.Timer();
let frames = 0;
renderer.setAnimationLoop(() => {
  timer.update();
  controls.update();
  if (built.update) built.update(timer.getElapsed());
  renderer.render(scene, camera);
  if (++frames === 2) {
    const { calls, triangles } = renderer.info.render;
    console.info(`[preview] scene=${name} drawCalls=${calls} triangles=${triangles}`);
    document.documentElement.dataset.ready = 'true';
  }
});
