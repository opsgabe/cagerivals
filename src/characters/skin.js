// Skin for the kit bodies: everything is generated once from the kit's own texture and mesh, nothing is
// downloaded. Three things keep it from reading as plastic under the arena's hard top light:
//   - a normal map: the muscle shading painted into the texture, turned into relief, plus fine pores (flat where the kit
//     paints its shorts: the folds drawn there are cloth, and the cloth is now modelled, see fight-shorts.js);
//   - a roughness map: a light sweat sheen on the shoulders, chest, upper back and the forehead and nose,
//     matte everywhere else (the skin under the shorts too: cloth gets its own material);
//   - light that wraps a little past the shadow line, more for red than for blue, as light scattered
//     under real skin does (a cheap stand-in for subsurface scattering, added to the standard shader).
import * as THREE from 'three';

const NORMAL = { blur: 3, relief: 3.2, steepest: 0.06, pores: 0.004 };
// Roughness: matte skin, sweaty skin. Pores: a small random breakup of each.
const ROUGH = { skin: 0.66, sweat: 0.44, pores: 0.04, size: 512 };
// Where the painted shorts were, the relief fades out over the blur's reach: the shorts mask, softened by this many pixels
// and then scaled up, so the muscle relief is gone before the hem's edge.
const FLAT = { soften: 4, gain: 3 };
// How far light wraps past the shadow line per channel (red, green, blue): red bleeds furthest.
const WRAP = [0.42, 0.2, 0.12];

// A small repeatable random number generator, so every fighter gets the same pores.
function random(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}
// Box blur of a w x h float field, r pixels each way, in place.
function blur(f, w, h, r) {
  const tmp = new Float32Array(f.length), n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += f[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / n;
      s += f[y * w + Math.min(w - 1, x + r + 1)] - f[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      f[y * w + x] = s / n;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return f;
}

// Normal map from the kit texture (an Image): its brightness, softened, is the height (the painted dark lines
// between muscles become grooves), plus pore-sized noise. Steep steps (the edges between texture islands)
// are capped, so seams do not show as ridges. shorts (0..1 per pixel of the image, from skinTexture) is where the kit
// paints its shorts: no relief there, only pores. The mask follows from the image alone, so the map is cached per image:
// both fighters can share it.
const normals = new WeakMap();
export function skinNormalMap(img, shorts = null) {
  if (normals.has(img)) return normals.get(img);
  const w = img.width, h = img.height, c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, w, h), p = d.data, height = new Float32Array(w * h), pores = new Float32Array(w * h);
  const rnd = random(7);
  for (let j = 0; j < w * h; j++) {
    height[j] = (0.3 * p[j * 4] + 0.55 * p[j * 4 + 1] + 0.15 * p[j * 4 + 2]) / 255;
    pores[j] = rnd();
  }
  blur(height, w, h, NORMAL.blur);
  blur(pores, w, h, 1);
  // 1 on skin, 0 on the cloth and just around it
  const relief = new Float32Array(w * h).fill(1);
  if (shorts && shorts.length === w * h) {
    const soft = blur(Float32Array.from(shorts), w, h, FLAT.soften);
    for (let j = 0; j < w * h; j++) relief[j] = 1 - Math.min(1, Math.max(shorts[j], soft[j] * FLAT.gain));
  }
  const cap = v => Math.max(-NORMAL.steepest, Math.min(NORMAL.steepest, v));
  const at = (x, y) => Math.min(w - 1, Math.max(0, x)) + Math.min(h - 1, Math.max(0, y)) * w;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = y * w + x;
      // Slopes across the texture (x right, y down the canvas = down the texture's v).
      const sx = cap(height[at(x + 1, y)] - height[at(x - 1, y)]) * NORMAL.relief * relief[j] + (pores[at(x + 1, y)] - pores[at(x - 1, y)]) * NORMAL.pores * 40;
      const sy = cap(height[at(x, y + 1)] - height[at(x, y - 1)]) * NORMAL.relief * relief[j] + (pores[at(x, y + 1)] - pores[at(x, y - 1)]) * NORMAL.pores * 40;
      const nx = -sx, ny = sy, len = Math.hypot(nx, ny, 1);
      p[j * 4] = (nx / len * 0.5 + 0.5) * 255;
      p[j * 4 + 1] = (ny / len * 0.5 + 0.5) * 255;
      p[j * 4 + 2] = (1 / len * 0.5 + 0.5) * 255;
      p[j * 4 + 3] = 255;
    }
  }
  g.putImageData(d, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  normals.set(img, tex);
  return tex;
}

