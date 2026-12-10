import { viewerState } from '../app/state.js';
import { WaterConditions } from '../config/model-settings.js';
import { gridLayout } from '../shared/geometry.js';
import { timeToWaterLevel, waterLevel } from './flood-timing.js';

// Grid topology, local channel stage and illustrative flood arrival.

/* ---------- regular grid: find the cell under any point, neighbours for routing ---------- */
function buildGrid(D) {
  const { x0, y0, w, h, nx, ny } = D.layout || gridLayout(D.cells, D.bbox);
  const idx = new Int32Array(nx * ny).fill(-1);
  // cells from the API are slightly skewed squares: when a slot is taken, use the free neighbour on the side the centre leans to
  D.cells.forEach((c, i) => {
    const fx = (c.c[0] - x0) / w,
      fy = (c.c[1] - y0) / h;
    c.gx = Math.min(nx - 1, Math.floor(fx));
    c.gy = Math.min(ny - 1, Math.floor(fy));
    if (idx[c.gy * nx + c.gx] >= 0) {
      const sx = fx - c.gx < 0.5 ? -1 : 1,
        sy = fy - c.gy < 0.5 ? -1 : 1;
      for (const [dx, dy] of [
        [sx, 0],
        [0, sy],
        [sx, sy],
        [-sx, 0],
        [0, -sy]
      ]) {
        const x = c.gx + dx,
          y = c.gy + dy;
        if (x >= 0 && y >= 0 && x < nx && y < ny && idx[y * nx + x] < 0) {
          c.gx = x;
          c.gy = y;
          break;
        }
      }
    }
    idx[c.gy * nx + c.gx] = i;
  });
  D.G = {
    x0,
    y0,
    w,
    h,
    nx,
    ny,
    idx,
    m: w * 111320 * Math.cos((y0 * Math.PI) / 180),
    at: (x, y) => {
      const ix = Math.floor((x - x0) / w),
        iy = Math.floor((y - y0) / h);
      return ix < 0 || iy < 0 || ix >= nx || iy >= ny ? -1 : idx[iy * nx + ix];
    }
  };
  stageModel(D);
}
/* ---------- how the water arrives (video) ----------
   Each valley section fills from its riverbed: L = deepest water within ~250 m (the channel); a cell gets water once the local
   level has risen by (L − its own depth), so its depth at a moment = depth − (1 − rise) × L, and at the peak it equals the EFAS depth.
   Upstream sections rise first: delay ∝ how far down the channel is (ground height of the lowest flooded cell nearby, Copernicus DEM).
   The order follows the terrain; the timing itself is illustrative (no hydraulic model). */
function stageModel(D) {
  const G = D.G,
    kx = Math.min(G.nx, Math.max(1, Math.round(250 / G.m))),
    ky = Math.min(G.ny, Math.max(1, Math.round(250 / (G.h * 110540)))),
    hasZ = D.cells.some((c) => c.elev != null);
  const wetC = D.cells.map((c) => D.rps.some((r) => c.depth[r] > 0)); // dry neighbours change neither L nor the riverbed height
  D.cells.forEach((c) => {
    c.L = {};
    D.rps.forEach((r) => (c.L[r] = c.depth[r]));
    c.ech = c.elev;
    for (let dy = -ky; dy <= ky; dy++)
      for (let dx = -kx; dx <= kx; dx++) {
        const x = c.gx + dx,
          y = c.gy + dy;
        if (x < 0 || y < 0 || x >= G.nx || y >= G.ny) continue;
        const j = G.idx[y * G.nx + x];
        if (j < 0 || !wetC[j]) continue;
        const o = D.cells[j];
        for (const r of D.rps) if (o.depth[r] > c.L[r]) c.L[r] = o.depth[r];
        if (hasZ && o.elev != null && (c.ech == null || o.elev < c.ech)) c.ech = o.elev;
      }
  });
  let hi = -Infinity,
    lo = Infinity;
  for (const cell of D.cells)
    if (cell.ech != null && D.rps.some((r) => cell.depth[r] > 0)) {
      hi = Math.max(hi, cell.ech);
      lo = Math.min(lo, cell.ech);
    }
  D.cells.forEach(
    (c) =>
      (c.lag =
        hasZ && hi > lo && c.ech != null
          ? WaterConditions.arrivalLag * Math.min(1, Math.max(0, (hi - c.ech) / (hi - lo)))
          : 0)
  );
  D.hasTerrain = hasZ;
}
const riseAt = (c, r, T) =>
  Math.max(waterLevel(T - c.lag), Math.min(1, WaterConditions.initialDepth / (c.L[r] || 1)));
function nowDepth(c, r, T = viewerState.timelineFraction) {
  const d = c.depth[r];
  if (!d) return 0;
  return Math.max(0, d - (1 - riseAt(c, r, T)) * c.L[r]);
}
// moment (0..1 of the video) when the cell starts to get water: used for evacuation waves
function floodStart(c, r) {
  const d = c.depth[r];
  if (!d) return Infinity;
  const v = 1 - d / c.L[r];
  return c.lag + timeToWaterLevel(v);
}

export { buildGrid, floodStart, nowDepth };
