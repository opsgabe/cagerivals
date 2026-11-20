// Props for the ringside working area: the printed and glowing artwork, the
// small geometry helpers, and the objects that sit on desks, platforms and
// the floor. ringside.js lays them out.
//
// Everything small shares two atlas materials so the whole area merges into a
// handful of meshes:
//   props    printed panels, paper and a grid of flat colour swatches; a
//            matching map gives each area its own roughness and metalness
//   screens  the same idea for surfaces that glow (monitors, clocks, LEDs)
// A part is given either a material or the name of a swatch ('red', or
// 'glow:tally' for the glowing atlas); a swatch name maps every vertex of the
// part to that one colour cell.
//
// Convention for anything a person uses: the person is on the -Z side and
// faces +Z, the same as a chair.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BODY } from './body-contract.js';

const FONT = '"Arial Black", "Helvetica Neue", Arial, sans-serif';
const hex = (n) => '#' + n.toString(16).padStart(6, '0');
const HALF_PI = Math.PI / 2;

// ---------------------------------------------------------------------------
// Atlas layout, in pixels: [x, y, width, height].

const PRINT_SIZE = 2048;
const PRINT = {
  commentary: [0, 0, 2048, 426],
  officials: [0, 426, 1024, 256],
  rivalsTv: [1024, 426, 1024, 256],
  press: [0, 682, 1408, 192],
  placardJudge: [1408, 682, 320, 96],
  placardTimekeeper: [1728, 682, 320, 96],
  placardCommission: [1408, 778, 320, 96],
  placardDoctor: [1728, 778, 320, 96],
  judge: [0, 874, 640, 296],
  caseSide: [640, 874, 384, 296],
  switcher: [1024, 874, 512, 296],
  camSide: [1536, 874, 512, 296],
  notesA: [0, 1170, 226, 320],
  notesB: [226, 1170, 226, 320],
  scorecard: [452, 1170, 226, 320],
  keyboard: [678, 1170, 448, 320],
  lensFace: [1126, 1170, 320, 320],
  micFlag: [1446, 1170, 160, 160],
  medic: [1606, 1170, 256, 160],
  bottleLabel: [1862, 1170, 186, 64],
  hazard: [1606, 1330, 442, 64],
  mixer: [0, 1490, 512, 296],
};
// Flat colour cells: [colour, roughness, metalness]. Brand colours are filled
// in when the atlas is drawn.
const SWATCH_ROW = 1792;
const SWATCH_CELL = 64;
const SWATCHES = {
  black: [0x0c0d10, 0.5, 0],
  charcoal: [0x1d1f25, 0.55, 0],
  grey: [0x4b4e56, 0.55, 0],
  laminate: [0x6a6d75, 0.5, 0],
  silver: [0xb9bcc2, 0.34, 0.9],
  chrome: [0xd9dbe0, 0.14, 1],
  white: [0xe6e6e1, 0.55, 0],
  paper: [0xf0eee6, 0.9, 0],
  towel: [0xd9d6cc, 1, 0],
  red: [null, 0.5, 0],
  blue: [null, 0.5, 0],
  gold: [null, 0.45, 0.2],
  brass: [0xcaa23c, 0.26, 1],
  wood: [0x6b4a2c, 0.7, 0],
  rubber: [0x070709, 0.92, 0],
  foam: [0x17181b, 1, 0],
  ply: [0x14151a, 0.82, 0],
  tape: [0x1b1c20, 0.75, 0],
  ice: [0x8fc3dc, 0.6, 0],
  orange: [0xe2571c, 0.5, 0],
  cup: [0xe9e3d6, 0.8, 0],
};

const GLOW_SIZE = 1024;
const GLOW = {
  feedA: [0, 0, 512, 288],
  feedB: [512, 0, 512, 288],
  multiview: [0, 288, 512, 288],
  laptopDoc: [512, 288, 384, 240],
  clock: [0, 576, 384, 160],
  viewfinder: [384, 576, 256, 160],
  laptopPhotos: [640, 576, 384, 240],
  rackLeds: [0, 736, 256, 64],
};
const GLOW_SWATCH_ROW = 896;
const GLOW_SWATCHES = { gold: null, tally: '#ff2418', green: '#35f070', blue: '#4f7fe0', white: '#f4f6ff', off: '#000' };

// ---------------------------------------------------------------------------
// Drawing helpers.

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function poly(g, colour, points) {
  g.fillStyle = colour;
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
}

function label(g, text, x, y, size, colour, align = 'center', spacing = 0) {
  g.font = `900 ${size}px ${FONT}`;
  g.letterSpacing = `${spacing}px`;
  g.fillStyle = colour;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillText(text, x, y);
  g.letterSpacing = '0px';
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
    poly(g, colour, [
      [dir * r * 0.08, 0], [dir * r * 0.62, -r * 0.5], [dir * r * 0.62, -r * 0.2],
      [dir * r * 0.36, 0], [dir * r * 0.62, r * 0.2], [dir * r * 0.62, r * 0.5],
    ]);
  }
  g.restore();
}

// Emblem and wordmark side by side, centred on x.
function wordmark(g, x, y, size, c, text = 'CAGE RIVALS') {
  g.font = `900 ${size}px ${FONT}`;
  const r = size * 0.62;
  const gap = size * 0.3;
  const width = g.measureText(text).width;
  const left = x - (2 * r + gap + width) / 2;
  emblem(g, left + r, y, r, c.red, c.blue, '#ffffff');
  label(g, text, left + 2 * r + gap, y + size * 0.04, size, '#ffffff', 'left');
}

function darkPanel(g, w, h, top = '#171a21', bottom = '#090a0d') {
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, top);
  bg.addColorStop(1, bottom);
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
}

// Rows of grey dashes that read as lines of writing.
function writing(g, rand, x, y, width, rows, pitch, colour = '#3c3f48') {
  g.fillStyle = colour;
  for (let row = 0; row < rows; row++) {
    let at = x;
    const end = x + width * (0.55 + rand() * 0.45);
    while (at < end) {
      const word = 8 + rand() * 30;
      g.fillRect(at, y + row * pitch, Math.min(word, end - at), pitch * 0.32);
      at += word + 5;
    }
  }
}

function placard(text) {
  return (g, w, h, c) => {
    g.fillStyle = '#ecebe6';
    g.fillRect(0, 0, w, h);
    g.fillStyle = c.ink;
    g.fillRect(0, 0, w, 14);
    g.fillStyle = c.gold;
    g.fillRect(0, 14, w, 4);
    label(g, text, w / 2, h / 2 + 10, text.length > 8 ? 38 : 48, c.ink, 'center', 2);
  };
}

