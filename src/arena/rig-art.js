// Canvas art for the overhead rig: the scoreboard screens, the LED ticker
// rings round the scoreboard and the dotted LED battens on the truss arms.
// Every mark is original Cage Rivals art.

import * as THREE from 'three';

const FONT = '"Arial Black", "Helvetica Neue", Arial, sans-serif';
const hex = (n) => '#' + n.toString(16).padStart(6, '0');
// Lettering white, held a little under full so it stays crisp when the
// screens are driven hard enough to bloom.
const WHITE = '#e4e7ee';

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function toTexture(canvas, repeatX = false) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = repeatX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = 8;
  return t;
}

// Heavy lettering that shrinks to fit `max`, so a wider fallback font cannot
// run one word into the next.
function label(g, text, x, y, size, max, colour) {
  let px = size;
  g.font = `900 ${px}px ${FONT}`;
  const width = g.measureText(text).width;
  if (width > max) {
    px = Math.floor((px * max) / width);
    g.font = `900 ${px}px ${FONT}`;
  }
  g.fillStyle = colour;
  g.fillText(text, x, y);
}

// The game's emblem: an eight-sided ring with two facing chevrons.
function emblem(g, x, y, r, red, blue, ring) {
  g.save();
  g.translate(x, y);
  g.lineWidth = r * 0.12;
  g.strokeStyle = ring;
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    if (k === 0) g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  g.closePath();
  g.stroke();
  for (const [dir, colour] of [[-1, red], [1, blue]]) {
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
  }
  g.restore();
}

function diamond(g, x, y, r, colour) {
  g.fillStyle = colour;
  g.beginPath();
  g.moveTo(x - r, y);
  g.lineTo(x, y - r);
  g.lineTo(x + r, y);
  g.lineTo(x, y + r);
  g.closePath();
  g.fill();
}

