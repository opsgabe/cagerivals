// Canvas artwork for the cage: the mat, the LED boards round the platform
// edge, the platform skirt and steps, the marks printed on the pads and the
// chain link. Everything is drawn at load time. The Cage Rivals marks are
// original; the sponsor marks on the mat (LOSI, XTAL, Prism Chat, Brawl Ultra)
// are drawn here after artwork the project's operator supplied, see
// docs/CREDITS.md.

import * as THREE from 'three';

const FONT = '"Arial Black", "Helvetica Neue", Arial, sans-serif';
const hex = (n) => '#' + n.toString(16).padStart(6, '0');

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function toTexture(canvas, { colour = true, repeat = false } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = 16;
  return t;
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// A pixel rectangle on an atlas, as UV limits. `inset` keeps neighbours from
// bleeding in when the texture is filtered.
function region(canvas, x, y, w, h, inset = 2) {
  return {
    u0: (x + inset) / canvas.width,
    u1: (x + w - inset) / canvas.width,
    v0: 1 - (y + h - inset) / canvas.height,
    v1: 1 - (y + inset) / canvas.height,
  };
}

// One line of capitals centred on (x, y), shrunk if needed to fit `maxWidth`.
// `squeeze` narrows the letters, which lets a long word stand taller.
function label(g, text, x, y, size, { maxWidth = Infinity, italic = false, align = 'center', squeeze = 1 } = {}) {
  const font = (px) => `${italic ? 'italic ' : ''}900 ${px}px ${FONT}`;
  g.font = font(size);
  let metrics = g.measureText(text);
  if (metrics.width * squeeze > maxWidth) {
    size *= maxWidth / (metrics.width * squeeze);
    g.font = font(size);
    metrics = g.measureText(text);
  }
  g.save();
  g.translate(x, y + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2);
  g.scale(squeeze, 1);
  g.textAlign = align;
  g.textBaseline = 'alphabetic';
  g.fillText(text, 0, 0);
  g.restore();
  return { size, width: metrics.width * squeeze };
}

// Width a label would take at `size`, without drawing it.
function widthOf(g, text, size, italic = false) {
  g.font = `${italic ? 'italic ' : ''}900 ${size}px ${FONT}`;
  return g.measureText(text).width;
}

function octagonPath(g, x, y, inradius) {
  const r = inradius / Math.cos(Math.PI / 8);
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    if (k === 0) g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    else g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  g.closePath();
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// The Cage Rivals emblem: an eight-sided ring with two facing chevrons, one
// per corner colour. `r` is the ring's outer radius.
function drawEmblem(g, x, y, r, left, right, ring) {
  g.save();
  g.translate(x, y);
  g.lineWidth = r * 0.12;
  g.lineJoin = 'miter';
  g.strokeStyle = ring;
  octagonPath(g, 0, 0, r * 0.87);
  g.stroke();
  const chevron = (dir, colour) => {
    g.fillStyle = colour;
    g.beginPath();
    g.moveTo(dir * r * 0.08, 0);
    g.lineTo(dir * r * 0.6, -r * 0.5);
    g.lineTo(dir * r * 0.6, -r * 0.2);
    g.lineTo(dir * r * 0.36, 0);
    g.lineTo(dir * r * 0.6, r * 0.2);
    g.lineTo(dir * r * 0.6, r * 0.5);
    g.closePath();
    g.fill();
  };
  chevron(-1, left);
  chevron(1, right);
  g.restore();
}

// The marks that repeat round the mat, the skirt and the pads. Each is drawn
// centred on the origin; `u` is pixels per metre and `c` the colours to use.
// Every mark stays inside 2.5 m by 0.55 m at full size.
function drawMark(g, kind, u, c) {
  if (kind === 'wordmark') {
    const size = 0.36 * u;
    const text = widthOf(g, 'CAGE RIVALS', size);
    const r = 0.24 * u;
    const total = Math.min(2 * r + 0.1 * u + text, 2.5 * u);
    drawEmblem(g, -total / 2 + r, 0, r, c.left, c.right, c.main);
    g.fillStyle = c.main;
    const left = -total / 2 + 2 * r + 0.1 * u;
    label(g, 'CAGE RIVALS', left, 0, size, { maxWidth: total / 2 - left, align: 'left' });
  } else if (kind === 'fightNight') {
    g.fillStyle = c.main;
    const { width } = label(g, 'FIGHT NIGHT', 0, -0.06 * u, 0.4 * u, { maxWidth: 2.4 * u, italic: true });
    const bar = 0.055 * u;
    g.fillStyle = c.accent;
    g.fillRect(-width / 2, 0.17 * u, width, bar);
    g.fillStyle = c.left;
    g.fillRect(-width / 2, 0.17 * u, width * 0.12, bar);
    g.fillStyle = c.right;
    g.fillRect(width / 2 - width * 0.12, 0.17 * u, width * 0.12, bar);
  } else if (kind === 'mainEvent') {
    const w = 2.3 * u;
    const h = 0.5 * u;
    // A plate with a coloured cap at each end; `c.plate` gives it one colour.
    g.fillStyle = c.plate ?? c.main;
    roundRect(g, -w / 2, -h / 2, w, h, h * 0.22);
    g.fill();
    g.save();
    g.clip();
    g.fillStyle = c.plate ? c.accent : c.left;
    g.fillRect(-w / 2, -h / 2, 0.14 * u, h);
    g.fillStyle = c.plate ? c.accent : c.right;
    g.fillRect(w / 2 - 0.14 * u, -h / 2, 0.14 * u, h);
    g.restore();
    g.fillStyle = c.plate ? c.main : c.reverse;
    label(g, 'MAIN EVENT', 0, 0, 0.3 * u, { maxWidth: w - 0.5 * u });
  } else if (kind === 'rivalsTv') {
    const size = 0.38 * u;
    const text = Math.min(widthOf(g, 'RIVALS', size), 1.5 * u);
    const box = 0.5 * u;
    const total = text + 0.08 * u + box * 1.25;
    g.fillStyle = c.main;
    label(g, 'RIVALS', -total / 2, 0, size, { maxWidth: text, align: 'left' });
    g.fillStyle = c.right;
    roundRect(g, total / 2 - box * 1.25, -box / 2, box * 1.25, box, box * 0.2);
    g.fill();
    g.fillStyle = c.reverse;
    label(g, 'TV', total / 2 - box * 0.625, 0, 0.32 * u, { maxWidth: box });
  }
}


// ---------------------------------------------------------------------------
// Sponsor marks on the mat. Each is drawn centred on the origin at `u` pixels
// per metre and fits the same 2.5 m by 0.55 m box as the Cage Rivals marks.

const SPONSOR = {
  xtal: '#121212',
  prism: '#0a3cd2',
  brawlInk: '#0e1a3e',
  brawlRed: '#e01b24',
  losiPink: '#ff14b4',
  losiDeep: '#9c0a73',
};

// A hexagon with a pointed top, as a path.
function hexPath(g, x, y, r) {
  g.beginPath();
  for (let k = 0; k < 6; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 3;
    if (k === 0) g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    else g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  g.closePath();
}

// XTAL: an X of two chevrons inside a hexagon outline, with the word beside it.
function drawXtal(g, u) {
  const r = 0.25 * u;
  const size = 0.4 * u;
  const word = Math.min(widthOf(g, 'XTAL', size), 1.6 * u);
  const total = 2 * r + 0.14 * u + word;
  const cx = -total / 2 + r;
  g.save();
  g.strokeStyle = SPONSOR.xtal;
  g.fillStyle = SPONSOR.xtal;
  g.lineWidth = r * 0.12;
  g.lineJoin = 'round';
  hexPath(g, cx, 0, r);
  g.stroke();
  // The X: a left chevron pointing right, and a right arm split in two.
  const s = r * 0.52;
  g.beginPath();
  g.moveTo(cx - s, -s * 0.85);
  g.lineTo(cx - s * 0.45, -s * 0.85);
  g.lineTo(cx + s * 0.12, 0);
  g.lineTo(cx - s * 0.45, s * 0.85);
  g.lineTo(cx - s, s * 0.85);
  g.lineTo(cx - s * 0.42, 0);
  g.closePath();
  g.fill();
  for (const dir of [-1, 1]) {
    g.beginPath();
    g.moveTo(cx + s, dir * s * 0.85);
    g.lineTo(cx + s * 0.45, dir * s * 0.85);
    g.lineTo(cx + s * 0.02, dir * s * 0.1);
    g.lineTo(cx + s * 0.3, dir * s * 0.02);
    g.closePath();
    g.fill();
  }
  label(g, 'XTAL', cx + r + 0.14 * u, 0, size, { maxWidth: word, align: 'left' });
  g.restore();
}

// Prism Chat: a speech bubble with three lines, then the name in slanted capitals.
function drawPrism(g, u) {
  const h = 0.42 * u;
  const w = h * 1.2;
  const size = 0.36 * u;
  const word = Math.min(widthOf(g, 'PRISM CHAT', size, true), 2.5 * u - w - 0.1 * u);
  const total = w + 0.1 * u + word;
  const x = -total / 2;
  g.save();
  g.fillStyle = SPONSOR.prism;
  roundRect(g, x, -h / 2, w, h * 0.82, h * 0.22);
  g.fill();
  g.beginPath();
  g.moveTo(x + w * 0.12, h * 0.25);
  g.lineTo(x + w * 0.08, h / 2);
  g.lineTo(x + w * 0.42, h * 0.3);
  g.closePath();
  g.fill();
  g.fillStyle = '#ffffff';
  for (let i = 0; i < 3; i++) {
    roundRect(g, x + w * 0.2, -h * 0.34 + i * h * 0.19, w * 0.6, h * 0.1, h * 0.05);
    g.fill();
  }
  g.fillStyle = SPONSOR.prism;
  label(g, 'PRISM CHAT', x + w + 0.1 * u, 0, size, { maxWidth: word, align: 'left', italic: true });
  g.restore();
}

// Brawl Ultra: BRAWL in heavy slanted capitals, ULTRA spaced out under it,
// and a red slash beside them.
function drawBrawl(g, u) {
  g.save();
  g.fillStyle = SPONSOR.brawlInk;
  const top = label(g, 'BRAWL', -0.12 * u, -0.08 * u, 0.4 * u, { maxWidth: 1.9 * u, italic: true });
  g.font = `900 ${0.13 * u}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const letters = 'ULTRA';
  const span = top.width * 0.6;
  for (let i = 0; i < letters.length; i++) {
    g.fillText(letters[i], -0.12 * u - span / 2 + (i * span) / (letters.length - 1), 0.2 * u);
  }
  g.fillStyle = SPONSOR.brawlRed;
  const x = -0.12 * u + top.width / 2 + 0.1 * u;
  g.beginPath();
  g.moveTo(x + 0.16 * u, -0.27 * u);
  g.lineTo(x + 0.19 * u, -0.27 * u);
  g.lineTo(x + 0.02 * u, 0.27 * u);
  g.lineTo(x - 0.01 * u, 0.27 * u);
  g.closePath();
  g.fill();
  g.restore();
}

// A five-petal flower, for the pattern on the can.
function flower(g, x, y, r) {
  for (let k = 0; k < 5; k++) {
    const a = (k * Math.PI * 2) / 5;
    g.beginPath();
    g.ellipse(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.5, r * 0.32, a, 0, Math.PI * 2);
    g.fill();
  }
}

// A palm frond: a curved stem with leaves along it.
function frond(g, x, y, length, angle, width) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.lineWidth = width * 0.12;
  g.beginPath();
  g.moveTo(0, 0);
  g.quadraticCurveTo(length * 0.5, -length * 0.08, length, 0);
  g.stroke();
  for (let i = 1; i < 9; i++) {
    const t = i / 9;
    const px = length * t;
    const py = -length * 0.08 * 4 * t * (1 - t);
    for (const side of [-1, 1]) {
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px + width * 0.35, py + side * width * (1 - t * 0.6));
      g.lineTo(px + width * 0.12, py);
      g.closePath();
      g.fill();
    }
  }
  g.restore();
}

// The LOSI energy drink can, standing upright: a pink can with a palm and
// hibiscus print, the name in slanted black capitals down its face, a white
// lightning bolt through the O, and ENERGY DRINK at the foot. `w` and `h` are
// the can's size in pixels.
function drawLosiCan(g, w, h) {
  g.save();
  const x = -w / 2;
  const y = -h / 2;
  const rim = h * 0.035;
  // Body, shaded like a cylinder.
  const body = g.createLinearGradient(x, 0, x + w, 0);
  body.addColorStop(0, '#b80c82');
  body.addColorStop(0.18, SPONSOR.losiPink);
  body.addColorStop(0.55, '#ff3cc4');
  body.addColorStop(0.85, SPONSOR.losiPink);
  body.addColorStop(1, '#a00a72');
  g.fillStyle = body;
  roundRect(g, x, y + rim, w, h - 2 * rim, w * 0.06);
  g.fill();
  g.save();
  roundRect(g, x, y + rim, w, h - 2 * rim, w * 0.06);
  g.clip();
  // Print: darker magenta fronds and flowers.
  g.fillStyle = 'rgba(120, 8, 90, 0.55)';
  g.strokeStyle = 'rgba(120, 8, 90, 0.55)';
  const rand = seeded(11);
  for (let i = 0; i < 6; i++) {
    const fx = x + rand() * w;
    const fy = y + rim + rand() * (h - 2 * rim);
    frond(g, fx, fy, w * (0.35 + rand() * 0.25), rand() * Math.PI * 2, w * 0.06);
  }
  for (const [fx, fy] of [[0.22, 0.17], [0.8, 0.36], [0.2, 0.6], [0.78, 0.82]]) {
    flower(g, x + fx * w, y + fy * h, w * 0.13);
  }
  // LOSI, one slanted letter under the next, drifting left down the can.
  g.fillStyle = '#0b0b0b';
  const letters = ['L', 'O', 'S', 'I'];
  const step = (h * 0.74) / letters.length;
  const size = step * 1.12;
  letters.forEach((letter, i) => {
    const ly = y + h * 0.13 + step * (i + 0.5);
    const lx = w * (0.08 - i * 0.06);
    g.save();
    g.translate(lx, ly);
    // Wide, heavy and slanted, as on the can.
    g.transform(1.45, 0, -0.3, 1, 0, 0);
    g.font = `900 ${size}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(letter, 0, 0);
    g.restore();
  });
  // Lightning bolt across the O.
  const by = y + h * 0.13 + step * 1.5;
  g.save();
  g.translate(w * 0.02, by);
  g.rotate(-0.42);
  const b = w * 0.56;
  g.beginPath();
  g.moveTo(-b, b * 0.2);
  g.lineTo(-b * 0.02, -b * 0.12);
  g.lineTo(b * 0.02, b * 0.02);
  g.lineTo(b, -b * 0.22);
  g.lineTo(b * 0.02, b * 0.14);
  g.lineTo(-b * 0.02, 0);
  g.closePath();
  g.fillStyle = SPONSOR.losiPink;
  g.fill();
  g.lineWidth = w * 0.025;
  g.strokeStyle = '#ffffff';
  g.stroke();
  g.restore();
  // ENERGY DRINK along the foot.
  g.fillStyle = '#0b0b0b';
  label(g, 'ENERGY DRINK', 0, y + h * 0.915, h * 0.04, { maxWidth: w * 0.78 });
  g.restore();
  // Silver rims top and bottom.
  for (const ry of [y, y + h - rim * 1.4]) {
    const metal = g.createLinearGradient(x, 0, x + w, 0);
    metal.addColorStop(0, '#8d9096');
    metal.addColorStop(0.5, '#e4e6ea');
    metal.addColorStop(1, '#8d9096');
    g.fillStyle = metal;
    roundRect(g, x + w * 0.04, ry, w * 0.92, rim * 1.4, rim * 0.6);
    g.fill();
  }
  g.restore();
}

// The operator's sponsor artwork (assets/textures/arena/sponsors), loaded
// once and shared. Each file that fails to load is left out with a warning,
// and the mat keeps the drawn version of that mark.
const SPONSOR_FILES = { losi: 'losi-can.png', xtal: 'xtal.png', prism: 'prism-chat.png', brawl: 'brawl-ultra.png' };
let sponsorArt = null;
function loadSponsorArt() {
  if (sponsorArt) return sponsorArt;
  if (typeof Image === 'undefined') return (sponsorArt = Promise.resolve({}));
  sponsorArt = Promise.all(Object.entries(SPONSOR_FILES).map(([key, file]) => new Promise((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve([key, image]);
    image.onerror = () => {
      console.warn(`[arena] sponsor artwork ${file} did not load; the drawn mark stays`);
      resolve([key, null]);
    };
    image.src = new URL(`../../assets/textures/arena/sponsors/${file}`, import.meta.url).href;
  }))).then(Object.fromEntries);
  return sponsorArt;
}

// Draws an image centred on the origin, as large as fits `maxW` by `maxH`.
function placeImage(g, image, maxW, maxH) {
  const scale = Math.min(maxW / image.naturalWidth, maxH / image.naturalHeight);
  const w = image.naturalWidth * scale;
  const h = image.naturalHeight * scale;
  g.drawImage(image, -w / 2, -h / 2, w, h);
}

// ---------------------------------------------------------------------------
// Mat

// The fight surface, seen from above: canvas right is +X and canvas top is
// -Z, so the centre mark reads upright from the main camera side (+Z).
// `layout` is { span, redFlat, blueFlat } with span in metres.
// Inner octagon line, metres from the centre to a flat: about half the way
// to the fence, as on a broadcast mat.
const INNER = 2.4;

export function matArt(brand, layout) {
  const size = 2048;
  const [canvas, g] = canvasOf(size, size);
  const u = size / layout.span;
  const mid = size / 2;
  const colours = {
    main: hex(brand.ink), reverse: '#f1efe8', left: hex(brand.red), right: hex(brand.blue), accent: hex(brand.gold),
  };

  // Draws the whole mat; `images` holds the sponsor artwork that has loaded.
  const paint = (images) => {
    g.fillStyle = '#dcd9cf';
    g.fillRect(0, 0, size, size);

    // Faint scuffs, so the canvas does not look like a flat fill.
    const rand = seeded(5);
    for (let i = 0; i < 110; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = (0.2 + rand() * 0.7) * u;
      const tone = rand() < 0.7 ? '74,70,60' : '255,254,248';
      const shade = g.createRadialGradient(x, y, 0, x, y, r);
      shade.addColorStop(0, `rgba(${tone},0.055)`);
      shade.addColorStop(1, `rgba(${tone},0)`);
      g.fillStyle = shade;
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }

    // Runs `draw` at a point `radius` metres out on a flat. The artwork lies
    // along the fence with its top toward the centre of the mat, except on the
    // far side from the main cameras (-Z), where it is turned round so that the
    // whole mat reads the right way up on a broadcast shot.
    const onFlat = (flat, radius, draw) => {
      const angle = (flat * Math.PI) / 4;
      g.save();
      g.translate(mid, mid);
      g.rotate(angle);
      g.translate(radius * u, 0);
      g.rotate(Math.sin(angle) < -0.1 ? Math.PI / 2 : -Math.PI / 2);
      draw();
      g.restore();
    };

    // Coloured zone in front of each corner, from the inner line to the fence.
    const zoneInner = 3.5;
    const zone = (flat, colour, text) => {
      g.save();
      g.translate(mid, mid);
      g.rotate((flat * Math.PI) / 4);
      const half = (r) => r * Math.tan(Math.PI / 8) - 0.16;
      const r0 = zoneInner;
      const r1 = layout.span / 2 + 0.1;
      g.fillStyle = colour;
      g.beginPath();
      g.moveTo(r0 * u, -half(r0) * u);
      g.lineTo(r1 * u, -half(r1) * u);
      g.lineTo(r1 * u, half(r1) * u);
      g.lineTo(r0 * u, half(r0) * u);
      g.closePath();
      g.fill();
      g.restore();
      onFlat(flat, 3.98, () => {
        g.fillStyle = colours.reverse;
        label(g, text, 0, 0, 0.3 * u, { maxWidth: 2.3 * u });
        g.fillRect(-1.15 * u, 0.24 * u, 2.3 * u, 0.03 * u);
      });
    };
    zone(layout.redFlat, colours.left, 'RED CORNER');
    zone(layout.blueFlat, colours.right, 'BLUE CORNER');

    // Inner octagon: a heavy line with a fine one outside it.
    g.strokeStyle = colours.main;
    g.lineJoin = 'miter';
    g.lineWidth = 0.075 * u;
    octagonPath(g, mid, mid, INNER * u);
    g.stroke();
    g.lineWidth = 0.02 * u;
    octagonPath(g, mid, mid, (INNER + 0.15) * u);
    g.stroke();

    // Centre: the LOSI can standing upright, with the Cage Rivals wordmark
    // above it, the way a title sponsor's product sits under the league logo.
    // Canvas top is -Z, so both read upright from the main camera side (+Z).
    g.save();
    g.translate(mid, mid - 1.62 * u);
    drawMark(g, 'wordmark', u * 0.75, colours);
    g.restore();
    g.save();
    g.translate(mid, mid + 0.42 * u);
    if (images.losi) placeImage(g, images.losi, 1.6 * u, 3.2 * u);
    else drawLosiCan(g, 1.33 * u, 3.2 * u);
    g.restore();

    // Sponsor marks in the band between the inner line and the fence, one per
    // side, each sponsor twice. The corner flats keep their red and blue zones.
    // The operator's artwork is used when it has loaded, sized to the band
    // (up to 2.5 m along the fence and 0.85 m deep); the drawn version stands in until then.
    const band = [['xtal', drawXtal], ['prism', drawPrism], ['brawl', drawBrawl]];
    let next = 0;
    for (let flat = 0; flat < 8; flat++) {
      if (flat === layout.redFlat || flat === layout.blueFlat) continue;
      const [key, draw] = band[next++ % band.length];
      // XTAL is square, so it gets the band's full depth (about 1.05 m) to read as large as the wide marks.
      // Centred 3.55 m out, so even the tallest mark stays clear of the fence pads (which cover from about 4.35 m).
      const deep = key === 'xtal' ? 0.95 : 0.85;
      onFlat(flat, 3.55, () => (images[key] ? placeImage(g, images[key], 2.5 * u, deep * u) : draw(g, u)));
    }
    // RIVALS TV sits inside the line, either side of the can.
    for (const flat of [0, 4]) onFlat(flat, INNER - 0.62, () => drawMark(g, 'rivalsTv', u * 0.8, colours));

  };

  paint({});
  const texture = toTexture(canvas);
  // The sponsor artwork arrives a moment later; the mat is drawn again with it.
  loadSponsorArt().then((images) => {
    if (Object.values(images).some(Boolean)) {
      paint(images);
      texture.needsUpdate = true;
    }
  });
  return texture;
}

// ---------------------------------------------------------------------------
// LED boards

const srgbToLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

// Board colour as [css colour, luminance], dimmed if needed so that a white
// board is no brighter than about the brand gold and does not blow out.
function boardColour(colour) {
  const rgb = [(colour >> 16) & 255, (colour >> 8) & 255, colour & 255].map((v) => srgbToLinear(v / 255));
  const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  const scale = luminance > 0.6 ? 0.6 / luminance : 1;
  const out = rgb.map((v) => Math.round(linearToSrgb(v * scale) * 255));
  return [`rgb(${out[0]},${out[1]},${out[2]})`, luminance * scale];
}

// Splits a message over two lines at the space nearest its middle.
function twoLines(text) {
  const spaces = [...text].map((ch, i) => (ch === ' ' ? i : -1)).filter((i) => i > 0);
  if (!spaces.length) return [text];
  const cut = spaces.reduce((best, i) => (Math.abs(i - text.length / 2) < Math.abs(best - text.length / 2) ? i : best));
  return [text.slice(0, cut), text.slice(cut + 1)];
}

// One atlas holds four board faces, stacked: rows 0 and 1 are the full-width
// boards for even and odd sides, rows 2 and 3 the same messages laid out for
// a side whose middle is taken up by the gate steps.
// `layout` is { topWidth, bottomWidth, slope, gateHalf } in metres: a board is
// a trapezoid, narrower along its top edge.
export function createLedArt(layout) {
  const width = 2048;
  const rowHeight = 256;
  const [canvas, g] = canvasOf(width, rowHeight * 4);
  const texture = toTexture(canvas);
  const ux = width / layout.bottomWidth;
  const uy = rowHeight / layout.slope;
  const bezel = 0.022;
  const off = '#050506';

  function board(row, text, background, foreground, size, gate) {
    const top = row * rowHeight;
    g.save();
    g.beginPath();
    g.rect(0, top, width, rowHeight);
    g.clip();
    g.fillStyle = background;
    g.fillRect(0, top, width, rowHeight);
    // LED tiles look a little hotter square-on than toward their lower edge.
    const shade = g.createLinearGradient(0, top, 0, top + rowHeight);
    shade.addColorStop(0, 'rgba(255,255,255,0.1)');
    shade.addColorStop(0.4, 'rgba(255,255,255,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.24)');
    g.fillStyle = shade;
    g.fillRect(0, top, width, rowHeight);
    // Faint joins between the cabinets that make up a board.
    g.fillStyle = 'rgba(0,0,0,0.14)';
    for (let i = 1; i < 10; i++) g.fillRect(Math.round((i * width) / 10) - 1, top, 2, rowHeight);

    // Message. From here one unit is 1 / uy metres both ways.
    g.translate(width / 2, top + rowHeight / 2);
    g.save();
    g.scale(ux / uy, 1);
    g.fillStyle = foreground;
    const u = uy;
    if (gate) {
      const inner = layout.gateHalf + 0.12;
      const outer = layout.topWidth / 2 - 0.1;
      const lines = twoLines(text);
      for (const side of [-1, 1]) {
        lines.forEach((line, i) => {
          const y = (i - (lines.length - 1) / 2) * size * 0.86;
          label(g, line, side * ((inner + outer) / 2) * u, y, size, {
            maxWidth: (outer - inner) * u, italic: true, squeeze: 0.86,
          });
        });
      }
    } else {
      const { width: drawn } = label(g, text, 0, 0, size, {
        maxWidth: layout.topWidth * 0.7 * u, italic: true, squeeze: 0.86,
      });
      // Chevrons pointing in at the message from both ends.
      g.strokeStyle = foreground;
      g.lineWidth = 0.05 * u;
      g.lineCap = 'butt';
      g.lineJoin = 'miter';
      const reach = 0.15 * u;
      for (const side of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          const x = side * (drawn / 2 + (0.3 + i * 0.16) * u);
          if (Math.abs(x) > (layout.topWidth / 2 - 0.2) * u) continue;
          g.globalAlpha = 1 - i * 0.28;
          g.beginPath();
          g.moveTo(x + side * reach * 0.6, -reach);
          g.lineTo(x, 0);
          g.lineTo(x + side * reach * 0.6, reach);
          g.stroke();
        }
      }
      g.globalAlpha = 1;
    }
    g.restore();

    // Unlit frame: outside the trapezoid, its edges, and the gap for the steps.
    const halfTop = (layout.topWidth / 2) * ux;
    const y0 = -rowHeight / 2;
    const y1 = rowHeight / 2;
    g.fillStyle = off;
    g.strokeStyle = off;
    g.lineWidth = bezel * ux * 2;
    g.lineJoin = 'miter';
    for (const side of [-1, 1]) {
      g.beginPath();
      g.moveTo(side * halfTop, y0);
      g.lineTo(side * (width / 2 + 40), y0);
      g.lineTo(side * (width / 2 + 40), y1);
      g.lineTo((side * width) / 2, y1);
      g.closePath();
      g.fill();
      g.stroke();
    }
    g.fillRect(-width / 2, y0, width, bezel * uy);
    g.fillRect(-width / 2, y1 - bezel * uy * 1.2, width, bezel * uy * 1.2);
    if (gate) {
      const half = (layout.gateHalf + bezel) * ux;
      g.fillRect(-half, y0, half * 2, rowHeight);
    }
    g.restore();
  }

  // Largest letter size, in pixels, at which every message fits its box.
  function fit(lines, maxWidth, maxSize) {
    let size = maxSize;
    for (const line of lines) {
      const w = widthOf(g, line, maxSize, true) * 0.86;
      if (w > maxWidth) size = Math.min(size, (maxSize * maxWidth) / w);
    }
    return size;
  }

  // `messages` is one or two strings; with two, the sides alternate.
  function draw(messages, colour) {
    const [background, luminance] = boardColour(colour);
    const foreground = luminance > 0.2 ? '#07080b' : '#d9d9d6';
    const pair = [messages[0], messages[1] ?? messages[0]];
    const fullSize = fit(pair, layout.topWidth * 0.7 * uy, layout.slope * 0.8 * uy);
    const gateWidth = layout.topWidth / 2 - layout.gateHalf - 0.22;
    const gateSize = fit(pair.flatMap(twoLines), gateWidth * uy, layout.slope * 0.46 * uy);
    pair.forEach((text, i) => {
      board(i, text, background, foreground, fullSize, false);
      board(2 + i, text, background, foreground, gateSize, true);
    });
    texture.needsUpdate = true;
  }

  // UV limits of a row: v runs from the board's lower edge to its top edge.
  const row = (index) => ({ v0: 1 - (index + 1) / 4 + 1 / 1024, v1: 1 - index / 4 - 1 / 1024 });

  return { texture, draw, row };
}

