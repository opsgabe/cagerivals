// A picture of one frame of a run, without a GPU: the sampled skin of both fighters and the fitted body capsules, seen from the
// side (along the line between them) and from above, with the deepest penetration marked. Replays the scenario to that frame, so
// it shows exactly what the harness measured. Writes an SVG.
import { writeFileSync } from 'node:fs';
import { deepest } from './metrics.mjs';
import { FENCE, LIMB_REGIONS, SKIN_OF } from './runner.mjs';

const COLORS = ['#2f6fed', '#d6402f'];
const W = 460, H = 560, PAD = 30;

export function renderFrame(lab, sc, frame, file, title = '') {
  lab.replay(sc, frame);
  const { you, cpu, models, THREE } = lab, fs = [you, cpu];
  for (const f of fs) f.root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  const skin = fs.map((f, w) => {
    const pts = [];
    for (const r of Object.values(models[w].regions)) {
      r.mesh.updateWorldMatrix(true, false);
      const stride = Math.max(1, Math.floor(r.all.length / 45));
      for (let i = 0; i < r.all.length; i += stride) { r.mesh.getVertexPosition(r.all[i], v).applyMatrix4(r.mesh.matrixWorld); pts.push([v.x, v.y, v.z]); }
    }
    return pts;
  });
  const caps = models.map(m => m.capsules());
  // Axes: u along you to the other fighter, s across it.
  const mid = [(you.root.position.x + cpu.root.position.x) / 2, (you.root.position.z + cpu.root.position.z) / 2];
  const dx = cpu.root.position.x - you.root.position.x, dz = cpu.root.position.z - you.root.position.z, len = Math.hypot(dx, dz) || 1;
  const u = [dx / len, dz / len], s = [-u[1], u[0]];
  const proj = p => ({ u: (p[0] - mid[0]) * u[0] + (p[2] - mid[1]) * u[1], s: (p[0] - mid[0]) * s[0] + (p[2] - mid[1]) * s[1], y: p[1] });
  const scale = 110; // pixels per metre
  const side = p => { const q = proj(p); return [W / 2 + q.u * scale, 250 - q.y * scale]; };
  const top = p => { const q = proj(p); return [W / 2 + q.u * scale, 420 + q.s * scale]; };

  // The deepest penetration of this frame, either way.
  let mark = null;
  const buf = new Float32Array(400 * 3);
  for (let w = 0; w < 2; w++) for (const region of LIMB_REGIONS) {
    if (!models[w].has(region)) continue;
    const n = models[w].points(region, buf), r = deepest(buf, n, caps[1 - w]);
    if (r.depth > 0.003) r.depth = Math.min(r.depth, models[1 - w].skinDistance(SKIN_OF[caps[1 - w][r.c].name], [buf[r.i * 3], buf[r.i * 3 + 1], buf[r.i * 3 + 2]], -1));
    if (!mark || r.depth > mark.depth) mark = { depth: r.depth, p: [buf[r.i * 3], buf[r.i * 3 + 1], buf[r.i * 3 + 2]], who: w, region, cap: caps[1 - w][r.c]?.name };
  }
  // The skin point furthest past the fence panels, if any.
  let past = null;
  skin.forEach((pts, w) => pts.forEach(p => {
    let depth = -Infinity;
    for (let k = 0; k < 8; k++) depth = Math.max(depth, p[0] * Math.cos(k * Math.PI / 4) + p[2] * Math.sin(k * Math.PI / 4));
    if (depth - FENCE > (past?.cm ?? 0.005) / 100) past = { cm: (depth - FENCE) * 100, p, w };
  }));
  const body = [];
  const dots = (pts, view, color) => pts.map(p => { const [x, y] = view(p); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.3" fill="${color}" opacity="0.55"/>`; }).join('');
  const capShape = (cap, view, color) => {
    const [x1, y1] = view(cap.a), [x2, y2] = view(cap.b), r = Math.max(cap.r, cap.rz ?? 0) * scale;
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="${(r * 2).toFixed(1)}" stroke-linecap="round" opacity="0.18"/>`;
  };
  for (const [panel, view, label] of [[0, side, 'side (along the line between them)'], [1, top, 'from above']]) {
    body.push(`<text x="${PAD}" y="${panel ? 322 : 22}" font-size="12" fill="#444">${label}</text>`);
    for (let w = 0; w < 2; w++) { body.push(dots(skin[w], view, COLORS[w])); for (const c of caps[w]) body.push(capShape(c, view, COLORS[w])); }
    if (past) { const [x, y] = view(past.p); body.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="none" stroke="#c00" stroke-width="2"/>`); }
    if (mark && mark.depth > 0.005) {
      const [x, y] = view(mark.p);
      body.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="none" stroke="#000" stroke-width="2"/>`);
    }
  }
  // The fence line in the top view: the flat the fighters stand nearest to.
  const near = Math.max(...fs.map(f => Math.hypot(f.root.position.x, f.root.position.z)));
  let flat = 0, depth = -Infinity;
  for (let k = 0; k < 8; k++) { const d = mid[0] * Math.cos(k * Math.PI / 4) + mid[1] * Math.sin(k * Math.PI / 4); if (d > depth) { depth = d; flat = k; } }
  if (near > FENCE - 1.5) {
    const n = [Math.cos(flat * Math.PI / 4), Math.sin(flat * Math.PI / 4)], t = [-n[1], n[0]];
    const a = top([n[0] * FENCE - t[0] * 2, 0, n[1] * FENCE - t[1] * 2]), b = top([n[0] * FENCE + t[0] * 2, 0, n[1] * FENCE + t[1] * 2]);
    body.push(`<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="#222" stroke-width="3"/><text x="${PAD}" y="${340}" font-size="11" fill="#222">black line: the fence panel</text>`);
  }
  const inside = mark && mark.depth > 0 ? `${mark.who ? 'cpu' : 'you'} ${mark.region} ${(mark.depth * 100).toFixed(1)} cm into the ${mark.cap}` : 'no limb inside a body';
  const caption = `${inside}${past ? `; ${past.w ? 'cpu' : 'you'} skin ${past.cm.toFixed(1)} cm past the fence (red ring)` : ''}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#fff"/>
<text x="${PAD}" y="${H - 34}" font-size="13" font-weight="bold" fill="#111">${title.replace(/[<&]/g, '')}</text>
<text x="${PAD}" y="${H - 16}" font-size="12" fill="#333">${sc.id} frame ${frame}: ${caption}${near > FENCE - 1 ? '  (near the fence)' : ''}</text>
${body.join('\n')}</svg>`;
  writeFileSync(file, svg);
  return caption;
}
