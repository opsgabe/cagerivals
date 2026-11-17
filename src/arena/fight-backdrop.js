// Fight-mode backdrop. During a fight the stands only need to look right from
// near the cage, so the expensive parts of them are not drawn at all.
//
// How it works: the far arena (stands, seats, crowd, suites, roof) is drawn
// once, from a point in the cage, into a wrap-around image. In fight mode the
// seats and crowd are hidden and the bare structure of the stands is drawn
// with that image projected back onto it from the same point. Because the
// structure is the real geometry, it still shifts correctly as the camera
// moves; only the hidden seats and people are "painted on".
//
// This is a baked approximation, not a live render: it does not animate, and
// from far outside the cage the painted-on seats would look flat.

import * as THREE from 'three';

const VERTEX = /* glsl */ `
  uniform vec3 origin;
  varying vec3 vDirection;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    #ifdef USE_INSTANCING
      world = modelMatrix * instanceMatrix * vec4(position, 1.0);
    #endif
    vDirection = world.xyz - origin;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform samplerCube bake;
  varying vec3 vDirection;
  void main() {
    gl_FragColor = vec4(textureCube(bake, normalize(vDirection)).rgb, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// `structure` is a list of meshes that stay visible and receive the image;
// `detail` is hidden in fight mode; `near` is hidden only while baking.
export function createFightBackdrop({ renderer, size, origin, structure, detail, near }) {
  const target = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
  const camera = new THREE.CubeCamera(0.5, 250, target);
  camera.position.copy(origin);
  camera.updateMatrixWorld(true);

  const material = new THREE.ShaderMaterial({
    uniforms: { bake: { value: target.texture }, origin: { value: origin.clone() } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: THREE.DoubleSide,
  });

  const original = new Map(structure.map((mesh) => [mesh, mesh.material]));
  let active = false;
  let baked = false;

  const setVisible = (objects, visible) => {
    for (const object of objects) object.visible = visible;
  };

  // Draws the far arena into the image. Call with the scene lit as it should
  // appear behind the fight.
  function bake(scene) {
    const wasActive = active;
    if (wasActive) apply(false);
    const hidden = near.filter((object) => object.visible);
    setVisible(hidden, false);
    camera.update(renderer, scene);
    setVisible(hidden, true);
    baked = true;
    if (wasActive) apply(true);
  }

  function apply(on) {
    active = on;
    setVisible(detail, !on);
    for (const mesh of structure) mesh.material = on ? material : original.get(mesh);
  }

  return {
    bake,
    apply,
    get active() { return active; },
    get baked() { return baked; },
    dispose() {
      apply(false);
      target.dispose();
      material.dispose();
    },
  };
}
