// Bloom: makes screens, LED strips and lamps glow. It is optional; the scene
// is drawn directly when it is switched off.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export function createPostFx(renderer, scene, camera) {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  const scenePass = new RenderPass(scene, camera);
  composer.addPass(scenePass);
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.5, 1.4);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let enabled = true;
  return {
    bloom,
    get enabled() { return enabled; },
    set enabled(value) { enabled = value; },
    setSize(width, height) { composer.setSize(width, height); },
    // The glow path keeps its own copy of the drawing resolution.
    setPixelRatio(ratio) { composer.setPixelRatio(ratio); },
    // Draw another scene from now on (the gym has its own), with or without the glow.
    setScene(next) {
      scene = next;
      scenePass.scene = next;
    },
    // Draw through another camera from now on, with or without the glow.
    setCamera(next) {
      camera = next;
      scenePass.camera = next;
    },
    render() {
      if (enabled) composer.render();
      else renderer.render(scene, camera);
    },
  };
}