// The fight-night card shown on the four scoreboard screens, 16:9.
export function scoreboardTexture(brand) {
  const W = 2048;
  const H = 1152;
  const [c, g] = canvasOf(W, H);
  const gold = hex(brand.gold);
  g.fillStyle = '#06070b';
  g.fillRect(0, 0, W, H);

  // A slanted slab of each corner's colour, brightest at the outer edge.
  const slab = (side, bright, deep) => {
    const x = (v) => (side < 0 ? v : W - v);
    const fade = g.createLinearGradient(x(0), 0, x(780), 0);
    fade.addColorStop(0, bright);
    fade.addColorStop(1, deep);
    g.fillStyle = fade;
    g.beginPath();
    g.moveTo(x(0), 0);
    g.lineTo(x(780), 0);
    g.lineTo(x(560), H);
    g.lineTo(x(0), H);
    g.closePath();
    g.fill();
    // Speed lines across the slab, then a gold edge.
    g.save();
    g.clip();
    g.globalAlpha = 0.1;
    g.fillStyle = '#000';
    for (let i = -H; i < 900; i += 46) {
      g.beginPath();
      g.moveTo(x(i), H);
      g.lineTo(x(i + 22), H);
      g.lineTo(x(i + 22 + 220), 0);
      g.lineTo(x(i + 220), 0);
      g.closePath();
      g.fill();
    }
    g.restore();
    g.strokeStyle = gold;
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(x(780), 0);
    g.lineTo(x(560), H);
    g.stroke();
  };
  slab(-1, hex(brand.red), '#3d0a12');
  slab(1, hex(brand.blue), '#0a1c4a');

  // A soft lift behind the centre mark.
  const lift = g.createRadialGradient(W / 2, 520, 40, W / 2, 520, 620);
  lift.addColorStop(0, 'rgba(70,78,104,0.55)');
  lift.addColorStop(1, 'rgba(70,78,104,0)');
  g.fillStyle = lift;
  g.fillRect(560, 140, W - 1120, 820);

  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.shadowColor = 'rgba(0,0,0,0.75)';
  g.shadowBlur = 18;
  g.shadowOffsetY = 6;

  // Corner call-outs.
  label(g, 'RED', 300, 420, 170, 440, WHITE);
  label(g, 'CORNER', 300, 560, 84, 440, WHITE);
  label(g, 'BLUE', W - 300, 420, 170, 440, WHITE);
  label(g, 'CORNER', W - 300, 560, 84, 440, WHITE);

  // Centre mark and wordmark.
  emblem(g, W / 2, 392, 172, '#ff4a58', '#4f8bff', WHITE);
  label(g, 'CAGE RIVALS', W / 2, 712, 168, 1260, WHITE);
  label(g, 'FIGHT NIGHT', W / 2, 862, 80, 620, gold);
  g.shadowColor = 'transparent';
  g.fillStyle = gold;
  g.fillRect(W / 2 - 600, 858, 250, 8);
  g.fillRect(W / 2 + 350, 858, 250, 8);

  // Header and footer bars.
  g.fillStyle = 'rgba(5,6,10,0.9)';
  g.fillRect(0, 0, W, 140);
  g.fillRect(0, 966, W, H - 966);
  g.fillStyle = gold;
  g.fillRect(0, 140, W, 7);
  g.fillRect(0, 959, W, 7);
  label(g, 'MAIN EVENT', W / 2, 74, 92, 760, gold);
  g.textAlign = 'left';
  label(g, 'CAGE RIVALS', 56, 74, 52, 520, WHITE);
  label(g, 'ROUND 1', 96, 1062, 100, 620, WHITE);
  g.textAlign = 'right';
  label(g, 'FIGHT NIGHT', W - 56, 74, 52, 520, WHITE);
  label(g, 'RIVALS TV', W - 96, 1062, 100, 620, WHITE);
  g.textAlign = 'center';
  label(g, '5:00', W / 2, 1064, 138, 420, gold);
  g.fillStyle = hex(brand.red);
  g.fillRect(0, 966, 44, H - 966);
  g.fillStyle = hex(brand.blue);
  g.fillRect(W - 44, 966, 44, H - 966);

  return toTexture(c);
}

// LED ticker that wraps the scoreboard above and below the screens. One
// repeat covers a quarter of the way round; the wrap point carries only a
// diamond, so no word bends round a corner.
export function tickerTexture(brand) {
  const W = 2048;
  const H = 64;
  const [c, g] = canvasOf(W, H);
  const gold = hex(brand.gold);
  g.fillStyle = '#05060a';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  label(g, 'CAGE RIVALS', W * 0.2, 35, 42, 400, '#e9ecf4');
  label(g, 'FIGHT NIGHT', W * 0.5, 35, 42, 400, gold);
  label(g, 'MAIN EVENT', W * 0.8, 35, 42, 400, '#e9ecf4');
  diamond(g, W * 0.35, 32, 11, hex(brand.red));
  diamond(g, W * 0.65, 32, 11, hex(brand.blue));
  diamond(g, 0, 32, 11, gold);
  diamond(g, W, 32, 11, gold);
  g.fillStyle = gold;
  g.fillRect(0, 0, W, 3);
  g.fillRect(0, H - 3, W, 3);
  return toTexture(c, true);
}

// One LED cell of a batten: a lit pixel with a dark gap either side.
export function ledCellTexture() {
  const [c, g] = canvasOf(32, 16);
  g.fillStyle = '#000000';
  g.fillRect(0, 0, 32, 16);
  const cell = g.createLinearGradient(4, 0, 28, 0);
  cell.addColorStop(0, '#404040');
  cell.addColorStop(0.3, '#ffffff');
  cell.addColorStop(0.7, '#ffffff');
  cell.addColorStop(1, '#404040');
  g.fillStyle = cell;
  g.fillRect(4, 1, 24, 14);
  return toTexture(c, true);
}
