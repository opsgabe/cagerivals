// The one shared set of materials for the arena. Builders take what they
// need from here, so textures and shaders are created once and reused.

import * as THREE from 'three';
import {
  beamFadeTexture, chainLinkTexture, matTexture, portalTexture, ribbonTexture, screenTexture, skirtTexture,
  suiteTexture,
} from './textures.js';
import { concreteSet, contactShadowTexture, floorSet, vinylSet, weaveNormal } from './surface-textures.js';

export function createMaterials(brand) {
  const standard = (options) => new THREE.MeshStandardMaterial(options);
  const concrete = concreteSet();
  const floor = floorSet();
  const vinyl = vinylSet();
  const both = THREE.DoubleSide;

  const vinylPad = (color) => standard({
    color, roughness: 1, roughnessMap: vinyl.roughnessMap, normalMap: vinyl.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
  });
  const glow = (map, extra = {}) => standard({ color: 0x000000, emissive: 0xffffff, emissiveMap: map, ...extra });

  const skirtMap = skirtTexture(brand);
  skirtMap.repeat.set(8, 1);
  const suiteMap = suiteTexture();
  const weave = weaveNormal();
  weave.repeat.set(48, 48);
  const portalMap = portalTexture();

  return {
    // Structure. Stepped concrete carries baked shading in its vertex colours.
    concrete: standard({ color: 0x8b8d93, vertexColors: true, side: both, roughness: 1, ...concrete }),
    darkWall: standard({ color: 0x0b0c10, roughness: 0.95, side: both }),
    wallPad: standard({ color: 0x10131a, roughness: 0.6, side: both, normalMap: vinyl.normalMap }),
    steel: standard({ color: 0x191b20, roughness: 0.42, metalness: 0.75 }),
    glass: standard({
      color: 0xa9c0d6, transparent: true, opacity: 0.16, roughness: 0.08, metalness: 0.2,
      side: both, depthWrite: false,
    }),

    // Fighter tunnel interior: softly self-lit so it reads without a real light.
    tunnelWall: standard({
      color: 0x8a8378, emissive: 0x3a2a18, vertexColors: true, side: both, roughness: 1, ...concrete,
    }),
    tunnelLamp: standard({ color: 0x111111, emissive: 0xffe2b8, emissiveIntensity: 2.2, side: both }),

    // Seats: one material, per-seat colour comes from the instance colour.
    seat: standard({ color: 0xffffff, roughness: 0.5, metalness: 0.0 }),
    // Padded chairs: fabric cushions on a brushed metal frame.
    upholstery: standard({
      color: 0xffffff, roughness: 0.92, normalMap: vinyl.normalMap, normalScale: new THREE.Vector2(0.6, 0.6),
    }),
    chairFrame: standard({ color: 0xb9bcc2, roughness: 0.32, metalness: 0.9 }),
    // Barricades and desks.
    barrier: standard({ color: 0x0c0d11, roughness: 0.55, metalness: 0.3 }),
    deskTop: standard({ color: 0x101217, roughness: 0.7 }),

    // Floor.
    slab: standard({ color: 0x3a3c42, roughness: 1, roughnessMap: floor.roughnessMap }),
    floorCover: standard({ color: 0x4a4d57, roughness: 1, ...floor }),
    runner: standard({ color: 0x252833, roughness: 0.85, normalMap: floor.normalMap }),
    cloth: standard({ color: 0x15171d, roughness: 0.95 }),
    plastic: standard({ color: 0x0c0d10, roughness: 0.55 }),
    contactShadow: new THREE.MeshBasicMaterial({
      map: contactShadowTexture(), transparent: true, depthWrite: false, color: 0x000000,
      polygonOffset: true, polygonOffsetFactor: -2,
    }),

    // Cage.
    vinylBlack: vinylPad(0x0d0e11),
    vinylRed: vinylPad(brand.red),
    vinylBlue: vinylPad(brand.blue),
    skirt: standard({ map: skirtMap, roughness: 0.8 }),
    mat: standard({
      map: matTexture(brand), roughness: 0.9, normalMap: weave,
      normalScale: new THREE.Vector2(0.35, 0.35),
    }),
    fence: standard({
      map: chainLinkTexture(), transparent: true, alphaTest: 0.04, depthWrite: false,
      side: both, roughness: 0.5, metalness: 0.4,
    }),

    // Things that glow. Lighting presets set their emissive intensity.
    ribbon: glow(ribbonTexture(brand), { side: both }),
    screen: glow(screenTexture(brand)),
    suites: standard({ map: suiteMap, emissive: 0xffffff, emissiveMap: suiteMap, side: both }),
    lens: standard({ color: 0x111111, emissive: 0xfff4dc }),
    portal: standard({ color: 0x050506, emissive: 0xffffff, emissiveMap: portalMap, side: both }),
    ledStrip: standard({ color: 0x000000, emissive: brand.gold }),
    monitor: standard({ color: 0x050505, emissive: 0x4f7fe0 }),
    beam: new THREE.MeshBasicMaterial({
      color: 0xdfe8ff, transparent: true, opacity: 0.07, alphaMap: beamFadeTexture(), side: both,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }),
  };
}
