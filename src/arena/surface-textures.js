// Procedural surface textures: base colour, roughness and normal maps drawn
// at load time. Each set tiles, so one small texture covers a large surface.

import * as THREE from 'three';

function seeded(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Tileable value noise, size x size, values 0..1.
function valueNoise(size, cells, seed) {
  const rand = seeded(seed);
  const grid = new Float32Array(cells * cells);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  const out = new Float32Array(size * size);
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const y0 = Math.floor(fy);
    const ty = smooth(fy - y0);
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const x0 = Math.floor(fx);
      const tx = smooth(fx - x0);
      const a = grid[(y0 % cells) * cells + (x0 % cells)];
      const b = grid[(y0 % cells) * cells + ((x0 + 1) % cells)];
      const c = grid[((y0 + 1) % cells) * cells + (x0 % cells)];
      const d = grid[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
      out[y * size + x] = a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    }
  }
  return out;
}

function fractal(size, cells, octaves, seed) {
  const out = new Float32Array(size * size);
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const layer = valueNoise(size, cells << o, seed + o * 17);
    for (let i = 0; i < out.length; i++) out[i] += layer[i] * amplitude;
    total += amplitude;
    amplitude *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

// Paints a field to a canvas; `colour(value)` returns [r, g, b] in 0..255.
function paint(field, size, colour) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const image = g.createImageData(size, size);
  for (let i = 0; i < field.length; i++) {
    const [r, gr, b] = colour(field[i], i);
    image.data[i * 4] = r;
    image.data[i * 4 + 1] = gr;
    image.data[i * 4 + 2] = b;
    image.data[i * 4 + 3] = 255;
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

// The one shared height-to-normal helper.
function normalFromHeight(height, size, strength) {
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  return paint(height, size, (_, i) => {
    const x = i % size;
    const y = (i - x) / size;
    const nx = (at(x - 1, y) - at(x + 1, y)) * strength;
    const ny = (at(x, y + 1) - at(x, y - 1)) * strength;
    const inv = 1 / Math.hypot(nx, ny, 1);
    return [(nx * inv * 0.5 + 0.5) * 255, (ny * inv * 0.5 + 0.5) * 255, (inv * 0.5 + 0.5) * 255];
  });
}

function texture(canvas, tileMetres, colour = false) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / tileMetres, 1 / tileMetres);
  t.anisotropy = 8;
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// roughness lives in the green channel, as MeshStandardMaterial expects.
const roughnessPixel = (low, high) => (v) => {
  const r = (low + (high - low) * v) * 255;
  return [0, r, 0];
};

export function concreteSet(tileMetres = 4) {
  const size = 256;
  const tone = fractal(size, 3, 5, 11);
  const grain = fractal(size, 40, 2, 29);
  const base = paint(tone, size, (v, i) => {
    const speck = grain[i] > 0.72 ? -14 : 0;
    const c = 150 + (v - 0.5) * 80 + (grain[i] - 0.5) * 20 + speck * 0.6;
    return [c, c, c * 0.985];
  });
  return {
    map: texture(base, tileMetres, true),
    roughnessMap: texture(paint(tone, size, roughnessPixel(0.78, 0.98)), tileMetres),
    normalMap: texture(normalFromHeight(grain, size, 1.6), tileMetres),
  };
}

export function floorSet(tileMetres = 6) {
  const size = 256;
  const tone = fractal(size, 4, 4, 53);
  const scuff = fractal(size, 24, 2, 71);
  const base = paint(tone, size, (v, i) => {
    const c = 120 + (v - 0.5) * 70 + (scuff[i] - 0.5) * 30;
    return [c, c, c * 1.03];
  });
  return {
    map: texture(base, tileMetres, true),
    roughnessMap: texture(paint(tone, size, roughnessPixel(0.42, 0.9)), tileMetres),
    normalMap: texture(normalFromHeight(scuff, size, 0.5), tileMetres),
  };
}

export function vinylSet(tileMetres = 0.5) {
  const size = 256;
  const grain = fractal(size, 48, 3, 97);
  return {
    roughnessMap: texture(paint(grain, size, roughnessPixel(0.36, 0.56)), tileMetres),
    normalMap: texture(normalFromHeight(grain, size, 1.1), tileMetres),
  };
}

export function weaveNormal(tileMetres = 0.2) {
  const size = 128;
  const threads = 16;
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = Math.sin((x / size) * threads * Math.PI * 2);
      const v = Math.sin((y / size) * threads * Math.PI * 2);
      height[y * size + x] = 0.5 + 0.25 * u * v + 0.12 * (u + v);
    }
  }
  return texture(normalFromHeight(height, size, 1.4), tileMetres);
}

// Soft round dark patch used as a fake contact shadow under objects.
export function contactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.5)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}
