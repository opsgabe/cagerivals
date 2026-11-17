import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------- Roster & customization ----------
const MODELS = [
  ...[33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45].map(n => `Character_Male_${n}`),
  'Character_Sheriff_N', 'Character_Sheriff_N_01',
  'Character_Killer_08', 'Character_Killer_09', 'Character_Killer_10',
  ...[34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46].map(n => `Character_${n}_Female`),
];
const SKINS = { Light: '#f1c9a5', Tan: '#d6a173', Olive: '#b98a5e', Brown: '#8d5a3b', Dark: '#5a3825' };
const COLORS = { Red: '#c0182b', Blue: '#1d4fd6', Black: '#1a1a1a', White: '#e8e8e8', Gold: '#d4a017', Green: '#1f8a3a', Purple: '#6b2fb3' };
const label = m => m.replace('Character_', '').replace(/_/g, ' ');
const modelFolder = m => (m.includes('Female') ? 'female' : m.includes('Killer') ? 'killer' : 'male');

// Thickness multipliers per bone: pushes the mesh out radially from each bone.
const BULK = {
  Spine: 1.15, Spine1: 1.3, Spine2: 1.38, Neck: 1.5, LeftShoulder: 1.3, RightShoulder: 1.3,
  LeftArm: 1.5, RightArm: 1.5, LeftForeArm: 1.35, RightForeArm: 1.35,
  LeftUpLeg: 1.25, RightUpLeg: 1.25, LeftLeg: 1.2, RightLeg: 1.2,
};

// ---------- Animation clips (assets/animations/<folder>/<file>.fbx) ----------
const CLIPS = {
  idle: 'stance/Fighting_Idle', move: 'stance/Bouncing_Fight_Idle', block: 'block/Standing_Block_Idle',
  jab: 'punch/Lead_Jab', cross: 'punch/Cross_Punch', hook: 'punch/Hook', kick: 'kick/Mma_Kick',
  hitHead: 'hit/Head_Hit', hitBody: 'hit/Hit_To_Body', ko: 'ko/Knocked_Out', win: 'stance/Victory',
};
const LOOPING = new Set(['idle', 'move', 'block', 'win']);

// dur = how long the move takes in game (clip is sped up/slowed to fit); hit = when damage lands.
const MOVES = {
  jab:   { anim: 'jab',   dur: 0.45, hit: 0.2,  range: 1.2,  dmg: 5,  height: 1.5 },
  cross: { anim: 'cross', dur: 0.6,  hit: 0.28, range: 1.25, dmg: 9,  height: 1.5 },
  hook:  { anim: 'hook',  dur: 0.7,  hit: 0.33, range: 1.05, dmg: 12, height: 1.5 },
  kick:  { anim: 'kick',  dur: 0.85, hit: 0.42, range: 1.45, dmg: 14, height: 1.0 },
};
const HITS = { hitHead: { anim: 'hitHead', dur: 0.5 }, hitBody: { anim: 'hitBody', dur: 0.5 } };

// ---------- Renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07070a);
scene.fog = new THREE.Fog(0x07070a, 14, 40);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 2.5, 6);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
});

scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x302020, 0.9));
const spot = new THREE.SpotLight(0xffffff, 300, 30, 0.7, 0.5);
spot.position.set(0, 12, 0); spot.castShadow = true; spot.shadow.mapSize.set(2048, 2048);
scene.add(spot, spot.target);

const RING = 7, LIMIT = 6.3;
const mat = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 });
const floor = new THREE.Mesh(new THREE.CylinderGeometry(RING, RING, 0.4, 8), mat(0xd9d9d9));
floor.position.y = -0.2; floor.rotation.y = Math.PI / 8; floor.receiveShadow = true; scene.add(floor);
const apron = new THREE.Mesh(new THREE.CylinderGeometry(RING + 1.2, RING + 1.4, 0.5, 8), mat(0x111111));
apron.position.y = -0.3; apron.rotation.y = Math.PI / 8; scene.add(apron);
const logo = new THREE.Mesh(new THREE.CircleGeometry(1.6, 48), mat(0xb3121f));
logo.rotation.x = -Math.PI / 2; logo.position.y = 0.005; logo.receiveShadow = true; scene.add(logo);
const fenceMat = new THREE.MeshBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
for (let i = 0; i < 8; i++) {
  const a0 = (i / 8) * Math.PI * 2 + Math.PI / 8, a1 = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
  const p0 = V(Math.sin(a0) * RING, 0, Math.cos(a0) * RING), p1 = V(Math.sin(a1) * RING, 0, Math.cos(a1) * RING);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2), mat(0x111111));
  post.position.copy(p0).setY(1); scene.add(post);
  const pad = new THREE.Mesh(new THREE.BoxGeometry(p0.distanceTo(p1), 0.12, 0.12), mat(0x111111));
  pad.position.copy(p0).lerp(p1, 0.5).setY(2); pad.lookAt(p1.clone().setY(2)); pad.rotateY(Math.PI / 2); scene.add(pad);
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(p0.distanceTo(p1), 1.9), fenceMat);
  panel.position.copy(p0).lerp(p1, 0.5).setY(1.05); panel.lookAt(0, 1.05, 0); scene.add(panel);
}

