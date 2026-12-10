import { WET_DEPTH_METRES } from '../config/depth.js';
import { roadClosureTime } from './flood-timing.js';
import { activeDataset } from '../app/state.js';
import { DrillSettings, TravelThresholds, WaterConditions } from '../config/model-settings.js';
import { pointAlongRoute, prepareRouteLine } from '../shared/geography.js';
import { kindName } from '../map/places.js';
import { pixAt, pixCut } from '../map/water.js';
import { frameworkSettings } from '../reports/framework.js';
import { floodStart } from './hydrology.js';
import { Routing } from './routing.js';
import { scenarioSettings, clock } from './scenario.js';
import { evacuationState } from './shelters.js';

// Prepare travel, departure and shelter inputs for the deterministic evacuation model.
// Clock values use minutes relative to the start of the scenario.
//
// Model (a scenario built on assumptions, not a prediction):
//  - warning at (water reaches the homes − warning lead time); people who follow the order leave spread evenly over 2 × "time to get ready"
//  - they drive their route (OpenStreetMap streets) at the driving speed + delay; a street point closes once the water there reaches the
//    car limit (same water rise as the video): a car reaching it later is stuck
//  - shelters: chosen by the app (distance from the flood, height above it, capacity from floor area, people at risk nearby, dry road access).
//    Full on arrival: the car drives on to the closest shelter with room by road, among the chosen ones and the next best candidates; else "no place"
//  - people still home when the water arrives: upstairs if their building (GHS-OBAT height) is ≥ water + one floor (3 m), else trapped
//  - rescue teams take people out of danger at a fixed rate (people per hour) once mobilised (30 min after the first person is in danger)

// User assumptions, derived runs and the currently selected shelter share this UI session.
const drillState = {
  comply: 80,
  capX: 100,
  rescue: 60,
  share: 25,
  dec: { order: 'plan', full: 'redirect', help: 'local' },
  run: null,
  prep: null,
  best: null,
  sel: null,
  mk: []
};
const NC = 6;
const EXTRA_LEAD = [0, 60, 120];
const referenceDrillSettings = {
  comply: 80,
  capX: 100,
  rescue: 60,
  lead: 180,
  mob: 60,
  delay: 15,
  speed: 20
}; // starting point for the scoreboard (defaults of the app)
const clockM = (m) =>
  m < 0 ? `${clock(-m / scenarioSettings.mins)} before start` : clock(m / scenarioSettings.mins);

/**
 * Prepare route closure samples and group readiness for the current plan.
 * Times are scenario minutes and distances are metres along the route.
 * Route samples are cached on the plan paths and rebuilt with the plan.
 * @returns {object|null} Prepared data, or null until groups and shelters exist.
 */
