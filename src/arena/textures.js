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