// ---------------------------------------------------------------------------
// Platform: skirt, apron, steps and kick plate, on one atlas

// `layout` is { skirtWidth, skirtHeight, stepRun, stepRise, stepHeight } in metres:
// the steps' side panel is stepRun long, stepHeight tall at the platform end
// and stepRise tall at the foot.
export function deckArt(brand, layout) {
  const [canvas, g] = canvasOf(2048, 1024);
  const ink = hex(brand.ink);
  const colours = {
    main: '#eceae4', reverse: ink, left: hex(brand.red), right: hex(brand.blue), accent: hex(brand.gold),
  };
  g.fillStyle = '#0c0d11';
  g.fillRect(0, 0, 2048, 1024);
  const rand = seeded(23);

  // Skirt: three panels a side with visible joins and fixings, a coloured
  // pinstripe under the LED board, and a mark on each panel.
  const skirtRow = 192;
  const skirt = (index, accent, marks, plate) => {
    const inks = plate ? { ...colours, plate } : colours;
    const top = index * skirtRow;
    const ux = 2048 / layout.skirtWidth;
    const u = skirtRow / layout.skirtHeight;
    g.save();
    g.beginPath();
    g.rect(0, top, 2048, skirtRow);
    g.clip();
    const fill = g.createLinearGradient(0, top, 0, top + skirtRow);
    fill.addColorStop(0, '#0b0c10');
    fill.addColorStop(0.3, '#14161b');
    fill.addColorStop(1, '#0e0f13');
    g.fillStyle = fill;
    g.fillRect(0, top, 2048, skirtRow);
    g.fillStyle = accent;
    g.fillRect(0, top + 0.05 * u, 2048, 0.028 * u);
    const panel = 2048 / 3;
    for (let i = 0; i < 3; i++) {
      g.save();
      g.translate(panel * (i + 0.5), top + skirtRow * 0.56);
      g.scale(ux / u, 1);
      drawMark(g, marks[i], u * 0.62, inks);
      g.restore();
      // Fixings in the corners of the panel.
      for (const fx of [0.06, layout.skirtWidth / 3 - 0.06]) {
        for (const fy of [0.13, layout.skirtHeight - 0.05]) {
          const x = panel * i + fx * ux;
          const y = top + fy * u;
          g.fillStyle = '#04050699';
          g.beginPath();
          g.ellipse(x + 1, y + 1.5, 0.014 * ux, 0.014 * u, 0, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = '#7c8088';
          g.beginPath();
          g.ellipse(x, y, 0.011 * ux, 0.011 * u, 0, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    // Joins: a dark gap with a lit edge beside it.
    for (let i = 0; i <= 3; i++) {
      const x = Math.round(panel * i);
      g.fillStyle = '#020203';
      g.fillRect(x - 3, top, 6, skirtRow);
      g.fillStyle = '#2b2e36';
      g.fillRect(x + 3, top, 2, skirtRow);
      g.fillRect(x - 5, top, 2, skirtRow);
    }
    g.restore();
    return region(canvas, 0, top, 2048, skirtRow);
  };
  const regions = {
    skirtPlain: skirt(0, colours.accent, ['fightNight', 'wordmark', 'rivalsTv']),
    skirtRed: skirt(1, colours.left, ['mainEvent', 'wordmark', 'mainEvent'], colours.left),
    skirtBlue: skirt(2, colours.right, ['mainEvent', 'wordmark', 'mainEvent'], colours.right),
    skirtGate: skirt(3, colours.accent, ['wordmark', 'fightNight', 'wordmark']),
  };

  // Apron: dark canvas with a pale safety line near the outer edge (top of
  // the region is the outer edge).
  const apronTop = 768;
  g.fillStyle = '#1a1b20';
  g.fillRect(0, apronTop, 1024, 256);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.12)';
    g.fillRect(rand() * 1024, apronTop + rand() * 256, 1 + rand() * 3, 1 + rand() * 2);
  }
  g.fillStyle = '#8f9299';
  g.fillRect(0, apronTop + 22, 1024, 7);
  g.fillStyle = '#08090b';
  g.fillRect(0, apronTop, 1024, 8);
  regions.apron = region(canvas, 0, apronTop, 1024, 256);

  // Side panel of the steps: the region's left edge is the platform end and
  // its bottom edge is the floor. The top edge follows the pitch of the steps.
  const sideX = 1024;
  const sideW = 512;
  const sideH = 256;
  g.save();
  g.beginPath();
  g.rect(sideX, apronTop, sideW, sideH);
  g.clip();
  g.fillStyle = '#101116';
  g.fillRect(sideX, apronTop, sideW, sideH);
  const dropPx = sideH * (1 - layout.stepRise / layout.stepHeight);
  g.strokeStyle = colours.accent;
  g.lineWidth = 9;
  g.beginPath();
  g.moveTo(sideX - 20, apronTop + 30 - (20 * dropPx) / sideW);
  g.lineTo(sideX + sideW + 20, apronTop + 30 + dropPx + (20 * dropPx) / sideW);
  g.stroke();
  // The emblem sits clear of the platform, which hides the panel's first third.
  g.translate(sideX + sideW * 0.6, apronTop + sideH * 0.76);
  g.scale((sideW / layout.stepRun) / (sideH / layout.stepHeight), 1);
  drawEmblem(g, 0, 0, sideH * 0.17, colours.left, colours.right, colours.main);
  g.restore();
  regions.stepSide = region(canvas, sideX, apronTop, sideW, sideH);

  // Tread: ribbed black rubber, ribs running across the step.
  const treadX = 1536;
  for (let y = 0; y < 256; y += 16) {
    g.fillStyle = '#34363d';
    g.fillRect(treadX, apronTop + y, 256, 9);
    g.fillStyle = '#15161a';
    g.fillRect(treadX, apronTop + y + 9, 256, 7);
  }
  regions.tread = region(canvas, treadX, apronTop, 256, 256);

  // Kick plate: dark brushed metal with scuffs.
  const kickX = 1792;
  g.fillStyle = '#2a2c32';
  g.fillRect(kickX, apronTop, 256, 128);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.16)';
    g.fillRect(kickX + rand() * 256, apronTop + rand() * 128, 20 + rand() * 90, 1 + rand() * 2);
  }
  g.fillStyle = '#4b4e57';
  g.fillRect(kickX, apronTop, 256, 10);
  regions.kick = region(canvas, kickX, apronTop, 256, 128, 4);

  // Plain dark paint for faces that carry no artwork.
  regions.plain = region(canvas, kickX, apronTop + 128, 256, 128, 16);

  return { texture: toTexture(canvas), regions };
}

// ---------------------------------------------------------------------------
// Marks printed on the pads

// White and gold print on a clear ground. The colour and the coverage are
// kept on separate canvases so that filtering does not darken the edges.
// `layout` is { post: [length, width], rail: [length, height] } in metres.
export function padMarkArt(brand, layout) {
  const [colour, gc] = canvasOf(1024, 1024);
  const [cover, ga] = canvasOf(1024, 1024);
  const white = '#f3f2ee';
  const gold = hex(brand.gold);
  gc.fillStyle = white;
  gc.fillRect(0, 0, 1024, 1024);
  ga.fillStyle = '#000';
  ga.fillRect(0, 0, 1024, 1024);

  const postRow = 168;
  const railRow = 104;
  const regions = { post: [], rail: [] };

  // Draws the same artwork on both canvases. On the colour canvas a row is
  // first flooded with the accent where the art uses it.
  const print = (top, height, metres, art) => {
    for (const [g, isCover] of [[gc, false], [ga, true]]) {
      g.save();
      g.beginPath();
      g.rect(0, top, 1024, height);
      g.clip();
      g.translate(512, top + height / 2);
      art(g, 1024 / metres, isCover ? () => '#fff' : (c) => c, isCover);
      g.restore();
    }
    return region(colour, 0, top, 1024, height, 1);
  };
  // Fills a box with the accent on the colour canvas only, so gold print
  // drawn over it on the coverage canvas keeps clean edges.
  const flood = (g, isCover, x, y, w, h) => {
    if (isCover) return;
    g.fillStyle = gold;
    g.fillRect(x, y, w, h);
  };

  const monoEmblem = (g, x, r) => drawEmblem(g, x, 0, r, g.fillStyle, g.fillStyle, g.fillStyle);
  const postArt = [
    (g, u, ink) => {
      g.fillStyle = ink(white);
      const size = 0.135 * u;
      const r = 0.085 * u;
      const text = Math.min(widthOf(g, 'CAGE RIVALS', size), layout.post[0] * u - 2.6 * r - 16);
      const total = 2 * r + 0.04 * u + text;
      monoEmblem(g, -total / 2 + r, r);
      label(g, 'CAGE RIVALS', -total / 2 + 2 * r + 0.04 * u, 0, size, { maxWidth: text, align: 'left' });
    },
    (g, u, ink, isCover) => {
      const size = 0.14 * u;
      const text = widthOf(g, 'RIVALS', size);
      const box = 0.3 * u;
      const total = text + 0.04 * u + box;
      g.fillStyle = ink(white);
      label(g, 'RIVALS', -total / 2, 0, size, { align: 'left' });
      flood(g, isCover, total / 2 - box - 6, -postRow / 2, box + 12, postRow);
      g.fillStyle = ink(gold);
      label(g, 'TV', total / 2 - box / 2, 0, size, { maxWidth: box });
    },
    (g, u, ink, isCover) => {
      const size = 0.13 * u;
      g.fillStyle = ink(white);
      const { width } = label(g, 'FIGHT NIGHT', 0, 0, size, { maxWidth: (layout.post[0] - 0.24) * u, italic: true });
      for (const side of [-1, 1]) {
        const x = side * (width / 2 + 0.035 * u);
        flood(g, isCover, Math.min(x, x + side * 0.08 * u) - 4, -postRow / 2, 0.08 * u + 8, postRow);
        g.fillStyle = ink(gold);
        g.fillRect(Math.min(x, x + side * 0.07 * u), -0.02 * u, 0.07 * u, 0.04 * u);
      }
    },
    (g, u, ink, isCover) => {
      flood(g, isCover, -512, -postRow / 2, 1024, postRow);
      g.fillStyle = ink(gold);
      label(g, 'MAIN EVENT', 0, 0, 0.135 * u, { maxWidth: (layout.post[0] - 0.08) * u });
    },
  ];
  postArt.forEach((art, i) => regions.post.push(print(i * postRow, postRow, layout.post[0], art)));

  const railArt = [
    (g, u, ink) => {
      g.fillStyle = ink(white);
      const size = 0.092 * u;
      const r = 0.042 * u;
      const text = widthOf(g, 'CAGE RIVALS', size);
      const total = 2 * r + 0.03 * u + text;
      monoEmblem(g, -total / 2 + r, r);
      label(g, 'CAGE RIVALS', -total / 2 + 2 * r + 0.03 * u, 0, size, { align: 'left' });
    },
    (g, u, ink, isCover) => {
      flood(g, isCover, -512, -railRow / 2, 1024, railRow);
      g.fillStyle = ink(gold);
      label(g, 'FIGHT NIGHT', 0, 0, 0.092 * u, { italic: true });
    },
    (g, u, ink, isCover) => {
      const size = 0.092 * u;
      const text = widthOf(g, 'RIVALS', size);
      const box = 0.19 * u;
      const total = text + 0.03 * u + box;
      g.fillStyle = ink(white);
      label(g, 'RIVALS', -total / 2, 0, size, { align: 'left' });
      flood(g, isCover, total / 2 - box - 6, -railRow / 2, box + 12, railRow);
      g.fillStyle = ink(gold);
      label(g, 'TV', total / 2 - box / 2, 0, size, { maxWidth: box });
    },
  ];
  const railTop = postArt.length * postRow;
  railArt.forEach((art, i) => regions.rail.push(print(railTop + i * railRow, railRow, layout.rail[0], art)));

  return { map: toTexture(colour), alphaMap: toTexture(cover, { colour: false }), regions };
}

// ---------------------------------------------------------------------------
// Chain link

// One diamond of black coated chain link per tile. Coverage is its own
// texture, so its smaller mip levels settle to an even veil at a distance
// instead of flickering, and the wire colour does not darken toward the edges.
export const CHAIN_LINK_PITCH = 0.085; // metres per tile, corner to corner of a diamond

export function chainLinkArt() {
  const size = 128;
  const [colour, gc] = canvasOf(size, size);
  const [cover, ga] = canvasOf(size, size);
  const wire = (4.8 / (CHAIN_LINK_PITCH * 1000)) * size; // 4.8 mm coated wire
  const h = size / 2;

  gc.fillStyle = '#18191d';
  gc.fillRect(0, 0, size, size);
  ga.fillStyle = '#000';
  ga.fillRect(0, 0, size, size);

  // The two wire directions, each drawn past the tile so the edges match up.
  const rising = [[-h, size, h, 0], [0, size + h, size + h, 0]];
  const falling = [[-h, 0, h, size], [0, -h, size + h, size]];
  const stroke = (g, lines, style, lineWidth, dx = 0, dy = 0) => {
    g.strokeStyle = style;
    g.lineWidth = lineWidth;
    g.lineCap = 'butt';
    for (const [x0, y0, x1, y1] of lines) {
      g.beginPath();
      g.moveTo(x0 + dx, y0 + dy);
      g.lineTo(x1 + dx, y1 + dy);
      g.stroke();
    }
  };
  stroke(ga, rising, '#fff', wire);
  stroke(ga, falling, '#fff', wire);
  // Sheen along the upper side of each wire; the falling wires sit on top.
  stroke(gc, rising, '#0e0f12', wire);
  stroke(gc, rising, '#3f424a', wire * 0.34, -1.2, -1.2);
  stroke(gc, falling, '#101114', wire);
  stroke(gc, falling, '#5a5e68', wire * 0.34, 1.2, -1.2);

  // Knuckles where neighbouring wires hook round each other.
  for (const [x, y] of [[0, h], [size, h], [h, 0], [h, size]]) {
    ga.fillStyle = '#fff';
    ga.beginPath();
    ga.ellipse(x, y, wire * 0.62, wire * 1.05, 0, 0, Math.PI * 2);
    ga.fill();
    gc.fillStyle = '#121317';
    gc.beginPath();
    gc.ellipse(x, y, wire * 0.62, wire * 1.05, 0, 0, Math.PI * 2);
    gc.fill();
    gc.fillStyle = '#4a4d56';
    gc.beginPath();
    gc.ellipse(x - 1, y - 2, wire * 0.2, wire * 0.5, 0, 0, Math.PI * 2);
    gc.fill();
  }

  // Coverage gets hand-made mip levels. While a diamond is several pixels
  // wide the mesh is kept; once it is about four pixels or less the level is
  // the plain average, so a distant fence is an even veil with nothing left
  // to crawl or beat against the pixel grid.
  const base = ga.getImageData(0, 0, size, size).data;
  let mean = 0;
  for (let i = 0; i < base.length; i += 4) mean += base[i] / (size * size);
  const levels = [cover];
  for (let s = size / 2; s >= 1; s /= 2) {
    const [level, gl] = canvasOf(s, s);
    const image = gl.createImageData(s, s);
    const block = size / s;
    const flatten = s >= 16 ? 0 : s === 8 ? 0.5 : 1;
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        let sum = 0;
        for (let by = 0; by < block; by++) {
          for (let bx = 0; bx < block; bx++) sum += base[((y * block + by) * size + x * block + bx) * 4];
        }
        const value = sum / (block * block);
        const o = (y * s + x) * 4;
        image.data[o] = image.data[o + 1] = image.data[o + 2] = value + (mean - value) * flatten;
        image.data[o + 3] = 255;
      }
    }
    gl.putImageData(image, 0, 0);
    levels.push(level);
  }
  const alphaMap = toTexture(cover, { colour: false, repeat: true });
  alphaMap.mipmaps = levels;
  alphaMap.generateMipmaps = false;

  return { map: toTexture(colour, { repeat: true }), alphaMap };
}
