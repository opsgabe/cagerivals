// Leather grain for the gloves: a small tiling normal map of pebbled grain, generated once and shared.
import * as THREE from 'three';

const SIZE = 256, CELLS = [16, 32, 64], RELIEF = 2.2;

// Smooth random noise that tiles: random values on a period x period lattice, blended with smoothstep.
function tilingNoise(period, rnd) {
  const lattice = Float32Array.from({ length: period * period }, rnd);
  const at = (x, y) => lattice[((y + period) % period) * period + ((x + period) % period)];
  return (u, v) => {
    const x = u * period, y = v * period, x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx, b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
    return a + (b - a) * sy;
  };
}

let shared = null;
export function leatherNormalMap() {
  if (shared) return shared;
  let seed = 5;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const octaves = CELLS.map(p => tilingNoise(p, rnd));
  const h = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE, v = y / SIZE;
      // Pebbles: the folded (ridged) fine noise gives rounded bumps with creases between them.
      h[y * SIZE + x] = 0.5 * (1 - Math.abs(octaves[2](u, v) * 2 - 1)) + 0.3 * octaves[1](u, v) + 0.2 * octaves[0](u, v);
    }
  }
  const c = document.createElement('canvas'); c.width = c.height = SIZE;
  const g = c.getContext('2d'), img = g.createImageData(SIZE, SIZE), p = img.data;
  const at = (x, y) => h[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const nx = -(at(x + 1, y) - at(x - 1, y)) * RELIEF, ny = (at(x, y + 1) - at(x, y - 1)) * RELIEF, len = Math.hypot(nx, ny, 1), j = (y * SIZE + x) * 4;
      p[j] = (nx / len * 0.5 + 0.5) * 255; p[j + 1] = (ny / len * 0.5 + 0.5) * 255; p[j + 2] = (1 / len * 0.5 + 0.5) * 255; p[j + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  shared = new THREE.CanvasTexture(c);
  shared.wrapS = shared.wrapT = THREE.RepeatWrapping;
  return shared;
}
