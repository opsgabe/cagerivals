// Ringside working area: the commentary desk, judges' and officials' tables,
// press and production tables, the raised and floor-level broadcast cameras,
// and the small things that ground them (cables, cases, stools).
//
// Contract:
//   buildRingside(cfg, mats) returns { group, stations, glow }.
//   `stations` lists every place a person belongs, for people.js:
//     { id, role, pose: 'seated' | 'standing', x, y, z, yaw, deskId?, equipment?, headset?, duty?, seatHeight? }
//   For a seated station (x, y, z) is the floor point under the chair and y
//   is the floor height; for a standing station it is where the feet go.
//   `yaw` turns local +Z to the way the person faces.
//   `equipment` is 'headset' where a headset is modelled at the head position
//   and 'camera' where a standing person's hands belong on a camera's two
//   handles, or a seated photographer holds a stills camera. `duty` tells the
//   officials apart. `seatHeight` is given where the seat is a stool rather
//   than a chair from chairs.js (it is the same height).
//   `glow` holds the one glowing material (screens, clocks and lamps).
//
// The headsets are one InstancedMesh named 'ringside-headsets'. A station that
// has one carries `headset`, its instance index, so it can be hidden or moved
// if the station is left empty. Camera operators wear one as well. The chairs
// are one InstancedMesh named 'ringside-chairs', in the order of the seated
// desk stations.

import * as THREE from 'three';
import { BRAND } from './arena-config.js';
import { BODY } from './body-contract.js';
import { CHAIR, createChairs } from './chairs.js';
import { cameraPlatformLayout, deskLayout, sidePoint, walkoutAisle, yawToCage } from './floor-layout.js';
import {
  CAMERA_RIG, addAirHorn, addBell, addBottle, addBroadcastCamera, addCase, addClock, addCup, addDeskMic,
  addLaptop, addMedicalBag, addMonitor, addNotes, addPlacard, addStillCamera, addStool, addTalkbackUnit, box,
  createRingsideKit, cyl, headsetGeometry, profile, roundBox,
} from './ringside-props.js';

// Desk tops sit just under the height of a seated person's resting hands.
const TOP = BODY.seated.deskHandHeight - 0.01;
// Top of the event-floor covering: flat things lie on it rather than in it.
const FLOOR = 0.012;
// Where things stand that have no place in the config. Angles are degrees
// round the cage, distances are metres from its centre.
const PLAN = {
  // Floor cameras: in the gap between the press table and the judge's desk on
  // the two sides without a gate, square on to a fence panel so no post is in
  // the way, behind the working aisle.
  floorCameras: [{ angle: 0, distance: 7.6, along: 0.65 }, { angle: 180, distance: 7.6, along: 0.65 }],
  floorCameraTilt: -0.06, // looks slightly up, through the fence at the fighters
  // Looks down just enough for the lens axis to pass over the near top rail
  // and reach chest height at the far side of the cage.
  platformCameraTilt: 0.06,
  platformCameraForward: 0.2, // tripod centre, ahead of the deck centre
  gateGuard: { distance: 7.0, along: 1.5 }, // either side of a gate's steps
  aisleGuard: { distance: 10.3, along: 1.75 }, // where the walkout aisle leaves ringside
  gateOfficial: { distance: 8.0, along: -1.6 }, // behind the guard at the second gate
  stools: { distance: 7.4, along: [-0.95, 0, 0.95], occupied: [0, 2] },
};

// A point given in a holder's own coordinates, as a floor position.
function place(origin, lx, lz) {
  const sin = Math.sin(origin.yaw);
  const cos = Math.cos(origin.yaw);
  return { x: origin.x + cos * lx + sin * lz, z: origin.z - sin * lx + cos * lz };
}

// ---------------------------------------------------------------------------
// Desks. Each is built in its own frame: +X along the desk, +Z toward the
// cage, people on the -Z side. `seats` are the chairs' positions along X.

