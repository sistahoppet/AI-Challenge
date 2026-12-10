import { HEAD_DEPTH_METRES, WET_DEPTH_METRES } from '../config/depth.js';
import { PARAMS } from '../config/parameter-registry.js';
import { metresPerLongitudeDegree, distanceMetres } from '../shared/geography.js';
import { buildGrid } from './hydrology.js';

/* ---------- safety zones + safest places ---------- */
function computeZones(D) {
  buildGrid(D);
  const R = D.base || D.rps,
    lo = R[0],
    mid = R.includes(100) ? 100 : R[Math.floor(R.length / 2)];
  D.zoneRule = { lo, mid }; // zones use the mapped flood sizes only, not a user scenario
  // one rule, from the EFAS maps only (EU Floods Directive probability classes + a depth limit for people):
  //  red    = under water already in the frequent flood (1-in-lo), or deeper than 1.5 m (over head height) in the 1-in-mid flood
  //  yellow = under water in the 1-in-mid flood (less than 1.5 m)
  //  green  = dry up to 1-in-mid (it may still flood in the extreme one: said in the reason). 2021 satellite outlines are shown apart.
  const top = R[R.length - 1],
    m = (v) => v.toFixed(1) + ' m';
  D.cells.forEach((c) => {
    const a = c.depth[lo] || 0,
      b = c.depth[mid] || 0,
      x = c.depth[top] || 0;
    if (a > WET_DEPTH_METRES) {
      c.z = 3;
      c.zr = `under water in the frequent flood (1-in-${lo}): ${m(a)}`;
    } else if (b > HEAD_DEPTH_METRES) {
      c.z = 3;
      c.zr = `${m(b)} of water in the 1-in-${mid} flood (over head height)`;
    } else if (b > WET_DEPTH_METRES) {
      c.z = 2;
      c.zr = `${m(b)} of water in the 1-in-${mid} flood`;
    } else {
      c.z = 1;
      c.zr =
        x > WET_DEPTH_METRES && top !== mid
          ? `dry up to 1-in-${mid}; ${m(x)} in the extreme 1-in-${top} flood`
          : 'dry in every flood size';
    }
  });
  const lat0 = D.cells[0]?.c[1] || 50,
    kx = 111320 * Math.cos((lat0 * Math.PI) / 180),
    ky = 110540,
    dist = (a, b) => Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * ky);
  const wet = D.cells.filter((c) => c.z > 1),
    red = D.cells.filter((c) => c.z === 3);
  for (const cell of D.cells) cell.buildingCount = 0;
  for (const building of D.blds) if (building.ci >= 0) D.cells[building.ci].buildingCount++;
  // red cells in 1 km buckets: the people-nearby sum only looks at the 3×3 buckets around a cell; the exact distance to water
  // is then measured only for cells that have red cells nearby
  const bk = (x, y) => Math.floor((x * kx) / 1000) + ',' + Math.floor((y * ky) / 1000),
    redB = new Map();
  red.forEach((r) => {
    const k = bk(r.c[0], r.c[1]);
    if (!redB.has(k)) redB.set(k, []);
    redB.get(k).push(r);
  });
  // exact distance to the nearest wet cell: 250 m buckets searched ring by ring until no closer cell can exist
  const WB = 250,
    wetB = new Map(),
    wk = (x, y) => x + ',' + y;
  wet.forEach((w) => {
    const k = wk(Math.floor((w.c[0] * kx) / WB), Math.floor((w.c[1] * ky) / WB));
    if (!wetB.has(k)) wetB.set(k, []);
    wetB.get(k).push(w);
  });
  const nearestWet = (p) => {
    if (!wet.length) return Infinity;
    const bx = Math.floor((p[0] * kx) / WB),
      by = Math.floor((p[1] * ky) / WB);
    let best = Infinity;
    for (let r = 0; (r - 1) * WB < best; r++) {
      for (let dx = -r; dx <= r; dx++)
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          for (const w of wetB.get(wk(bx + dx, by + dy)) || []) {
            const d = dist(p, w.c);
            if (d < best) best = d;
          }
        }
    }
    return best;
  };
  const cand = [];
  D.cells.forEach((c, i) => {
    if (c.z !== 1 || !c.buildingCount) return;
    const bx = Math.floor((c.c[0] * kx) / 1000),
      by = Math.floor((c.c[1] * ky) / 1000);
    let near = 0;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const r of redB.get(bx + dx + ',' + (by + dy)) || [])
          if (dist(c.c, r.c) <= 1000) near += r.pop;
    if (!(near > 0)) return;
    const dmin = nearestWet(c.c);
    if (dmin < 150) return;
    cand.push({ i, c: c.c, b: c.buildingCount, dmin, near });
  });
  cand.sort((a, b) => b.near - a.near);
  const pick = [];
  for (const k of cand) {
    if (pick.every((p) => dist(p.c, k.c) > 500)) pick.push(k);
    if (pick.length === 5) break;
  }
  D.safe = pick;
  D.zoneTot = Array.from({ length: 3 }, () => ({ people: 0, bld: 0 }));
  for (const cell of D.cells) {
    const total = D.zoneTot[cell.z - 1];
    total.people += cell.pop;
    total.bld += cell.buildingCount;
  }
}

/* ---------- riverbank homes: upstairs is unreliable there (houses collapsed along the Vesdre in July 2021) → evacuate early ----------
   Distance to the river line (data/rivers.geojson, OpenStreetMap) ≤ riverbankM (assumption, data/params.json);
   without that file: distance to the river channel cells (deepest water nearby in the most frequent flood), + half a cell. */
function riverbank(D) {
  const m = +(PARAMS.riverbankM?.value ?? 50),
    pts = [];
  if (D.rivers?.length) {
    for (const l of D.rivers)
      for (let j = 1; j < l.length; j++) {
        const a = l[j - 1],
          b = l[j],
          n = Math.max(1, Math.ceil(distanceMetres(a, b) / 10));
        for (let i = 0; i <= n; i++)
          pts.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
      }
    D.bankSrc = 'rivers';
  } else {
    const r = (D.base || D.rps)[0];
    D.cells.forEach((c) => {
      if (c.depth[r] > 0 && c.depth[r] >= 0.9 * c.L[r]) pts.push(c.c);
    });
    D.bankSrc = 'channel proxy';
  }
  const lim = D.bankSrc === 'rivers' ? m : m + D.G.m / 2,
    kx = metresPerLongitudeDegree(D.bbox[1]),
    key = (x, y) => Math.floor((x * kx) / lim) + ':' + Math.floor((y * 110540) / lim),
    bk = new Map();
  pts.forEach((p) => {
    const k = key(p[0], p[1]);
    (bk.get(k) || bk.set(k, []).get(k)).push(p);
  });
  D.bankM = lim;
  D.bankN = 0;
  for (const b of D.blds) {
    b.bank = false;
    const gx = Math.floor((b.c[0] * kx) / lim),
      gy = Math.floor((b.c[1] * 110540) / lim);
    for (let dx = -1; dx <= 1 && !b.bank; dx++)
      for (let dy = -1; dy <= 1 && !b.bank; dy++)
        for (const p of bk.get(gx + dx + ':' + (gy + dy)) || [])
          if (distanceMetres(b.c, p) <= lim) {
            b.bank = true;
            break;
          }
    if (b.bank) D.bankN++;
  }
}

export { computeZones, riverbank };
