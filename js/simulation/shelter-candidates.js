import { WET_DEPTH_METRES } from '../config/depth.js';
import { distanceMetres } from '../shared/geography.js';
import { fmtFull } from '../shared/utils.js';
import { Routing } from './routing.js';

const SPHERE_M2 = 3.5; // m² of covered floor per person in a shelter (Sphere humanitarian minimum standard)
/* ---------- shelters: type, capacity, safety criteria ----------
   Types: overnight shelter (school, sports hall, community centre) = covered floor ÷ 3.5 m² per person (Sphere minimum);
          assembly point (stadium, park) = people gather briefly before transport: no capacity computed (set it by hand).
   Floor area: OpenStreetMap footprint, else the largest non-residential GHS-OBAT building within 60 m (use = 2: check Annex 2).
   Floors = height ÷ 3.5 m (at least 1). Hard rules: dry in every flood size, not flooded in 2021, ≥ 150 m from flood water.
   Ranking: equal weights on 4 criteria (each as a rank among candidates): residents at risk within 1.5 km, capacity,
   height above the nearest flood water (DEM + EFAS 1-in-500), distance to flood water. No dry road at the biggest flood halves the score. */
const STYPE = {
  school: 'overnight',
  sports_hall: 'overnight',
  community_centre: 'overnight',
  stadium: 'assembly',
  park: 'assembly',
  shelter: 'overnight',
  candidate_shelter: 'overnight'
};
function floorArea(dataset, p) {
  if (p.area) return { a: p.area, h: p.h, src: 'OSM footprint' };
  let best = null;
  for (const b of dataset.blds)
    if (b.use === 2 && b.area > (best?.area || 0) && distanceMetres(p.c, b.c) <= 60) best = b;
  return best ? { a: best.area, h: best.h, src: 'GHS-OBAT building' } : { a: 0, h: 0, src: '' };
}
// published capacity (data/shelter_capacity.*, loaded as dataset.shelterCap): same site within 75 m, or same name within 300 m
const normName = (t) =>
  String(t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
function knownCap(dataset, p) {
  const L = dataset.shelterCap;
  if (!Array.isArray(L) || !L.length) return null;
  const n = normName(p.name);
  let best = null,
    bd = Infinity;
  for (const x of L) {
    if (!x?.c || !(+x.cap > 0)) continue;
    const d = distanceMetres(p.c, x.c);
    if ((d <= 75 || (n && normName(x.name) === n && d <= 300)) && d < bd) {
      bd = d;
      best = x;
    }
  }
  return best ? { cap: +best.cap, source: best.source || 'published capacity' } : null;
}
function shelterCandidates(dataset, graph) {
  if (!dataset.places?.length) return { list: [], out: {} };
  const top = dataset.rps[dataset.rps.length - 1],
    wet = dataset.cells.filter((c) => c.z > 1),
    red = wet.filter((c) => c.z === 3),
    flood = dataset.cells.filter((c) => c.depth[top] > 0),
    out = { zone: 0, near: 0, y2021: 0 };
  const cs = graph && Routing.componentSizes(graph),
    big = cs ? Math.max(...cs) : 0;
  const list = dataset.places
    .filter((p) => STYPE[p.kind] && p.ci >= 0)
    .map((p) => {
      const c = dataset.cells[p.ci];
      if (p.obs || c.obs) {
        out.y2021++;
        return null;
      } // inside the July 2021 satellite flood outline (Copernicus EMS)
      if (c.z !== 1 || c.depth[top] > WET_DEPTH_METRES) {
        out.zone++;
        return null;
      } // not in any mapped flood, extreme one included
      let dmin = Infinity,
        nw = null;
      for (const w of wet) {
        const d = distanceMetres(p.c, w.c);
        if (d < dmin) {
          dmin = d;
        }
      }
      for (const w of flood) {
        const d = distanceMetres(p.c, w.c);
        if (!nw || d < nw.d) nw = { w, d };
      }
      if (dmin < 150) {
        out.near++;
        return null;
      }
      let near = 0;
      for (const w of red) if (distanceMetres(p.c, w.c) <= 1500) near += w.pop;
      const stay = STYPE[p.kind],
        known = knownCap(dataset, p),
        fa = floorArea(dataset, p),
        floors = fa.h >= 7 ? Math.round(fa.h / 3.5) : 1,
        cap = known
          ? known.cap
          : stay === 'overnight' && fa.a
            ? Math.floor((fa.a * floors) / SPHERE_M2)
            : 0;
      p.capUnknown = stay === 'overnight' && !cap; // no published capacity and no floor area: flagged on the map, never given a made-up number
      const margin =
          c.elev != null && nw?.w.elev != null ? c.elev - (nw.w.elev + nw.w.depth[top]) : null,
        access = graph ? cs[Routing.nearestNode(graph, p.c)] >= big / 2 : null;
      return {
        ...p,
        stay,
        dmin,
        near,
        floors,
        cap,
        area: fa.a,
        capSrc: known
          ? `${fmtFull(known.cap)} places (${known.source})`
          : cap
            ? `${fmtFull(fa.a)} m² × ${floors} floor${floors > 1 ? 's' : ''} (${fa.src}) ÷ ${SPHERE_M2} m²`
            : '',
        capUnknown: p.capUnknown,
        margin,
        access
      };
    })
    .filter(Boolean);
  const rank = (k) => {
    const v = list.map((x) => x[k] ?? -Infinity).sort((a, b) => a - b);
    list.forEach(
      (x) => (x['r_' + k] = v.length > 1 ? v.indexOf(x[k] ?? -Infinity) / (v.length - 1) : 1)
    );
  };
  ['near', 'cap', 'margin', 'dmin'].forEach(rank);
  list.forEach(
    (x) =>
      (x.score =
        ((x.r_near + x.r_cap + x.r_margin + x.r_dmin) / 4) * (x.access === false ? 0.5 : 1))
  );
  return { list: list.sort((a, b) => b.score - a.score), out };
}
function pickShelters(cands, maxSites, fallbackCapacity) {
  const pick = [];
  for (const c of cands) {
    if (c.stay !== 'overnight' || c.access === false || !c.near || (!c.cap && !fallbackCapacity))
      continue;
    /* unknown capacity: not picked unless the team sets 'places when size unknown' */ if (
      pick.every((p) => distanceMetres(p.c, c.c) > 400)
    )
      pick.push(c);
    if (pick.length === maxSites) break;
  }
  return pick;
}

export { SPHERE_M2, pickShelters, shelterCandidates };