// Broadcast desk: a branded front that rises above the top to hide a row of
// low monitors, with a microphone, talkback box, notes and water per seat.
function commentaryDesk(kit, d, length, seats) {
  const { deskTop, steel, plastic } = kit.mats;
  const half = length / 2;
  const fasciaTop = 0.9;
  kit.add(d, roundBox(length, 0.04, 0.79, 0.03, 'y'), deskTop, 0, TOP - 0.02, -0.025);
  kit.add(d, box(length, fasciaTop - 0.08, 0.03), deskTop, 0, (fasciaTop + 0.08) / 2, 0.38);
  const printWidth = length - 0.06;
  kit.print(d, 'commentary', printWidth, (printWidth * 426) / 2048, 0, 0.485, 0.3965);
  kit.add(d, box(length - 0.04, 0.012, 0.006), 'glow:gold', 0, 0.878, 0.397);
  kit.add(d, roundBox(length + 0.02, 0.026, 0.11, 0.008, 'x'), deskTop, 0, fasciaTop + 0.013, 0.345);
  kit.add(d, box(length - 0.08, 0.08, 0.05), plastic, 0, 0.04, 0.355);
  // End panels and a divider between seats, all set back clear of knees.
  for (const side of [-1, 1]) {
    kit.add(d, box(0.03, TOP - 0.04, 0.5), deskTop, side * (half - 0.015), (TOP - 0.04) / 2, 0.13);
  }
  for (let i = 1; i < seats.length; i++) {
    kit.add(d, box(0.025, TOP - 0.04, 0.36), deskTop, (seats[i - 1] + seats[i]) / 2, (TOP - 0.04) / 2, 0.185);
  }
  // Cable tray under the top; every lead on the desk runs back to it.
  kit.add(d, box(length - 0.2, 0.05, 0.1), steel, 0, 0.61, 0.3);
  seats.forEach((s, i) => {
    addMonitor(kit, d, { x: s, y: TOP, z: 0.08, tilt: 0.85, screen: i % 2 ? 'feedB' : 'feedA' });
    addNotes(kit, d, i % 2 ? 'notesB' : 'notesA', s - 0.03, TOP, -0.22, (i - 1) * 0.12 + 0.05);
    addDeskMic(kit, d, s + 0.37, TOP, 0.05);
    addTalkbackUnit(kit, d, s - 0.38, TOP, 0.1);
    addBottle(kit, d, s - 0.45, TOP, -0.17);
    kit.rod(d, plastic, s - 0.38, TOP + 0.005, 0.15, s - 0.38, TOP + 0.005, 0.362, 0.005, 5);
    kit.rod(d, plastic, s + 0.37, TOP + 0.005, 0.09, s + 0.37, TOP + 0.005, 0.362, 0.005, 5);
  });
  // The loom leaves the tray at the +X end and drops to the floor.
  kit.rod(d, plastic, half - 0.08, 0.6, 0.3, half - 0.08, FLOOR, 0.3, 0.014, 6);
}

// Scoring desk for one judge: solid sides and a raised lip so the card
// cannot be read from the next seat.
function judgeDesk(kit, d, length) {
  const { deskTop } = kit.mats;
  const half = length / 2;
  const lip = 0.87;
  kit.add(d, roundBox(length - 0.05, 0.04, 0.79, 0.02, 'y'), deskTop, 0, TOP - 0.02, -0.025);
  kit.add(d, box(length, lip - 0.03, 0.03), deskTop, 0, (lip + 0.03) / 2, 0.38);
  kit.print(d, 'judge', 1.2, 0.555, 0, 0.45, 0.3965);
  kit.add(d, box(length + 0.004, 0.014, 0.036), 'gold', 0, lip + 0.006, 0.38);
  const wing = profile([[0.365, TOP - 0.01], [0.365, lip], [-0.12, TOP - 0.01]], 0.03);
  for (const side of [-1, 1]) {
    const x = side * (half - 0.015);
    kit.add(d, box(0.03, TOP - 0.01, 0.76), deskTop, x, (TOP - 0.01) / 2, -0.015);
    kit.add(d, wing, deskTop, x, 0, 0);
  }
  // Clipboard with the scorecard, spare cards, a small monitor and a name card.
  kit.add(d, roundBox(0.24, 0.006, 0.33, 0.01, 'y'), 'charcoal', -0.02, TOP + 0.003, -0.2, 0, 0.06, 0);
  kit.add(d, box(0.09, 0.012, 0.02), 'chrome', -0.03, TOP + 0.012, -0.05, 0, 0.06, 0);
  kit.flat(d, 'scorecard', 0.21, 0.297, -0.02, TOP + 0.0075, -0.2, 0.06);
  kit.rod(d, 'blue', 0.13, TOP + 0.006, -0.27, 0.17, TOP + 0.006, -0.14, 0.005, 6);
  kit.add(d, box(0.21, 0.014, 0.297), 'paper', -0.42, TOP + 0.007, -0.14, 0, -0.1, 0);
  kit.flat(d, 'scorecard', 0.21, 0.297, -0.42, TOP + 0.0155, -0.14, -0.1);
  addMonitor(kit, d, { x: 0.28, y: TOP, z: 0.1, width: 0.32, tilt: 0.7, yaw: Math.PI - 0.25 });
  addPlacard(kit, d, 'placardJudge', -0.36, TOP, 0.24);
  addBottle(kit, d, 0.52, TOP, -0.2);
}

