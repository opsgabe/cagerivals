// Two lighting presets for the same arena:
//   house - doors-open look: the whole bowl readable, graded rather than flat
//   fight - fight night: fighters brightest, canvas just under them, ringside lit,
//           stands in a cool wash
// Twelve real lights in total. Everything else that glows is an emissive surface.
//
// The fighters are lit like a fight broadcast, where the cameras are exposed
// for skin and the white canvas sits just under it: a key from almost
// straight above that gives shadows and shape (kept low, since from above the
// canvas takes all of it and becomes the brightest thing in frame), a soft
// fill from below standing in for the light the canvas bounces up into faces,
// and, during a fight, three lights that move with the action (track()): a
// front fill on the camera's side of the fighters, low so that bodies, which
// face it, take about three times what the canvas does, and two near-white back
// lights behind and above them that skim the tops of heads and shoulders, so the
// fighters have a bright edge against the mat and the crowd. Between fights
// the back lights hang at two high corners, cool, where they light the cage
// for the walkout.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BACK, FOLLOW, POOL, backLightOut, ease, placeBackLight } from './fight-rig.js';

// hemiSky and hemiGround are the hemisphere light's two colours. In the fight
// the ground colour is the canvas bounce: it reaches surfaces that face down
// (under the chin, eye sockets, under the arms) and hardly touches the canvas,
// which faces up, so faces read without the mat getting brighter.
// rim is kept above zero in both presets, so switching presets never changes
// how many lights a shader is made for.
// canvas scales the mat's colour. The fight preset prints it darker, the way
// a broadcast exposes for the fighters and lets the canvas sit just below
// them; a colour change costs nothing.
// walkout holds the fight preset's light levels away from the fight itself
// (setStage('walkout'): the menu and the walkout): the camera is far off
// then, so the cage gets more key, the corner rims, the ringside pool and a
// fill hung over the walkout aisle (fillAt, [x, z]). Exposure stays the same,
// so the crowd, the screens and the LEDs do not change when the fight starts.
// tiers holds levels (key, fill, spill, rim, canvas) for a quality tier's light set
// ('reduced', 'full') where they differ from the preset's.
// bloomThreshold is the brightness (before exposure) a pixel needs to glow.
// In the fight it sits above the brightest lit skin and the specular glints
// on white gloves, so the fighters do not glow; on the walkout stage it is
// lower, where the LEDs, the screens and the lamps are what should glow.
// It eases with the light levels.
const WIDE_TIER = { key: 12, fill: 380, rim: 200, spill: 20, canvas: 0.5 };

export const PRESETS = {
  house: {
    background: 0x0b0c10, fog: 0.0025, exposure: 1.0, environment: 0.3,
    hemi: 0.5, hemiSky: 0xdfe6ff, hemiGround: 0x1a1c22, sun: 1.5, washA: 0.5, washB: 0.35,
    key: 65, fill: 60, spill: 0, ringside: 40, accent: 0, rim: 30, canvas: 1,
    ribbon: 1.2, screen: 1.1, lens: 1.5, portal: 0.9, led: 1.0, monitor: 0.6,
    beam: false, bloom: 0.35, bloomThreshold: 1.4,
  },
  fight: {
    background: 0x030408, fog: 0.003, exposure: 1.05, environment: 0.05,
    hemi: 0.25, hemiSky: 0x6a7184, hemiGround: 0xeee6da, sun: 0, washA: 0.5, washB: 0.35,
    key: 15, fill: 440, spill: 5, ringside: 12, accent: 140, rim: 380, canvas: 0.5,
    // The cheapest tier keeps the levels above. The other two tiers' materials
    // return much more of the same light (the canvas and the fighters'
    // highlights come out far brighter), so they get lower ones, measured on
    // the same frozen fight.
    tiers: { reduced: WIDE_TIER, full: WIDE_TIER },
    walkout: { key: 110, fill: 320, spill: 12, ringside: 30, rim: 900, fillAt: [6, 6], bloomThreshold: 1.4 },
    ribbon: 2.0, screen: 1.6, lens: 3.2, portal: 1.6, led: 2.6, monitor: 1.2,
    beam: true, bloom: 0.45, bloomThreshold: 2.5,
  },
};

