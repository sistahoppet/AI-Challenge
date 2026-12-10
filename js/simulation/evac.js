import { WET_DEPTH_METRES } from '../config/depth.js';
import { activeDataset, selectedReturnPeriod } from '../app/state.js';
import { prepareRouteLine } from '../shared/geography.js';
import { drawPlan } from '../map/evacuation.js';
import { frameworkSettings } from '../reports/framework.js';
import { floodStart } from './hydrology.js';
import { gridGraph, roadGraph } from './network.js';
import { Routing } from './routing.js';
import { scenarioSettings } from './scenario.js';
import { evacuationState, capOf } from './shelters.js';

/* ---------- groups of ~400 m; wave = when water first reaches the group in the video (low ground and upstream first: an order, not hours) ---------- */
const tsCache = {};
function waveOf(t, r = selectedReturnPeriod()) {
  if (!isFinite(t)) return 3;
  let c = tsCache[r];
  if (!c) {
    const ts = activeDataset.cells.map((x) => floodStart(x, r)).filter(isFinite),
      lo = Math.min(...ts),
      hi = Math.max(...ts);
    c = tsCache[r] = [lo + (hi - lo) / 3, lo + (2 * (hi - lo)) / 3];
  }
  return t < c[0] ? 1 : t < c[1] ? 2 : 3;
}
function evacGroups(r) {
  const B = Math.max(1, Math.round(400 / activeDataset.G.m)),
    m = new Map();
  activeDataset.cells.forEach((c) => {
    if (!c.pop || !(evacuationState.who === 'red' ? c.z === 3 : c.depth[r] > WET_DEPTH_METRES))
      return;
    const key = Math.floor(c.gx / B) + ':' + Math.floor(c.gy / B);
    let g = m.get(key);
    if (!g) m.set(key, (g = { key, pop: 0, x: 0, y: 0, dmax: 0, ts: Infinity }));
    g.pop += c.pop;
    g.x += c.c[0] * c.pop;
    g.y += c.c[1] * c.pop;
    g.dmax = Math.max(g.dmax, c.depth[r]);
    g.ts = Math.min(g.ts, floodStart(c, r));
  });
  return [...m.values()].map((g) => ({
    key: g.key,
    pop: g.pop,
    c: [g.x / g.pop, g.y / g.pop],
    dmax: g.dmax,
    ts: g.ts,
    wave: waveOf(g.ts, r)
  }));
}
function planFor(r) {
  const groups = evacGroups(r).sort((a, b) => a.wave - b.wave || b.pop - a.pop),
    total = groups.reduce((s, g) => s + g.pop, 0),
    load = evacuationState.shelters.map(() => 0),
    routes = [];
  if (!evacuationState.shelters.length)
    return { r, kind: 'none', groups, routes, load, total, moved: 0, over: total, slow: 0 };
  const g = roadGraph(r, 'car') || gridGraph(r),
    trees = evacuationState.shelters.map((s) =>
      Routing.shortestPaths(g, Routing.nearestNode(g, s.c))
    );
  let moved = 0,
    over = 0,
    slow = 0;
  for (const [gi, gr] of groups.entries()) {
    const st = Routing.nearestNode(g, gr.c);
    let left = gr.pop;
    const order = trees
      .map((t, k) => k)
      .filter((k) => isFinite(trees[k].dist[st]))
      .sort((a, b) => trees[a].dist[st] - trees[b].dist[st]);
    const way = (k) => {
      const path = [gr.c];
      for (let u = st; u >= 0; u = trees[k].prev[u]) path.push(g.pts[u]);
      path.push(evacuationState.shelters[k].c);
      return prepareRouteLine(path);
    };
    if (order.length) gr.near = { ...way(order[0]), k: order[0] }; // where people go on their own (closest shelter): used by the drill
    for (const k of order) {
      if (left <= 0) break;
      const take = Math.min(left, capOf(k) - load[k]);
      if (take <= 0) continue;
      load[k] += take;
      left -= take; // fills the closest shelter with room
      // in time = get ready + walk + delay fits in the time available: the warning lead time, or less if the water arrives sooner
      const l = way(k),
        min = l.len / ((evacuationState.speed * 1000) / 60),
        avail = Math.min(
          scenarioSettings.leadMin,
          isFinite(gr.ts) ? gr.ts * scenarioSettings.mins : Infinity
        ),
        clear = frameworkSettings.mob + min + frameworkSettings.delay,
        ok = clear <= avail;
      moved += take;
      if (!ok) slow += take;
      routes.push({ ...l, min, avail, clear, people: take, wave: gr.wave, k, ok, gi });
      if (!ok) gr.slow = (gr.slow || 0) + take;
    }
    gr.left = left;
    over += left;
  }
  return { r, kind: g.kind, groups, routes, load, total, moved, over, slow, g, trees };
}
let planT = null;
function makePlan() {
  clearTimeout(planT);
  planT = setTimeout(() => {
    if (!activeDataset) return;
    evacuationState.plan = planFor(selectedReturnPeriod());
    drawPlan();
  }, 60);
}

export { makePlan, planFor, planT, tsCache, waveOf };
