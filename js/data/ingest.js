import { RETURN_PERIOD_FIELD } from '../config/depth.js';
import {
  bboxOf,
  centroidOf,
  gridLayout,
  makeIndex,
  pipPoly,
  polysOf,
  ringArea
} from '../shared/geometry.js';

/**
 * Convert imported layers into one dataset before replacing the active simulation.
 * Grid and building indices preserve feature order, including ties on cell edges.
 */
const ingest = (() => {
  const positive = (value) => (Number.isFinite(+value) && +value > 0 ? +value : 0);
  const point = (coords) =>
    Array.isArray(coords) &&
    coords.length >= 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1]) &&
    Math.abs(coords[0]) <= 180 &&
    Math.abs(coords[1]) <= 90;
  const layers = ['grid', 'observed', 'buildings', 'places', 'roads', 'towns', 'rivers', 'munis'];
  function polygons(geometry) {
    const polys = polysOf(geometry);
    if (
      !Array.isArray(polys) ||
      polys.some(
        (poly) =>
          !Array.isArray(poly) ||
          !poly.length ||
          poly.some((ring) => !Array.isArray(ring) || ring.length < 3 || !ring.every(point))
      )
    ) {
      throw new Error('Invalid polygon coordinates. Re-export in EPSG:4326 (longitude, latitude).');
    }
    return polys;
  }
  function positions(coords) {
    if (!Array.isArray(coords) || coords.length < 2 || !coords.every(point))
      throw new Error('Invalid line coordinates. Re-export in EPSG:4326.');
    return coords;
  }
  function gridData(features) {
    const cells = [],
      periods = new Set();
    for (const feature of features) {
      const geometry = feature?.geometry;
      const [poly] = polygons(geometry);
      if (!poly) continue;
      const properties = feature.properties || {},
        depth = {};
      for (const [key, value] of Object.entries(properties)) {
        const match = RETURN_PERIOD_FIELD.exec(key);
        if (!match) continue;
        const period = Number(match[1]);
        if (!Number.isSafeInteger(period) || period <= 0)
          throw new Error('Return periods must be positive whole years.');
        periods.add(period);
        depth[period] = positive(value);
      }
      const ring = poly[0],
        area = ringArea(ring);
      if (!(area > 0)) throw new Error('Grid polygons must have positive area.');
      cells.push({
        ring,
        poly,
        c: centroidOf(geometry),
        depth,
        pop: positive(properties.pop),
        area,
        obs: false,
        elev: properties.elev != null && Number.isFinite(+properties.elev) ? +properties.elev : null
      });
    }
    if (!cells.length) throw new Error('Grid file has no polygon cells.');
    const rps = [...periods].sort((a, b) => a - b);
    if (!rps.length)
      throw new Error('No depth columns found. Name them depth_rp10, depth_rp100, … (metres).');
    for (const cell of cells) for (const period of rps) cell.depth[period] ??= 0;
    return { cells, rps };
  }
  function read(files, log) {
    for (const key of layers)
      if (files[key] != null && !Array.isArray(files[key].features))
        throw new Error('Expected a GeoJSON feature collection for ' + key + '.');
    if (!files.grid?.features.length) throw new Error('Grid file is missing or has no features.');
    const features = (key) => files[key]?.features || [];
    const { cells, rps } = gridData(features('grid'));
    const bbox = bboxOf(cells.map((cell) => cell.ring));
    const layout = gridLayout(cells, bbox);
    // Each grid slot also backs several water-image buffers. A distant outlier can
    // otherwise allocate gigabytes for a handful of imported polygons.
    if (layout.nx * layout.ny > 1048576)
      throw new Error(
        'Grid extent is too large for the water image. Clip the grid to one study area.'
      );
    const ok = (m) => log.push({ e: 0, m });
    ok(
      `Grid: ${cells.length.toLocaleString()} cells, flood sizes ${rps.map((r) => '1-in-' + r).join(', ')}.`
    );
    if (!cells.some((c) => c.pop > 0)) ok('No "pop" column: resident counts will show 0.');
    const observed = features('observed')
      .flatMap((f) => polygons(f?.geometry))
      .map((poly) => ({ poly, b: bboxOf([poly[0]]) }));
    const inObserved = ([x, y]) =>
      observed.some(
        ({ poly, b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && pipPoly(x, y, poly)
      );
    if (observed.length) {
      cells.forEach((cell) => (cell.obs = inObserved(cell.c)));
      ok(
        `2021 flood: ${observed.length} polygon(s), ${cells.filter((c) => c.obs).length} cells inside.`
      );
    } else ok('No 2021 file: comparison with the satellite map is hidden.');
    const index = makeIndex(cells, (c) => bboxOf([c.ring]));
    const cellAt = ([x, y]) => index.query(x, y).find((i) => pipPoly(x, y, cells[i].poly)) ?? -1;
    const blds = [];
    for (const f of features('buildings')) {
      const geom = f?.geometry;
      if (!geom || (geom.type !== 'Point' && !polygons(geom).length)) continue;
      const c = centroidOf(geom);
      if (!point(c)) throw new Error('Invalid building coordinates.');
      const p = f.properties || {};
      blds.push({
        c,
        geom,
        h: positive(p.height ?? p.height_m) || 8,
        ci: cellAt(c),
        pop: positive(p.pop),
        use: p.use ?? null,
        kind: p.kind ?? null,
        fp: geom.type !== 'Point',
        area: positive(p.area),
        obs: inObserved(c)
      });
    }
    const missed = blds.filter((b) => b.ci < 0).length;
    ok(
      blds.length
        ? `Buildings: ${blds.length.toLocaleString()}${missed ? ` (${missed} outside the grid, not counted)` : ''}.`
        : 'No buildings file: building counts will show 0.'
    );
    const places = features('places')
      .filter((f) => f?.geometry?.type === 'Point')
      .map((f) => {
        const c = f.geometry.coordinates,
          p = f.properties || {};
        if (!point(c)) throw new Error('Invalid place coordinates.');
        return {
          c,
          ci: cellAt(c),
          kind: p.kind,
          group: p.group,
          name: p.name || '',
          area: positive(p.area_m2),
          h: positive(p.height_m),
          obs: inObserved(c)
        };
      });
    if (places.length) ok(`Places: ${places.length} (hospitals, schools, sports halls…).`);
    const roads = features('roads').filter((f) => f?.geometry?.type === 'LineString');
    roads.forEach((f) => positions(f.geometry.coordinates));
    if (roads.length) ok(`Roads: ${roads.length.toLocaleString()} from OpenStreetMap.`);
    const rivers = features('rivers').flatMap((f) => {
      const g = f?.geometry;
      if (g?.type === 'LineString') return [positions(g.coordinates)];
      if (g?.type === 'MultiLineString') return g.coordinates.map(positions);
      return [];
    });
    if (rivers.length) ok(`Rivers: ${rivers.length.toLocaleString()} lines (riverbank homes).`);
    const csvPoint = (o) =>
      [o.lon ?? o.lng ?? o.longitude ?? o.x, o.lat ?? o.latitude ?? o.y].map((v) =>
        v == null || String(v).trim() === '' ? NaN : Number(v)
      );
    const shelterCap = (files.shelterCap || [])
      .map((o) => ({
        name: o.name || '',
        c: csvPoint(o),
        cap: positive(o.capacity),
        source: o.source || ''
      }))
      .filter((s) => point(s.c) && s.cap > 0);
    if (shelterCap.length)
      ok(`Shelter capacities: ${shelterCap.length} sites with an official or checked capacity.`);
    const q2 = Array.isArray(files.q2) ? files.q2 : [];
    if (q2.length) ok(`Measures since 2021: ${q2.length}.`);
    const prm = (files.prm || [])
      .map((o) => ({
        name: o.name || '',
        c: csvPoint(o),
        r65: positive(o.residents_65plus),
        r80: positive(o.residents_80plus),
        source: o.source || ''
      }))
      .filter((o) => point(o.c));
    const munis = features('munis')
      .map((f) => ({ name: f?.properties?.name || '', polys: polygons(f?.geometry) }))
      .filter((m) => m.polys.length);
    const towns = features('towns')
      .filter((f) => f?.geometry?.type === 'Point' && point(f.geometry.coordinates))
      .map((f) => ({
        name: f.properties?.name || '',
        cls: f.properties?.class,
        c: f.geometry.coordinates
      }));
    return {
      cells,
      rps,
      blds,
      places,
      roads,
      rivers,
      shelterCap,
      q2,
      prm,
      munis,
      towns,
      bbox,
      layout,
      observed: files.observed || null,
      hasObs: observed.length > 0,
      hasFp: blds.filter((b) => b.fp).length > blds.length / 2
    };
  }
  /**
   * Normalize the grid and optional layers without changing the active dataset.
   * Use the returned data only when validation succeeds. Diagnostics use e=1
   * for an error and include the display message in m.
   * @param {object} files Layer object from AreaFiles.read() or the import dialog.
   */
  return function ingest(files) {
    const log = [];
    try {
      return { log, data: read(files, log) };
    } catch (error) {
      log.push({ e: 1, m: error.message });
      return { log };
    }
  };
})();

export { ingest };