// A small picture of the cage under lights, for monitors.
function fightPicture(g, w, h, c) {
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#05060c');
  sky.addColorStop(0.55, '#141a30');
  sky.addColorStop(1, '#0a0c14');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  const rand = seeded(11);
  for (let i = 0; i < 160; i++) {
    g.fillStyle = `rgba(${150 + rand() * 105},${150 + rand() * 90},${190 + rand() * 65},${0.15 + rand() * 0.3})`;
    g.fillRect(rand() * w, rand() * h * 0.42, 2 + rand() * 2, 2 + rand() * 2);
  }
  // The mat as a pale ellipse with a fence band above it.
  g.fillStyle = '#d9d6cc';
  g.beginPath();
  g.ellipse(w / 2, h * 0.72, w * 0.46, h * 0.2, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(20,22,28,0.7)';
  g.lineWidth = h * 0.012;
  g.beginPath();
  g.ellipse(w / 2, h * 0.72, w * 0.28, h * 0.12, 0, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(30,32,40,0.55)';
  g.fillRect(w * 0.04, h * 0.36, w * 0.92, h * 0.2);
  g.fillStyle = '#0c0d10';
  g.fillRect(w * 0.04, h * 0.34, w * 0.92, h * 0.03);
  // Two fighters as simple figures in corner colours.
  for (const [x, colour] of [[0.41, c.red], [0.58, c.blue]]) {
    g.fillStyle = '#b9896a';
    g.beginPath();
    g.ellipse(w * x, h * 0.4, w * 0.02, h * 0.035, 0, 0, Math.PI * 2);
    g.fill();
    g.fillRect(w * (x - 0.028), h * 0.435, w * 0.056, h * 0.15);
    g.fillStyle = colour;
    g.fillRect(w * (x - 0.03), h * 0.57, w * 0.06, h * 0.07);
    g.fillStyle = '#b9896a';
    g.fillRect(w * (x - 0.026), h * 0.64, w * 0.02, h * 0.1);
    g.fillRect(w * (x + 0.006), h * 0.64, w * 0.02, h * 0.1);
  }
}

// Score strip along the bottom of a broadcast picture.
function scoreBug(g, w, h, c) {
  const y = h * 0.84;
  const bar = h * 0.1;
  g.fillStyle = c.red;
  g.fillRect(w * 0.14, y, w * 0.26, bar);
  g.fillStyle = c.blue;
  g.fillRect(w * 0.6, y, w * 0.26, bar);
  g.fillStyle = '#0b0c10';
  g.fillRect(w * 0.4, y - bar * 0.15, w * 0.2, bar * 1.3);
  label(g, 'RED', w * 0.27, y + bar * 0.55, bar * 0.6, '#ffffff');
  label(g, 'BLUE', w * 0.73, y + bar * 0.55, bar * 0.6, '#ffffff');
  label(g, 'R1 3:42', w * 0.5, y + bar * 0.55, bar * 0.62, c.gold);
}

const PRINT_PAINTERS = {
  commentary(g, w, h, c) {
    darkPanel(g, w, h);
    g.globalAlpha = 0.045;
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2;
    for (let x = -h; x < w; x += 16) {
      g.beginPath();
      g.moveTo(x, h);
      g.lineTo(x + h, 0);
      g.stroke();
    }
    g.globalAlpha = 1;
    // Corner colours as leaning blocks at either end.
    for (const [side, colour] of [[0, c.red], [1, c.blue]]) {
      const at = (x) => (side ? w - x : x);
      poly(g, colour, [[at(0), 0], [at(360), 0], [at(230), h], [at(0), h]]);
      g.globalAlpha = 0.75;
      poly(g, colour, [[at(392), 0], [at(432), 0], [at(302), h], [at(262), h]]);
      g.globalAlpha = 1;
      poly(g, c.gold, [[at(458), 0], [at(468), 0], [at(338), h], [at(328), h]]);
    }
    label(g, 'RIVALS', 146, h * 0.42, 58, '#ffffff', 'center', 2);
    label(g, 'TV', 128, h * 0.62, 58, '#ffffff', 'center', 2);
    label(g, 'MAIN', w - 146, h * 0.42, 58, '#ffffff', 'center', 2);
    label(g, 'EVENT', w - 128, h * 0.62, 58, '#ffffff', 'center', 2);
    wordmark(g, w / 2, h * 0.44, 170, c);
    label(g, 'FIGHT NIGHT', w / 2 + 60, h * 0.8, 46, c.gold, 'center', 22);
    g.fillStyle = c.gold;
    g.fillRect(0, 0, w, 8);
    g.fillRect(0, h - 8, w, 8);
  },
  officials(g, w, h, c) {
    g.fillStyle = '#e9e8e3';
    g.fillRect(0, 0, w, h);
    g.fillStyle = c.ink;
    g.fillRect(0, 0, w, 54);
    g.fillRect(0, h - 22, w, 22);
    g.fillStyle = c.gold;
    g.fillRect(0, 54, w, 8);
    label(g, 'CAGE RIVALS', w / 2, 29, 30, '#ffffff', 'center', 10);
    emblem(g, 150, h * 0.58, 70, c.red, c.blue, c.ink);
    label(g, 'OFFICIALS', w / 2 + 70, h * 0.6, 112, c.ink, 'center', 4);
  },
  rivalsTv(g, w, h, c) {
    darkPanel(g, w, h, '#101216', '#07080a');
    g.fillStyle = c.red;
    g.fillRect(0, 0, 26, h);
    g.fillStyle = c.blue;
    g.fillRect(w - 26, 0, 26, h);
    emblem(g, 170, h / 2, 76, c.red, c.blue, '#ffffff');
    label(g, 'RIVALS TV', w / 2 + 70, h / 2 + 4, 124, '#ffffff', 'center', 2);
    g.fillStyle = c.gold;
    g.fillRect(26, h - 14, w - 52, 6);
  },
  press(g, w, h, c) {
    darkPanel(g, w, h, '#14161b', '#0b0c10');
    g.fillStyle = c.gold;
    g.fillRect(0, 0, w, 8);
    for (const x of [w * 0.19, w * 0.81]) wordmark(g, x, h * 0.55, 56, c);
    label(g, 'PRESS', w / 2, h * 0.56, 124, '#ffffff', 'center', 16);
  },
  placardJudge: placard('JUDGE'),
  placardTimekeeper: placard('TIMEKEEPER'),
  placardCommission: placard('COMMISSION'),
  placardDoctor: placard('DOCTOR'),
  judge(g, w, h, c) {
    darkPanel(g, w, h);
    g.strokeStyle = c.gold;
    g.lineWidth = 6;
    g.strokeRect(14, 14, w - 28, h - 28);
    emblem(g, w / 2, h * 0.36, 66, c.red, c.blue, '#ffffff');
    label(g, 'JUDGE', w / 2, h * 0.74, 78, c.gold, 'center', 12);
  },
  // Flight case panel: laminate face, aluminium edging, latches and a handle.
  caseSide(g, w, h) {
    g.fillStyle = '#121317';
    g.fillRect(0, 0, w, h);
    const rand = seeded(5);
    g.fillStyle = 'rgba(255,255,255,0.035)';
    for (let i = 0; i < 900; i++) g.fillRect(rand() * w, rand() * h, 2, 2);
    const edge = 18;
    const metal = g.createLinearGradient(0, 0, edge, edge);
    metal.addColorStop(0, '#c9ccd2');
    metal.addColorStop(1, '#7d8088');
    g.fillStyle = metal;
    g.fillRect(0, 0, w, edge);
    g.fillRect(0, h - edge, w, edge);
    g.fillRect(0, 0, edge, h);
    g.fillRect(w - edge, 0, edge, h);
    g.fillStyle = '#5d6068';
    for (const [x, y] of [[0, 0], [w - 44, 0], [0, h - 44], [w - 44, h - 44]]) {
      g.beginPath();
      g.roundRect(x, y, 44, 44, 12);
      g.fill();
    }
    for (const x of [w * 0.24, w * 0.76]) {
      g.fillStyle = '#9da0a8';
      g.fillRect(x - 26, h * 0.2, 52, 62);
      g.fillStyle = '#2a2c31';
      g.beginPath();
      g.arc(x, h * 0.2 + 31, 15, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#08090b';
    g.fillRect(w / 2 - 62, h * 0.52, 124, 54);
    g.fillStyle = '#9da0a8';
    g.fillRect(w / 2 - 50, h * 0.52 + 20, 100, 12);
    label(g, 'RIVALS TV', 34, h - 46, 24, '#d8d8d8', 'left', 2);
  },
  // Vision mixer: rows of square keys, some lit, and a fader slot.
  switcher(g, w, h) {
    g.fillStyle = '#17191e';
    g.fillRect(0, 0, w, h);
    const rand = seeded(3);
    const lit = ['#d83a34', '#3fb866', '#d8a23a', '#d6d8de'];
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 12; col++) {
        const roll = rand();
        g.fillStyle = roll < 0.22 ? lit[Math.floor(rand() * lit.length)] : '#33363d';
        g.beginPath();
        g.roundRect(20 + col * 32, 24 + row * 44 + (row > 1 ? 40 : 0), 25, 30, 4);
        g.fill();
      }
    }
    g.fillStyle = '#0a0b0d';
    g.fillRect(430, 30, 12, 170);
    g.fillStyle = '#c9ccd2';
    g.fillRect(414, 96, 44, 26);
    g.fillStyle = '#0d2a18';
    g.fillRect(410, 226, 82, 44);
    g.fillStyle = '#3fb866';
    for (let i = 0; i < 3; i++) g.fillRect(418, 236 + i * 11, 40 + rand() * 26, 5);
  },
  // Sound desk: knobs above a bank of faders.
  mixer(g, w, h) {
    g.fillStyle = '#191b20';
    g.fillRect(0, 0, w, h);
    const rand = seeded(9);
    const caps = ['#d83a34', '#d8a23a', '#d6d8de', '#3f7fd8'];
    for (let col = 0; col < 14; col++) {
      const x = 26 + col * 34;
      for (let row = 0; row < 3; row++) {
        g.fillStyle = caps[row];
        g.beginPath();
        g.arc(x, 26 + row * 30, 9, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = '#07080a';
      g.fillRect(x - 3, 116, 6, 160);
      g.fillStyle = col > 11 ? caps[0] : '#c9ccd2';
      g.fillRect(x - 11, 130 + rand() * 110, 22, 30);
    }
  },
  // Side of the broadcast camera: vents, a stripe and switch gear.
  camSide(g, w, h, c) {
    g.fillStyle = '#16181c';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#0a0b0d';
    for (let i = 0; i < 9; i++) g.fillRect(34, 34 + i * 13, 150, 6);
    g.fillStyle = c.red;
    g.fillRect(0, h - 70, w, 10);
    g.fillStyle = c.gold;
    g.fillRect(0, h - 58, w, 4);
    label(g, 'RIVALS TV', w - 30, 66, 46, '#e8e8e8', 'right', 2);
    label(g, 'CAM', w - 30, 120, 34, '#8d9098', 'right', 6);
    for (let i = 0; i < 4; i++) {
      g.fillStyle = '#2c2f36';
      g.beginPath();
      g.arc(60 + i * 44, h - 104, 13, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#8d9098';
      g.fillRect(58 + i * 44, h - 116, 4, 12);
    }
    g.fillStyle = '#2c2f36';
    g.fillRect(270, 170, 210, 40);
    g.fillStyle = '#0a0b0d';
    for (let i = 0; i < 5; i++) g.fillRect(282 + i * 40, 180, 26, 20);
  },
  notesA(g, w, h, c) {
    const rand = seeded(21);
    g.fillStyle = '#f2f0e8';
    g.fillRect(0, 0, w, h);
    g.fillStyle = c.ink;
    g.fillRect(14, 14, w - 28, 26);
    label(g, 'MAIN EVENT', w / 2, 28, 15, '#ffffff', 'center', 2);
    g.fillStyle = 'rgba(240,214,60,0.55)';
    g.fillRect(14, 84, w * 0.6, 12);
    g.fillRect(14, 196, w * 0.45, 12);
    writing(g, rand, 16, 56, w - 32, 20, 13);
    g.strokeStyle = '#2a4fb5';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(w * 0.55, h * 0.86);
    g.bezierCurveTo(w * 0.7, h * 0.8, w * 0.72, h * 0.95, w * 0.9, h * 0.88);
    g.stroke();
  },
  notesB(g, w, h, c) {
    const rand = seeded(34);
    g.fillStyle = '#f2f0e8';
    g.fillRect(0, 0, w, h);
    g.fillStyle = c.red;
    g.fillRect(14, 14, w / 2 - 18, 30);
    g.fillStyle = c.blue;
    g.fillRect(w / 2 + 4, 14, w / 2 - 18, 30);
    label(g, 'RED', w * 0.27, 30, 15, '#ffffff');
    label(g, 'BLUE', w * 0.73, 30, 15, '#ffffff');
    writing(g, rand, 16, 60, w / 2 - 24, 18, 14);
    writing(g, rand, w / 2 + 6, 60, w / 2 - 24, 18, 14);
    g.fillStyle = 'rgba(240,120,150,0.5)';
    g.fillRect(w / 2 + 6, 128, w * 0.3, 12);
  },
  scorecard(g, w, h, c) {
    g.fillStyle = '#f4f2ea';
    g.fillRect(0, 0, w, h);
    label(g, 'SCORECARD', w / 2, 24, 17, c.ink, 'center', 2);
    g.fillStyle = c.red;
    g.fillRect(48, 44, 80, 22);
    g.fillStyle = c.blue;
    g.fillRect(132, 44, 80, 22);
    g.strokeStyle = '#30333b';
    g.lineWidth = 2;
    for (let row = 0; row < 6; row++) {
      const y = 70 + row * 34;
      g.strokeRect(14, y, 30, 30);
      g.strokeRect(48, y, 80, 30);
      g.strokeRect(132, y, 80, 30);
      if (row < 5) label(g, String(row + 1), 29, y + 16, 15, c.ink);
    }
    label(g, '10', 88, 86, 17, '#1f3f9a');
    label(g, '9', 172, 86, 17, '#1f3f9a');
    g.strokeStyle = '#1f3f9a';
    g.beginPath();
    g.moveTo(110, h - 24);
    g.bezierCurveTo(130, h - 44, 150, h - 8, 200, h - 30);
    g.stroke();
  },
  keyboard(g, w, h) {
    g.fillStyle = '#9a9da4';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#17181c';
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 14; col++) g.fillRect(18 + col * 29.6, 20 + row * 34, 25, 29);
    }
    g.fillStyle = '#9a9da4';
    g.fillRect(18 + 4 * 29.6 - 2, 20 + 4 * 34, 2, 29);
    g.fillStyle = '#86898f';
    g.fillRect(w / 2 - 74, 204, 148, 100);
  },
  // Front element of a lens: coated glass inside a marked ring.
  lensFace(g, w, h) {
    const cx = w / 2;
    const cy = h / 2;
    g.fillStyle = '#050506';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#2a2c31';
    g.lineWidth = 3;
    for (const r of [0.47, 0.4]) {
      g.beginPath();
      g.arc(cx, cy, w * r, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = '#b8bac0';
    for (let k = 0; k < 40; k++) {
      if (k % 5 === 4) continue;
      const a = (k / 40) * Math.PI * 2;
      g.fillRect(cx + Math.cos(a) * w * 0.435 - 2, cy + Math.sin(a) * w * 0.435 - 2, 4, 4);
    }
    const glass = g.createRadialGradient(cx - w * 0.08, cy - h * 0.1, 4, cx, cy, w * 0.36);
    glass.addColorStop(0, '#31406a');
    glass.addColorStop(0.45, '#141a34');
    glass.addColorStop(0.8, '#1a0f2c');
    glass.addColorStop(1, '#030305');
    g.fillStyle = glass;
    g.beginPath();
    g.arc(cx, cy, w * 0.36, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(190,220,255,0.5)';
    g.beginPath();
    g.ellipse(cx - w * 0.14, cy - h * 0.15, w * 0.07, h * 0.035, -0.7, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(120,255,190,0.25)';
    g.beginPath();
    g.ellipse(cx + w * 0.1, cy + h * 0.12, w * 0.05, h * 0.025, -0.7, 0, Math.PI * 2);
    g.fill();
  },
  micFlag(g, w, h, c) {
    g.fillStyle = c.ink;
    g.fillRect(0, 0, w, h);
    g.fillStyle = c.red;
    g.fillRect(0, 0, w, 26);
    g.fillStyle = c.blue;
    g.fillRect(0, h - 26, w, 26);
    label(g, 'CR', w / 2, h / 2 + 4, 74, '#ffffff');
  },
  medic(g, w, h) {
    g.fillStyle = '#f1f0ec';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#1f9a55';
    g.fillRect(34, 56, 66, 22);
    g.fillRect(56, 34, 22, 66);
    label(g, 'MEDIC', 172, 68, 40, '#1f9a55');
    g.fillStyle = '#1f9a55';
    g.fillRect(0, h - 26, w, 26);
  },
  bottleLabel(g, w, h, c) {
    g.fillStyle = c.blue;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff';
    g.fillRect(0, h - 12, w, 6);
    for (const x of [w * 0.25, w * 0.75]) label(g, 'CR', x, h / 2 - 4, 34, '#ffffff');
  },
  hazard(g, w, h) {
    g.fillStyle = '#e6c21a';
    g.fillRect(0, 0, w, h);
    for (let x = -h; x < w; x += 44) poly(g, '#111214', [[x, h], [x + h, 0], [x + h + 22, 0], [x + 22, h]]);
  },
};

const GLOW_PAINTERS = {
  feedA(g, w, h, c) {
    fightPicture(g, w, h, c);
    scoreBug(g, w, h, c);
    g.fillStyle = '#d0202e';
    g.fillRect(16, 14, 70, 26);
    label(g, 'LIVE', 51, 28, 18, '#ffffff');
    label(g, 'RIVALS TV', w - 16, 28, 18, '#ffffff', 'right');
  },
  // Corner by corner comparison card.
  feedB(g, w, h, c) {
    darkPanel(g, w, h, '#0e1326', '#05060c');
    label(g, 'MAIN EVENT', w / 2, 30, 26, c.gold, 'center', 6);
    g.fillStyle = c.red;
    g.fillRect(20, 58, w / 2 - 60, 34);
    g.fillStyle = c.blue;
    g.fillRect(w / 2 + 40, 58, w / 2 - 60, 34);
    label(g, 'RED CORNER', 20 + (w / 2 - 60) / 2, 76, 17, '#ffffff');
    label(g, 'BLUE CORNER', w / 2 + 40 + (w / 2 - 60) / 2, 76, 17, '#ffffff');
    const rand = seeded(8);
    for (let row = 0; row < 5; row++) {
      const y = 112 + row * 34;
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(20, y, w - 40, 26);
      g.fillStyle = '#c9ccd6';
      g.fillRect(w / 2 - 34, y + 9, 68, 8);
      const a = 0.35 + rand() * 0.6;
      const b = 0.35 + rand() * 0.6;
      g.fillStyle = '#e8525c';
      g.fillRect(w / 2 - 50 - a * 170, y + 7, a * 170, 12);
      g.fillStyle = '#5c93ff';
      g.fillRect(w / 2 + 50, y + 7, b * 170, 12);
    }
  },
  // Production multiviewer: preview and programme above eight sources.
  multiview(g, w, h, c) {
    g.fillStyle = '#020203';
    g.fillRect(0, 0, w, h);
    const rand = seeded(15);
    const frame = (x, y, fw, fh, border, name) => {
      g.save();
      g.beginPath();
      g.rect(x + 3, y + 3, fw - 6, fh - 6);
      g.clip();
      g.translate(x + 3, y + 3);
      if (rand() < 0.75) fightPicture(g, fw - 6, fh - 6, c);
      else darkPanel(g, fw - 6, fh - 6, hex(c.redNumber), '#101425');
      g.restore();
      g.strokeStyle = border;
      g.lineWidth = 3;
      g.strokeRect(x + 3.5, y + 3.5, fw - 7, fh - 7);
      g.fillStyle = 'rgba(0,0,0,0.7)';
      g.fillRect(x + fw / 2 - 26, y + fh - 19, 52, 14);
      label(g, name, x + fw / 2, y + fh - 11, 10, '#ffffff');
    };
    frame(0, 0, w / 2, h / 2, '#35f070', 'PVW');
    frame(w / 2, 0, w / 2, h / 2, '#ff2418', 'PGM');
    for (let i = 0; i < 8; i++) {
      frame((i % 4) * (w / 4), h / 2 + Math.floor(i / 4) * (h / 4), w / 4, h / 4, '#3a3d46', `CAM ${i + 1}`);
    }
  },
  laptopDoc(g, w, h, c) {
    g.fillStyle = '#10131c';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#272b3a';
    g.fillRect(0, 0, w, 20);
    g.fillRect(0, 20, 70, h);
    const rand = seeded(27);
    writing(g, rand, 10, 34, 50, 12, 14, '#59607a');
    label(g, 'ROUND 1', 84, 44, 16, c.gold, 'left');
    writing(g, rand, 84, 62, w - 100, 14, 12, '#aeb4c8');
  },
  laptopPhotos(g, w, h, c) {
    g.fillStyle = '#16171b';
    g.fillRect(0, 0, w, h);
    g.save();
    g.beginPath();
    g.rect(8, 8, 232, 160);
    g.clip();
    g.translate(8, 8);
    fightPicture(g, 232, 160, c);
    g.restore();
    const rand = seeded(41);
    for (let i = 0; i < 10; i++) {
      const x = i < 6 ? 8 + i * 62 : 250 + ((i - 6) % 2) * 64;
      const y = i < 6 ? 178 : 8 + Math.floor((i - 6) / 2) * 84;
      g.fillStyle = `rgb(${60 + rand() * 150},${60 + rand() * 120},${80 + rand() * 120})`;
      g.fillRect(x, y, 56, i < 6 ? 54 : 76);
    }
    g.strokeStyle = c.gold;
    g.lineWidth = 3;
    g.strokeRect(8, 178, 56, 54);
  },
  clock(g, w, h, c) {
    g.fillStyle = '#020202';
    g.fillRect(0, 0, w, h);
    g.shadowColor = '#ff2418';
    g.shadowBlur = 14;
    label(g, '5:00', w / 2, h * 0.44, 108, '#ff3b2e', 'center', 6);
    g.shadowBlur = 0;
    label(g, 'ROUND 1', w / 2, h * 0.87, 24, c.gold, 'center', 8);
  },
  viewfinder(g, w, h, c) {
    fightPicture(g, w, h, c);
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    g.lineWidth = 2;
    for (const [x, y, dx, dy] of [[14, 12, 1, 1], [w - 14, 12, -1, 1], [14, h - 12, 1, -1], [w - 14, h - 12, -1, -1]]) {
      g.beginPath();
      g.moveTo(x + dx * 22, y);
      g.lineTo(x, y);
      g.lineTo(x, y + dy * 16);
      g.stroke();
    }
    g.fillStyle = '#ff2418';
    g.beginPath();
    g.arc(26, 28, 6, 0, Math.PI * 2);
    g.fill();
    label(g, 'CAM', 38, 29, 13, '#ffffff', 'left');
  },
  rackLeds(g, w, h) {
    g.fillStyle = '#030304';
    g.fillRect(0, 0, w, h);
    const rand = seeded(52);
    const colours = ['#35f070', '#35f070', '#35f070', '#f0b030', '#4f7fe0'];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 22; col++) {
        if (rand() < 0.3) continue;
        g.fillStyle = colours[Math.floor(rand() * colours.length)];
        g.fillRect(10 + col * 11, 12 + row * 18, 5, 5);
      }
    }
  },
};

function paintAtlas(g, layout, painters, colours) {
  for (const [name, [x, y, w, h]] of Object.entries(layout)) {
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.translate(x, y);
    painters[name](g, w, h, colours);
    g.restore();
  }
}

const cellOf = (index, row, size) => [
  (index % (size / SWATCH_CELL)) * SWATCH_CELL,
  row + Math.floor(index / (size / SWATCH_CELL)) * SWATCH_CELL,
];

function atlasTexture(canvas, colour) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

// Draws both atlases and returns their materials.
function createArt(brand) {
  const colours = {
    red: hex(brand.red), blue: hex(brand.blue), gold: hex(brand.gold), ink: hex(brand.ink), redNumber: 0x2a0d12,
  };
  const brandSwatch = { red: brand.red, blue: brand.blue, gold: brand.gold };

  const [printCanvas, g] = canvasOf(PRINT_SIZE, PRINT_SIZE);
  g.fillStyle = '#0c0d10';
  g.fillRect(0, 0, PRINT_SIZE, PRINT_SIZE);
  paintAtlas(g, PRINT, PRINT_PAINTERS, colours);

  // Roughness in green and metalness in blue, at a quarter of the print size.
  const surfaceScale = 0.25;
  const [surfaceCanvas, s] = canvasOf(PRINT_SIZE * surfaceScale, PRINT_SIZE * surfaceScale);
  const surface = (rough, metal) => `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})`;
  s.fillStyle = surface(0.78, 0);
  s.fillRect(0, 0, surfaceCanvas.width, surfaceCanvas.height);
  const finish = { lensFace: [0.08, 0.3], caseSide: [0.55, 0.15], keyboard: [0.45, 0.3], hazard: [0.6, 0] };
  for (const [name, [rough, metal]] of Object.entries(finish)) {
    const [x, y, w, h] = PRINT[name];
    s.fillStyle = surface(rough, metal);
    s.fillRect(x * surfaceScale, y * surfaceScale, w * surfaceScale, h * surfaceScale);
  }
  Object.entries(SWATCHES).forEach(([name, [colour, rough, metal]], i) => {
    const [x, y] = cellOf(i, SWATCH_ROW, PRINT_SIZE);
    g.fillStyle = hex(colour ?? brandSwatch[name]);
    g.fillRect(x, y, SWATCH_CELL, SWATCH_CELL);
    s.fillStyle = surface(rough, metal);
    s.fillRect(x * surfaceScale, y * surfaceScale, SWATCH_CELL * surfaceScale, SWATCH_CELL * surfaceScale);
  });
  const surfaceMap = atlasTexture(surfaceCanvas, false);
  const props = new THREE.MeshStandardMaterial({
    map: atlasTexture(printCanvas, true), roughness: 1, metalness: 1, roughnessMap: surfaceMap, metalnessMap: surfaceMap,
  });
  props.name = 'ringside-props';

  const [glowCanvas, e] = canvasOf(GLOW_SIZE, GLOW_SIZE);
  e.fillStyle = '#000';
  e.fillRect(0, 0, GLOW_SIZE, GLOW_SIZE);
  paintAtlas(e, GLOW, GLOW_PAINTERS, colours);
  Object.entries(GLOW_SWATCHES).forEach(([name, colour], i) => {
    const [x, y] = cellOf(i, GLOW_SWATCH_ROW, GLOW_SIZE);
    e.fillStyle = colour ?? colours[name];
    e.fillRect(x, y, SWATCH_CELL, SWATCH_CELL);
  });
  const screens = new THREE.MeshStandardMaterial({
    color: 0x050506, roughness: 0.3, emissive: 0xffffff, emissiveMap: atlasTexture(glowCanvas, true),
  });
  screens.name = 'ringside-screens';
  screens.userData.intensity = { house: 0.75, fight: 1.05 };
  screens.emissiveIntensity = screens.userData.intensity.fight;

  return { props, screens };
}

// Texture coordinates of an atlas area, as [u0, v0, u1, v1], inset by a pixel.
const uvRect = ([x, y, w, h], size) => [(x + 1) / size, 1 - (y + h - 1) / size, (x + w - 1) / size, 1 - (y + 1) / size];
const swatchPoint = (names, name, row, size) => {
  const index = Object.keys(names).indexOf(name);
  if (index < 0) throw new Error(`Unknown swatch "${name}"`);
  const [x, y] = cellOf(index, row, size);
  return [(x + SWATCH_CELL / 2) / size, 1 - (y + SWATCH_CELL / 2) / size];
};

// ---------------------------------------------------------------------------
// Geometry. Shapes are cached by their dimensions and shared between meshes.

const geometries = new Map();
function memo(key, make) {
  let geometry = geometries.get(key);
  if (!geometry) {
    geometry = make();
    geometries.set(key, geometry);
  }
  return geometry;
}

export const box = (w, h, d) => memo(`box|${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));

// Upright cylinder or cone, `segments` sides round.
export const cyl = (top, bottom, height, segments = 10, open = false) => memo(
  `cyl|${top}|${bottom}|${height}|${segments}|${open}`,
  () => new THREE.CylinderGeometry(top, bottom, height, segments, 1, open),
);

// Cylinder lying along Z.
export const drum = (front, back, length, segments = 12, open = false) => memo(
  `drum|${front}|${back}|${length}|${segments}|${open}`,
  () => new THREE.CylinderGeometry(front, back, length, segments, 1, open).rotateX(HALF_PI),
);

function roundedRect(w, h, r) {
  const x = w / 2;
  const y = h / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y);
  shape.absarc(x - r, -y + r, r, -HALF_PI, 0, false);
  shape.lineTo(x, y - r);
  shape.absarc(x - r, y - r, r, 0, HALF_PI, false);
  shape.lineTo(-x + r, y);
  shape.absarc(-x + r, y - r, r, HALF_PI, Math.PI, false);
  shape.lineTo(-x, -y + r);
  shape.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

// A box with rounded edges round `axis` and a small chamfer on its two end
// faces, centred on the origin. Used wherever a plain box would look cut out
// of card.
export function roundBox(w, h, d, r = 0.01, axis = 'z') {
  return memo(`round|${w}|${h}|${d}|${r}|${axis}`, () => {
    const [a, b, length] = axis === 'z' ? [w, h, d] : axis === 'y' ? [w, d, h] : [d, h, w];
    const radius = Math.min(r, a / 2 - 0.0005, b / 2 - 0.0005);
    const bevel = Math.min(radius * 0.5, length * 0.25, 0.006);
    const geometry = new THREE.ExtrudeGeometry(roundedRect(a, b, radius), {
      depth: length - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel,
      bevelSegments: 1, curveSegments: 3,
    });
    geometry.center();
    if (axis === 'y') geometry.rotateX(-HALF_PI);
    if (axis === 'x') geometry.rotateY(HALF_PI);
    return geometry;
  });
}

// A flat-sided solid from a side-on outline: points are [z, y] and the solid
// is `width` wide along X.
export function profile(points, width) {
  const shape = new THREE.Shape();
  points.forEach(([z, y], i) => (i ? shape.lineTo(-z, y) : shape.moveTo(-z, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  return geometry.translate(0, 0, -width / 2).rotateY(HALF_PI);
}

// Solid of revolution from [radius, height] points, bottom to top.
export function lathe(key, points, segments = 10) {
  return memo(`lathe|${key}|${segments}`, () => new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)), segments,
  ));
}

function withUv(geometry, write) {
  const copy = geometry.clone();
  const uv = copy.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) write(uv, i);
  return copy;
}

// ---------------------------------------------------------------------------
// The kit: materials plus the calls that add parts to a parent object.

const kits = new WeakMap();
const from = new THREE.Vector3();
const to = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export function createRingsideKit(mats, brand) {
  if (kits.has(mats)) return kits.get(mats);
  const { props, screens } = createArt(brand);
  // Galvanised scaffold tube, and clear plastic for water bottles.
  const galvanised = new THREE.MeshStandardMaterial({ color: 0x7c8088, roughness: 0.48, metalness: 0.85 });
  const bottle = new THREE.MeshStandardMaterial({
    color: 0xcfe6f4, roughness: 0.12, transparent: true, opacity: 0.55,
  });

  // Turns a swatch name into the atlas material and a geometry mapped to it.
  const resolve = (geometry, spec) => {
    if (typeof spec !== 'string') return [geometry, spec];
    const glowing = spec.startsWith('glow:');
    const point = glowing
      ? swatchPoint(GLOW_SWATCHES, spec.slice(5), GLOW_SWATCH_ROW, GLOW_SIZE)
      : swatchPoint(SWATCHES, spec, SWATCH_ROW, PRINT_SIZE);
    const tinted = memo(`${geometry.uuid}|${spec}`, () => withUv(geometry, (uv, i) => uv.setXY(i, point[0], point[1])));
    return [tinted, glowing ? screens : props];
  };
  // A geometry whose own 0..1 texture coordinates are fitted to an atlas area.
  const fitted = (geometry, name, glowing) => memo(`${geometry.uuid}|fit|${name}`, () => {
    const [u0, v0, u1, v1] = glowing ? uvRect(GLOW[name], GLOW_SIZE) : uvRect(PRINT[name], PRINT_SIZE);
    return withUv(geometry, (uv, i) => uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0)));
  });
  const plane = (w, h) => memo(`plane|${w}|${h}`, () => new THREE.PlaneGeometry(w, h));

  const kit = {
    mats, props, screens, galvanised, bottle,

    group(parent, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, order = 'XYZ') {
      const group = new THREE.Group();
      group.position.set(x, y, z);
      group.rotation.set(rx, ry, rz, order);
      parent.add(group);
      return group;
    },

    // A solid part. `spec` is a material or a swatch name.
    add(parent, geometry, spec, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
      const [shape, material] = resolve(geometry, spec);
      const mesh = new THREE.Mesh(shape, material);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    },

    // A straight round bar between two points.
    rod(parent, spec, ax, ay, az, bx, by, bz, radius, segments = 8) {
      const unit = memo(`unit-rod|${segments}`, () => new THREE.CylinderGeometry(1, 1, 1, segments));
      const mesh = kit.add(parent, unit, spec);
      from.set(ax, ay, az);
      to.set(bx, by, bz);
      mesh.position.addVectors(from, to).multiplyScalar(0.5);
      const length = to.sub(from).length();
      mesh.quaternion.setFromUnitVectors(UP, to.normalize());
      mesh.scale.set(radius, length, radius);
      return mesh;
    },

    // An upright printed panel facing +Z before rotation.
    print(parent, name, w, h, x, y, z, rx = 0, ry = 0, rz = 0) {
      return kit.add(parent, fitted(plane(w, h), name, false), props, x, y, z, rx, ry, rz);
    },
    screen(parent, name, w, h, x, y, z, rx = 0, ry = 0, rz = 0) {
      return kit.add(parent, fitted(plane(w, h), name, true), screens, x, y, z, rx, ry, rz);
    },
    // A print lying face up, the right way round for the person at the desk;
    // `turn` twists it on the surface.
    flat(parent, name, w, h, x, y, z, turn = 0) {
      return kit.add(parent, fitted(plane(w, h), name, false), props, x, y, z, -HALF_PI, 0, Math.PI + turn);
    },
    // Any geometry with 0..1 texture coordinates, wrapped in a print.
    wrapped(parent, geometry, name, x, y, z, rx = 0, ry = 0, rz = 0) {
      return kit.add(parent, fitted(geometry, name, false), props, x, y, z, rx, ry, rz);
    },

    // A round cable through a list of [x, y, z] points.
    cable(parent, points, radius = 0.007, spec = mats.plastic) {
      const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.35);
      const geometry = new THREE.TubeGeometry(curve, Math.max(4, points.length * 5), radius, 5, false);
      return kit.add(parent, geometry, spec);
    },
  };
  kits.set(mats, kit);
  return kit;
}

// ---------------------------------------------------------------------------
// Desk items. Each is placed by the point where it rests on the desk top.

// A flat screen leaning back by `tilt` from upright. `yaw` of pi faces the
// person at the desk. `stand` is 'legs' (two props behind it) or 'base'.
export function addMonitor(kit, parent, {
  x, y, z, width = 0.42, tilt = 0.5, yaw = Math.PI, screen = 'feedA', stand = 'legs',
}) {
  const height = (width * 9) / 16;
  const lift = stand === 'base' ? 0.09 : 0.004;
  const tilted = kit.group(parent, x, y + lift, z, -tilt, yaw, 0, 'YXZ');
  kit.add(tilted, roundBox(width + 0.03, height + 0.03, 0.03, 0.012), kit.mats.plastic, 0, height / 2 + 0.015, 0);
  kit.screen(tilted, screen, width, height, 0, height / 2 + 0.015, 0.0165);
  tilted.updateMatrix();
  if (stand === 'legs') {
    for (const side of [-1, 1]) {
      const top = new THREE.Vector3(side * width * 0.3, height * 0.75, -0.012).applyMatrix4(tilted.matrix);
      const back = new THREE.Vector3(0, 0, -1).transformDirection(tilted.matrix);
      const reach = height * 0.34;
      const foot = [top.x + back.x * reach, y + 0.004, top.z + back.z * reach];
      kit.rod(parent, kit.mats.plastic, top.x, top.y, top.z, ...foot, 0.007, 6);
    }
  } else {
    const neck = new THREE.Vector3(0, height * 0.3, -0.02).applyMatrix4(tilted.matrix);
    kit.rod(parent, kit.mats.plastic, neck.x, y + 0.01, neck.z, neck.x, neck.y, neck.z, 0.018, 8);
    kit.add(parent, roundBox(0.24, 0.014, 0.17, 0.03, 'y'), kit.mats.plastic, neck.x, y + 0.007, neck.z);
  }
}

export function addLaptop(kit, parent, { x, y, z, turn = 0, screen = 'laptopDoc' }) {
  const laptop = kit.group(parent, x, y, z, 0, turn);
  kit.add(laptop, roundBox(0.32, 0.016, 0.22, 0.012, 'y'), 'silver', 0, 0.008, 0);
  kit.flat(laptop, 'keyboard', 0.3, 0.2, 0, 0.0172, 0);
  // The lid is hinged along the far edge and leans back from upright.
  const lid = kit.group(laptop, 0, 0.016, 0.108, -0.33, Math.PI, 0, 'YXZ');
  kit.add(lid, roundBox(0.32, 0.21, 0.008, 0.012), 'silver', 0, 0.105, 0);
  kit.screen(lid, screen, 0.292, 0.1825, 0, 0.108, 0.0052);
}

export function addBottle(kit, parent, x, y, z) {
  const body = lathe('bottle', [
    [0.0, 0], [0.028, 0], [0.032, 0.008], [0.032, 0.14], [0.026, 0.165], [0.013, 0.188], [0.013, 0.2],
  ], 9);
  kit.add(parent, body, kit.bottle, x, y, z);
  kit.wrapped(parent, cyl(0.0328, 0.0328, 0.055, 9, true), 'bottleLabel', x, y + 0.09, z);
  kit.add(parent, cyl(0.015, 0.015, 0.018, 9), 'white', x, y + 0.206, z);
}

export function addCup(kit, parent, x, y, z) {
  kit.add(parent, cyl(0.04, 0.03, 0.1, 10), 'cup', x, y + 0.05, z);
  kit.add(parent, cyl(0.042, 0.042, 0.012, 10), 'black', x, y + 0.104, z);
}

// A sheet of paper with a pen beside it.
export function addNotes(kit, parent, name, x, y, z, turn = 0) {
  kit.flat(parent, name, 0.21, 0.297, x, y + 0.0015, z, turn);
  const px = x - 0.15 * Math.cos(turn);
  const pz = z + 0.03;
  kit.rod(parent, 'blue', px, y + 0.006, pz - 0.06, px + 0.03, y + 0.006, pz + 0.07, 0.005, 6);
}

// A folded name card, printed on both faces.
export function addPlacard(kit, parent, name, x, y, z) {
  const lean = 0.42;
  const rise = 0.075 * Math.cos(lean);
  const half = (0.075 * Math.sin(lean)) / 2;
  kit.print(parent, name, 0.25, 0.075, x, y + rise / 2, z + half, -lean, 0, 0);
  kit.print(parent, name, 0.25, 0.075, x, y + rise / 2, z - half, lean, Math.PI, 0);
}

// Desk microphone on a bent stalk, with a foam shield and a printed flag.
export function addDeskMic(kit, parent, x, y, z) {
  const mic = kit.group(parent, x, y, z);
  kit.add(mic, cyl(0.045, 0.05, 0.014, 12), 'black', 0, 0.007, 0);
  kit.cable(mic, [[0, 0.014, 0], [0, 0.1, 0.004], [0, 0.19, -0.02], [0, 0.245, -0.075]], 0.005, 'chrome');
  const head = kit.group(mic, 0, 0.245, -0.075, -0.95, 0, 0);
  kit.add(head, cyl(0.011, 0.011, 0.08, 8), 'black', 0, 0.04, 0);
  kit.wrapped(head, box(0.05, 0.045, 0.05), 'micFlag', 0, 0.035, 0);
  kit.add(head, lathe('foam', [[0, 0], [0.02, 0.006], [0.025, 0.03], [0.02, 0.055], [0, 0.064]], 8), 'foam', 0, 0.076, 0);
}

// The commentator's talkback box: three knobs, a lamp and a lead.
export function addTalkbackUnit(kit, parent, x, y, z) {
  kit.add(parent, roundBox(0.16, 0.045, 0.11, 0.008, 'y'), 'charcoal', x, y + 0.0225, z);
  for (const dx of [-0.045, 0, 0.045]) kit.add(parent, cyl(0.011, 0.012, 0.014, 8), 'silver', x + dx, y + 0.052, z - 0.01);
  kit.add(parent, box(0.02, 0.006, 0.012), 'glow:green', x + 0.055, y + 0.047, z + 0.035);
}

// Ring bell on a wooden base with its striker lying beside it.
export function addBell(kit, parent, x, y, z) {
  kit.add(parent, roundBox(0.24, 0.028, 0.24, 0.025, 'y'), 'wood', x, y + 0.014, z);
  kit.add(parent, cyl(0.01, 0.01, 0.05, 8), 'chrome', x, y + 0.05, z);
  const dome = lathe('bell', [
    [0.096, 0], [0.094, 0.012], [0.086, 0.03], [0.068, 0.048], [0.04, 0.06], [0.014, 0.065], [0, 0.066],
  ], 16);
  kit.add(parent, dome, 'brass', x, y + 0.062, z);
  kit.add(parent, cyl(0.013, 0.016, 0.014, 8), 'chrome', x, y + 0.133, z);
  kit.rod(parent, 'wood', x + 0.15, y + 0.016, z - 0.09, x + 0.2, y + 0.016, z + 0.1, 0.009, 8);
  kit.rod(parent, 'wood', x + 0.186, y + 0.024, z + 0.1, x + 0.22, y + 0.024, z + 0.092, 0.022, 10);
}

// Round clock for the timekeeper, with a second face toward the cage.
export function addClock(kit, parent, x, y, z) {
  const lean = 0.28;
  const clock = kit.group(parent, x, y + 0.012, z, -lean, Math.PI, 0, 'YXZ');
  kit.add(clock, roundBox(0.38, 0.175, 0.07, 0.02), kit.mats.plastic, 0, 0.0875, 0);
  kit.screen(clock, 'clock', 0.345, 0.144, 0, 0.0875, 0.0365);
  kit.screen(clock, 'clock', 0.345, 0.144, 0, 0.0875, -0.0365, 0, Math.PI, 0);
  kit.add(parent, roundBox(0.3, 0.024, 0.14, 0.01, 'y'), kit.mats.plastic, x, y + 0.012, z + 0.02);
}

export function addAirHorn(kit, parent, x, y, z) {
  kit.add(parent, cyl(0.03, 0.03, 0.13, 10), 'white', x, y + 0.065, z);
  kit.add(parent, cyl(0.031, 0.031, 0.04, 10), 'red', x, y + 0.07, z);
  kit.add(parent, cyl(0.016, 0.022, 0.03, 8), 'black', x, y + 0.145, z);
  kit.add(parent, cyl(0.014, 0.05, 0.1, 12), 'red', x, y + 0.185, z + 0.045, -HALF_PI, 0, 0);
}

// The ringside doctor's bag, marked on both long sides.
export function addMedicalBag(kit, parent, x, y, z, turn = 0) {
  const bag = kit.group(parent, x, y, z, 0, turn);
  kit.add(bag, roundBox(0.38, 0.2, 0.2, 0.045, 'x'), 'red', 0, 0.1, 0);
  kit.add(bag, box(0.385, 0.012, 0.03), 'black', 0, 0.2, 0);
  for (const side of [-1, 1]) {
    kit.print(bag, 'medic', 0.19, 0.119, 0, 0.1, side * 0.1012, 0, side > 0 ? 0 : Math.PI, 0);
    const arc = memo('bag-handle', () => new THREE.TorusGeometry(0.06, 0.007, 5, 10, Math.PI));
    kit.add(bag, arc, 'black', 0, 0.185, side * 0.05, side * -0.5, 0, 0);
  }
}

// Photographer's camera with a long pale lens, lying on its base.
export function addStillCamera(kit, parent, x, y, z, turn = 0) {
  const camera = kit.group(parent, x, y, z, 0, turn);
  kit.add(camera, roundBox(0.14, 0.1, 0.075, 0.015), 'black', 0, 0.05, 0);
  kit.add(camera, roundBox(0.06, 0.03, 0.06, 0.008), 'black', 0, 0.112, 0);
  kit.add(camera, drum(0.04, 0.036, 0.05, 12), 'black', 0, 0.052, 0.062);
  kit.add(camera, drum(0.052, 0.042, 0.2, 12), 'white', 0, 0.052, 0.187);
  kit.add(camera, drum(0.058, 0.054, 0.07, 12), 'black', 0, 0.052, 0.322);
  kit.wrapped(camera, memo('still-lens', () => new THREE.CircleGeometry(0.05, 14)), 'lensFace', 0, 0.052, 0.3575);
}

// ---------------------------------------------------------------------------
// Larger props.

// Flight case with printed sides; its origin is the middle of its base.
export function addCase(kit, parent, w, h, d, x, y, z, turn = 0) {
  kit.wrapped(parent, box(w, h, d), 'caseSide', x, y + h / 2, z, 0, turn, 0);
}

// Low stool for a photographer at the apron. The cushion top is at the same
// height as a ringside chair's, so a seated person fits either.
export function addStool(kit, parent, seatHeight, x, z, turn = 0) {
  const stool = kit.group(parent, x, 0, z, 0, turn);
  kit.add(stool, cyl(0.165, 0.155, 0.05, 14), kit.mats.cloth, 0, seatHeight - 0.025, 0);
  kit.add(stool, cyl(0.15, 0.15, 0.012, 14), kit.mats.steel, 0, seatHeight - 0.056, 0);
  const ring = memo('stool-ring', () => new THREE.TorusGeometry(0.155, 0.008, 5, 14).rotateX(HALF_PI));
  kit.add(stool, ring, 'silver', 0, 0.17, 0);
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    kit.rod(stool, 'silver', sx * 0.085, seatHeight - 0.06, sz * 0.085, sx * 0.135, 0.012, sz * 0.135, 0.011);
    kit.add(stool, cyl(0.014, 0.014, 0.016, 6), 'rubber', sx * 0.135, 0.02, sz * 0.135);
  }
}

// A headset with a boom microphone, as one geometry in the props material.
// Its origin is the centre of the wearer's head and it faces +Z.
export function headsetGeometry(kit) {
  return memo('headset', () => {
    const r = BODY.headRadius;
    const parts = [];
    const part = (geometry, swatch, matrix) => {
      const [x, y] = swatchPoint(SWATCHES, swatch, SWATCH_ROW, PRINT_SIZE);
      const flat = geometry.index ? geometry.toNonIndexed() : geometry.clone();
      flat.applyMatrix4(matrix);
      const uv = flat.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setXY(i, x, y);
      parts.push(flat);
    };
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const place = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => m.compose(
      new THREE.Vector3(x, y, z), q.setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz),
    );
    // Band over the top of the head, wider than it is thick.
    part(new THREE.TorusGeometry(r + 0.014, 0.006, 4, 12, Math.PI), 'black', place(0, -0.01, -0.005, 0, 0, 0, 1, 1, 3));
    part(new THREE.TorusGeometry(r + 0.008, 0.006, 4, 6, Math.PI * 0.4), 'foam',
      place(0, -0.01, -0.005, 0, 0, Math.PI * 0.3, 1, 1, 3.6));
    for (const side of [-1, 1]) {
      const turn = side * HALF_PI;
      part(new THREE.CylinderGeometry(0.036, 0.044, 0.03, 10), 'charcoal',
        place(side * (r + 0.02), -0.012, 0, 0, 0, -turn));
      part(new THREE.CylinderGeometry(0.045, 0.045, 0.016, 10), 'foam', place(side * (r + 0.002), -0.012, 0, 0, 0, -turn));
      part(new THREE.CylinderGeometry(0.02, 0.02, 0.004, 8), 'red', place(side * (r + 0.036), -0.012, 0, 0, 0, -turn));
    }
    // Boom from the left ear cup round to the mouth.
    const boom = new THREE.CatmullRomCurve3([
      new THREE.Vector3(r + 0.022, -0.03, 0.02), new THREE.Vector3(r + 0.012, -0.062, 0.07),
      new THREE.Vector3(r - 0.045, -0.075, 0.118), new THREE.Vector3(0.028, -0.076, 0.13),
    ]);
    part(new THREE.TubeGeometry(boom, 6, 0.0035, 4, false), 'black', place(0, 0, 0));
    part(new THREE.SphereGeometry(0.014, 6, 5), 'foam', place(0.02, -0.076, 0.131, 0, 0, 0, 1.3, 1, 1));
    return mergeGeometries(parts);
  });
}

// ---------------------------------------------------------------------------
// Broadcast camera. Its origin is on the floor or deck under the pan head and
// it looks along +Z. The numbers below place the viewfinder at the standing
// eye height and the two handles at the standing grip position of an operator
// whose feet are `operatorBack` behind the origin.

const GRIP = BODY.standing;
export const CAMERA_RIG = {
  lensHeight: 1.43,
  operatorBack: 0.6,
  cablePort: [0, 1.36, -0.34],
};

export function addBroadcastCamera(kit, parent, { x = 0, y = 0, z = 0, yaw = 0, mount = 'tripod', tilt = 0 }) {
  const { steel, plastic } = kit.mats;
  const H = CAMERA_RIG.lensHeight;
  const rig = kit.group(parent, x, y, z, 0, yaw);
  const headY = H - 0.2;

  if (mount === 'tripod') {
    // Heavy tripod: three two-stage legs, a mid-level spreader and rubber feet.
    const top = headY - 0.1;
    kit.add(rig, cyl(0.06, 0.07, 0.1, 12), steel, 0, top, 0);
    kit.add(rig, cyl(0.03, 0.03, 0.05, 8), steel, 0, 0.42, 0);
    for (const angle of [HALF_PI, HALF_PI + (Math.PI * 2) / 3, HALF_PI + (Math.PI * 4) / 3]) {
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      const at = (t) => [dx * (0.06 + 0.4 * t), top - (top - 0.03) * t, dz * (0.06 + 0.4 * t)];
      kit.rod(rig, steel, ...at(0), ...at(0.58), 0.023);
      kit.rod(rig, 'silver', ...at(0.5), ...at(1), 0.016);
      kit.rod(rig, 'black', ...at(0.52), ...at(0.6), 0.029);
      kit.add(rig, cyl(0.03, 0.038, 0.03, 8), 'rubber', dx * 0.46, 0.015, dz * 0.46);
      const mid = (top - 0.42) / (top - 0.03);
      kit.rod(rig, steel, 0, 0.42, 0, ...at(mid), 0.009, 6);
    }
  } else {
    // Studio pedestal: weighted skirt, telescopic column and a steering ring.
    kit.add(rig, cyl(0.41, 0.42, 0.04, 20), 'rubber', 0, 0.03, 0);
    kit.add(rig, cyl(0.3, 0.4, 0.2, 20), 'charcoal', 0, 0.15, 0);
    kit.add(rig, cyl(0.11, 0.125, 0.5, 14), plastic, 0, 0.5, 0);
    kit.add(rig, cyl(0.118, 0.118, 0.03, 14), 'silver', 0, 0.75, 0);
    kit.add(rig, cyl(0.075, 0.075, headY - 0.82, 12), 'chrome', 0, (headY + 0.7) / 2, 0);
    const ringY = headY - 0.2;
    const ring = memo('steer-ring', () => new THREE.TorusGeometry(0.25, 0.012, 6, 20).rotateX(HALF_PI));
    kit.add(rig, ring, steel, 0, ringY, 0);
    for (const angle of [0.5, 0.5 + (Math.PI * 2) / 3, 0.5 + (Math.PI * 4) / 3]) {
      kit.rod(rig, steel, 0, ringY - 0.03, 0, Math.cos(angle) * 0.25, ringY, Math.sin(angle) * 0.25, 0.008, 6);
    }
    kit.add(rig, cyl(0.085, 0.085, 0.05, 12), steel, 0, ringY - 0.04, 0);
  }

  // Pan and tilt head.
  kit.add(rig, roundBox(0.16, 0.13, 0.2, 0.025, 'x'), 'charcoal', 0, headY, 0);
  kit.add(rig, cyl(0.03, 0.03, 0.03, 10), 'silver', 0.095, headY, 0, 0, 0, HALF_PI);

  // Everything that tilts with the lens.
  const body = kit.group(rig, 0, H, 0, tilt, 0, 0);
  kit.add(body, box(0.11, 0.022, 0.34), steel, 0, -0.141, -0.04);
  kit.add(body, roundBox(0.17, 0.25, 0.36, 0.022), plastic, 0, -0.005, -0.11);
  for (const side of [-1, 1]) kit.print(body, 'camSide', 0.31, 0.179, side * 0.0862, 0, -0.11, 0, side * HALF_PI, 0);
  kit.add(body, roundBox(0.13, 0.16, 0.05, 0.012), 'charcoal', 0, -0.02, -0.312);
  // Box lens with a carrying handle, front barrel, glass and a flared hood.
  kit.add(body, roundBox(0.24, 0.25, 0.42, 0.03), 'charcoal', 0, 0, 0.27);
  kit.rod(body, steel, 0, 0.12, 0.13, 0, 0.168, 0.17, 0.009, 6);
  kit.rod(body, steel, 0, 0.168, 0.165, 0, 0.168, 0.405, 0.011, 6);
  kit.rod(body, steel, 0, 0.168, 0.4, 0, 0.12, 0.44, 0.009, 6);
  kit.add(body, drum(0.108, 0.108, 0.055, 18), 'black', 0, 0, 0.505);
  kit.wrapped(body, memo('cam-glass', () => new THREE.CircleGeometry(0.1, 20)), 'lensFace', 0, 0, 0.534);
  const flare = 0.2;
  kit.add(body, box(0.275, 0.006, 0.14), 'black', 0, 0.128, 0.598, -flare, 0, 0);
  kit.add(body, box(0.275, 0.006, 0.14), 'black', 0, -0.128, 0.598, flare, 0, 0);
  for (const side of [-1, 1]) kit.add(body, box(0.006, 0.262, 0.14), 'black', side * 0.134, 0, 0.598, 0, side * flare, 0);
  kit.add(body, box(0.03, 0.014, 0.02), 'glow:tally', 0, 0.132, 0.44);
  // Viewfinder at the operator's eye height, hooded on three sides.
  const eye = GRIP.eyeHeight - 0.02 - H;
  kit.add(body, box(0.07, 0.03, 0.07), steel, 0, eye - 0.088, -0.2);
  kit.add(body, roundBox(0.21, 0.15, 0.06, 0.014), plastic, 0, eye, -0.2);
  kit.screen(body, 'viewfinder', 0.18, 0.1125, 0, eye, -0.2312, 0, Math.PI, 0);
  kit.add(body, box(0.214, 0.005, 0.09), 'black', 0, eye + 0.076, -0.265);
  for (const side of [-1, 1]) kit.add(body, box(0.005, 0.152, 0.09), 'black', side * 0.1045, eye, -0.265);
  kit.add(body, box(0.04, 0.016, 0.02), 'glow:tally', 0, eye + 0.086, -0.19);

  // Two pan bars ending in rubber grips where the operator's hands go.
  const gripZ = -CAMERA_RIG.operatorBack + GRIP.gripForward;
  for (const side of [-1, 1]) {
    from.set(side * 0.085, headY - 0.01, -0.06);
    to.set(side * GRIP.gripHalfSpread, GRIP.gripHeight, gripZ);
    kit.rod(rig, steel, from.x, from.y, from.z, to.x, to.y, to.z, 0.011, 6);
    const along = new THREE.Vector3().subVectors(to, from).normalize();
    kit.rod(
      rig, 'rubber',
      to.x - along.x * 0.055, to.y - along.y * 0.055, to.z - along.z * 0.055,
      to.x + along.x * 0.065, to.y + along.y * 0.065, to.z + along.z * 0.065, 0.019, 8,
    );
    // Zoom rocker on the right bar, focus wheel on the left.
    const cx = to.x - along.x * 0.1;
    const cy = to.y - along.y * 0.1;
    const cz = to.z - along.z * 0.1;
    if (side < 0) kit.add(rig, roundBox(0.05, 0.05, 0.075, 0.01), 'charcoal', cx, cy + 0.012, cz);
    else kit.add(rig, cyl(0.03, 0.03, 0.03, 10), 'charcoal', cx, cy, cz, 0, 0, HALF_PI);
  }
  return rig;
}