// Long table under a fitted cloth with a banner on the front.
function clothTable(kit, d, length) {
  const { cloth, steel } = kit.mats;
  const half = length / 2;
  kit.add(d, roundBox(length, 0.03, 0.8, 0.02, 'y'), cloth, 0, TOP - 0.015, -0.01);
  kit.add(d, box(length - 0.01, 0.7, 0.012), cloth, 0, 0.38, 0.383);
  for (const side of [-1, 1]) {
    kit.add(d, box(0.012, 0.7, 0.78), cloth, side * (half - 0.007), 0.38, -0.012);
    for (const z of [-0.33, 0.33]) kit.rod(d, steel, side * (half - 0.1), 0, z, side * (half - 0.1), TOP - 0.03, z, 0.016);
  }
  kit.rod(d, steel, -half + 0.1, TOP - 0.06, -0.33, half - 0.1, TOP - 0.06, -0.33, 0.012, 6);
}

// Officials: the timekeeper with bell, clock and horn, the commission's
// paperwork, and the doctor's bag and towels.
function officialsTable(kit, d, length, seats) {
  clothTable(kit, d, length);
  kit.print(d, 'officials', 2.0, 0.5, 0, 0.4, 0.3895);
  const [time, commission, doctor] = seats;

  addBell(kit, d, time - 0.36, TOP, 0.1);
  addClock(kit, d, time + 0.08, TOP, 0.2);
  addAirHorn(kit, d, time + 0.43, TOP, 0.12);
  addPlacard(kit, d, 'placardTimekeeper', time - 0.32, TOP, 0.32);
  addNotes(kit, d, 'notesA', time + 0.02, TOP, -0.2, -0.08);
  kit.add(d, cyl(0.028, 0.028, 0.012, 12), 'chrome', time + 0.3, TOP + 0.006, -0.2);

  addLaptop(kit, d, { x: commission, y: TOP, z: -0.02, screen: 'laptopDoc' });
  kit.add(d, roundBox(0.26, 0.055, 0.31, 0.012, 'y'), 'blue', commission - 0.36, TOP + 0.0275, -0.1, 0, 0.15, 0);
  kit.add(d, box(0.24, 0.045, 0.3), 'paper', commission - 0.352, TOP + 0.0275, -0.098, 0, 0.15, 0);
  kit.flat(d, 'notesB', 0.21, 0.297, commission + 0.36, TOP + 0.0015, -0.16, -0.2);
  addPlacard(kit, d, 'placardCommission', commission, TOP, 0.3);
  addBottle(kit, d, commission + 0.5, TOP, 0.12);

  addMedicalBag(kit, d, doctor + 0.26, TOP, 0.14, -0.12);
  kit.add(d, roundBox(0.26, 0.035, 0.18, 0.015, 'y'), 'towel', doctor - 0.34, TOP + 0.0175, -0.05);
  kit.add(d, roundBox(0.25, 0.035, 0.17, 0.015, 'y'), 'towel', doctor - 0.335, TOP + 0.0525, -0.045, 0, 0.06, 0);
  kit.add(d, box(0.22, 0.07, 0.12), 'ice', doctor - 0.02, TOP + 0.035, -0.18, 0, 0.2, 0);
  addPlacard(kit, d, 'placardDoctor', doctor - 0.3, TOP, 0.3);
  addBottle(kit, d, doctor + 0.52, TOP, -0.14);
}

