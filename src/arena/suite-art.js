// Canvas art for the suite level. One atlas holds every interior surface of a
// suite: four back walls, a side wall, the ceiling, the carpet and two
// television pictures. The art is painted as if the room lights were on; the
// builder dims and tints each room through vertex colours.

import * as THREE from 'three';

const FONT = '"Arial Black", "Helvetica Neue", Arial, sans-serif';
const CELL = 512;
const WIDTH = CELL * 4;
const HEIGHT = CELL * 2;
const PAD = 3; // texels kept clear at a cell's edge so neighbours do not bleed in

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

// A cell as a UV rectangle: u0 is its left edge, v0 its bottom edge.
function cell(x, y, w, h) {
  return {
    u0: (x + PAD) / WIDTH, u1: (x + w - PAD) / WIDTH,
    v0: 1 - (y + h - PAD) / HEIGHT, v1: 1 - (y + PAD) / HEIGHT,
  };
}

// Where each surface sits in the atlas. A back wall is drawn for a room
// WALL_WIDTH by WALL_HEIGHT metres, with its door on the right-hand side and
// its art on the left, so a screen fits between them.
export const SUITE_ATLAS = {
  walls: [0, 1, 2, 3].map((k) => cell(k * CELL, 0, CELL, CELL)),
  side: cell(0, CELL, CELL, CELL),
  ceiling: cell(CELL, CELL, CELL, CELL),
  floor: cell(CELL * 2, CELL, CELL, CELL),
  screens: [cell(CELL * 3, CELL, CELL, CELL / 2), cell(CELL * 3, CELL * 1.5, CELL, CELL / 2)],
};

const WALL_WIDTH = 4.4;
const WALL_HEIGHT = 2.6;
const PX = CELL / WALL_WIDTH; // pixels per metre across a wall
const PY = CELL / WALL_HEIGHT; // pixels per metre up a wall