// Roughness map for one body mesh, drawn in texture space from where each triangle sits on the body in the
// bind pose. bones: the kit's bones by name.
export function skinRoughnessMap(mesh, bones) {
  const size = ROUGH.size, geo = mesh.geometry, pos = geo.attributes.position, nrm = geo.attributes.normal, uv = geo.attributes.uv;
  const { skeleton } = mesh;
  const bind = name => {
    const i = skeleton.bones.indexOf(bones[name]);
    return new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert());
  };
  const pelvis = bind('pelvis'), head = bind('Head'), armL = bind('upperarm_l'), armR = bind('upperarm_r');
  const elbowL = bind('lowerarm_l'), elbowR = bind('lowerarm_r');
  const up = head.clone().sub(pelvis), tall = up.length(); up.normalize();
  const across = armL.clone().sub(armR).normalize(), shoulder = armL.distanceTo(armR) / 2;
  // Forward is where the toes point.
  const toes = bind('ball_l').sub(bind('foot_l')), front = toes.addScaledVector(up, -toes.dot(up)).normalize();
  const v = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Vector3(), seg = new THREE.Line3();
  const nm = new THREE.Matrix3().getNormalMatrix(mesh.bindMatrix);
  const ss = THREE.MathUtils.smoothstep;
  const sweat = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix);
    n.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize();
    const rel = v.clone().sub(pelvis), t = rel.dot(up) / tall, side = Math.abs(rel.dot(across));
    // Upper body: from the chest up to the neck, out over the shoulders, fading down the upper arm.
    let s = ss(t, 0.3, 0.62) * (1 - ss(t, 0.9, 1.0));
    if (side > shoulder * 0.8) {
      const [a, e] = rel.dot(across) > 0 ? [armL, elbowL] : [armR, elbowR];
      seg.set(a, e).closestPointToPoint(v, true, q);
      s *= 1 - ss(q.distanceTo(a) / a.distanceTo(e), 0.25, 0.75);
    }
    s = Math.max(s, 0.45 * ss(t, 0.12, 0.3) * (1 - ss(t, 0.3, 0.4))); // a little on the stomach
    // Face: forehead, nose and cheekbones (the front of the head above the mouth).
    s = Math.max(s, 0.6 * ss(t, 0.98, 1.08) * ss(n.dot(front), 0.2, 0.75));
    sweat[i] = s;
  }
  // Draw each triangle in texture space, then soften.
  const field = new Float32Array(size * size).fill(ROUGH.skin);
  const index = geo.index ? geo.index.array : Array.from({ length: pos.count }, (_, i) => i);
  const P = [0, 0, 0, 0, 0, 0];
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    const value = ROUGH.skin + (ROUGH.sweat - ROUGH.skin) * (sweat[a] + sweat[b] + sweat[c]) / 3;
    [a, b, c].forEach((k, m) => { P[m * 2] = uv.getX(k) * size; P[m * 2 + 1] = (1 - uv.getY(k)) * size; });
    fillTriangle(field, size, P, value);
  }
  blur(field, size, size, 4);
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d'), img = g.createImageData(size, size), out = img.data, rnd = random(11);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const j = y * size + x, r = field[j] + (rnd() - 0.5) * 2 * ROUGH.pores;
      out[j * 4] = out[j * 4 + 1] = out[j * 4 + 2] = r * 255;
      out[j * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(cv); // canvas rows top-down, as the triangles were drawn (v flipped)
}
// Fill a triangle (pixel coordinates in P) into a square float field, grown by a pixel so seams are covered.
function fillTriangle(f, size, P, value) {
  const [x0, y0, x1, y1, x2, y2] = P;
  const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)) - 1), maxX = Math.min(size - 1, Math.ceil(Math.max(x0, x1, x2)) + 1);
  const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)) - 1), maxY = Math.min(size - 1, Math.ceil(Math.max(y0, y1, y2)) + 1);
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(area) < 1e-9) return;
  const grow = 1.5 / Math.sqrt(Math.abs(area));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area;
      const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 >= -grow && w1 >= -grow && w2 >= -grow) f[y * size + x] = value;
    }
  }
}

// The skin material: one per body. map comes from skinTexture, img is the kit texture it was painted from, shorts the
// shorts mask skinTexture found in it.
export function skinMaterial({ map, img, mesh, bones, shorts }) {
  const mat = new THREE.MeshStandardMaterial({
    map, normalMap: skinNormalMap(img, shorts), normalScale: new THREE.Vector2(1, 1),
    roughnessMap: skinRoughnessMap(mesh, bones), roughness: 1, metalness: 0,
  });
  // Wrapped diffuse: the direct light's diffuse term uses (N.L + wrap) / (1 + wrap) per channel instead of N.L.
  const chunk = THREE.ShaderChunk.lights_physical_pars_fragment, diffuse = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF';
  if (chunk.includes(diffuse)) { // a three.js update that moves this line just loses the wrap, nothing breaks
    const wrapped = chunk.replace(diffuse, `vec3 skinNL = saturate( ( dot( geometryNormal, directLight.direction ) + SKIN_WRAP ) / ( 1.0 + SKIN_WRAP ) );
	reflectedLight.directDiffuse += skinNL * directLight.color * diffuseBRDF`);
    mat.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>',
        `const vec3 SKIN_WRAP = vec3( ${WRAP.map(x => x.toFixed(3)).join(', ')} );\n${wrapped}`);
    };
    mat.customProgramCacheKey = () => 'skin-wrap';
  }
  return mat;
}