// Press row: a bare folding table with a cloth runner over the front edge,
// laptops, a long-lens camera, coffee and a shared power strip.
function pressTable(kit, d, length, seats) {
  const { steel, plastic } = kit.mats;
  kit.add(d, roundBox(length, 0.03, 0.76, 0.025, 'y'), 'laminate', 0, TOP - 0.015, -0.02);
  kit.add(d, box(length - 0.1, 0.05, 0.03), steel, 0, TOP - 0.055, -0.33);
  kit.add(d, box(length - 0.1, 0.05, 0.03), steel, 0, TOP - 0.055, 0.29);
  for (const side of [-1, 1]) {
    // Folding leg frame: two uprights, a floor bar and a stay to the top.
    const x = side * (length / 2 - 0.28);
    for (const z of [-0.3, 0.26]) kit.rod(d, steel, x, TOP - 0.03, z, x, 0.02, z, 0.014);
    kit.rod(d, steel, x, 0.02, -0.34, x, 0.02, 0.3, 0.014);
    kit.rod(d, steel, x, 0.2, -0.3, x, 0.2, 0.26, 0.01, 6);
    kit.rod(d, steel, x, 0.3, -0.02, x - side * 0.4, TOP - 0.04, -0.02, 0.009, 6);
  }
  const runner = length - 0.4;
  kit.add(d, box(runner, 0.004, 0.3), 'black', 0, TOP + 0.002, 0.21);
  kit.add(d, box(runner, 0.34, 0.004), 'black', 0, TOP - 0.166, 0.362);
  kit.print(d, 'press', runner - 0.04, ((runner - 0.04) * 192) / 1408, 0, TOP - 0.17, 0.3645);

  seats.forEach((s, i) => {
    addLaptop(kit, d, { x: s - 0.05, y: TOP, z: -0.08, turn: i ? -0.1 : 0.08, screen: i ? 'laptopPhotos' : 'laptopDoc' });
    addCup(kit, d, s + 0.3, TOP, -0.22 + i * 0.1);
    // Charger lead: across the top, under the runner and down to the strip on the floor.
    kit.rod(d, plastic, s - 0.05, TOP + 0.005, 0.03, s * 0.6, TOP + 0.005, 0.066, 0.004, 5);
    kit.cable(d, [
      [s * 0.6, TOP - 0.04, 0.3], [s * 0.5, 0.4, 0.26], [s * 0.2, 0.05, 0.14], [s * 0.1, FLOOR + 0.03, 0.1],
    ], 0.005);
  });
  addStillCamera(kit, d, seats[seats.length - 1] + 0.36, TOP, 0.0, -0.25);
  kit.flat(d, 'notesA', 0.21, 0.297, seats[0] - 0.38, TOP + 0.0015, -0.16, 0.25);
  kit.rod(d, 'red', seats[0] - 0.3, TOP + 0.006, -0.28, seats[0] - 0.27, TOP + 0.006, -0.15, 0.005, 6);
  kit.add(d, roundBox(0.34, 0.035, 0.06, 0.008, 'y'), 'white', 0, FLOOR + 0.0175, 0.1);
  kit.add(d, box(0.012, 0.004, 0.012), 'glow:tally', 0.14, FLOOR + 0.036, 0.1);
}

// Production: a top across two flight cases, with upright monitors, a
// vision mixer, a sound desk and an equipment rack between the cases.
function productionDesk(kit, d, length, seats) {
  const { deskTop, plastic } = kit.mats;
  kit.add(d, roundBox(length, 0.04, 0.8, 0.02, 'y'), deskTop, 0, TOP - 0.02, -0.01);
  for (const side of [-1, 1]) {
    const x = side * (length / 2 - 0.34);
    addCase(kit, d, 0.6, 0.64, 0.6, x, 0.07, 0.06);
    for (const [cx, cz] of [[-0.24, -0.24], [0.24, -0.24], [-0.24, 0.24], [0.24, 0.24]]) {
      kit.add(d, cyl(0.035, 0.035, 0.03, 10), 'rubber', x + cx, 0.035, 0.06 + cz, 0, 0, Math.PI / 2);
      kit.add(d, box(0.05, 0.02, 0.06), 'silver', x + cx, 0.065, 0.06 + cz);
    }
  }
  // Rack between the cases, its lamps toward the operators, and a branded
  // panel toward the cage.
  kit.add(d, box(0.56, 0.56, 0.5), 'charcoal', 0, 0.4, 0.1);
  for (let unit = 0; unit < 4; unit++) {
    const y = 0.2 + unit * 0.13;
    if (unit % 2) kit.print(d, 'switcher', 0.5, 0.11, 0, y, -0.1515, 0, Math.PI, 0);
    else kit.screen(d, 'rackLeds', 0.5, 0.11, 0, y, -0.1515, 0, Math.PI, 0);
  }
  kit.add(d, box(0.58, 0.6, 0.02), deskTop, 0, 0.4, 0.35);
  kit.print(d, 'rivalsTv', 0.56, 0.14, 0, 0.5, 0.3615);

  seats.forEach((s, i) => {
    addMonitor(kit, d, {
      x: s, y: TOP, z: 0.22, width: 0.52, tilt: 0.14, stand: 'base', screen: i ? 'feedA' : 'multiview',
    });
    const surface = kit.group(d, s, TOP + 0.004, -0.13, -0.14, 0, 0);
    kit.add(surface, roundBox(0.46, 0.04, 0.27, 0.01, 'y'), 'charcoal', 0, 0.02, 0);
    kit.flat(surface, i ? 'mixer' : 'switcher', 0.43, 0.249, 0, 0.0415, 0);
    addTalkbackUnit(kit, d, s + (i ? 0.4 : -0.4), TOP, 0.05);
    addBottle(kit, d, s + (i ? 0.45 : -0.45), TOP, -0.22);
    kit.rod(d, plastic, s, TOP + 0.005, 0.0, s, TOP + 0.005, 0.2, 0.005, 5);
  });
}

