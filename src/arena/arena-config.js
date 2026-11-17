// All arena dimensions live here. Units are metres.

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
    apron: 1.0, // walkway on the platform outside the fence
    gateFlats: [0, 4], // flat k faces the angle k * 45 degrees (0 = +X)
    redFlat: 3,
    blueFlat: 7,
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
      vomitories: [[1, 1], [1, 3], [5, 1], [5, 3], [3, 1]],
    },
    {
      id: 'upper',
      startOffset: 18.3,
      startY: 13.85,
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

  // Walkout tunnel cut through the lower bowl on the +X side (segment 7).
  walkout: { segment: 7, halfWidth: 3, rows: 10, portalHeight: 3.6 },

  concourse: { depth: 2.5 }, // walkway behind the lower bowl, in front of the suites
  suite: { depth: 3, height: 3.2, width: 6 }, // one level of suites
  vomitoryWidth: 2.4,
  tunnelPortalHeight: 2.2,
  roofY: 31,

  rig: { y: 11, size: 16, depth: 0.8, screenWidth: 8, screenHeight: 4.5 },

  cageside: { half: 10.5, barrierHeight: 1.1 },

  floorSeats: {
    rowSpacing: 0.9,
    start: 12.5, // distance from the cage centre to the first floor row
    blockSeats: 12,
    aisle: 1.5,
    edgeMargin: 1.4,
    color: 0x101116,
  },
};
