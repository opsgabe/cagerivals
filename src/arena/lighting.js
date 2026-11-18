// Two lighting presets for the same arena:
//   house - doors-open look: the whole bowl readable, graded rather than flat
//   fight - fight night: cage brightest, ringside lit, stands in a cool wash
// Ten real lights in total. Everything else that glows is an emissive surface.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const PRESETS = {
  house: {
    background: 0x0b0c10, fog: 0.0025, exposure: 1.0, environment: 0.3,
    hemi: 0.5, sun: 1.5, washA: 0.5, washB: 0.35,
    key: 90, fill: 60, spill: 0, ringside: 40, accent: 0,
    ribbon: 1.2, screen: 1.1, lens: 1.5, portal: 0.9, led: 1.0, monitor: 0.6,
    beam: false, bloom: 0.35,
  },
  fight: {
    background: 0x030408, fog: 0.003, exposure: 1.05, environment: 0.05,
    hemi: 0.08, sun: 0, washA: 0.95, washB: 0.7,
    key: 150, fill: 70, spill: 70, ringside: 55, accent: 220,
    ribbon: 2.0, screen: 1.6, lens: 3.2, portal: 1.6, led: 2.6, monitor: 1.2,
    beam: true, bloom: 0.45,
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
  const key = spot(0xfff4e6, 5, rigY, 5, 0.62, 0.5, 0, cageTop, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 30;
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.02;
  const fill = spot(0xeef2ff, -5, rigY, -5, 0.62, 0.6, 0, cageTop, 0);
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

  // Which lights each quality tier may use. A light that is off costs nothing,
  // so the cheaper tiers shade every pixel with fewer lights.
  const lights = { hemi, sun, washA, washB, key, fill, spill, ringside, accentRed, accentBlue };
  const ALLOWED = {
    full: Object.keys(lights),
    reduced: ['hemi', 'sun', 'washA', 'key', 'fill', 'ringside', 'spill'],
    minimal: ['hemi', 'sun', 'washA', 'key', 'ringside'],
  };
  let lightSet = 'full';
  let shadows = true;
  function applyLightSet() {
    for (const [name, light] of Object.entries(lights)) {
      light.visible = light.intensity > 0 && ALLOWED[lightSet].includes(name);
    }
    key.castShadow = shadows;
    // With the fills gone, lift the ambient a little so shapes still read.
    if (lightSet === 'minimal' && current === 'fight') hemi.intensity = PRESETS.fight.hemi * 2.2;
  }

  const m = arena.materials;
  let current = null;

  function setPreset(name) {
    const p = PRESETS[name];
    if (!p) return;
    const fogChanged = !current || Boolean(PRESETS[current].fog) !== Boolean(p.fog);
    current = name;
    scene.background = new THREE.Color(p.background);
    scene.fog = p.fog ? new THREE.FogExp2(p.background, p.fog) : null;
    scene.environmentIntensity = p.environment;
    renderer.toneMappingExposure = p.exposure;
    hemi.intensity = p.hemi;
    sun.intensity = p.sun;
    washA.intensity = p.washA;
    washB.intensity = p.washB;
    key.intensity = p.key;
    fill.intensity = p.fill;
    spill.intensity = p.spill;
    ringside.intensity = p.ringside;
    accentRed.intensity = p.accent;
    accentBlue.intensity = p.accent;
    m.ribbon.emissiveIntensity = p.ribbon;
    m.screen.emissiveIntensity = p.screen;
    m.lens.emissiveIntensity = p.lens;
    m.portal.emissiveIntensity = p.portal;
    m.ledStrip.emissiveIntensity = p.led;
    m.monitor.emissiveIntensity = p.monitor;
    // Glowing materials made by the individual parts carry their own levels.
    for (const material of Object.values(arena.glow)) {
      const level = material.userData.intensity?.[name];
      if (typeof level === 'number') material.emissiveIntensity = level;
    }
    // The light beams are large see-through shapes, which cost a lot to fill on weak graphics.
    arena.beam.visible = p.beam && lightSet !== 'minimal';
    applyLightSet();
    if (postFx) postFx.bloom.strength = p.bloom;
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

  return {
    setPreset,
    prepare,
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
