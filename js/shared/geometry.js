/* ---------- geometry helpers ---------- */
function ringArea(r) {
  const lat0 = (r[0][1] * Math.PI) / 180,
    kx = 111320 * Math.cos(lat0),
    ky = 110540;
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    a += r[j][0] * kx * (r[i][1] * ky) - r[i][0] * kx * (r[j][1] * ky);
  return Math.abs(a / 2);
}
function pipRing(x, y, r) {
  let ins = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0],
      yi = r[i][1],
      xj = r[j][0],
      yj = r[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
function pipPoly(x, y, poly) {
  if (!pipRing(x, y, poly[0])) return false;
  for (let k = 1; k < poly.length; k++) if (pipRing(x, y, poly[k])) return false;
  return true;
}
function polysOf(g) {
  if (!g) return [];
  if (g.type === 'Polygon') return [g.coordinates];
  if (g.type === 'MultiPolygon') return g.coordinates;
  return [];
}
function bboxOf(list) {
  const b = [180, 90, -180, -90];
  for (const r of list)
    for (const p of r) {
      if (p[0] < b[0]) b[0] = p[0];
      if (p[1] < b[1]) b[1] = p[1];
      if (p[0] > b[2]) b[2] = p[0];
      if (p[1] > b[3]) b[3] = p[1];
    }
  return b;
}
function centroidOf(g) {
  if (g.type === 'Point') return g.coordinates;
  const ps = polysOf(g);
  if (!ps.length) return null;
  const r = ps[0][0];
  let x = 0,
    y = 0;
  const n = r.length - 1 || 1;
  for (let i = 0; i < n; i++) {
    x += r[i][0];
    y += r[i][1];
  }
  return [x / n, y / n];
}
function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)] || 0;
}
// A very large polygon among small cells is cheaper to test than to insert into
// every bucket it crosses. Keep original indices so overlapping cells keep their tie order.
function makeIndex(items, getBox) {
  const boxes = items.map(getBox),
    width = Math.max(1e-4, median(boxes.map((b) => b[2] - b[0]))),
    buckets = new Map(),
    large = [];
  boxes.forEach((box, i) => {
    const [left, bottom, right, top] = box.map((v) => Math.floor(v / width));
    if ((right - left + 1) * (top - bottom + 1) > 256) {
      large.push(i);
      return;
    }
    for (let x = left; x <= right; x++)
      for (let y = bottom; y <= top; y++) {
        const key = x + ':' + y;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(i);
      }
  });
  return {
    query(x, y) {
      const hits = buckets.get(Math.floor(x / width) + ':' + Math.floor(y / width)) || [];
      return large.length
        ? [
            ...hits,
            ...large.filter((i) => {
              const b = boxes[i];
              return x >= b[0] && y >= b[1] && x <= b[2] && y <= b[3];
            })
          ].sort((a, b) => a - b)
        : hits;
    }
  };
}

function gridLayout(cells, bbox) {
  const boxes = cells.map((c) => bboxOf([c.ring]));
  const w = median(boxes.map((b) => b[2] - b[0])) || 1e-3,
    h = median(boxes.map((b) => b[3] - b[1])) || 1e-3;
  const [x0, y0, x1, y1] = bbox;
  return {
    x0,
    y0,
    w,
    h,
    nx: Math.max(1, Math.round((x1 - x0) / w)),
    ny: Math.max(1, Math.round((y1 - y0) / h))
  };
}

/** Bounds for imported map overlays, including 3D positions and GeometryCollections. */
function geometryBounds(features) {
  const bounds = [180, 90, -180, -90];
  function visit(coords) {
    if (!Array.isArray(coords)) throw new Error('invalid GeoJSON coordinates');
    if (!coords.length) return;
    if (Array.isArray(coords[0])) {
      coords.forEach(visit);
      return;
    }
    const [x, y] = coords;
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90)
      throw new Error('coordinates look projected (metres): re-export with gdf.to_crs(4326)');
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
  }
  function geometry(g) {
    if (!g) return;
    if (g.type === 'GeometryCollection') g.geometries.forEach(geometry);
    else visit(g.coordinates);
  }
  features.forEach((f) => geometry(f.geometry));
  if (bounds[0] > bounds[2]) throw new Error('no coordinates found');
  return bounds;
}

export { bboxOf, centroidOf, geometryBounds, gridLayout, makeIndex, pipPoly, polysOf, ringArea };