const DESKS = {
  commentary: commentaryDesk, production: productionDesk, judge: judgeDesk, officials: officialsTable, press: pressTable,
};
const OFFICIAL_DUTIES = ['timekeeper', 'commission', 'doctor'];

// ---------------------------------------------------------------------------
// Camera positions.

// Scaffold tower with a railed deck, a ladder at the back and a broadcast
// camera on a heavy tripod. Built facing +Z. Returns where the operator
// stands and where the camera's cable reaches the floor, in its own frame.
function cameraPlatform(kit, parent, p) {
  const { steel } = kit.mats;
  const tube = kit.galvanised;
  const D = p.deckHeight;
  const h = p.size / 2 - 0.03;
  const railTop = D + 1.1;
  const low = 0.32;
  const high = D - 0.12;

  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    kit.rod(parent, tube, sx * h, 0.02, sz * h, sx * h, railTop + 0.02, sz * h, 0.024);
    kit.add(parent, box(0.16, 0.012, 0.16), steel, sx * h, 0.018, sz * h);
    kit.add(parent, cyl(0.034, 0.034, 0.1, 8), steel, sx * h, 0.07, sz * h);
    kit.add(parent, cyl(0.03, 0.03, 0.02, 8), 'black', sx * h, railTop + 0.03, sz * h);
  }
  // Each side: two ledgers, cross bracing, and a guard rail with a toe board
  // on every side but the back, where the ladder comes up.
  const sides = [
    { a: [-h, -h], b: [-h, h], out: [-1, 0], guarded: true },
    { a: [h, h], b: [h, -h], out: [1, 0], guarded: true },
    { a: [-h, h], b: [h, h], out: [0, 1], guarded: true },
    { a: [h, -h], b: [-h, -h], out: [0, -1], guarded: false },
  ];
  for (const { a, b, out, guarded } of sides) {
    for (const y of [low, high]) {
      kit.rod(parent, tube, a[0], y, a[1], b[0], y, b[1], 0.022);
      kit.add(parent, box(0.075, 0.075, 0.075), steel, a[0], y, a[1]);
    }
    const brace = (p0, p1, offset) => kit.rod(
      parent, tube, p0[0] + out[0] * offset, low + 0.07, p0[1] + out[1] * offset,
      p1[0] + out[0] * offset, high - 0.07, p1[1] + out[1] * offset, 0.015, 6,
    );
    brace(a, b, 0.04);
    if (guarded) {
      brace(b, a, 0.072);
      for (const y of [D + 0.56, railTop - 0.03]) kit.rod(parent, tube, a[0], y, a[1], b[0], y, b[1], 0.02);
      const board = out[0] ? box(0.022, 0.15, p.size - 0.14) : box(p.size - 0.14, 0.15, 0.022);
      kit.add(parent, board, steel, (a[0] + b[0]) / 2 - out[0] * 0.04, D + 0.075, (a[1] + b[1]) / 2 - out[1] * 0.04);
    }
  }
  // Short return rails at the back leave a gap for the ladder.
  const gap = 0.44;
  for (const side of [-1, 1]) {
    kit.rod(parent, tube, side * gap, D, -h, side * gap, railTop - 0.03, -h, 0.02);
    for (const y of [D + 0.56, railTop - 0.03]) kit.rod(parent, tube, side * h, y, -h, side * gap, y, -h, 0.02);
  }

  // Deck boards on three bearers, with a warning strip at the open edge.
  kit.add(parent, roundBox(p.size + 0.02, 0.05, p.size + 0.02, 0.012, 'y'), 'ply', 0, D - 0.025, 0);
  for (const z of [-0.5, 0, 0.5]) kit.rod(parent, tube, -h, D - 0.075, z, h, D - 0.075, z, 0.022);
  kit.flat(parent, 'hazard', 0.84, 0.1, 0, D + 0.002, -h + 0.03);

  // Banner on the front rail.
  kit.add(parent, box(1.6, 0.44, 0.006), 'black', 0, D + 0.81, h + 0.027);
  kit.print(parent, 'rivalsTv', 1.56, 0.39, 0, D + 0.81, h + 0.0315);

  // Ladder: leaning stiles that run on above the deck as hand holds.
  const foot = [-h - 0.42, 0.02];
  const head = [-h - 0.05, D + 1.0];
  for (const side of [-1, 1]) kit.rod(parent, tube, side * 0.24, foot[1], foot[0], side * 0.24, head[1], head[0], 0.02);
  for (let y = 0.3; y < D + 0.05; y += 0.28) {
    const z = foot[0] + ((head[0] - foot[0]) * (y - foot[1])) / (head[1] - foot[1]);
    kit.rod(parent, tube, -0.24, y, z, 0.24, y, z, 0.013, 6);
  }
  for (const side of [-1, 1]) kit.add(parent, box(0.05, 0.05, 0.14), steel, side * 0.24, D - 0.05, -h - 0.1);

  const camZ = PLAN.platformCameraForward;
  addBroadcastCamera(kit, parent, { y: D, z: camZ, mount: 'tripod', tilt: PLAN.platformCameraTilt });
  // Camera cable: down the tripod, across the deck, over the back edge and
  // down the corner standard to the floor.
  const [px, py, pz] = CAMERA_RIG.cablePort;
  const cableFoot = [h + 0.14, -h - 0.32];
  kit.cable(parent, [
    [px, D + py, camZ + pz], [0.06, D + 1.05, camZ - 0.36], [0.2, D + 0.5, camZ - 0.2], [0.46, D + 0.02, camZ - 0.06],
    [0.72, D + 0.016, -0.5], [h - 0.06, D + 0.02, -h - 0.02], [h + 0.02, D - 0.2, -h - 0.05],
    [h + 0.03, 1.0, -h - 0.04], [h + 0.03, 0.12, -h - 0.05], [h + 0.07, FLOOR + 0.01, -h - 0.16],
    [cableFoot[0], FLOOR + 0.01, cableFoot[1]],
  ], 0.011);
  for (const y of [0.6, 1.4]) kit.add(parent, box(0.085, 0.03, 0.085), 'tape', h + 0.015, y, -h - 0.02);

  // A coil of spare cable on the deck.
  const coil = new THREE.TorusGeometry(0.16, 0.02, 5, 14).rotateX(Math.PI / 2);
  kit.add(parent, coil, kit.mats.plastic, -0.55, D + 0.02, 0.55);
  kit.add(parent, coil, kit.mats.plastic, -0.55, D + 0.055, 0.55, 0, 0.4, 0);

  return { operatorZ: camZ - CAMERA_RIG.operatorBack, cableFoot };
}