function drillPrep() {
  const P = evacuationState.plan;
  if (!P?.groups.length || !evacuationState.shelters.length) return null;
  const r = P.r,
    M = scenarioSettings.mins,
    F = TravelThresholds.carDepth,
    G = activeDataset.G,
    B = Math.max(1, Math.round(400 / G.m));
  // minute when the water at a cell first reaches F (inverse of nowDepth's rise, same curve as floodStart)
  const cutT = (cell) =>
    roadClosureTime(cell.depth[r], cell.L[r] || 1, cell.lag, F, WaterConditions.initialDepth) * M;
  // closing time along a route: drawn water (same as the map) and grid cells, every 15 m
  const cellsOf = (l) => {
    if (l.cells) return l.cells;
    const out = [],
      seen = new Set();
    for (let s = 0; s <= l.len; s += 15) {
      const p = pointAlongRoute(l, s),
        i = G.at(p[0], p[1]),
        q = pixAt(p);
      if (seen.has(q + ':' + i)) continue;
      seen.add(q + ':' + i);
      const t = Math.min(i < 0 ? Infinity : cutT(activeDataset.cells[i]), pixCut(q, r, F, M));
      if (isFinite(t)) out.push([s, t]);
    }
    return (l.cells = out);
  };
  const key = (c) => Math.floor(c.gx / B) + ':' + Math.floor(c.gy / B),
    up = new Map(); // share of residents whose building keeps a floor above the water (GHS-OBAT height)
  for (const b of activeDataset.blds) {
    if (b.ci < 0) continue;
    const c = activeDataset.cells[b.ci],
      d = c.depth[r];
    if (!(d > WET_DEPTH_METRES)) continue;
    const k = key(c),
      w = b.pop || 1,
      u = up.get(k) || up.set(k, { a: 0, n: 0 }).get(k);
    u.n += w;
    if (b.h >= d + DrillSettings.storeyHeight && !b.bank) u.a += w;
  } // riverbank homes: upstairs unreliable, they must leave
  // when the water reaches the homes of a group: the residents' median moment (the group's first wet cell is often the riverbed)
  const tw = new Map();
  for (const c of activeDataset.cells) {
    if (!c.pop || !(c.depth[r] > WET_DEPTH_METRES)) continue;
    (tw.get(key(c)) || tw.set(key(c), []).get(key(c))).push([floodStart(c, r), c.pop]);
  }
  const midT = (k) => {
    const a = (tw.get(k) || []).sort((x, y) => x[0] - y[0]),
      h = a.reduce((s, x) => s + x[1], 0) / 2;
    let s = 0;
    for (const [t, p] of a) {
      s += p;
      if (s >= h) return t;
    }
    return null;
  };
  const groups = P.groups.map((g, gi) => {
    const u = up.get(g.key),
      tm = midT(g.key),
      legs = P.routes
        .filter((x) => x.gi === gi)
        .map((x) => (cellsOf(x), { n: x.people, l: x, k: x.k }));
    if (g.near) cellsOf(g.near);
    if (g.left > 0 && g.near) legs.push({ n: g.left, l: g.near, k: g.near.k });
    return {
      pop: g.pop,
      c: g.c,
      key: g.key,
      wave: g.wave,
      ts: (tm ?? g.ts) * M,
      dmax: g.dmax,
      up: u?.n ? u.a / u.n : 0,
      legs,
      near: g.near ? [{ n: g.pop, l: g.near, k: g.near.k }] : [],
      main: legs.length ? legs.reduce((a, b) => (b.n > a.n ? b : a)).k : (g.near?.k ?? -1)
    };
  });
  // area each shelter serves: the populated flooded cells of the groups sent to it (shown when a shelter is clicked)
  const gk = new Map(groups.map((g) => [g.key, g.main])),
    catchFC = {
      type: 'FeatureCollection',
      features: activeDataset.cells
        .filter((c) => c.pop && c.depth[r] > WET_DEPTH_METRES && gk.has(key(c)))
        .map((c) => ({
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: c.poly },
          properties: { k: gk.get(key(c)) }
        }))
    };
  return {
    groups,
    first: Math.min(...groups.map((g) => g.ts)),
    M,
    catchFC,
    rt: new Map(),
    rb: new Map()
  };
}

// next best shelters after the chosen ones: all ranked candidates for an overnight stay with dry road access (places from floor area)
function extraShelters() {
  const inPlan = new Set(evacuationState.shelters.map((s) => s.src));
  return (evacuationState.cands || [])
    .filter(
      (c) =>
        !inPlan.has(c) &&
        c.stay === 'overnight' &&
        c.access !== false &&
        (c.cap > 0 || evacuationState.cap > 0)
    )
    .map((c) => ({
      c: c.c,
      cap: c.cap || evacuationState.cap,
      name: c.name || kindName(c.kind),
      kind: c.kind,
      score: c.score
    }));
}
// road route between two shelters (one Dijkstra per full shelter, kept for the whole plan)
function roadBetween(a, b) {
  const pk = a.join() + '>' + b.join();
  if (drillState.prep.rb.has(pk)) return drillState.prep.rb.get(pk);
  const l = roadPath(a, b);
  drillState.prep.rb.set(pk, l);
  return l;
}
function roadPath(a, b) {
  const P = evacuationState.plan,
    g = P?.g;
  if (!g) return prepareRouteLine([a, b]);
  const k = a.join();
  let t = drillState.prep.rt.get(k);
  if (!t) {
    const s = Routing.nearestNode(g, a);
    if (s < 0) return null;
    t = Routing.shortestPaths(g, s);
    drillState.prep.rt.set(k, t);
  }
  const j = Routing.nearestNode(g, b);
  if (j < 0 || !isFinite(t.dist[j])) return null;
  const pts = [];
  for (let u = j; u >= 0; u = t.prev[u]) pts.push(g.pts[u]);
  return prepareRouteLine([a, ...pts.reverse(), b]);
}

/* ---------- choices → model options ---------- */
function drillOpts(dec = drillState.dec, a = {}) {
  const o = {
    lead: scenarioSettings.leadMin,
    comply: drillState.comply / 100,
    capX: drillState.capX / 100,
    mob: frameworkSettings.mob,
    delay: frameworkSettings.delay,
    v: (evacuationState.speed * 1000) / 60,
    rate: drillState.rescue,
    share: drillState.share / 100,
    ...a
  };
  return {
    ...o,
    guide: dec.order === 'near' ? 'near' : 'plan',
    door: dec.order === 'door',
    tall: dec.order === 'tall',
    lead: o.lead + (dec.early || 0),
    full: dec.full || 'redirect',
    support: dec.help === 'nat'
  };
}

export {
  drillState,
  referenceDrillSettings,
  EXTRA_LEAD,
  NC,
  clockM,
  drillOpts,
  drillPrep,
  extraShelters,
  roadBetween
};
