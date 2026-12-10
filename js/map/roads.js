import { FX } from '../app/render-hooks.js';
import { activeDataset, viewerState, selectedReturnPeriod } from '../app/state.js';
import { TravelThresholds } from '../config/model-settings.js';
import { MAJOR, VEH } from '../config/road-classes.js';
import { rng } from '../data/demo-data.js';
import { reduce } from './camera.js';
import { depthProps, empty, map, ready, render } from './map.js';
import { WV, pixAt, pixDepth, pixProps } from './water.js';
import { drawCoord } from '../reports/respond.js';
import {
  pointAlongRoute,
  roadNodeKey,
  distanceMetres,
  prepareRouteLine
} from '../shared/geography.js';
import { makePlan } from '../simulation/evac.js';
import { nowDepth } from '../simulation/hydrology.js';
import { invalidateRoadNetwork } from '../simulation/network.js';
import { $ } from '../ui/dom.js';

// Adapt the active study's road geometry and passability to map layers and routing.
/* ---------- road network: data/roads.geojson (OpenStreetMap export) when loaded, otherwise roads read from the map tiles on screen ----------
   roadSegs: one entry per road segment, with the deepest water found along it (sampled every 30 m) per flood size.
   cutPieces: 30 m pieces of car roads that flood, drawn red when the water on them is ≥ TravelThresholds.carDepth. */
let roadSegs = new Map(),
  roadLines = [],
  cutPieces = [],
  roadT = null;
function roadsReset() {
  roadSegs = new Map();
  roadLines = [];
  cutPieces = [];
  cars = [];
  invalidateRoadNetwork();
  if (ready) {
    map.getSource('cut').setData(empty());
    map.getSource('cars').setData(empty());
  }
  if (activeDataset.roads?.length) {
    addRoads(
      activeDataset.roads.map((f) => ({
        pts: f.geometry.coordinates,
        car: f.properties.car !== 0,
        foot: f.properties.foot !== 0,
        bridge: !!f.properties.bridge,
        cls: f.properties.hw || f.properties.cls
      }))
    );
    finishRoads();
  }
}
function cellAt(p) {
  const i = activeDataset.G.at(p[0], p[1]);
  return i < 0 ? null : activeDataset.cells[i];
}
function depthAt(p) {
  return cellAt(p)?.depth || null;
}
function addRoads(lines) {
  let added = 0;
  for (const L of lines) {
    const pts = L.pts;
    if (L.car) roadLines.push(pts);
    for (let j = 1; j < pts.length; j++) {
      const a = pts[j - 1],
        b = pts[j],
        key = roadNodeKey(a) + '|' + roadNodeKey(b);
      if (roadSegs.has(key) || roadSegs.has(roadNodeKey(b) + '|' + roadNodeKey(a))) continue;
      const len = distanceMetres(a, b),
        n = Math.max(1, Math.ceil(len / 30)),
        dep = {},
        cs = new Set();
      for (let s = 0; s < n; s++) {
        const t0 = s / n,
          t1 = (s + 1) / n,
          q = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0],
          e = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1],
          c = cellAt([(q[0] + e[0]) / 2, (q[1] + e[1]) / 2]);
        if (!c) continue;
        activeDataset.rps.forEach((r) => (dep[r] = Math.max(dep[r] || 0, c.depth[r])));
        if (activeDataset.rps.some((r) => c.depth[r] > 0)) cs.add(c);
        const px = pixAt([(q[0] + e[0]) / 2, (q[1] + e[1]) / 2]),
          pd = (r) => Math.max(c.depth[r], px >= 0 && WV?.dep[r] ? WV.dep[r][px] : 0); // deepest of drawn water and cell
        if (L.car && activeDataset.rps.some((r) => pd(r) > TravelThresholds.carDepth)) {
          const d = {};
          activeDataset.rps.forEach((r) => (d[r] = pd(r)));
          cutPieces.push({ a: q, b: e, len: len / n, dep: d, c, px });
        }
      }
      roadSegs.set(key, {
        a,
        b,
        len,
        dep,
        cs: [...cs],
        car: L.car,
        foot: L.foot,
        bridge: L.bridge,
        cls: L.cls
      });
      added++;
    }
  }
  return added;
}
function finishRoads() {
  invalidateRoadNetwork();
  if (!ready) return;
  map.getSource('cut').setData({
    type: 'FeatureCollection',
    features: cutPieces.map((s) => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [s.a, s.b] },
      properties: s.px >= 0 && WV ? pixProps(s.px) : depthProps(s.c)
    }))
  });
  spawnCars();
  render();
  makePlan();
  if (viewerState.tab === 'coord') drawCoord();
}
function collectRoads() {
  if (activeDataset?.roads?.length) return;
  clearTimeout(roadT);
  roadT = setTimeout(() => {
    if (!ready || !activeDataset) return;
    const [x0, y0, x1, y1] = activeDataset.bbox,
      inB = (p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1,
      lines = [];
    for (const f of map.querySourceFeatures('osm', { sourceLayer: 'transportation' })) {
      if (!VEH.includes(f.properties.class)) continue;
      const g = f.geometry;
      for (const pts of g.type === 'LineString'
        ? [g.coordinates]
        : g.type === 'MultiLineString'
          ? g.coordinates
          : [])
        if (pts.some(inB))
          lines.push({
            pts,
            cls: f.properties.class,
            car: true,
            foot: !MAJOR.slice(0, 2).includes(f.properties.class),
            bridge: f.properties.brunnel === 'bridge'
          });
    }
    if (addRoads(lines)) finishRoads();
  }, 500);
}
function cutKm(r, now) {
  let m = 0;
  for (const s of cutPieces)
    if (
      (now ? (s.px >= 0 && WV ? pixDepth(s.px, r) : nowDepth(s.c, r)) : s.dep[r]) >
      TravelThresholds.carDepth
    )
      m += s.len;
  return m / 1000;
}

/* ---------- cars: illustration only (no traffic data); they stop where the street is under water ---------- */
let cars = [];
function spawnCars() {
  if (!ready) return;
  const R = rng(5),
    lines = roadLines.map(prepareRouteLine).filter((l) => l.len > 150);
  cars = [];
  if (!lines.length) return;
  for (let k = 0; k < Math.min(150, lines.length * 2); k++) {
    const l = lines[Math.floor(R() * lines.length)];
    cars.push({ l, s: R() * l.len, dir: R() < 0.5 ? 1 : -1, v: 8 + R() * 6 });
  }
}
function stepCars(now, dt) {
  if (!cars.length || !$('tCars').checked || viewerState.tab === 'safety') return;
  const f = [],
    r = selectedReturnPeriod();
  for (const c of cars) {
    const p = pointAlongRoute(c.l, c.s),
      cl = cellAt(p),
      stuck = cl && nowDepth(cl, r) > TravelThresholds.carDepth;
    if (!stuck && !reduce) {
      c.s += c.dir * c.v * 5 * dt;
      if (c.s < 0 || c.s > c.l.len) {
        c.dir *= -1;
        c.s = Math.max(0, Math.min(c.l.len, c.s));
      }
    } // moves 5× faster than real
    f.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: p },
      properties: { k: stuck ? 1 : 0 }
    });
  }
  map.getSource('cars').setData({ type: 'FeatureCollection', features: f });
}

function bindRoadAnimation() {
  FX.push(stepCars);
}

export { bindRoadAnimation, cellAt, collectRoads, cutKm, cutPieces, depthAt, roadSegs, roadsReset };
