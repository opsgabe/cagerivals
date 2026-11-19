// STAND-IN FIGHT. This is NOT the real game.
//
// A small placeholder that follows the fight contract (fight-contract.js) so
// the page, the menu and the HUD can be built and tested before the real
// fight module arrives. Nothing here is real combat: two posed statues walk
// to the middle, circle, and trade hits from a fixed script. The same script
// plays every time, so tests repeat. When the real module is ready, change
// the one line in fight-source.js and delete this file.
//
// What it does not do: animation, sound, real strikes, grappling, skin tone
// or glove colours. The picked shorts colour becomes a band round the waist
// so the two corners can be told apart.
//
// Keys (added in createFight, removed in dispose, and listed in `controls`
// below for the page; setInputEnabled(false) turns them all off):
//   W A S D   nudge the red fighter, relative to the camera
//   Space     mash to get up when the red fighter is knocked down
//   B         camera style: Tight, Medium, Wide        M   sound flag on or off
//
// Add standin=fast to the page address for a 12 second fight with one
// knockdown, for tests.

import * as THREE from 'three';
import { bakeFigure, loadCharacter } from '../arena/people-bake.js';

const male = (n) => `Character_Male_${n}`;
const female = (n) => `Character_${n}_Female`;
const MODEL_IDS = [
  ...[33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45].map(male),
  'Character_Sheriff_N', 'Character_Sheriff_N_01',
  'Character_Killer_08', 'Character_Killer_09', 'Character_Killer_10',
  ...[34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46].map(female),
];

// The arena's baking code only knows the male and female model folders, so
// only those fighters are offered and the menu never shows one that would
// be swapped for another.
const canBake = (id) => typeof id === 'string' && !id.includes('Killer');

// Skin and gloves are not drawn, so the menu does not offer them. Their
// tables stay so older callers that read them keep working.
export const roster = {
  pickers: ['model', 'height', 'weight', 'shorts'],
  models: MODEL_IDS.filter(canBake).map((id) => ({ id, label: id.replace('Character_', '').replaceAll('_', ' ') })),
  skins: { Light: '#f1c9a5', Tan: '#d6a173', Olive: '#b98a5e', Brown: '#8d5a3b', Dark: '#5a3825' },
  colors: {
    Red: '#c0182b', Blue: '#1d4fd6', Black: '#1a1a1a', White: '#e8e8e8', Gold: '#d4a017', Green: '#1f8a3a', Purple: '#6b2fb3',
  },
  heights: { 'Short (172 cm)': '1.72', 'Average (180 cm)': '1.80', 'Tall (190 cm)': '1.90' },
  weights: { Lightweight: { kg: 68 }, Middleweight: { kg: 84 }, Heavyweight: { kg: 108 } },
  defaults: [
    { model: male(34), height: '1.80', weight: 'Middleweight', skin: '#d6a173', shorts: '#c0182b', gloves: '#1a1a1a' },
    { model: male(45), height: '1.80', weight: 'Middleweight', skin: '#8d5a3b', shorts: '#1d4fd6', gloves: '#e8e8e8' },
  ],
};

// Only what the keys below really do. There is no sound yet, so M only flips a flag.
export const controls = Object.freeze([
  Object.freeze({ keys: Object.freeze(['W', 'A', 'S', 'D']), action: 'Step (red fighter)' }),
  Object.freeze({ keys: Object.freeze(['Space']), action: 'Get up when knocked down (mash)' }),
  Object.freeze({ keys: Object.freeze(['B']), action: 'Camera style' }),
  Object.freeze({ keys: Object.freeze(['M']), action: 'Sound on or off (no sound yet)' }),
]);

const labelOf = (id) => roster.models.find((model) => model.id === id)?.label ?? id;

