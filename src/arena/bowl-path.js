// The seating bowl follows a rounded-rectangle loop around the event floor.
// The loop is eight segments: four corner arcs and four straight sides.
// Every point on it can be pushed outward by an offset `d`, which is how
// rows further back are laid out.

const QUARTER = Math.PI / 2;

export function createBowlPath({ halfX, halfZ, cornerRadius }) {
  const cx = halfX - cornerRadius;
  const cz = halfZ - cornerRadius;
  const r0 = cornerRadius;

  const arc = (ax, az, a0) => ({ type: 'arc', cx: ax, cz: az, a0 });
  const line = (x0, z0, x1, z1, nx, nz) => ({
    type: 'line', x0, z0, x1, z1, nx, nz, length: Math.hypot(x1 - x0, z1 - z0),
  });

  // Counter-clockwise when seen from above with +X right and +Z down.
  const segments = [
    arc(cx, cz, 0),
    line(cx, halfZ, -cx, halfZ, 0, 1), // 1: +Z side (long)
    arc(-cx, cz, QUARTER),
    line(-halfX, cz, -halfX, -cz, -1, 0), // 3: -X side (short)
    arc(-cx, -cz, 2 * QUARTER),
    line(-cx, -halfZ, cx, -halfZ, 0, -1), // 5: -Z side (long)
    arc(cx, -cz, 3 * QUARTER),
    line(halfX, -cz, halfX, cz, 1, 0), // 7: +X side (short)
  ];

  function pointAt(index, t, d) {
    const s = segments[index];
    if (s.type === 'arc') {
      const a = s.a0 + t * QUARTER;
      const nx = Math.cos(a);
      const nz = Math.sin(a);
      return { x: s.cx + (r0 + d) * nx, z: s.cz + (r0 + d) * nz, nx, nz };
    }
    return {
      x: s.x0 + (s.x1 - s.x0) * t + s.nx * d,
      z: s.z0 + (s.z1 - s.z0) * t + s.nz * d,
      nx: s.nx,
      nz: s.nz,
    };
  }

  function lengthAt(index, d) {
    const s = segments[index];
    return s.type === 'arc' ? (r0 + d) * QUARTER : s.length;
  }

  // Distance outward from the floor edge for any point; negative means on the floor.
  function offsetOf(x, z) {
    const ax = Math.abs(x);
    const az = Math.abs(z);
    if (ax > cx && az > cz) return Math.hypot(ax - cx, az - cz) - r0;
    return Math.max(ax - halfX, az - halfZ);
  }

  return { segments, pointAt, lengthAt, offsetOf, isLong: (i) => i === 1 || i === 5 };
}

export function rowOffset(tier, row) {
  return tier.startOffset + row * tier.rowDepth;
}

export function rowY(tier, row) {
  return tier.startY + row * tier.rowRise;
}

export function sectionCount(path, tier, index) {
  const s = path.segments[index];
  if (s.type === 'arc') return tier.arcSections;
  return path.isLong(index) ? tier.longSections : tier.shortSections;
}

// Where the suite level sits: behind the concourse, between the two tiers.
export function suiteFrame(cfg) {
  const lower = cfg.tiers[0];
  const front = rowOffset(lower, lower.rows) + cfg.concourse.depth;
  const floorY = rowY(lower, lower.rows);
  return { front, back: front + cfg.suite.depth, floorY, topY: floorY + cfg.suite.height };
}

// Baked brightness for a row: rows further back sit a little darker.
export function rowShade(tier, row) {
  return 1 - 0.28 * (row / tier.rows);
}

// A cut is an opening through the rows: the walkout tunnel, or an entry tunnel.
// Rows rowStart..rowEnd-1 are removed between ta and tb on one segment.
function makeCut(path, tier, segment, t, halfWidth, rowStart, rowEnd, portalHeight, kind) {
  const half = halfWidth / path.lengthAt(segment, rowOffset(tier, rowStart));
  return {
    tier, segment, t, halfWidth, rowStart, rowEnd, portalHeight, kind,
    ta: t - half,
    tb: t + half,
    floorY: rowStart === 0 ? 0 : rowY(tier, rowStart - 1),
  };
}

// Where the walkout tunnel's centre line crosses the floor edge.
export function walkoutMouth(path, cfg) {
  const w = cfg.walkout;
  const s = path.segments[w.segment];
  const t = ((w.x - s.x0) * (s.x1 - s.x0)) / (s.length * s.length);
  return { t, ...path.pointAt(w.segment, t, 0) };
}

export function listCuts(path, cfg) {
  const w = cfg.walkout;
  const { t: walkoutT } = walkoutMouth(path, cfg);
  const cuts = [
    makeCut(path, cfg.tiers[0], w.segment, walkoutT, w.halfWidth, 0, w.rows, w.portalHeight, 'walkout'),
  ];
  for (const tier of cfg.tiers) {
    const [r0, r1] = tier.vomitoryRows;
    for (const [segment, boundary] of tier.vomitories) {
      const t = boundary / sectionCount(path, tier, segment);
      cuts.push(makeCut(path, tier, segment, t, cfg.vomitoryWidth / 2, r0, r1 + 1, cfg.tunnelPortalHeight, 'tunnel'));
    }
  }
  return cuts;
}

// The parts of a segment (as [t0, t1] ranges) that are not cut away at a row.
export function openRanges(cuts, tier, segment, row) {
  const gaps = cuts
    .filter((c) => c.tier === tier && c.segment === segment && row >= c.rowStart && row < c.rowEnd)
    .sort((a, b) => a.ta - b.ta);
  const ranges = [];
  let from = 0;
  for (const gap of gaps) {
    if (gap.ta > from) ranges.push([from, gap.ta]);
    from = gap.tb;
  }
  if (from < 1) ranges.push([from, 1]);
  return ranges;
}

// The stretches of a row (in metres along the segment, at offset d) that seats
// must stay out of because a cut passes through, with a margin on each side.
export function blockedSpans(cuts, path, tier, segment, row, d, margin = 0.25) {
  const length = path.lengthAt(segment, d);
  return cuts
    .filter((c) => c.tier === tier && c.segment === segment && row >= c.rowStart && row < c.rowEnd)
    .map((c) => [c.ta * length - margin, c.tb * length + margin]);
}