// A pair of cables lying on the floor through [x, z] points, taped down at
// intervals.
function floorCable(kit, parent, points) {
  const radius = 0.01;
  const first = points[0];
  const last = points[points.length - 1];
  const length = Math.hypot(last[0] - first[0], last[1] - first[1]) || 1;
  const sx = -(last[1] - first[1]) / length;
  const sz = (last[0] - first[0]) / length;
  for (const offset of [-0.013, 0.013]) {
    kit.cable(parent, points.map(([x, z]) => [x + sx * offset, FLOOR + radius, z + sz * offset]), radius);
  }
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'catmullrom', 0.35);
  const run = curve.getLength();
  const strips = Math.max(1, Math.round(run / 0.7));
  for (let i = 0; i < strips; i++) {
    const t = (i + 0.5) / strips;
    const at = curve.getPointAt(t);
    const way = curve.getTangentAt(t);
    const turn = -Math.atan2(way.z, way.x);
    kit.add(parent, box(0.055, 0.005, 0.2), 'tape', at.x, FLOOR + radius * 2 + 0.001, at.z, 0, turn, 0);
  }
}

// ---------------------------------------------------------------------------

export function buildRingside(cfg, mats) {
  const group = new THREE.Group();
  group.name = 'ringside';
  const stations = [];
  const kit = createRingsideKit(mats, BRAND);
  const ring = cfg.ringside;
  const seatHeight = CHAIR.ringside.seatHeight;
  const chairSpots = [];
  const headsets = [];

  const addStation = (station) => {
    stations.push(station);
    if (station.equipment !== 'headset' && station.role !== 'camera') return;
    // Head centre from the body contract, so the headset lands on the head.
    station.headset = headsets.length;
    const seated = station.pose === 'seated';
    const forward = seated ? BODY.seated.headForward : 0;
    headsets.push({
      x: station.x + Math.sin(station.yaw) * forward,
      y: station.y + (seated ? seatHeight + BODY.seated.headAboveSeat : BODY.standing.headHeight),
      z: station.z + Math.cos(station.yaw) * forward,
      yaw: station.yaw,
    });
  };

  // Desks, with a chair and a station per seat.
  const desks = deskLayout(cfg);
  for (const desk of desks) {
    const holder = kit.group(group, desk.x, 0, desk.z, 0, desk.yaw);
    const kind = desk.id.replace(/-[a-z]$/, '');
    (DESKS[kind] ?? pressTable)(kit, holder, desk.length, desk.chairs.map((chair) => chair.offset));
    desk.chairs.forEach((chair, i) => {
      chairSpots.push(chair);
      const station = {
        id: `${desk.id}-${i}`, role: desk.role, pose: 'seated', deskId: desk.id,
        x: chair.x, y: 0, z: chair.z, yaw: chair.yaw,
      };
      if (kind === 'commentary' || kind === 'production') station.equipment = 'headset';
      if (kind === 'officials') station.duty = OFFICIAL_DUTIES[i % OFFICIAL_DUTIES.length];
      addStation(station);
    });
  }

  // Raised camera platforms. The operator stands on the deck behind the camera.
  const platforms = cameraPlatformLayout(cfg);
  platforms.forEach((p, i) => {
    const holder = kit.group(group, p.x, 0, p.z, 0, p.yaw);
    const built = cameraPlatform(kit, holder, p);
    const feet = place(p, 0, built.operatorZ);
    addStation({
      id: `camera-${i}`, role: 'camera', pose: 'standing', equipment: 'camera',
      x: feet.x, y: p.deckHeight, z: feet.z, yaw: p.yaw,
    });
    // The cable runs on from the tower's foot and out under the barricade.
    const start = place(p, ...built.cableFoot);
    const bend = place(p, built.cableFoot[0] + 0.1, built.cableFoot[1] - 0.25);
    const end = place(p, built.cableFoot[0] + 0.05, -(ring.barrier - ring.chamfer / 2) * Math.SQRT2 + p.distance + 0.06);
    floorCable(kit, group, [[start.x, start.z], [bend.x, bend.z], [end.x, end.z]]);
    // Cases stacked beside the tower, on the side away from the desks.
    const stack = { ...place(p, 1.6, 0.15), yaw: p.yaw };
    addCase(kit, group, 0.9, 0.42, 0.55, stack.x, 0, stack.z, p.yaw + 0.12);
    addCase(kit, group, 0.6, 0.3, 0.45, stack.x, 0.42, stack.z, p.yaw - 0.2);
    const loose = place(stack, 0.25, -0.75);
    addCase(kit, group, 0.55, 0.36, 0.4, loose.x, 0, loose.z, p.yaw + 0.5);
  });

  // Floor cameras on studio pedestals, aimed at the centre of the cage.
  PLAN.floorCameras.forEach((spot, i) => {
    const at = sidePoint(spot.angle, spot.distance, spot.along);
    const yaw = yawToCage(at.x, at.z);
    addBroadcastCamera(kit, group, { x: at.x, z: at.z, yaw, mount: 'pedestal', tilt: PLAN.floorCameraTilt });
    const origin = { x: at.x, z: at.z, yaw };
    const feet = place(origin, 0, -CAMERA_RIG.operatorBack);
    addStation({
      id: `floor-camera-${i}`, role: 'camera', pose: 'standing', equipment: 'camera',
      x: feet.x, y: 0, z: feet.z, yaw,
    });
    // Cable from the camera to the pedestal base, then back to the barricade.
    const [px, py, pz] = CAMERA_RIG.cablePort;
    const rig = kit.group(group, at.x, 0, at.z, 0, yaw);
    kit.cable(rig, [[px, py, pz], [0.2, 0.95, -0.36], [0.36, 0.3, -0.3], [0.42, FLOOR + 0.01, -0.36]], 0.011);
    const start = place(origin, 0.42, -0.36);
    const bend = place(origin, 0.75, -0.9);
    const end = sidePoint(spot.angle, ring.barrier - 0.07, spot.along + 0.8);
    floorCable(kit, group, [[start.x, start.z], [bend.x, bend.z], [end.x, end.z]]);
  });

  // Security either side of each gate's steps, facing out, and where the
  // walkout aisle leaves ringside. An official waits behind the second gate.
  const aisle = walkoutAisle(cfg);
  cfg.cage.gateFlats.forEach((flat, g) => {
    for (const side of [-1, 1]) {
      const p = sidePoint(flat * 45, PLAN.gateGuard.distance, side * PLAN.gateGuard.along);
      addStation({
        id: `security-gate-${g}-${side < 0 ? 'a' : 'b'}`, role: 'security', pose: 'standing',
        x: p.x, y: 0, z: p.z, yaw: p.yaw + Math.PI,
      });
    }
  });
  for (const side of [-1, 1]) {
    const p = sidePoint(cfg.cage.gateFlats[0] * 45, PLAN.aisleGuard.distance, side * PLAN.aisleGuard.along);
    addStation({
      id: `security-aisle-${side < 0 ? 'a' : 'b'}`, role: 'security', pose: 'standing',
      x: p.x, y: 0, z: p.z, yaw: aisle.yaw,
    });
  }
  const lastGate = cfg.cage.gateFlats[cfg.cage.gateFlats.length - 1] * 45;
  const official = sidePoint(lastGate, PLAN.gateOfficial.distance, PLAN.gateOfficial.along);
  addStation({
    id: 'gate-official', role: 'official', pose: 'standing', duty: 'inspector',
    x: official.x, y: 0, z: official.z, yaw: official.yaw,
  });

  // Photographers' stools at the apron in front of each camera tower.
  platforms.forEach((p, i) => {
    PLAN.stools.along.forEach((along, k) => {
      const at = sidePoint(p.angle, PLAN.stools.distance, along);
      const yaw = yawToCage(at.x, at.z);
      addStool(kit, group, seatHeight, at.x, at.z, yaw + k * 0.7);
      if (!PLAN.stools.occupied.includes(k)) return;
      addStation({
        id: `photographer-${i}-${k}`, role: 'press', pose: 'seated', equipment: 'camera', seatHeight,
        x: at.x, y: 0, z: at.z, yaw,
      });
    });
  });

  // Cable runs between desks and out under the barricade.
  const byId = Object.fromEntries(desks.map((desk) => [desk.id, desk]));
  const run = (desk, points) => floorCable(kit, group, points.map(([lx, lz]) => {
    const at = place(desk, lx, lz);
    return [at.x, at.z];
  }));
  if (byId.commentary && byId.production) {
    const c = byId.commentary;
    const gapStart = c.length / 2 - 0.08;
    // The production desk stands on two cases; the loom plugs into the near
    // one and the feed to the truck leaves from the far one.
    const caseSide = byId.production.length / 2 - 0.04;
    const gapEnd = byId.production.along - c.along - caseSide;
    run(c, [[gapStart, 0.3], [gapStart + 0.2, 0.12], [gapEnd - 0.25, 0.1], [gapEnd, 0.1]]);
    run(byId.production, [
      [caseSide, 0.1], [caseSide + 0.2, -0.25], [caseSide + 0.18, -1.2], [caseSide, -(ring.barrier - ring.deskLine) + 0.07],
    ]);
  }
  for (const desk of desks) {
    const out = -(ring.barrier - ring.deskLine) + 0.07;
    if (desk.id.startsWith('press')) run(desk, [[-0.17, 0.1], [-0.12, -0.3], [0, -0.9], [0, out]]);
    if (desk.id === 'officials') run(desk, [[-0.55, 0.2], [-0.6, -0.3], [-0.6, -1.0], [-0.6, out]]);
  }
  // Spare cases behind the production desk.
  if (byId.production) {
    const p = byId.production;
    const at = place(p, p.length / 2 + 0.6, -1.4);
    addCase(kit, group, 0.8, 0.5, 0.5, at.x, 0, at.z, p.yaw + 0.08);
    addCase(kit, group, 0.5, 0.25, 0.4, at.x, 0.5, at.z, p.yaw - 0.3);
  }

  // Chairs and headsets, each drawn as one instanced mesh.
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const instanced = (name, geometry, material, spots) => {
    const mesh = new THREE.InstancedMesh(geometry, material, spots.length);
    mesh.name = name;
    spots.forEach((spot, i) => {
      turn.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, spot.yaw);
      matrix.compose(position.set(spot.x, spot.y ?? 0, spot.z), turn, one);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  const chair = createChairs(mats).ringside;
  instanced('ringside-chairs', chair.geometry, chair.material, chairSpots);
  instanced('ringside-headsets', headsetGeometry(kit), kit.props, headsets);

  return { group, stations, glow: { screens: kit.screens } };
}