const NAMES = ['You', 'CPU'];
const POSE = 'grips'; // the arena's standing pose with both hands held up in front
const BAND = { from: 0.5, to: 0.6, gap: 0.012 }; // the waist band, as shares of the fighter's height
const APART = 1.6; // metres between the fighters once they have closed
const EDGE = 0.4; // how far inside the arena's bounds they stay
const WALK = { approach: 1.3, follow: 2.2, nudge: 1.4, nudgeReach: 1.5, circle: 0.2 };
const STAMINA = { rest: 2.3, tired: 6, cut: 10, floor: 40, recoverAt: 30, afterGetUp: 55 };
const KNOCKDOWN = { count: 5, presses: 10, decay: 0.08, land: 0.6 };
// Each exchange: health and stamina the defender loses, stamina the attacker
// spends, and seconds until the next one. Each is a range the script picks from.
const HIT = { damage: [3.5, 7.5], drain: [2.5, 5.5], cost: [6, 12], gap: [0.8, 1.6] };
const KO_SECONDS = 2.5;
const LAST_BELL = 80; // a normal fight is finished off after this many seconds
const SEED = 2; // picked so the script shows every kind of event and ends after about a minute

// The broadcast camera: on a rail round the cage, walked toward the point
// square-on to the fighters, framed with the lens.
const CAMERA_STYLES = { Tight: 1.4, Medium: 2.4, Wide: 3.8 }; // metres of space round the fighters
const CAM = { rail: 7.6, height: 3.3, walk: 0.9, zoomRate: 3, aimRate: 6, widen: 1.35, standing: 1.05, down: 0.55 };

// The fast fight for tests: [what, attacker, damage, stamina the defender loses].
const FAST_SCRIPT = [
  ['hit', 0, 10, 45], ['hit', 1, 12, 5], ['parry', 1, 0, 0], ['hit', 0, 10, 70], ['hit', 0, 10, 0],
  ['check', 1, 0, 0], ['takedownDefended', 1, 0, 0], ['takedown', 0, 8, 0], ['hit', 0, 40, 0], ['hit', 0, 100, 0],
];

// Repeatable random numbers in 0..1.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const between = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
// Moves `p` along its line from `from` until it is `distance` away.
function setDistance(p, from, distance) {
  const now = between(p, from) || 1;
  p.x = from.x + ((p.x - from.x) / now) * distance;
  p.z = from.z + ((p.z - from.z) / now) * distance;
}
const ORIGIN = { x: 0, z: 0 };
const ease = (t) => t * t * (3 - 2 * t);

// One fighter as a plain posed statue: root (place and facing) > tilt (falls
// over) > body mesh and waist band.
async function buildFigure(choice, fallback, load) {
  let character = null;
  let model = null;
  const ids = [...new Set([choice.model, fallback])].filter(canBake);
  if (ids[0] !== choice.model) console.info(`[standin] ${choice.model} cannot be posed on this branch, using ${fallback}`);
  for (const id of ids) {
    try {
      character = await load(id);
      model = id;
      break;
    } catch (error) {
      console.warn(`[standin] ${id} did not load: ${error?.message ?? error}`);
    }
  }
  if (!character) throw new Error(`The stand-in fight could not load a fighter model (${choice.model}).`);

  const geometry = bakeFigure(character, POSE);
  const texture = new THREE.Texture(character.image);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  const body = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: texture, roughness: 0.75, metalness: 0 }));
  const height = Number(choice.height) > 1 ? Number(choice.height) : 1.8;
  const box = geometry.boundingBox;
  const scale = height / (box.max.y - box.min.y);
  body.scale.setScalar(scale);
  body.position.y = -box.min.y * scale;
  body.castShadow = true;

  // The waist band is fitted round whatever the model wears at that height.
  const waist = new THREE.Box3();
  const point = new THREE.Vector3();
  for (let i = 0; i < geometry.attributes.position.count; i++) {
    point.fromBufferAttribute(geometry.attributes.position, i).multiplyScalar(scale);
    point.y += body.position.y;
    if (point.y > height * BAND.from && point.y < height * BAND.to) waist.expandByPoint(point);
  }
  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 24, 1, true),
    new THREE.MeshStandardMaterial({ color: choice.shorts, roughness: 0.8, side: THREE.DoubleSide }),
  );
  waist.getCenter(band.position);
  band.scale.set((waist.max.x - waist.min.x) / 2 + BAND.gap, waist.max.y - waist.min.y, (waist.max.z - waist.min.z) / 2 + BAND.gap);
  band.castShadow = true;

  const tilt = new THREE.Group().add(body, band);
  const root = new THREE.Group().add(tilt);
  return { root, tilt, height, model, owned: [geometry, texture, body.material, band.geometry, band.material] };
}