// ---------- Loading ----------
const loader = new FBXLoader();
const imgCache = {};
const loadImg = name => imgCache[name] ??= new Promise((res, rej) => {
  const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = `assets/textures/characters/${name}.png`;
});
let clipsPromise;
const loadClips = () => clipsPromise ??= Promise.all(Object.entries(CLIPS).map(async ([key, path]) => {
  const fbx = await loader.loadAsync(`assets/animations/${path}.fbx`);
  if (!fbx.animations[0]) throw new Error(`${path}: no animation in file`);
  return [key, fbx.animations[0]];
})).then(Object.fromEntries);

const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const boneKey = b => b.name.replace(/^mixamorig:?/, '');

// shortcut: skin vs clothing is guessed from pixel hue, so brown hair/leather may read as skin; paint per-model masks if that bothers you.
function recolor(img, skinHex, clothHex) {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  const skin = hexRgb(skinHex), cloth = hexRgb(clothHex);
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i], gr = p[i + 1], b = p[i + 2], max = Math.max(r, gr, b), min = Math.min(r, gr, b);
    if (max < 15) continue;
    const sat = (max - min) / max, v = max / 255, lum = (0.3 * r + 0.59 * gr + 0.11 * b) / 255;
    let hue = 0;
    if (max !== min) {
      if (max === r) hue = (60 * (gr - b) / (max - min) + 360) % 360;
      else if (max === gr) hue = 60 * (b - r) / (max - min) + 120;
      else hue = 60 * (r - gr) / (max - min) + 240;
    }
    const isSkin = (hue <= 45 || hue >= 345) && sat > 0.12 && sat < 0.75 && v > 0.3;
    const [tr, tg, tb] = isSkin ? skin : cloth, k = isSkin ? lum / 0.55 : 0.35 + lum * 1.3;
    p[i] = Math.min(255, tr * k); p[i + 1] = Math.min(255, tg * k); p[i + 2] = Math.min(255, tb * k);
  }
  g.putImageData(d, 0, 0);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Thicken the mesh in bind pose: each vertex moves away from the bones it is skinned to.
function bulkUp(mesh) {
  const { bones, boneInverses } = mesh.skeleton;
  const bindPos = boneInverses.map(m => V(0, 0, 0).setFromMatrixPosition(m.clone().invert()));
  const segs = bones.map((b, i) => {
    const f = BULK[boneKey(b)];
    if (!f) return null;
    const ci = bones.findIndex(c => c.parent === b);
    return { line: new THREE.Line3(bindPos[i], ci >= 0 ? bindPos[ci] : bindPos[i]), f };
  });
  const pos = mesh.geometry.attributes.position, si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
  const v = V(0, 0, 0), q = V(0, 0, 0), disp = V(0, 0, 0);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix);
    disp.set(0, 0, 0);
    for (let j = 0; j < 4; j++) {
      const w = sw.getComponent(i, j), s = segs[si.getComponent(i, j)];
      if (!w || !s) continue;
      s.line.closestPointToPoint(v, true, q);
      disp.addScaledVector(q.subVectors(v, q), (s.f - 1) * w);
    }
    v.add(disp).applyMatrix4(mesh.bindMatrixInverse);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  mesh.geometry.computeBoundingBox(); mesh.geometry.computeBoundingSphere();
}

