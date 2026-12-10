import { dangerAt, floodStyle } from '../app/live-model/hazard.js';
import { activeDataset, viewerState } from '../app/state.js';
import { empty, map, ready } from './map.js';
import { floodApiState } from '../services/api.js';
import { fmtFull } from '../shared/utils.js';
import { $, css, toast } from '../ui/dom.js';

// Map layers and selection tools used by the Live model panel.
/* ---------- area for model runs ---------- */
const km2 = (b) =>
  (b[2] - b[0]) * 111.32 * Math.cos((((b[1] + b[3]) / 2) * Math.PI) / 180) * (b[3] - b[1]) * 111.32;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
// run name from the area: the same area reuses the same output folder on the server instead of filling its disk
const runName = (p) =>
  p +
  '_' +
  floodApiState.area
    .map((v) => Math.round(v * 1000))
    .join('_')
    .replace(/-/g, 'm');
const region = () => ({ type: 'bbox', bbox: floodApiState.area });
function setArea(b) {
  floodApiState.area = b.map(r4);
  const k = km2(floodApiState.area);
  $('apiArea').innerHTML =
    `${floodApiState.area.join(', ')} <span class="hint">(W, S, E, N) · ${fmtFull(k)} km²${k > 3000 ? ' · <b class="err">too big: max 3000 km²</b>' : ''}</span>`;
  map?.getSource('apiArea')?.setData({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [b[0], b[1]],
              [b[2], b[1]],
              [b[2], b[3]],
              [b[0], b[3]],
              [b[0], b[1]]
            ]
          ]
        }
      }
    ]
  });
}
const needArea = () => {
  if (!floodApiState.area) throw new Error('Choose an area first.');
  return region();
};

/* ---------- map layers (added once the map is ready) ---------- */
function apiLayers() {
  ['apiArea', 'apiRoute', 'apiPts', 'apiFlood'].forEach((id) =>
    map.addSource(id, { type: 'geojson', data: empty() })
  );
  map.addLayer({
    id: 'api-flood',
    type: 'fill',
    source: 'apiFlood',
    layout: { visibility: 'none' },
    paint: { 'fill-opacity': 0.65, 'fill-color': '#4292c6' }
  });
  map.addLayer({
    id: 'api-area',
    type: 'line',
    source: 'apiArea',
    layout: { visibility: 'none' },
    paint: { 'line-color': css('--accent'), 'line-width': 2, 'line-dasharray': [3, 2] }
  });
  map.addLayer({
    id: 'api-route',
    type: 'line',
    source: 'apiRoute',
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': css('--unit'), 'line-width': 5, 'line-opacity': 0.85 }
  });
  map.addLayer({
    id: 'api-pts',
    type: 'circle',
    source: 'apiPts',
    layout: { visibility: 'none' },
    paint: {
      'circle-radius': ['match', ['get', 'k'], 'shelter', 6, 8],
      'circle-stroke-width': 2,
      'circle-stroke-color': '#fff',
      'circle-color': [
        'match',
        ['get', 'k'],
        'helper',
        css('--shel'),
        'person',
        css('--cut'),
        'shelter',
        ['case', ['get', 'dry'], css('--zg'), css('--zr')],
        'cell',
        css('--crit'),
        css('--unit')
      ]
    }
  });
  if (floodApiState.area) setArea(floodApiState.area);
  apiShow();
}
function apiShow() {
  if (viewerState.tab === 'api' && !floodApiState.area && activeDataset)
    setArea(activeDataset.bbox);
  if (!ready || !map.getLayer('api-area')) return;
  const v = viewerState.tab === 'api' ? 'visible' : 'none';
  ['api-flood', 'api-area', 'api-route', 'api-pts'].forEach((l) =>
    map.setLayoutProperty(l, 'visibility', v)
  );
  floodStyle();
}
const pts = { helper: null, person: null, shelters: [], cells: [], here: null };
function drawPts() {
  const f = (c, k, p) => ({
    type: 'Feature',
    properties: Object.assign({ k }, p || {}),
    geometry: { type: 'Point', coordinates: c }
  });
  map?.getSource('apiPts')?.setData({
    type: 'FeatureCollection',
    features: [
      ...pts.shelters.map((s) => f([s.lon, s.lat], 'shelter', { dry: s.dry })),
      ...pts.cells.map((c) => f(c, 'cell')),
      ...(pts.helper ? [f(pts.helper, 'helper')] : []),
      ...(pts.person ? [f(pts.person, 'person')] : []),
      ...(pts.here ? [f(pts.here, 'person')] : [])
    ]
  });
}
const drawRoute = (g) =>
  map
    ?.getSource('apiRoute')
    ?.setData(g ? { type: 'Feature', properties: {}, geometry: g } : empty());

/* ---------- clicks on the map while picking (box corners, helper, person) ---------- */
function apiPick(p) {
  if (!floodApiState.pick) return false;
  const k = floodApiState.pick;
  map.getCanvas().style.cursor = '';
  if (k === 'box') {
    if (!floodApiState.corner) {
      floodApiState.corner = p;
      map.getCanvas().style.cursor = 'crosshair';
      toast('Now click the opposite corner');
      return true;
    }
    const c = floodApiState.corner;
    floodApiState.corner = null;
    floodApiState.pick = null;
    setArea([
      Math.min(c[0], p[0]),
      Math.min(c[1], p[1]),
      Math.max(c[0], p[0]),
      Math.max(c[1], p[1])
    ]);
    return true;
  }
  floodApiState.pick = null;
  if (k === 'danger') {
    dangerAt(p);
    return true;
  }
  pts[k] = p;
  drawPts();
  $(k === 'helper' ? 'hHelpAt' : 'hNeedAt').textContent = `${r4(p[1])}, ${r4(p[0])}`;
  return true;
}
function startPick(k, msg) {
  floodApiState.pick = k;
  floodApiState.corner = null;
  map.getCanvas().style.cursor = 'crosshair';
  toast(msg);
}

export {
  apiLayers,
  apiPick,
  apiShow,
  drawPts,
  drawRoute,
  km2,
  needArea,
  pts,
  r4,
  runName,
  setArea,
  startPick
};