export async function createFight({ scene, arena, fighters: picks } = {}) {
  if (!scene || !arena?.bounds || !arena.spawnPoints?.red || !arena.spawnPoints?.blue) {
    throw new Error('The stand-in fight needs a scene and an arena with bounds and spawn points.');
  }
  const fast = new URLSearchParams(globalThis.location?.search ?? '').get('standin') === 'fast';
  const { floorY } = arena.bounds;
  const limit = arena.bounds.inradius - EDGE;
  const spawns = [arena.spawnPoints.red, arena.spawnPoints.blue];
  const centre = { x: (spawns[0].x + spawns[1].x) / 2, z: (spawns[0].z + spawns[1].z) / 2 };

  const choices = roster.defaults.map((standard, i) => ({ ...standard, ...(picks?.[i] ?? {}) }));
  const loads = new Map();
  const load = (id) => loads.get(id) ?? loads.set(id, loadCharacter(id)).get(id);
  const figures = await Promise.all(choices.map((choice, i) => buildFigure(choice, roster.defaults[i].model, load)));

  const group = new THREE.Group();
  group.name = 'standin-fight';
  for (const figure of figures) group.add(figure.root);
  // A direct child of the scene, so the arena leaves it out of its backdrop picture.
  scene.add(group);

  // reset() fills in everything that changes during a fight. The label names
  // the model really shown, which is the fallback when the pick did not load.
  const fighters = figures.map((figure, i) => ({
    figure, name: NAMES[i], label: labelOf(figure.model), height: figure.height, mass: roster.weights[choices[i].weight]?.kg ?? 84,
  }));

  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.2, 400);
  const camTarget = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const listeners = new Set();
  const held = new Set();
  const nudge = { x: 0, z: 0 };
  // The fight so far, all set by reset(). `step` counts the exchanges, `down`
  // is { fighter, by, t, progress, rate } during a count, `closed` turns true
  // once the fighters have walked in, and `theta` is the direction from the
  // centre to the red fighter's mark.
  let rng, clock, step, koLeft, nextExchange, phase, winner, down, closed, theta;
  let camAngle = 0;
  let style = 'Medium';
  let muted = false;
  let started = false;
  let disposed = false;
  let inputOn = true; // the page turns it off while a menu or dialog covers the fight

  const emit = (event) => { for (const cb of [...listeners]) cb(event); };

  // ---- the scripted fight ----
  function spend(fighter, index, amount) {
    fighter.stamina = Math.max(0, fighter.stamina - amount);
    if (fighter.stamina > 0 || fighter.exhausted) return;
    fighter.exhausted = true;
    fighter.maxStamina = Math.max(STAMINA.floor, fighter.maxStamina - STAMINA.cut);
    emit({ type: 'exhausted', fighter: index });
  }

  // What happens next. Every call uses the same count of random numbers.
  function plan() {
    if (fast) {
      const [kind, attacker, damage, drain] = FAST_SCRIPT[step] ?? ['hit', 0, 100, 0];
      return { kind, attacker, damage, drain, cost: 8, gap: 0.6, sprawled: true };
    }
    const rolls = [rng(), rng(), rng(), rng(), rng(), rng(), rng()];
    let attacker = rolls[0] < 0.5 ? 0 : 1;
    // A gassed fighter covers up while the other one swings.
    if (fighters[attacker].exhausted && !fighters[1 - attacker].exhausted) attacker = 1 - attacker;
    const defender = fighters[1 - attacker];
    let kind = 'hit';
    if (rolls[1] < 0.1) kind = 'parry';
    else if (rolls[1] < 0.18) kind = 'check';
    else if (rolls[1] < 0.27) kind = defender.stamina < defender.maxStamina * 0.4 ? 'takedown' : 'takedownDefended';
    const late = clock > LAST_BELL;
    if (late) attacker = fighters[0].health >= fighters[1].health ? 0 : 1;
    const pick = ([low, high], roll) => low + (high - low) * roll;
    return {
      kind: late ? 'hit' : kind, attacker, damage: late ? 100 : pick(HIT.damage, rolls[2]), drain: pick(HIT.drain, rolls[3]),
      cost: pick(HIT.cost, rolls[4]), gap: pick(HIT.gap, rolls[5]), sprawled: rolls[6] < 0.5,
    };
  }

  function exchange() {
    const { kind, attacker, damage, drain, cost, gap, sprawled } = plan();
    const defender = 1 - attacker;
    const a = fighters[attacker];
    const d = fighters[defender];
    step++;
    nextExchange = clock + gap;
    a.lunge = 1;
    spend(a, attacker, cost);
    if (kind !== 'hit') {
      emit(kind === 'takedownDefended' ? { type: kind, attacker, defender, sprawled } : { type: kind, attacker, defender });
      if (kind !== 'takedown') return;
    }
    const wasTired = d.exhausted;
    d.recoil = 1;
    d.health = Math.max(0, d.health - damage);
    spend(d, defender, drain);
    if (d.health <= 0) knockOut(attacker, defender);
    else if (kind === 'hit' && wasTired) knockDown(defender, attacker);
  }

  function knockDown(index, by) {
    // The CPU fills its meter at a steady rate; a slow one does not beat the count.
    const rate = fast ? 1 / 2.6 : 0.17 + rng() * 0.17;
    down = { fighter: index, by, t: 0, progress: 0, rate };
    fighters[index].fallen = true;
    phase = 'knockdown';
    emit({ type: 'knockdown', fighter: index });
  }

  // `method` is 'countout' when a knockdown count ran out, otherwise 'ko'.
  function knockOut(by, loser, method = 'ko') {
    down = null;
    fighters[loser].fallen = true;
    winner = by;
    phase = 'ko';
    koLeft = KO_SECONDS;
    emit({ type: 'ko', winner: by, loser, method });
  }

  function mash() {
    if (!down || down.fighter !== 0 || down.t < KNOCKDOWN.land) return;
    down.progress = Math.min(1, down.progress + 1 / KNOCKDOWN.presses);
  }

  function stepCount(dt) {
    const f = fighters[down.fighter];
    down.t += dt;
    if (down.fighter === 1) down.progress = Math.min(1, down.progress + down.rate * dt);
    else if (down.progress < 1) down.progress = Math.max(0, down.progress - KNOCKDOWN.decay * dt);
    if (down.progress >= 1) {
      const index = down.fighter;
      down = null;
      f.fallen = false;
      f.exhausted = false;
      f.stamina = Math.min(f.maxStamina, STAMINA.afterGetUp);
      phase = 'fight';
      nextExchange = clock + 1.2;
      emit({ type: 'getUp', fighter: index });
    } else if (down.t >= KNOCKDOWN.count) {
      knockOut(down.by, down.fighter, 'countout');
    }
  }

  // ---- movement and looks ----
  function move(dt) {
    if (phase === 'fight' && closed) theta += WALK.circle * dt;
    if (phase === 'fight' && closed && !fighters[0].fallen) {
      // W is away from the camera, D is to its right.
      const ahead = (held.has('KeyW') ? 1 : 0) - (held.has('KeyS') ? 1 : 0);
      const right = (held.has('KeyD') ? 1 : 0) - (held.has('KeyA') ? 1 : 0);
      const sin = Math.sin(camAngle);
      const cos = Math.cos(camAngle);
      nudge.x += (right * cos - ahead * sin) * WALK.nudge * dt;
      nudge.z += (-right * sin - ahead * cos) * WALK.nudge * dt;
      if (between(nudge, ORIGIN) > WALK.nudgeReach) setDistance(nudge, ORIGIN, WALK.nudgeReach);
    }
    const pace = (closed ? WALK.follow : WALK.approach) * (fast ? 2 : 1) * dt;
    for (const i of [1, 0]) {
      const f = fighters[i];
      if (f.fallen || phase === 'ko' || phase === 'over') continue;
      const side = i === 0 ? 1 : -1;
      const tx = centre.x + Math.cos(theta) * side * (APART / 2) + (i === 0 ? nudge.x : 0);
      const tz = centre.z + Math.sin(theta) * side * (APART / 2) + (i === 0 ? nudge.z : 0);
      const k = Math.min(1, pace / (Math.hypot(tx - f.x, tz - f.z) || 1));
      f.x += (tx - f.x) * k;
      f.z += (tz - f.z) * k;
      // The player cannot walk through the other fighter, and nobody leaves the cage.
      if (i === 0 && between(f, fighters[1]) < 0.75) setDistance(f, fighters[1], 0.75);
      if (between(f, centre) > limit) setDistance(f, centre, limit);
    }
    if (!closed && between(fighters[0], fighters[1]) < APART + 0.05) {
      closed = true;
      nextExchange = clock + (fast ? 0.5 : 0.9);
    }
  }

  // Puts the figures where the fighters are. `dt` only drives the easing.
  function pose(dt) {
    fighters.forEach((f, i) => {
      const other = fighters[1 - i];
      const { root, tilt } = f.figure;
      f.lunge *= Math.exp(-dt * 7);
      f.recoil *= Math.exp(-dt * 5);
      f.lie = THREE.MathUtils.clamp(f.lie + (f.fallen ? dt / 0.7 : -dt / 0.9), 0, 1);
      const lying = ease(f.lie);
      const far = between(other, f) || 1;
      const dx = (other.x - f.x) / far;
      const dz = (other.z - f.z) / far;
      // They bounce on their toes once they have squared up.
      const bob = closed && !f.fallen && phase === 'fight' ? Math.abs(Math.sin(clock * 5.2 + i * 1.3)) * 0.025 : 0;
      root.position.set(f.x + dx * f.lunge * 0.28, floorY + bob, f.z + dz * f.lunge * 0.28);
      if (!f.fallen && f.lie === 0) root.rotation.y = Math.atan2(dx, dz);
      // Falls onto the back; a hit rocks the body back a little.
      tilt.rotation.x = -(lying * 1.52 + f.recoil * 0.2 * (1 - lying));
      tilt.position.y = lying * 0.13;
    });
  }

  function film(dt, snap = false) {
    const [a, b] = fighters;
    const lx = b.x - a.x;
    const lz = b.z - a.z;
    // Square-on is at right angles to the fighters' line; of the two such
    // points on the rail, take the one on the camera's own side.
    let want = Math.atan2(-lz, lx);
    if (!snap && Math.abs(wrap(want - camAngle)) > Math.PI / 2) want += Math.PI;
    const turn = wrap(want - camAngle);
    camAngle += snap ? turn : THREE.MathUtils.clamp(turn, -CAM.walk * dt, CAM.walk * dt);
    camera.position.set(centre.x + Math.sin(camAngle) * CAM.rail, floorY + CAM.height, centre.z + Math.cos(camAngle) * CAM.rail);
    const low = a.fallen || b.fallen;
    aim.set((a.x + b.x) / 2, floorY + (low ? CAM.down : CAM.standing), (a.z + b.z) / 2);
    camTarget.lerp(aim, snap ? 1 : 1 - Math.exp(-dt * CAM.aimRate));
    // A little handheld sway.
    camera.lookAt(camTarget.x + Math.sin(clock * 1.3) * 0.02, camTarget.y + Math.sin(clock * 1.7) * 0.015, camTarget.z);
    const distance = camera.position.distanceTo(camTarget);
    const width = Math.hypot(lx, lz) + CAMERA_STYLES[style] + (low ? 1.2 : 0);
    const fit = Math.max(2 * Math.atan(width / 2 / distance / camera.aspect), 2 * Math.atan(1.3 / distance));
    const fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(fit) * CAM.widen, 12, 75);
    camera.fov = snap ? fov : THREE.MathUtils.lerp(camera.fov, fov, 1 - Math.exp(-dt * CAM.zoomRate));
    camera.updateProjectionMatrix();
  }

  function reset() {
    rng = seeded(SEED);
    [clock, step, koLeft, nextExchange] = [0, 0, 0, Infinity];
    [phase, winner, down, closed] = ['fight', null, null, false];
    Object.assign(nudge, ORIGIN);
    theta = Math.atan2(spawns[0].z - centre.z, spawns[0].x - centre.x);
    fighters.forEach((f, i) => Object.assign(f, {
      x: spawns[i].x, z: spawns[i].z, health: 100, stamina: 100, maxStamina: 100, exhausted: false, fallen: false, lie: 0, lunge: 0, recoil: 0,
    }));
    pose(0);
    film(0, true);
  }

  // ---- keys ----
  function onKeyDown(event) {
    // While input is off, and before the first update(), Space and the rest
    // are left to the page and its menus.
    if (!inputOn || !started || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Space') {
      // Only while there is something to mash for, so once the fight is
      // decided Space still presses whatever button the page has focused.
      if (phase !== 'fight' && phase !== 'knockdown') return;
      event.preventDefault();
      if (!event.repeat) mash();
      return;
    }
    // Auto-repeat does not count: a key that was let go by setInputEnabled or
    // a lost focus walks again only when it is pressed again.
    if (event.repeat) return;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(event.code)) held.add(event.code);
    if (event.code === 'KeyB') {
      const styles = Object.keys(CAMERA_STYLES);
      style = styles[(styles.indexOf(style) + 1) % styles.length];
      emit({ type: 'cameraStyle', style });
    } else if (event.code === 'KeyM') {
      muted = !muted;
      emit({ type: 'mute', muted });
    }
  }
  const onKeyUp = (event) => { if (inputOn) held.delete(event.code); };
  const listening = [['keydown', onKeyDown], ['keyup', onKeyUp], ['blur', () => held.clear()]];
  for (const [type, heard] of listening) window.addEventListener(type, heard);

  reset();

  return {
    camera,
    update(dt) {
      if (disposed) return;
      if (!started) {
        started = true;
        // The page has set the picture's real shape by now; frame the shot for it.
        film(0, true);
        emit({ type: 'start' });
      }
      const seconds = Math.min(Math.max(dt, 0), 0.05);
      clock += seconds;
      if (phase === 'fight' || phase === 'knockdown') {
        for (const f of fighters) {
          if (f.fallen) continue;
          f.stamina = Math.min(f.maxStamina, f.stamina + (f.exhausted ? STAMINA.tired : STAMINA.rest) * seconds);
          if (f.exhausted && f.stamina >= STAMINA.recoverAt) f.exhausted = false;
        }
      }
      if (phase === 'fight' && clock >= nextExchange) exchange();
      else if (phase === 'knockdown') stepCount(seconds);
      else if (phase === 'ko') {
        koLeft -= seconds;
        if (koLeft <= 0) phase = 'over';
      }
      move(seconds);
      pose(seconds);
      film(seconds);
    },
    getState() {
      return {
        phase, round: 1, timeLeft: null, winner,
        knockdown: down && { fighter: down.fighter, secondsLeft: Math.max(0, KNOCKDOWN.count - down.t), progress: down.progress },
        fighters: fighters.map(({ name, label, health, stamina, maxStamina, exhausted, height, mass }) => (
          { name, label, health, stamina, maxStamina, exhausted, height, mass })),
      };
    },
    onEvent(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    restart() {
      if (disposed) return;
      reset();
      started = true;
      emit({ type: 'start' });
    },
    // Off and on both let go of every key and drop the red fighter's nudge, so
    // a key held while a menu was open does not keep walking him afterwards.
    // The page may repeat the current value; that changes nothing, or the
    // fighter would be pulled back to his mark mid-fight.
    setInputEnabled(on) {
      if (disposed || inputOn === Boolean(on)) return;
      inputOn = Boolean(on);
      held.clear();
      Object.assign(nudge, ORIGIN);
    },
    // There are no timers to clear: everything is driven by update().
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [type, heard] of listening) window.removeEventListener(type, heard);
      listeners.clear();
      held.clear();
      scene.remove(group);
      for (const figure of figures) for (const item of figure.owned) item.dispose();
    },
  };
}