// Fit a shared clip to one character: keep bone rotations, pin the hips in place
// (the game moves fighters itself) and scale hip height to this character's legs.
function fitClip(clip, hipsName, hipScale) {
  const tracks = [];
  for (const t of clip.tracks) {
    if (t.name.endsWith('.scale')) continue;
    if (t.name.endsWith('.position')) {
      if (!t.name.startsWith(`${hipsName}.`)) continue;
      const tr = t.clone(), v = tr.values, x0 = v[0], z0 = v[2];
      for (let i = 0; i < v.length; i += 3) { v[i] = x0 * hipScale; v[i + 1] *= hipScale; v[i + 2] = z0 * hipScale; }
      tracks.push(tr);
    } else tracks.push(t);
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

async function buildFighter(cfg) {
  const [obj, img, clips] = await Promise.all([
    loader.loadAsync(`assets/models/characters/${modelFolder(cfg.model)}/${cfg.model}.fbx`), loadImg(cfg.model), loadClips(),
  ]);
  const tex = recolor(img, cfg.skin, cfg.shorts);
  const bones = {};
  obj.traverse(o => {
    if (o.isBone) bones[boneKey(o)] = o;
    if (o.isSkinnedMesh) {
      o.material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 });
      o.castShadow = true; o.frustumCulled = false;
      bulkUp(o);
    }
  });
  if (!bones.Hips || !bones.LeftHand || !bones.RightHand) throw new Error(`${cfg.model}: not a Mixamo rig`);
  const box = new THREE.Box3().setFromObject(obj), h = box.max.y - box.min.y;
  obj.scale.setScalar(1.8 / h);
  obj.position.y = -box.min.y * (1.8 / h);
  obj.animations = [];

  const root = new THREE.Group(); root.add(obj);
  scene.add(root);
  root.updateMatrixWorld(true);

  const gloveMat = new THREE.MeshStandardMaterial({ color: cfg.gloves, roughness: 0.5 });
  for (const side of ['Left', 'Right']) {
    const hand = bones[`${side}Hand`], tip = bones[`${side}HandMiddle1`];
    const glove = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), gloveMat);
    glove.scale.set(1, 1.15, 1).divideScalar(hand.getWorldScale(V(0, 0, 0)).x);
    if (tip) glove.position.copy(tip.position).multiplyScalar(0.7);
    glove.castShadow = true;
    hand.add(glove);
  }

  const hipsName = bones.Hips.name;
  const idleHips = clips.idle.tracks.find(t => t.name === `${hipsName}.position`);
  const hipScale = idleHips ? bones.Hips.position.y / idleHips.values[1] : 1;
  const mixer = new THREE.AnimationMixer(obj);
  const actions = {};
  for (const [key, clip] of Object.entries(clips)) {
    const a = mixer.clipAction(fitClip(clip, hipsName, hipScale));
    if (!LOOPING.has(key)) { a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; }
    actions[key] = a;
  }
  return { root, obj, bones, mixer, actions, current: null, cfg };
}

function play(f, name, restart = false, timeScale = 1) {
  const next = f.actions[name];
  next.timeScale = timeScale;
  if (f.current === name && !restart) return;
  const prev = f.actions[f.current];
  next.reset().setEffectiveWeight(1).play();
  if (prev && prev !== next) next.crossFadeFrom(prev, 0.12, false);
  f.current = name;
}

// ---------- Game state ----------
const keys = new Set();
const hud = document.getElementById('hud'), msg = document.getElementById('msg'), help = document.getElementById('help');
const menu = document.getElementById('menu'), fightBtn = document.getElementById('fight');
let fighters = [], over = false, shake = 0;
const sparks = [];

function resetFight() {
  fighters.forEach((f, i) => {
    Object.assign(f, { hp: 100, move: null, t: 0, hitDone: false, blocking: false, ko: false, think: 1, won: false });
    f.root.position.set(0, 0, i ? 2 : -2);
    play(f, 'idle', true);
  });
  over = false; msg.innerHTML = 'FIGHT!'; setTimeout(() => !over && (msg.innerHTML = ''), 900);
  updateBars();
}
function updateBars() {
  document.querySelector('#youBar .fill').style.width = `${fighters[0].hp}%`;
  document.querySelector('#cpuBar .fill').style.width = `${fighters[1].hp}%`;
}
function setMove(f, move) {
  f.move = move; f.t = 0; f.hitDone = false;
  play(f, move.anim, true, f.actions[move.anim].getClip().duration / move.dur);
}
function startMove(f, name) {
  if (f.ko || f.move || over) return;
  setMove(f, MOVES[name]);
}