export function createLighting(scene, renderer, arena, postFx) {
  const cfg = arena.config;
  const cageTop = cfg.cage.platformHeight;
  const rigY = cfg.rig.y - 0.6;

  // Soft neutral reflections for the physically based materials.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const hemi = new THREE.HemisphereLight(0xdfe6ff, 0x1a1c22, 1);
  const sun = new THREE.DirectionalLight(0xfff3e2, 1);
  sun.position.set(25, 60, 35);
  // Two broad cool washes from opposite sides give the stands their shape.
  const washA = new THREE.DirectionalLight(0x4f74d8, 1);
  washA.position.set(-30, 45, 40);
  const washB = new THREE.DirectionalLight(0x6a58c8, 1);
  washB.position.set(35, 40, -45);
  scene.add(hemi, sun, washA, washB);

  const spot = (colour, x, y, z, angle, penumbra, tx, ty, tz, range = 45) => {
    const light = new THREE.SpotLight(colour, 1, range, angle, penumbra, 2);
    light.position.set(x, y, z);
    light.target.position.set(tx, ty, tz);
    scene.add(light, light.target);
    return light;
  };

  // Cage: a shadow-casting key and a fill from the opposite corner of the rig.
  // The key hangs nearly straight over the canvas, like the main bank of a
  // fight rig: light from above models shoulders, chest and abs and drops the
  // fighters' shadows right under them. Nearer the canvas than before, it
  // needs less intensity for the same brightness on the mat.
  const key = spot(0xfff4e6, 2, rigY, 3, 0.7, 0.5, 0, cageTop, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 30;
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.02;
  const fill = spot(0xeef2ff, -5, rigY, -5, 0.62, 0.6, 0, cageTop, 0);
  const FILL_HOME = { position: fill.position.clone(), target: fill.target.position.clone(), angle: fill.angle, distance: fill.distance };
  const KEY_HOME = { position: key.position.clone(), target: key.target.position.clone(), angle: key.angle, penumbra: key.penumbra };
  let following = false;
  const camAt = new THREE.Vector3();
  // Wide soft pool over the cageside ring, from just under the scoreboard.
  const ringside = spot(0xdfe6ff, 0, rigY + 1.6, 0, 1.05, 0.9, 0, 0, 0, 60);
  // Light bouncing off the mat into the front rows.
  const spill = new THREE.PointLight(0xdde6ff, 1, 70, 2);
  spill.position.set(0, rigY, 0);
  scene.add(spill);
  // Coloured accents on the floor beside the two corners.
  const red = arena.corners.red;
  const blue = arena.corners.blue;
  const accentRed = spot(0xff2f6a, red.x * 2.2, rigY, red.z * 2.2, 0.5, 0.9, red.x * 1.6, 0, red.z * 1.6);
  const accentBlue = spot(0x2f6bff, blue.x * 2.2, rigY, blue.z * 2.2, 0.5, 0.9, blue.x * 1.6, 0, blue.z * 1.6);
  // Rim lights: cool, hung at two high corners across the key's line, aimed
  // at chest height, where they light the cage for the walkout and the tour.
  // In a fight track() moves them high behind the fighters as the camera sees
  // them (fight-rig.js) and makes them a near-white that keeps hair and skin
  // their own colour, so they draw a bright edge along heads and shoulders
  // whichever way the camera looks. Their range is set so the far fighter
  // still gets most of the light, and a narrow cone aimed at head height
  // leaves the canvas in front of them and the stands alone.
  const RIM = { out: 9, y: cageTop + 6, aim: cageTop + 1.4, range: 24, colour: 0xc4d6ff, fight: 0xfff2e6 };
  const rimA = spot(RIM.colour, RIM.out, RIM.y, -RIM.out, 0.5, 0.6, 0, RIM.aim, 0, RIM.range);
  const rimB = spot(RIM.colour, -RIM.out, RIM.y, RIM.out, 0.5, 0.6, 0, RIM.aim, 0, RIM.range);
  const placed = backLightOut();
  const home = (light) => ({
    position: light.position.clone(), target: light.target.position.clone(),
    angle: light.angle, penumbra: light.penumbra, distance: light.distance,
  });
  const RIM_HOME = [home(rimA), home(rimB)];

  // Which lights each quality tier may use. A light that is off costs nothing,
  // so the cheaper tiers shade every pixel with fewer lights. The rims are the
  // cheapest way to lift the fighters, so the cheapest tier keeps one of them.
  const lights = { hemi, sun, washA, washB, key, fill, spill, ringside, accentRed, accentBlue, rimA, rimB };
  for (const [name, light] of Object.entries(lights)) light.name = `light-${name}`;
  const ALLOWED = {
    full: Object.keys(lights),
    reduced: ['hemi', 'sun', 'washA', 'key', 'fill', 'ringside', 'spill', 'rimA', 'rimB'],
    // The front fill lights the fighters more than the ringside pool does.
    minimal: ['hemi', 'sun', 'washA', 'key', 'fill', 'rimA'],
  };
  let lightSet = 'full';
  let shadows = true;
  function applyLightSet() {
    for (const [name, light] of Object.entries(lights)) {
      light.visible = light.intensity > 0 && ALLOWED[lightSet].includes(name);
    }
    key.castShadow = shadows;
    // With the fills gone, lift the ambient a little so shapes still read.
    if (lightSet === 'minimal' && current === 'fight') hemi.intensity = PRESETS.fight.hemi * 1.6;
  }

  const m = arena.materials;
  let current = null;

  // The levels that differ between the walkout and the fight itself. The
  // stage is set by the screen (setStage()): the fight preset's `walkout`
  // values hold on the 'walkout' stage, the preset's own on the 'fight'
  // stage. A change of stage eases the lights to their new levels over about
  // half a second (step()); a change of preset sets them at once.
  // Changing a light's intensity costs nothing, unlike switching it on or off.
  const LEVELS = ['key', 'fill', 'spill', 'ringside', 'rim', 'bloomThreshold'];
  const EASE = 0.15; // seconds; 95 % of the way after 0.45 s
  const MAX_STEP = 0.05; // seconds of easing one frame may take
  const levelLights = { key: [key], fill: [fill], spill: [spill], ringside: [ringside], rim: [rimA, rimB], bloomThreshold: [] };
  const level = { key: 0, fill: 0, spill: 0, ringside: 0, rim: 0, bloomThreshold: 1.4 };
  let stage = 'walkout';
  // A preset's value for this quality tier's light set: the tier's own entry
  // in `tiers` where it has one, else the preset's.
  function tuned(name) {
    const p = PRESETS[current];
    const t = p.tiers?.[lightSet];
    return t && name in t ? t[name] : p[name];
  }
  function wanted(name) {
    const p = PRESETS[current];
    return stage === 'walkout' && p.walkout && name in p.walkout ? p.walkout[name] : tuned(name);
  }
  // Writes the levels into the lights. A light is visible only while its
  // intensity is above zero (and its tier allows it), so when a level
  // crosses zero the visibility is worked out again: a level that reaches
  // zero turns its light off, and one that leaves zero turns it on.
  function writeLevels() {
    let crossed = false;
    for (const name of LEVELS) {
      for (const light of levelLights[name]) {
        if ((light.intensity > 0) !== (level[name] > 0)) crossed = true;
        light.intensity = level[name];
      }
    }
    if (crossed) applyLightSet();
    if (postFx) postFx.bloom.threshold = level.bloomThreshold;
  }
  function snapLevels() {
    if (!PRESETS[current]) return;
    for (const name of LEVELS) level[name] = wanted(name);
    writeLevels();
  }

  function setPreset(name) {
    const p = PRESETS[name];
    if (!p) return;
    const fogChanged = !current || Boolean(PRESETS[current].fog) !== Boolean(p.fog);
    current = name;
    scene.background = new THREE.Color(p.background);
    scene.fog = p.fog ? new THREE.FogExp2(p.background, p.fog) : null;
    scene.environmentIntensity = p.environment;
    hemi.intensity = p.hemi;
    hemi.color.setHex(p.hemiSky);
    hemi.groundColor.setHex(p.hemiGround);
    sun.intensity = p.sun;
    washA.intensity = p.washA;
    washB.intensity = p.washB;
    accentRed.intensity = p.accent;
    accentBlue.intensity = p.accent;
    renderer.toneMappingExposure = p.exposure;
    if (!following) goHome();
    snapLevels();
    const canvas = arena.group.getObjectByName('cage-mat');
    if (canvas?.material?.color) canvas.material.color.setScalar(tuned('canvas') ?? 1);
    m.ribbon.emissiveIntensity = p.ribbon;
    m.screen.emissiveIntensity = p.screen;
    m.lens.emissiveIntensity = p.lens;
    m.portal.emissiveIntensity = p.portal;
    m.ledStrip.emissiveIntensity = p.led;
    m.monitor.emissiveIntensity = p.monitor;
    // Glowing materials made by the individual parts carry their own levels.
    for (const material of Object.values(arena.glow)) {
      const glow = material.userData.intensity?.[name];
      if (typeof glow === 'number') material.emissiveIntensity = glow;
    }
    // The light beams are large see-through shapes, which cost a lot to fill on weak graphics.
    arena.beam.visible = p.beam && lightSet !== 'minimal';
    applyLightSet();
    if (postFx) {
      postFx.bloom.strength = p.bloom;
    }
    if (fogChanged) {
      // Fog switching on or off changes the shaders, so materials must rebuild.
      scene.traverse((o) => {
        if (o.material) for (const mat of [].concat(o.material)) mat.needsUpdate = true;
      });
    }
  }

  // Compiles the shaders every preset needs. The presets switch different
  // lights on, and a shader is made for each set of lights; drawing through
  // the glow (into an offscreen picture) or straight to the screen needs a
  // shader of its own too. Without this the first change of lights or of the
  // glow would stall while every material in the arena compiled again.
  //
  // `outputs` lists which of the two ways of drawing to prepare: true for
  // the glow's offscreen picture, false for the screen. Where the browser
  // compiles in the background the page stays responsive and all of them can
  // be prepared; elsewhere each is a pause, so the caller asks for fewer.
  // Resolves when everything is ready; never rejects.
  async function prepare(target, root, camera, outputs) {
    const keep = current;
    const background = target.extensions.has('KHR_parallel_shader_compile');
    const offscreen = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const previous = target.getRenderTarget();
    const pending = [];
    try {
      for (const glow of outputs) {
        target.setRenderTarget(glow ? offscreen : null);
        for (const name of Object.keys(PRESETS)) {
          setPreset(name);
          // compileAsync asks for every program at once, with the lights and
          // output as they are now, and only waits afterwards.
          if (background) pending.push(target.compileAsync(root, camera).catch(() => {}));
          else target.compile(root, camera);
        }
      }
    } finally {
      target.setRenderTarget(previous);
      setPreset(keep);
    }
    await Promise.all(pending);
    offscreen.dispose();
  }

  // Puts the moving lights back where they hang between fights. In the fight
  // preset the fill hangs over the walkout aisle, so the side of the cage the
  // walkout sees is lit; otherwise it hangs at its own corner.
  function goHome() {
    for (const [i, rim] of [rimA, rimB].entries()) {
      const h = RIM_HOME[i];
      rim.position.copy(h.position);
      rim.target.position.copy(h.target);
      rim.angle = h.angle;
      rim.penumbra = h.penumbra;
      rim.distance = h.distance;
      rim.color.setHex(RIM.colour);
      rim.target.updateMatrixWorld();
    }
    const aisle = PRESETS[current]?.walkout?.fillAt;
    if (aisle) fill.position.set(aisle[0], rigY, aisle[1]);
    else fill.position.copy(FILL_HOME.position);
    fill.target.position.copy(FILL_HOME.target);
    fill.angle = FILL_HOME.angle;
    fill.distance = FILL_HOME.distance;
    fill.target.updateMatrixWorld();
    key.position.copy(KEY_HOME.position);
    key.target.position.copy(KEY_HOME.target);
    key.angle = KEY_HOME.angle;
    key.penumbra = KEY_HOME.penumbra;
    key.target.updateMatrixWorld();
  }

  // Places one back light (rimA or rimB) for the fighters at (fx, fz).
  function placeRim(rim, fx, fz, spread, turn) {
    const o = placeBackLight(fx, fz, spread, camAt.x, camAt.z, turn, cageTop, placed);
    rim.position.set(o.position[0], o.position[1], o.position[2]);
    rim.target.position.set(o.target[0], o.target[1], o.target[2]);
    rim.target.updateMatrixWorld();
    rim.angle = o.angle;
    rim.penumbra = BACK.penumbra;
    rim.distance = o.range;
  }

  // The last place the fighters were seen, so a frame without one (a fighter
  // between states, a fight that is being torn down) keeps the lights where
  // they were instead of sending them home.
  const lastFocus = { x: 0, z: 0, spread: 1.5 };

  // Once per frame on the fight and result screens: in the fight preset, the
  // fill moves to the camera's side of `focus` ({ x, z, spread } on the mat:
  // the fighters' midpoint and the distance between them) and aims at chest
  // height, the key's pool follows the fighters, and the rims hang behind
  // them. Moving a light costs nothing; the number of lights never changes.
  // A missing focus keeps the last one. Without a camera, or in another
  // preset, the lights go back where they hang (goHome()). Allocates nothing.
  function track(camera, focus = null) {
    if (current !== 'fight' || !camera) {
      if (following) {
        following = false;
        goHome();
      }
      return;
    }
    const seen = Boolean(focus) && Number.isFinite(focus.x) && Number.isFinite(focus.z);
    if (!following) {
      following = true;
      rimA.color.setHex(RIM.fight);
      rimB.color.setHex(RIM.fight);
      lastFocus.x = 0;
      lastFocus.z = 0;
      lastFocus.spread = 1.5;
    }
    if (seen) {
      lastFocus.x = focus.x;
      lastFocus.z = focus.z;
      lastFocus.spread = Number.isFinite(focus.spread) ? focus.spread : 1.5;
    }
    const fx = lastFocus.x;
    const fz = lastFocus.z;
    const spread = lastFocus.spread;
    camera.getWorldPosition(camAt);
    let dx = camAt.x - fx;
    let dz = camAt.z - fz;
    const l = Math.hypot(dx, dz);
    if (l < 0.01) {
      dx = 0;
      dz = 1;
    } else {
      dx /= l;
      dz /= l;
    }
    const out = Math.cos(FOLLOW.elevation) * FOLLOW.distance;
    const aimY = cageTop + FOLLOW.aim;
    fill.position.set(fx + dx * out, aimY + Math.sin(FOLLOW.elevation) * FOLLOW.distance, fz + dz * out);
    fill.target.position.set(fx, aimY, fz);
    fill.target.updateMatrixWorld();
    fill.angle = FOLLOW.angle;
    fill.distance = FOLLOW.distance * FOLLOW.reach;
    key.position.set(fx + POOL.offset[0], KEY_HOME.position.y, fz + POOL.offset[1]);
    key.target.position.set(fx, cageTop, fz);
    key.target.updateMatrixWorld();
    const drop = Math.max(KEY_HOME.position.y - cageTop, 1);
    const inner = Math.atan((spread / 2 + POOL.margin) / drop);
    key.angle = THREE.MathUtils.clamp(inner / (1 - POOL.penumbra), POOL.narrowest, POOL.widest);
    key.penumbra = POOL.penumbra;
    // The back lights: a pair either side of straight behind the fighters,
    // or, where the tier keeps only one, that one straight behind.
    if (ALLOWED[lightSet].includes('rimB')) {
      placeRim(rimA, fx, fz, spread, BACK.side);
      placeRim(rimB, fx, fz, spread, -BACK.side);
    } else {
      placeRim(rimA, fx, fz, spread, 0);
    }
  }

  // 'walkout' (the menu, the walkout, the tour) or 'fight' (the fight and
  // result screens). Only the light levels depend on it; step() eases them.
  function setStage(name) {
    stage = name === 'fight' ? 'fight' : 'walkout';
  }

  // Once per frame: eases the light levels toward the stage's. A long frame
  // (the fight being built, a stalled tab) counts as at most 1/20 s, so the
  // change still plays out over a few drawn frames instead of landing in one.
  function step(dt) {
    if (!PRESETS[current]) return;
    dt = Math.min(dt, MAX_STEP);
    for (const name of LEVELS) {
      const target = wanted(name);
      const next = ease(level[name], target, dt, EASE);
      // Close enough: land on it, so a level that is heading for zero gets
      // there (and its light switches off) instead of only approaching it.
      level[name] = Math.abs(next - target) < 0.05 ? target : next;
    }
    writeLevels();
  }

  return {
    setPreset,
    prepare,
    track,
    setStage,
    step,
    get stage() { return stage; },
    // Re-apply the current preset, for parts that arrive after start-up.
    refresh: () => setPreset(current),
    // set is 'full', 'reduced' or 'minimal'.
    setLightSet(set, castShadows) {
      lightSet = ALLOWED[set] ? set : 'full';
      shadows = castShadows;
      if (current) setPreset(current);
    },
    toggle: () => setPreset(current === 'house' ? 'fight' : 'house'),
    get preset() { return current; },
    names: Object.keys(PRESETS),
  };
}
