import { activeDataset, viewerState } from '../app/state.js';
import { TravelThresholds } from '../config/model-settings.js';
import { roadNodeKey } from '../shared/geography.js';
import { roadSegs } from '../map/roads.js';
import { pixDepth, pixLine } from '../map/water.js';
import { nowDepth } from './hydrology.js';

// Road graphs are reusable until the network or traversal settings change.
let graphCache = {};
function invalidateRoadNetwork() {
  graphCache = {};
}

/* ---------- route network: OpenStreetMap streets when loaded, otherwise grid cells (open ground) ---------- */
// mode: 'foot' | 'car'. limit: water depth above which a segment is closed (Infinity = open, deeper costs more unless plain).
// now: judge the water at the video's moment instead of the peak
function roadGraph(r, mode = 'foot', limit = Infinity, plain = false, now = false) {
  const key = [r, mode, limit, plain, now && viewerState.timelineFraction.toFixed(2)].join();
  if (graphCache[key]) return graphCache[key];
  if (Object.keys(graphCache).length > 24) graphCache = {};
  if (roadSegs.size < 50) return null;
  const id = new Map(),
    pts = [],
    adj = [];
  const node = (p) => {
    const k = roadNodeKey(p);
    let n = id.get(k);
    if (n === undefined) {
      n = pts.length;
      id.set(k, n);
      pts.push(p);
      adj.push([]);
    }
    return n;
  };
  for (const s of roadSegs.values()) {
    s.qs ??= pixLine(s.a, s.b); // depth = deepest drawn water along the street (and its grid cells)
    const d = Math.max(
      now ? s.cs.reduce((m, c) => Math.max(m, nowDepth(c, r)), 0) : s.dep[r] || 0,
      s.qs.reduce((m, q) => Math.max(m, pixDepth(q, r, viewerState.timelineFraction, !now)), 0)
    );
    if (!s[mode] || d > limit) continue;
    const a = node(s.a),
      b = node(s.b),
      w =
        plain || limit < Infinity
          ? s.len
          : s.len * (1 + 4 * Math.max(0, d - TravelThresholds.carDepth));
    adj[a].push(b, w);
    adj[b].push(a, w);
  } // deep streets cost more
  return (graphCache[key] = { pts, adj, kind: 'streets' });
}
function gridGraph(r) {
  const G = activeDataset.G,
    pts = activeDataset.cells.map((c) => c.c),
    adj = activeDataset.cells.map(() => []);
  activeDataset.cells.forEach((c, i) => {
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [1, 1],
      [1, -1]
    ]) {
      const x = c.gx + dx,
        y = c.gy + dy;
      if (x < 0 || y < 0 || x >= G.nx || y >= G.ny) continue;
      const j = G.idx[y * G.nx + x];
      if (j < 0) continue;
      const w = G.m * Math.hypot(dx, dy) * (1 + 2 * (c.depth[r] + activeDataset.cells[j].depth[r]));
      adj[i].push(j, w);
      adj[j].push(i, w);
    }
  });
  return { pts, adj, kind: 'ground' };
}

export { gridGraph, invalidateRoadNetwork, roadGraph };