function makeRandom(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// Runs `draw` with the origin at a cell's top-left corner, clipped to the cell.
function inCell(g, x, y, w, h, draw) {
  g.save();
  g.translate(x, y);
  g.beginPath();
  g.rect(0, 0, w, h);
  g.clip();
  draw();
  g.restore();
}

// A rectangle given in metres from the wall's left edge and from the floor.
function wallRect(g, x0, y0, x1, y1, fill) {
  g.fillStyle = fill;
  g.fillRect(x0 * PX, CELL - y1 * PY, (x1 - x0) * PX, (y1 - y0) * PY);
}

// Darkens a wall toward the floor and adds the scallops of the downlights.
function lightWall(g, scallops = 3) {
  g.globalCompositeOperation = 'multiply';
  const fall = g.createLinearGradient(0, 0, 0, CELL);
  fall.addColorStop(0, '#ffffff');
  fall.addColorStop(0.45, '#c9c4bc');
  fall.addColorStop(1, '#6f6a64');
  g.fillStyle = fall;
  g.fillRect(0, 0, CELL, CELL);
  g.globalCompositeOperation = 'lighter';
  for (let k = 0; k < scallops; k++) {
    const x = ((k + 0.5) / scallops) * CELL;
    const pool = g.createRadialGradient(x, -30, 10, x, -30, 210);
    pool.addColorStop(0, 'rgba(255,232,196,0.34)');
    pool.addColorStop(1, 'rgba(255,232,196,0)');
    g.fillStyle = pool;
    g.fillRect(0, 0, CELL, 240);
  }
  g.globalCompositeOperation = 'source-over';
}

function door(g, leaf, frame) {
  wallRect(g, 3.38, 0, 4.26, 2.14, frame);
  wallRect(g, 3.44, 0, 4.2, 2.08, leaf);
  wallRect(g, 3.5, 0.98, 3.54, 1.12, '#c9c2b4');
}

// 0: walnut slats with a lit back-bar niche.
function wallBar(g, random) {
  g.fillStyle = '#8c6445';
  g.fillRect(0, 0, CELL, CELL);
  for (let x = 0; x < CELL; x += 13) {
    g.fillStyle = random() < 0.5 ? '#6b4930' : '#5c3e29';
    g.fillRect(x, 0, 3, CELL);
  }
  door(g, '#4a3424', '#2c1f16');
  wallRect(g, 0.32, 1.12, 2.06, 2.12, '#221812');
  wallRect(g, 0.38, 1.16, 2.0, 2.08, '#3a2a1e');
  for (const shelf of [1.2, 1.52, 1.82]) {
    for (let x = 0.46; x < 1.92; x += 0.085 + random() * 0.05) {
      const tall = 0.14 + random() * 0.12;
      const tone = ['#c98a3a', '#7f9a58', '#d8d2c2', '#a04a2a', '#e0b060'][Math.floor(random() * 5)];
      wallRect(g, x, shelf, x + 0.05, shelf + tall, tone);
    }
    wallRect(g, 0.38, shelf - 0.03, 2.0, shelf, '#ffdca8');
  }
  lightWall(g);
}

// 1: pale plaster over a dark wainscot, with a framed fight poster.
function wallPoster(g, brand) {
  g.fillStyle = '#b8b0a3';
  g.fillRect(0, 0, CELL, CELL);
  wallRect(g, 0, 0, WALL_WIDTH, 0.95, '#4b4641');
  wallRect(g, 0, 0.95, WALL_WIDTH, 1.0, '#807868');
  door(g, '#5a5650', '#33302c');
  wallRect(g, 0.5, 1.2, 1.9, 2.3, '#17181c');
  wallRect(g, 0.56, 1.25, 1.84, 2.25, hex(brand.ink));
  g.save();
  g.beginPath();
  g.rect(0.56 * PX, CELL - 2.25 * PY, 1.28 * PX, PY);
  g.clip();
  g.fillStyle = hex(brand.red);
  g.beginPath();
  g.moveTo(0.56 * PX, CELL - 2.25 * PY);
  g.lineTo(1.3 * PX, CELL - 2.25 * PY);
  g.lineTo(0.56 * PX, CELL - 1.55 * PY);
  g.fill();
  g.fillStyle = hex(brand.blue);
  g.beginPath();
  g.moveTo(1.84 * PX, CELL - 1.25 * PY);
  g.lineTo(1.1 * PX, CELL - 1.25 * PY);
  g.lineTo(1.84 * PX, CELL - 1.95 * PY);
  g.fill();
  g.restore();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = hex(brand.gold);
  g.font = `900 34px ${FONT}`;
  g.fillText('FIGHT', 1.2 * PX, CELL - 1.86 * PY);
  g.fillText('NIGHT', 1.2 * PX, CELL - 1.66 * PY);
  lightWall(g);
}

// 2: charcoal feature wall with the wordmark in halo-lit letters.
function wallWordmark(g, brand) {
  g.fillStyle = '#4a4c54';
  g.fillRect(0, 0, CELL, CELL);
  for (let y = 0; y < CELL; y += 64) {
    g.fillStyle = '#3c3e45';
    g.fillRect(0, y, CELL, 3);
  }
  door(g, '#2c2e34', '#1b1c20');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 46px ${FONT}`;
  g.shadowColor = 'rgba(255,214,150,0.95)';
  g.shadowBlur = 26;
  g.fillStyle = hex(brand.gold);
  for (let pass = 0; pass < 2; pass++) {
    g.fillText('CAGE', 1.2 * PX, CELL - 1.98 * PY);
    g.fillText('RIVALS', 1.2 * PX, CELL - 1.66 * PY);
  }
  g.shadowBlur = 0;
  g.shadowColor = 'transparent';
  lightWall(g, 4);
  // Cove light along the top of the wall.
  const cove = g.createLinearGradient(0, 0, 0, 70);
  cove.addColorStop(0, 'rgba(255,220,170,0.75)');
  cove.addColorStop(1, 'rgba(255,220,170,0)');
  g.fillStyle = cove;
  g.fillRect(0, 0, CELL, 70);
}

// 3: grey wall panels with a pair of abstract canvases in the corner colours.
function wallPanels(g, brand) {
  g.fillStyle = '#8f9097';
  g.fillRect(0, 0, CELL, CELL);
  g.fillStyle = '#6f7077';
  for (let x = 0; x < CELL; x += 128) g.fillRect(x, 0, 3, CELL);
  g.fillRect(0, CELL - 1.0 * PY, CELL, 3);
  door(g, '#55565c', '#303136');
  const canvases = [[0.45, hex(brand.red), '#7a1420'], [1.3, hex(brand.blue), '#123a8c']];
  for (const [x, bright, deep] of canvases) {
    wallRect(g, x - 0.03, 1.22, x + 0.68, 2.28, '#1a1b1f');
    const wash = g.createLinearGradient(0, CELL - 2.25 * PY, 0, CELL - 1.25 * PY);
    wash.addColorStop(0, bright);
    wash.addColorStop(1, deep);
    wallRect(g, x, 1.25, x + 0.65, 2.25, wash);
    wallRect(g, x + 0.1, 1.6, x + 0.55, 1.66, 'rgba(255,255,255,0.75)');
  }
  lightWall(g);
}

// Side wall: plaster over a wainscot, darker toward the window (left edge).
function sideWall(g) {
  g.fillStyle = '#a69e92';
  g.fillRect(0, 0, CELL, CELL);
  wallRect(g, 0, 0, WALL_WIDTH, 0.95, '#48433e');
  wallRect(g, 0, 0.95, WALL_WIDTH, 1.0, '#7a7264');
  lightWall(g, 2);
  g.globalCompositeOperation = 'multiply';
  const depth = g.createLinearGradient(0, 0, CELL, 0);
  depth.addColorStop(0, '#8a8782');
  depth.addColorStop(0.6, '#ffffff');
  g.fillStyle = depth;
  g.fillRect(0, 0, CELL, CELL);
  g.globalCompositeOperation = 'source-over';
}

// Three downlights across the room, in two rows from front to back.
const DOWNLIGHTS = [];
for (const y of [0.3, 0.72]) for (const x of [0.2, 0.5, 0.8]) DOWNLIGHTS.push([x * CELL, y * CELL]);

// Ceiling: dark tiles with recessed downlights. The window is at the bottom.
function ceiling(g) {
  g.fillStyle = '#4a4743';
  g.fillRect(0, 0, CELL, CELL);
  g.fillStyle = '#383633';
  for (let k = 0; k <= CELL; k += 128) {
    g.fillRect(k - 1, 0, 3, CELL);
    g.fillRect(0, k - 1, CELL, 3);
  }
  for (const [x, y] of DOWNLIGHTS) {
    const halo = g.createRadialGradient(x, y, 4, x, y, 60);
    halo.addColorStop(0, 'rgba(255,236,204,0.7)');
    halo.addColorStop(1, 'rgba(255,236,204,0)');
    g.fillStyle = halo;
    g.fillRect(x - 60, y - 60, 120, 120);
    g.fillStyle = '#fff6e4';
    g.beginPath();
    g.ellipse(x, y, 11, 13, 0, 0, Math.PI * 2);
    g.fill();
  }
}

// Carpet: a woven two-tone pattern with a pool of light under each downlight.
function carpet(g, random) {
  g.fillStyle = '#4f4640';
  g.fillRect(0, 0, CELL, CELL);
  for (let y = 0; y < CELL; y += 16) {
    for (let x = 0; x < CELL; x += 16) {
      const v = random();
      g.fillStyle = v < 0.3 ? '#5a5049' : v < 0.6 ? '#463e39' : '#4f4640';
      g.fillRect(x, y, 16, 16);
      if ((x / 16 + y / 16) % 4 === 0) {
        g.fillStyle = '#6a5a4c';
        g.fillRect(x + 5, y + 5, 6, 6);
      }
    }
  }
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = '#9a958f';
  g.fillRect(0, 0, CELL, CELL);
  g.globalCompositeOperation = 'lighter';
  for (const [x, y] of DOWNLIGHTS) {
    const pool = g.createRadialGradient(x, y, 10, x, y, 150);
    pool.addColorStop(0, 'rgba(255,232,200,0.2)');
    pool.addColorStop(1, 'rgba(255,232,200,0)');
    g.fillStyle = pool;
    g.fillRect(x - 150, y - 150, 300, 300);
  }
  g.globalCompositeOperation = 'source-over';
}

function bezel(g, w, h) {
  g.strokeStyle = '#040405';
  g.lineWidth = 16;
  g.strokeRect(0, 0, w, h);
}

// Television picture: the live fight feed with a score strip.
function screenLive(g, brand, w, h) {
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#0a1226');
  sky.addColorStop(1, '#1b2748');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  // The mat seen from a high camera, with a figure near each corner colour.
  g.fillStyle = '#c3c6cf';
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    const px = w / 2 + Math.cos(a) * 170;
    const py = 128 + Math.sin(a) * 62;
    if (k === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = '#11141c';
  g.stroke();
  for (const [x, colour] of [[w / 2 - 44, hex(brand.red)], [w / 2 + 40, hex(brand.blue)]]) {
    g.fillStyle = '#2a211c';
    g.beginPath();
    g.ellipse(x, 100, 13, 30, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = colour;
    g.fillRect(x - 13, 104, 26, 14);
  }
  // Score strip.
  g.fillStyle = 'rgba(8,9,12,0.9)';
  g.fillRect(70, h - 62, w - 140, 36);
  g.fillStyle = hex(brand.red);
  g.fillRect(70, h - 62, 96, 36);
  g.fillStyle = hex(brand.blue);
  g.fillRect(w - 166, h - 62, 96, 36);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#ffffff';
  g.font = `900 22px ${FONT}`;
  g.fillText('ROUND 1', w / 2, h - 43);
  g.textAlign = 'left';
  g.font = `900 18px ${FONT}`;
  g.fillText('RIVALS TV', 30, 36);
  bezel(g, w, h);
}

// Television picture: the channel's title card.
function screenTitle(g, brand, w, h) {
  g.fillStyle = '#10131c';
  g.fillRect(0, 0, w, h);
  g.fillStyle = hex(brand.red);
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(150, 0);
  g.lineTo(40, h);
  g.lineTo(0, h);
  g.fill();
  g.fillStyle = hex(brand.blue);
  g.beginPath();
  g.moveTo(w, 0);
  g.lineTo(w - 40, 0);
  g.lineTo(w - 150, h);
  g.lineTo(w, h);
  g.fill();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = hex(brand.gold);
  g.font = `900 44px ${FONT}`;
  g.fillText('CAGE RIVALS', w / 2, h / 2 - 22);
  g.fillStyle = '#f2f3f6';
  g.font = `900 24px ${FONT}`;
  g.fillText('MAIN EVENT', w / 2, h / 2 + 30);
  bezel(g, w, h);
}

export function suiteInteriorTexture(brand) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext('2d');
  const random = makeRandom(41);
  g.fillStyle = '#000000';
  g.fillRect(0, 0, WIDTH, HEIGHT);
  inCell(g, 0, 0, CELL, CELL, () => wallBar(g, random));
  inCell(g, CELL, 0, CELL, CELL, () => wallPoster(g, brand));
  inCell(g, CELL * 2, 0, CELL, CELL, () => wallWordmark(g, brand));
  inCell(g, CELL * 3, 0, CELL, CELL, () => wallPanels(g, brand));
  inCell(g, 0, CELL, CELL, CELL, () => sideWall(g));
  inCell(g, CELL, CELL, CELL, CELL, () => ceiling(g));
  inCell(g, CELL * 2, CELL, CELL, CELL, () => carpet(g, random));
  inCell(g, CELL * 3, CELL, CELL, CELL / 2, () => screenLive(g, brand, CELL, CELL / 2));
  inCell(g, CELL * 3, CELL * 1.5, CELL, CELL / 2, () => screenTitle(g, brand, CELL, CELL / 2));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
