// Every texture is drawn on a canvas at load time. No image files are used,
// and every mark is original Cage Rivals art.

import * as THREE from 'three';

const FONT = '"Arial Black", "Helvetica Neue", Arial, sans-serif';

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function toTexture(canvas, { repeatX = false, repeatY = false } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = repeatX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.wrapT = repeatY ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = 8;
  return t;
}

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

// Emblem: a ring with two facing chevrons, one per corner colour.
function drawEmblem(g, x, y, r, red, blue, ink) {
  g.save();
  g.translate(x, y);
  g.lineWidth = r * 0.12;
  g.strokeStyle = ink;
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (k === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
  g.stroke();
  const chevron = (dir, colour) => {
    g.fillStyle = colour;
    g.beginPath();
    g.moveTo(dir * r * 0.08, 0);
    g.lineTo(dir * r * 0.62, -r * 0.5);
    g.lineTo(dir * r * 0.62, -r * 0.2);
    g.lineTo(dir * r * 0.36, 0);
    g.lineTo(dir * r * 0.62, r * 0.2);
    g.lineTo(dir * r * 0.62, r * 0.5);
    g.closePath();
    g.fill();
  };
  chevron(-1, red);
  chevron(1, blue);
  g.restore();
}

export function chainLinkTexture() {
  const [c, g] = canvasOf(64, 64);
  g.clearRect(0, 0, 64, 64);
  g.strokeStyle = '#2a2c31';
  g.lineWidth = 5;
  g.lineCap = 'square';
  for (const [x0, y0, x1, y1] of [[0, 32, 32, 0], [32, 64, 64, 32], [0, 32, 32, 64], [32, 0, 64, 32]]) {
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  }
  const t = toTexture(c, { repeatX: true, repeatY: true });
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function matTexture(brand) {
  const size = 2048;
  const [c, g] = canvasOf(size, size);
  const red = hex(brand.red);
  const blue = hex(brand.blue);
  const ink = hex(brand.ink);
  g.fillStyle = '#d8d5cc';
  g.fillRect(0, 0, size, size);

  // Subtle canvas weave.
  g.globalAlpha = 0.05;
  g.fillStyle = '#000';
  for (let i = 0; i < size; i += 6) g.fillRect(i, 0, 1, size);
  for (let i = 0; i < size; i += 6) g.fillRect(0, i, size, 1);
  g.globalAlpha = 1;

  const mid = size / 2;
  // Corner zones. Canvas right is +X and canvas top is -Z.
  const zone = (angle, colour) => {
    g.save();
    g.translate(mid, mid);
    g.rotate(angle);
    g.fillStyle = colour;
    g.globalAlpha = 0.9;
    g.fillRect(mid * 0.66, -mid * 0.3, mid * 0.2, mid * 0.6);
    g.restore();
  };
  zone((135 * Math.PI) / 180, red); // world angle 135 degrees: -X, +Z
  zone((315 * Math.PI) / 180, blue);

  // Inner octagon line.
  g.strokeStyle = ink;
  g.lineWidth = 14;
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    const px = mid + Math.cos(a) * mid * 0.6;
    const py = mid + Math.sin(a) * mid * 0.6;
    if (k === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
  g.stroke();

  drawEmblem(g, mid, mid - 90, 250, red, blue, ink);
  g.fillStyle = ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 150px ${FONT}`;
  g.fillText('CAGE RIVALS', mid, mid + 270);

  g.font = `900 64px ${FONT}`;
  for (const a of [0, Math.PI]) {
    g.save();
    g.translate(mid, mid);
    g.rotate(a);
    g.fillText('CAGE RIVALS', 0, -mid * 0.74);
    g.restore();
  }
  return toTexture(c);
}

export function skirtTexture(brand) {
  const [c, g] = canvasOf(1024, 256);
  g.fillStyle = hex(brand.ink);
  g.fillRect(0, 0, 1024, 256);
  g.fillStyle = hex(brand.gold);
  g.fillRect(0, 0, 1024, 10);
  g.fillStyle = '#f2f2f2';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 120px ${FONT}`;
  g.fillText('CAGE RIVALS', 512, 136);
  return toTexture(c, { repeatX: true });
}

export function screenTexture(brand) {
  const [c, g] = canvasOf(1024, 576);
  const grad = g.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, hex(brand.red));
  grad.addColorStop(0.5, '#0a0b10');
  grad.addColorStop(1, hex(brand.blue));
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 576);
  drawEmblem(g, 512, 210, 130, '#ff5a66', '#5c93ff', '#ffffff');
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 110px ${FONT}`;
  g.fillText('CAGE RIVALS', 512, 420);
  g.fillStyle = hex(brand.gold);
  g.font = `900 44px ${FONT}`;
  g.fillText('FIGHT NIGHT', 512, 510);
  g.globalAlpha = 0.12;
  g.fillStyle = '#000';
  for (let y = 0; y < 576; y += 4) g.fillRect(0, y, 1024, 2);
  return toTexture(c);
}

export function ribbonTexture(brand) {
  const [c, g] = canvasOf(1024, 64);
  g.fillStyle = '#07080c';
  g.fillRect(0, 0, 1024, 64);
  g.fillStyle = hex(brand.red);
  g.fillRect(0, 0, 250, 64);
  g.fillStyle = hex(brand.blue);
  g.fillRect(512, 0, 250, 64);
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 40px ${FONT}`;
  g.fillText('RIVALS', 125, 34);
  g.fillText('CAGE', 637, 34);
  g.fillStyle = hex(brand.gold);
  g.fillText('CAGE RIVALS', 381, 34);
  g.fillText('FIGHT NIGHT', 893, 34);
  return toTexture(c, { repeatX: true });
}

export const SUITE_PANELS = 16;

// Back wall of the suites: an atlas of sixteen rooms, each lit differently,
// so the ring does not read as one repeated glowing rectangle.
export function suiteTexture() {
  const panel = 128;
  const [c, g] = canvasOf(panel * SUITE_PANELS, panel);
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < SUITE_PANELS; k++) {
    const x = k * panel;
    const mood = rand();
    // Most rooms are warm, some are dim, a few are dark.
    const level = mood < 0.15 ? 0.06 : mood < 0.4 ? 0.3 : 0.55 + rand() * 0.3;
    const warm = [255, 196 + rand() * 30, 130 + rand() * 40];
    const wall = g.createLinearGradient(0, 0, 0, panel);
    wall.addColorStop(0, `rgba(${warm[0]},${warm[1]},${warm[2]},${level})`);
    wall.addColorStop(1, `rgba(${warm[0] * 0.5},${warm[1] * 0.4},${warm[2] * 0.3},${level})`);
    g.fillStyle = '#07080a';
    g.fillRect(x, 0, panel, panel);
    g.fillStyle = wall;
    g.fillRect(x, 0, panel, panel);
    // Ceiling downlights.
    for (let d = 0; d < 3; d++) {
      const lx = x + 22 + d * 42;
      const pool = g.createRadialGradient(lx, 6, 0, lx, 6, 46);
      pool.addColorStop(0, `rgba(255,236,200,${level})`);
      pool.addColorStop(1, 'rgba(255,236,200,0)');
      g.fillStyle = pool;
      g.fillRect(x, 0, panel, 70);
    }
    // A television on some walls, a doorway and a counter on all of them.
    if (rand() < 0.6) {
      g.fillStyle = `rgba(90,150,255,${0.35 + level * 0.6})`;
      g.fillRect(x + 14 + rand() * 20, 30, 34, 26);
    }
    g.fillStyle = 'rgba(8,6,5,0.85)';
    g.fillRect(x + 84 + rand() * 12, 34, 20, 94);
    g.fillStyle = 'rgba(20,14,10,0.9)';
    g.fillRect(x, 96, 76, 32);
  }
  return toTexture(c, { repeatX: true });
}

// Tunnel mouth: dark at the top, warm light from inside near the floor.
export function portalTexture() {
  const [c, g] = canvasOf(8, 128);
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#050403');
  grad.addColorStop(0.45, '#2a1a0c');
  grad.addColorStop(1, '#c98a45');
  g.fillStyle = grad;
  g.fillRect(0, 0, 8, 128);
  return toTexture(c, { repeatX: true });
}

// Alpha ramp for the light cone: strongest at the rig, gone by the mat.
export function beamFadeTexture() {
  const [c, g] = canvasOf(4, 128);
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.55, '#3a3a3a');
  grad.addColorStop(1, '#000000');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