let audio;
function thud(strength) {
  audio ??= new AudioContext();
  const n = audio.sampleRate * 0.12, buf = audio.createBuffer(1, n, audio.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3;
  const src = audio.createBufferSource(), flt = audio.createBiquadFilter(), g = audio.createGain();
  flt.type = 'lowpass'; flt.frequency.value = 900; g.gain.value = 0.4 + strength;
  src.buffer = buf; src.connect(flt).connect(g).connect(audio.destination); src.start();
}
function spark(pos, blocked) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8),
    new THREE.MeshBasicMaterial({ color: blocked ? 0x88ccff : 0xffdd55, transparent: true, blending: THREE.AdditiveBlending }));
  m.position.copy(pos); scene.add(m); sparks.push({ m, t: 0 });
}

function resolveHit(att, def) {
  const mv = att.move, d = att.root.position.distanceTo(def.root.position);
  if (d > mv.range || def.ko) return;
  const toAtt = V(0, 0, 0).subVectors(att.root.position, def.root.position).normalize();
  const fwd = V(0, 0, 1).applyQuaternion(def.root.quaternion);
  const blocked = def.blocking && fwd.dot(toAtt) > 0.3;
  def.hp = Math.max(0, def.hp - (blocked ? mv.dmg * 0.15 : mv.dmg));
  if (!blocked) setMove(def, mv.height > 1.2 ? HITS.hitHead : HITS.hitBody);
  def.root.position.addScaledVector(toAtt, blocked ? -0.08 : -0.18);
  spark(att.root.position.clone().lerp(def.root.position, 0.6).setY(mv.height), blocked);
  thud(blocked ? 0 : mv.dmg / 14); shake = blocked ? 0.03 : 0.08;
  updateBars();
  if (def.hp <= 0) {
    def.ko = true; def.move = null; att.won = true; over = true;
    play(def, 'ko', true);
    const you = att === fighters[0];
    msg.innerHTML = `${you ? 'KO! YOU WIN' : 'KO! YOU LOSE'}<small>R rematch · Esc change fighters</small>`;
  }
}

function cpuThink(cpu, you, dt) {
  cpu.think -= dt;
  const d = cpu.root.position.distanceTo(you.root.position);
  if (you.move?.dmg && d < 1.6 && Math.random() < dt * 4) cpu.blocking = true;
  if (cpu.think > 0) return;
  cpu.think = 0.35 + Math.random() * 0.6;
  cpu.blocking = false;
  cpu.intent = d > 1.15 ? 'in' : Math.random() < 0.15 ? 'out' : Math.random() < 0.2 ? 'circle' : 'stay';
  if (d < 1.3 && Math.random() < 0.65) startMove(cpu, ['jab', 'jab', 'cross', 'hook', 'kick'][Math.random() * 5 | 0]);
}

function updateFighter(f, opp, dt, input) {
  const toOpp = V(0, 0, 0).subVectors(opp.root.position, f.root.position).setY(0);
  const dist = toOpp.length(); toOpp.normalize();
  if (!f.ko) f.root.rotation.y = Math.atan2(toOpp.x, toOpp.z);

  let mx = 0, mz = 0;
  if (!f.ko && !over) {
    if (input) { mz = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0); mx = (keys.has('KeyA') ? 1 : 0) - (keys.has('KeyD') ? 1 : 0); f.blocking = keys.has('Space') && !f.move; }
    else { mz = f.intent === 'in' ? 1 : f.intent === 'out' ? -1 : 0; mx = f.intent === 'circle' ? 1 : 0; if (f.move) f.blocking = false; }
  }
  const speed = (f.move ? 0.6 : f.blocking ? 1.2 : 2.4) * dt;
  const side = V(toOpp.z, 0, -toOpp.x);
  if (mz > 0 && dist < 0.85) mz = 0;
  f.root.position.addScaledVector(toOpp, mz * speed).addScaledVector(side, mx * speed);
  const r = Math.hypot(f.root.position.x, f.root.position.z);
  if (r > LIMIT) f.root.position.multiplyScalar(LIMIT / r);

  if (f.move) {
    f.t += dt;
    if (f.move.dmg && !f.hitDone && f.t >= f.move.hit) { f.hitDone = true; resolveHit(f, opp); }
    if (f.t >= f.move?.dur) f.move = null;
  }
  if (!f.ko && !f.move) play(f, over && f.won ? 'win' : f.blocking ? 'block' : (mz || mx) ? 'move' : 'idle');
  f.mixer.update(dt);
}

