// A contact sheet of one takedown: the real fight (src/gameplay/fight.js) runs a forced takedown and the scene draws
// 8 phases of it side-on, one row of cells per body pairing. Everything draws inside build(), then the sheet covers the page.
//
//   /tools/preview/?scene=takedown&cases=Male-Middleweight-1.80:Female-Middleweight-1.80
//   &pair=double | double2          which clip pair (src/gameplay/fight.js TD_PAIRS; default: the game's)
//   &cases=A:D,A:D                  attacker:defender as Body-Weight-Height, comma separated (default: three pairings)
//   &finish=1|0                     1 (default): the takedown lands; 0: it is stuffed
//   &range=1.0                      root to root distance at the press
//   &phases=0,0.25,...              seconds after the press for each cell (default: 8 even steps to the end of the move)
//
// Size the window to 1600 x (cell rows x 250): four cells of 400 x 250 per row.

import { createFight } from '../../../src/gameplay/fight.js';

const CELL = [400, 250];
const COLS = 4;
const DT = 1 / 60;
const DEFAULT_CASES = ['Male-Middleweight-1.80:Female-Middleweight-1.80', 'Female-Lightweight-1.72:Male-Heavyweight-1.90', 'Male-Heavyweight-1.90:Male-Lightweight-1.72'];

const pick = (text, name) => {
  const [body, weight, height] = text.split('-');
  return { name, body, skinTone: 'Tan', hair: 'Buzzed', hairColor: '#222222', beard: false, outfit: 'Fight shorts', height, weight, shorts: name === 'A' ? '#c0182b' : '#1d4fd6', gloves: '#1a1a1a' };
};

export async function build({ THREE }) {
  const params = new URLSearchParams(window.location.search);
  const pair = params.get('pair') ?? undefined;
  const finish = params.get('finish') !== '0';
  const range = Number(params.get('range') ?? 1.0);
  const cases = (params.get('cases')?.split(',') ?? DEFAULT_CASES).map(c => c.split(':'));

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(1);
  renderer.setSize(CELL[0], CELL[1]);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2a2d34);
  scene.add(new THREE.HemisphereLight(0xdfe6ff, 0x4a4d55, 1.7));
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(-3, 6, 2);
  scene.add(key);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x555a66, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.002;
  scene.add(floor);
  const camera = new THREE.PerspectiveCamera(28, CELL[0] / CELL[1], 0.1, 100);
  const dummy = new THREE.PerspectiveCamera(50, 1.6, 0.1, 400); // the fight drives this one; the sheet uses its own

  const rows = cases.length * Math.ceil(8 / COLS);
  const sheet = document.createElement('canvas');
  sheet.width = CELL[0] * COLS; sheet.height = CELL[1] * rows;
  Object.assign(sheet.style, { position: 'fixed', left: '0', top: '0', zIndex: '10' });
  const g = sheet.getContext('2d');
  g.fillStyle = '#111'; g.fillRect(0, 0, sheet.width, sheet.height);
  document.body.appendChild(sheet);

  for (let c = 0; c < cases.length; c++) {
    const [aText, dText] = cases[c];
    const fight = createFight({ scene, fighters: [pick(aText, 'A'), pick(dText, 'D')], camera: dummy });
    for (let i = 0; i < 1200 && window.cageRivals?.fighters().length !== 2; i++) await new Promise(r => setTimeout(r, 25));
    const hooks = window.cageRivals;
    const [a, d] = hooks.fighters();
    const unplant = () => { for (const f of [a, d]) for (const foot of Object.values(f.feet)) { foot.lock = null; foot.step = null; foot.weight = 1; foot.hasPrev = false; foot.vel.set(0, 0, 0); } };
    const run = s => { for (let i = 0; i < Math.round(s / DT); i++) fight.update(DT); };
    fight.update(DT); fight.reset(); hooks.resetClock?.();
    unplant();
    const ap = [0, 0], dp = [0, range];
    a.root.position.set(ap[0], 0, ap[1]); d.root.position.set(dp[0], 0, dp[1]);
    a.root.rotation.y = Math.atan2(dp[0] - ap[0], dp[1] - ap[1]); d.root.rotation.y = a.root.rotation.y + Math.PI;
    hooks.setPractice('still');
    run(0.24); unplant(); run(0.16);
    d.stamina = 40;
    const rng = Math.random; Math.random = () => (finish ? 0.001 : 0.999);
    hooks.attemptTakedown(a, d, pair);
    Math.random = rng;
    if (!a.move?.grab) console.warn(`[preview] case ${c}: the takedown did not start`);
    const total = Math.max(a.move ? a.move.dur : 1, d.move ? d.move.dur : 1) + 0.6;
    const times = params.has('phases') ? params.get('phases').split(',').map(Number) : Array.from({ length: 8 }, (_, i) => (total * i) / 7);
    let t = 0;
    for (let i = 0; i < times.length; i++) {
      while (t + DT / 2 < times[i]) { fight.update(DT); t += DT; }
      const mid = new THREE.Vector3().addVectors(a.root.position, d.root.position).multiplyScalar(0.5);
      const dir = new THREE.Vector3(dp[0] - ap[0], 0, dp[1] - ap[1]).normalize(), side = new THREE.Vector3(-dir.z, 0, dir.x);
      camera.position.copy(mid.clone().addScaledVector(side, 4.6).add(new THREE.Vector3(0, 1.0, 0)).addScaledVector(dir, 0.9));
      camera.lookAt(mid.clone().addScaledVector(dir, 0.9).add(new THREE.Vector3(0, 0.75, 0)));
      renderer.render(scene, camera);
      const x = (i % COLS) * CELL[0], y = (c * Math.ceil(8 / COLS) + Math.floor(i / COLS)) * CELL[1];
      g.drawImage(renderer.domElement, x, y);
      g.font = '14px monospace'; g.fillStyle = '#ffe9a8';
      g.fillText(`${c + 1}.${i + 1}  t=${times[i].toFixed(2)}s  ${a.move?.anim ?? '-'} / ${d.move?.anim ?? '-'}`, x + 8, y + 18);
      if (i === 0) { g.fillStyle = '#fff'; g.fillText(`${aText}  vs  ${dText}  (${pair ?? 'default'}${finish ? '' : ', stuffed'})`, x + 8, y + CELL[1] - 8); }
    }
    fight.dispose();
  }
  return new THREE.Group();
}
