// All arena dimensions live here. Units are metres.
// Angles are in degrees, measured from +X toward +Z, with the cage at the origin.

export const BRAND = {
  red: 0xd0202e,
  blue: 0x1e5bd8,
  gold: 0xe8b23a,
  ink: 0x0b0c10,
};

export const ARENA = {
  // Event floor: a rounded rectangle. The seating bowl is offset outward from it.
  floor: { halfX: 31, halfZ: 17, cornerRadius: 9 },

  cage: {
    acrossFlats: 9.14, // 30 ft between opposite fence panels
    platformHeight: 1.2,
    fenceHeight: 1.83,
    apron: 1.2, // flat walkway on the platform outside the fence (about 4 ft)
    // Optional angled boards round the platform edge, sloping out and down.
    // At zero the platform has a square edge and a full-height skirt, as on a
    // real cage. For boards use about { out: 0.45, drop: 0.55 }: with `led`
    // true they are glowing screens with a changeable message, with it false
    // they are printed black pads.
    bumper: { out: 0, drop: 0, led: false },
    // Flat k faces the angle k * 45 degrees. Gates sit on a diagonal so the
    // walkout aisle can meet one square-on.
    gateFlats: [1, 5],
    redFlat: 3,
    blueFlat: 7,
    stepRun: 1.1, // how far the gate steps reach beyond the bumper
  },

  seat: { width: 0.5 },

  // Seating tiers. Each row sits `rowDepth` further out and `rowRise` higher.
  tiers: [
    {
      id: 'lower',
      startOffset: 0.3,
      startY: 1.1,
      rows: 20,
      rowDepth: 0.85,
      rowRise: 0.4,
      longSections: 4,
      shortSections: 2,
      arcSections: 3,
      aisle: 1.2,
      seatColor: 0x1d2027,
      vomitoryRows: [9, 14],
      // Aisle boundaries that get an entry tunnel: [segment index, boundary index].
      vomitories: [[1, 2], [1, 3], [5, 1], [5, 3], [3, 1], [7, 1]],
    },
    {
      id: 'upper',
      startOffset: 18.3,
      startY: 13.25,
      rows: 16,
      rowDepth: 0.8,
      rowRise: 0.55,
      longSections: 4,
      shortSections: 2,
      arcSections: 4,
      aisle: 1.1,
      seatColor: 0x22252c,
      vomitoryRows: [2, 6],
      vomitories: [
        [1, 1], [1, 2], [1, 3], [5, 1], [5, 2], [5, 3],
        [3, 1], [7, 1], [0, 2], [2, 2], [4, 2], [6, 2],
      ],
    },
  ],

  // Fighter entrance: a small tunnel in the +Z side stand, toward its +X end,
  // and a narrow aisle that runs diagonally from it to the gate on flat 1.
  walkout: {
    segment: 1, // +Z long side of the bowl
    x: 17, // tunnel centre line; with z = 17 this puts the aisle on the 45 degree diagonal
    halfWidth: 1.5,
    rows: 5, // rows cut open in front of the portal
    portalHeight: 2.5,
    tunnelDepth: 7, // enclosed tunnel behind the portal, under the rows above
    aisleHalfWidth: 1.2, // clear walking width is twice this
    barrierHeight: 1.05,
  },

  concourse: { depth: 2.5 }, // walkway behind the lower bowl, in front of the suites
  // One level of suites. Each bay is `width` wide with a window opening between piers.
  suite: { depth: 3, height: 2.6, width: 4.5, sill: 0.85, head: 2.15, pier: 0.6 },
  vomitoryWidth: 2.4,
  tunnelPortalHeight: 2.2,
  roofY: 30,

  // `y` is the height the cage lights hang at, on the truss under the
  // scoreboard. The screens are the scoreboard's four faces.
  rig: { y: 11, screenWidth: 8, screenHeight: 4.5 },

  // Ringside: everything between the cage platform and the first spectator row.
  // Distances are measured from the cage centre along a side's normal.
  ringside: {
    aisleInner: 6.05, // just outside the cage platform's edge
    deskLine: 7.3, // centre line of the desks; they face the cage
    chairLine: 8.1, // centre line of the chairs behind the desks
    barrier: 9.3, // half-size of the square barricade ring
    chamfer: 2.8, // the ring's corners are cut off by this much
    barrierHeight: 1.05,
    // Desks. `side` is the angle of the side they sit on; `along` shifts them
    // sideways along that side (positive is counter-clockwise seen from above).
    desks: [
      { id: 'commentary', role: 'commentator', side: 90, along: 0, seats: 3, length: 3.6 },
      { id: 'production', role: 'production', side: 90, along: 4.2, seats: 2, length: 2.4 },
      { id: 'judge-a', role: 'judge', side: 270, along: 0, seats: 1, length: 1.4 },
      { id: 'officials', role: 'official', side: 270, along: 3.4, seats: 3, length: 3.6 },
      { id: 'judge-b', role: 'judge', side: 0, along: 2.4, seats: 1, length: 1.4 },
      { id: 'press-a', role: 'press', side: 0, along: -1.6, seats: 2, length: 2.4 },
      { id: 'judge-c', role: 'judge', side: 180, along: 2.4, seats: 1, length: 1.4 },
      { id: 'press-b', role: 'press', side: 180, along: -1.6, seats: 2, length: 2.4 },
    ],
    // Raised broadcast camera platforms, on the two corner diagonals.
    cameraPlatforms: [
      { angle: 135, distance: 9.5, deckHeight: 1.9, size: 1.8 },
      { angle: 315, distance: 9.5, deckHeight: 1.9, size: 1.8 },
    ],
  },

  floorSeats: {
    rowSpacing: 0.9,
    start: 10.1, // distance from the cage centre to the first floor row
    detailedRows: 4, // rows nearest the cage that get the detailed chair
    blockSeats: 12,
    aisle: 1.4,
    edgeMargin: 1.4,
    aisleClearance: 0.75, // gap between the walkout barricades and the nearest chair
    color: 0x16181d,
  },
};