// ---------- Loop ----------
const clock = new THREE.Clock();
const camTarget = V(0, 1.1, 0);
function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (fighters.length === 2) {
    const [you, cpu] = fighters;
    if (!over) cpuThink(cpu, you, dt);
    updateFighter(you, cpu, dt, true);
    updateFighter(cpu, you, dt, false);
    const sep = V(0, 0, 0).subVectors(cpu.root.position, you.root.position);
    const d = sep.length(); sep.normalize();
    if (d < 0.75 && !you.ko && !cpu.ko) { you.root.position.addScaledVector(sep, -(0.75 - d) / 2); cpu.root.position.addScaledVector(sep, (0.75 - d) / 2); }
    const mid = you.root.position.clone().lerp(cpu.root.position, 0.5);
    const camPos = mid.clone().addScaledVector(V(-sep.z, 0, sep.x), 3.2 + d * 0.7).setY(1.9);
    camera.position.lerp(camPos, 1 - Math.exp(-dt * 4));
    camTarget.lerp(mid.setY(1.05), 1 - Math.exp(-dt * 6));
    camera.lookAt(camTarget);
    if (shake > 0) { camera.position.x += (Math.random() - 0.5) * shake; camera.position.y += (Math.random() - 0.5) * shake; shake *= 0.85; }
  } else {
    const a = performance.now() / 4000;
    camera.position.set(Math.sin(a) * 10, 4, Math.cos(a) * 10); camera.lookAt(0, 1, 0);
  }
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i]; s.t += dt;
    s.m.scale.setScalar(1 + s.t * 12); s.m.material.opacity = 1 - s.t / 0.18;
    if (s.t > 0.18) { scene.remove(s.m); s.m.geometry.dispose(); s.m.material.dispose(); sparks.splice(i, 1); }
  }
  renderer.render(scene, camera);
}
tick();

// ---------- Input & menu ----------
const ATTACK_KEYS = { KeyJ: 'jab', KeyK: 'cross', KeyL: 'hook', KeyI: 'kick' };
addEventListener('keydown', e => {
  keys.add(e.code);
  if (e.code === 'Space') e.preventDefault();
  if (fighters.length !== 2 || e.repeat) return;
  if (ATTACK_KEYS[e.code] && !fighters[0].blocking) startMove(fighters[0], ATTACK_KEYS[e.code]);
  if (e.code === 'KeyR') resetFight();
  if (e.code === 'Escape') showMenu();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

function makeSelect(parent, labelText, options, value) {
  const l = document.createElement('label'); l.textContent = labelText;
  const s = document.createElement('select');
  for (const [text, val] of options) s.add(new Option(text, val, false, val === value));
  parent.append(l, s);
  return s;
}
function cornerUI(id, defaults) {
  const el = document.getElementById(id);
  return {
    model: makeSelect(el, 'Fighter', MODELS.map(m => [label(m), m]), defaults.model),
    skin: makeSelect(el, 'Skin tone', Object.entries(SKINS), defaults.skin),
    shorts: makeSelect(el, 'Shorts / outfit', Object.entries(COLORS), defaults.shorts),
    gloves: makeSelect(el, 'Gloves', Object.entries(COLORS), defaults.gloves),
  };
}
const red = cornerUI('redCorner', { model: 'Character_Male_34', skin: SKINS.Tan, shorts: COLORS.Red, gloves: COLORS.Black });
const blue = cornerUI('blueCorner', { model: 'Character_Male_45', skin: SKINS.Brown, shorts: COLORS.Blue, gloves: COLORS.White });
const read = ui => Object.fromEntries(Object.entries(ui).map(([k, s]) => [k, s.value]));

function showMenu() {
  for (const f of fighters) { f.mixer.stopAllAction(); scene.remove(f.root); }
  fighters = []; over = true;
  menu.style.display = 'flex'; hud.style.display = 'none'; help.style.display = 'none'; msg.innerHTML = '';
}
fightBtn.onclick = async () => {
  fightBtn.disabled = true; fightBtn.textContent = 'LOADING...';
  try {
    fighters = await Promise.all([buildFighter(read(red)), buildFighter(read(blue))]);
    menu.style.display = 'none'; hud.style.display = 'flex'; help.style.display = 'block';
    resetFight();
  } catch (err) {
    console.error(err); alert(`Could not load fighters: ${err.message}`);
  } finally {
    fightBtn.disabled = false; fightBtn.textContent = 'FIGHT';
  }
};

// Debug hook for automated checks in the browser console.
window.cageRivals = { fighters: () => fighters, startMove };
