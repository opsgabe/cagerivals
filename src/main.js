// Entry point: renderer, arena, lighting, camera and the render loop.
// Keys: 1-6 switch viewpoint, L switches lighting, B switches bloom. Drag to look.
// The same choices can be set in the URL: ?view=upper&light=fight
// ?quality=low turns off bloom and shadows for slower machines.

import * as THREE from 'three';
import { createArena } from './arena/arena.js';
import { createLighting } from './arena/lighting.js';
import { createCameraRig } from './arena/camera-views.js';
import { createPostFx } from './arena/post-fx.js';

const container = document.getElementById('stage');
const hint = document.getElementById('hint');

const params = new URLSearchParams(window.location.search);
const lowQuality = params.get('quality') === 'low';
const TONES = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping };

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = TONES[params.get('tone')] ?? THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = !lowQuality;
renderer.shadowMap.type = THREE.PCFShadowMap;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.2, 400);

const arena = createArena({ renderer, quality: lowQuality ? 'low' : 'high' });
scene.add(arena.group);

const postFx = createPostFx(renderer, scene, camera);
postFx.enabled = !lowQuality && params.get('bloom') !== 'off';
const lighting = createLighting(scene, renderer, arena, postFx);
const cameraRig = createCameraRig(camera, renderer.domElement);

lighting.setPreset(lighting.names.includes(params.get('light')) ? params.get('light') : 'house');
cameraRig.setView(cameraRig.names.includes(params.get('view')) ? params.get('view') : 'overview');
// Free camera for close-up checks: ?cam=x,y,z&target=x,y,z
const triple = (name) => (params.get(name) ?? '').split(',').map(Number);
if (triple('cam').length === 3 && triple('target').length === 3 && ![...triple('cam'), ...triple('target')].some(Number.isNaN)) {
  cameraRig.setCustom(triple('cam'), triple('target'));
}
if (Number(params.get('fov')) > 0) camera.fov = Number(params.get('fov'));

arena.peopleReady.then(() => {
  lighting.refresh();
  document.documentElement.dataset.people = 'ready';
  refreshUi();
});

function describe() {
  hint.textContent =
    `${arena.seatCount.toLocaleString('en-US')} seats | ${arena.peopleCount.toLocaleString('en-US')} people | ` +
    `view: ${cameraRig.view} (1-${cameraRig.names.length}) | ` +
    `lights: ${lighting.preset} (L) | bloom: ${postFx.enabled ? 'on' : 'off'} (B) | drag to look`;
}

// On-screen buttons for the same actions as the keys, so it works on touch.
const controls = document.getElementById('controls');
const buttons = [];
function addButton(label, isOn, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', () => {
    action();
    refreshUi();
  });
  controls.appendChild(button);
  buttons.push({ button, isOn });
}
for (const name of cameraRig.names) addButton(name, () => cameraRig.view === name, () => cameraRig.setView(name));
addButton('fight lights', () => lighting.preset === 'fight', () => lighting.toggle());
addButton('glow', () => postFx.enabled, () => { postFx.enabled = !postFx.enabled; });

function refreshUi() {
  describe();
  for (const { button, isOn } of buttons) button.setAttribute('aria-pressed', String(isOn()));
}
refreshUi();

window.addEventListener('keydown', (event) => {
  const index = Number(event.key) - 1;
  if (index >= 0 && index < cameraRig.names.length) cameraRig.setView(cameraRig.names[index]);
  else if (event.key.toLowerCase() === 'l') lighting.toggle();
  else if (event.key.toLowerCase() === 'b') postFx.enabled = !postFx.enabled;
  else return;
  refreshUi();
});

function resize() {
  const { clientWidth, clientHeight } = container;
  renderer.setSize(clientWidth, clientHeight);
  postFx.setSize(clientWidth, clientHeight);
  camera.aspect = clientWidth / clientHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let reported = false;
const timer = new THREE.Timer();
renderer.setAnimationLoop(() => {
  timer.update();
  cameraRig.update();
  arena.update(timer.getElapsed());
  postFx.render();
  if (!reported) {
    reported = true;
    renderer.info.autoReset = false;
    renderer.info.reset();
    postFx.render();
    const { calls, triangles } = renderer.info.render;
    const { textures } = renderer.info.memory;
    const programs = renderer.info.programs.length;
    renderer.info.autoReset = true;
    console.info(
      `[arena] seats=${arena.seatCount} drawCalls=${calls} triangles=${triangles} ` +
      `textures=${textures} programs=${programs}`,
    );
    document.documentElement.dataset.ready = 'true';
  }
});
