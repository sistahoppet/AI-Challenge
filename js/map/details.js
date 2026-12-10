import { TravelThresholds } from '../config/model-settings.js';
import { rng } from '../data/demo-data.js';
import { bboxOf } from '../shared/geometry.js';
import { MAJOR, VEH } from '../config/road-classes.js';
import { activeDataset, viewerState } from '../app/state.js';
import { drawLegend } from './annotations.js';
import { applyLayers, depthProps, map, over, overMax } from './map.js';
import { $, css } from '../ui/dom.js';

// details.js - Real map details from OpenStreetMap (rivers, streets, trees, buildings, names), people dots, illustrative cars, streets cut by water.

/* ---------- OpenStreetMap layers (OpenFreeMap vector tiles, OpenMapTiles schema) ---------- */
const roadW = (f) => [
  'interpolate',
  ['exponential', 1.6],
  ['zoom'],
  11,
  ['*', f, ['match', ['get', 'class'], MAJOR, 1.6, ['secondary', 'tertiary'], 1.1, 0.5]],
  17,
  ['*', f, ['match', ['get', 'class'], MAJOR, 16, ['secondary', 'tertiary'], 12, 'minor', 8, 5]]
];
const halo = () => ({ 'text-halo-color': css('--osm-halo'), 'text-halo-width': 1.6 });
// [layer id, paint property, colour token]: re-applied when the theme changes
const DCOL = [
  ['osm-urban', 'fill-color', '--osm-urban'],
  ['osm-park', 'fill-color', '--osm-grass'],
  ['osm-grass', 'fill-color', '--osm-grass'],
  ['osm-wood', 'fill-color', '--osm-wood'],
  ['osm-water', 'fill-color', '--osm-river'],
  ['osm-river', 'line-color', '--osm-river'],
  ['osm-road-case', 'line-color', '--osm-case'],
  ['osm-path', 'line-color', '--osm-case'],
  ['osm-bld', 'fill-color', '--osm-bld'],
  ['osm-bld-3d', 'fill-extrusion-color', '--osm-bld'],
  ['osm-river-name', 'text-color', '--osm-river-ink'],
  ['osm-street-name', 'text-color', '--osm-label'],
  ['osm-place', 'text-color', '--ink'],
  ['roads-cut', 'line-color', '--cut'],
  ['roads-dmg', 'line-color', '--dmg'],
  ['cars', 'circle-color', '--car']
];
function detailLayers(part) {
  const o = { source: 'osm' },
    road = () => ['match', ['get', 'class'], MAJOR, css('--osm-major'), css('--osm-road')];
  if (part === 'base')
    return [
      {
        ...o,
        id: 'osm-urban',
        type: 'fill',
        'source-layer': 'landuse',
        filter: [
          'match',
          ['get', 'class'],
          ['residential', 'commercial', 'industrial', 'retail'],
          true,
          false
        ],
        paint: { 'fill-color': css('--osm-urban') }
      },
      {
        ...o,
        id: 'osm-grass',
        type: 'fill',
        'source-layer': 'landcover',
        filter: ['match', ['get', 'class'], ['grass', 'farmland', 'wetland'], true, false],
        paint: { 'fill-color': css('--osm-grass') }
      },
      {
        ...o,
        id: 'osm-park',
        type: 'fill',
        'source-layer': 'park',
        paint: { 'fill-color': css('--osm-grass') }
      },
      {
        ...o,
        id: 'osm-wood',
        type: 'fill',
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'wood'],
        paint: { 'fill-color': css('--osm-wood') }
      },
      {
        ...o,
        id: 'osm-water',
        type: 'fill',
        'source-layer': 'water',
        paint: { 'fill-color': css('--osm-river') }
      },
      {
        ...o,
        id: 'osm-river',
        type: 'line',
        'source-layer': 'waterway',
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': css('--osm-river'),
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10,
            ['match', ['get', 'class'], 'river', 1.6, 0.6],
            16,
            ['match', ['get', 'class'], 'river', 9, 'canal', 6, 2.5]
          ]
        }
      },
      {
        ...o,
        id: 'osm-path',
        type: 'line',
        'source-layer': 'transportation',
        minzoom: 14,
        filter: ['match', ['get', 'class'], ['path', 'track'], true, false],
        paint: { 'line-color': css('--osm-case'), 'line-width': 1, 'line-dasharray': [2, 2] }
      },
      {
        ...o,
        id: 'osm-road-case',
        type: 'line',
        'source-layer': 'transportation',
        filter: ['match', ['get', 'class'], VEH, true, false],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': css('--osm-case'), 'line-width': roadW(1.5) }
      },
      {
        ...o,
        id: 'osm-road',
        type: 'line',
        'source-layer': 'transportation',
        filter: ['match', ['get', 'class'], VEH, true, false],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': road(), 'line-width': roadW(1) }
      },
      {
        ...o,
        id: 'osm-probe',
        type: 'line',
        'source-layer': 'transportation',
        paint: { 'line-opacity': 0 }
      } // keeps street tiles loading on every background (closed streets, routes, cars)
    ];
  if (part === 'mid')
    return [
      {
        id: 'roads-dmg',
        type: 'line',
        source: 'cut',
        paint: {
          'line-color': css('--dmg'),
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2, 17, 6],
          'line-dasharray': [1.2, 1],
          'line-opacity': 0
        }
      },
      {
        id: 'roads-cut',
        type: 'line',
        source: 'cut',
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': css('--cut'),
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 17, 8],
          'line-opacity': 0
        }
      },
      {
        ...o,
        id: 'osm-bld',
        type: 'fill',
        'source-layer': 'building',
        minzoom: 13,
        paint: { 'fill-color': css('--osm-bld'), 'fill-opacity': 0.85 }
      },
      {
        ...o,
        id: 'osm-bld-3d',
        type: 'fill-extrusion',
        'source-layer': 'building',
        minzoom: 13,
        layout: { visibility: 'none' },
        paint: {
          'fill-extrusion-color': css('--osm-bld'),
          'fill-extrusion-height': 0,
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.9
        }
      }
      // no 3D forest blocks: big shapes are lifted to the ground height at their centre and float over slopes
    ];
  return [
    {
      ...o,
      id: 'osm-river-name',
      type: 'symbol',
      'source-layer': 'waterway',
      filter: ['==', ['get', 'class'], 'river'],
      layout: {
        'symbol-placement': 'line',
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Italic'],
        'text-size': 13,
        'text-letter-spacing': 0.1
      },
      paint: { 'text-color': css('--osm-river-ink'), ...halo() }
    },
    {
      ...o,
      id: 'osm-street-name',
      type: 'symbol',
      'source-layer': 'transportation_name',
      minzoom: 15,
      layout: {
        'symbol-placement': 'line',
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11
      },
      paint: { 'text-color': css('--osm-label'), ...halo() }
    },
    {
      ...o,
      id: 'osm-place',
      type: 'symbol',
      'source-layer': 'place',
      filter: [
        'match',
        ['get', 'class'],
        ['city', 'town', 'village', 'suburb', 'hamlet'],
        true,
        false
      ],
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Bold'],
        'text-size': ['match', ['get', 'class'], ['city', 'town'], 16, 13]
      },
      paint: { 'text-color': css('--ink'), ...halo() }
    }
  ];
}
// checkbox → layers it controls
const DGROUPS = {
  tRiv: ['osm-water', 'osm-river', 'osm-river-name'],
  tRoad: ['osm-road-case', 'osm-road', 'osm-path', 'osm-street-name'],
  tTree: ['osm-wood', 'osm-grass', 'osm-park'],
  tOsmB: ['osm-bld', 'osm-bld-3d'],
  tNames: ['osm-place']
};
function detailVisibility() {
  const b = viewerState.basemap,
    fills = b === 'detail',
    lines = fills || b === 'satellite',
    three = viewerState.l3d,
    set = (id, on) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  set('osm-urban', fills);
  for (const [box, ids] of Object.entries(DGROUPS))
    ids.forEach((id) => {
      const t = map.getLayer(id).type,
        area = t === 'fill' || t === 'fill-extrusion';
      set(
        id,
        $(box).checked &&
          (area ? fills : lines) &&
          (id.endsWith('-3d') ? three && !activeDataset.hasFp : id === 'osm-bld' ? !three : true)
      );
    });
  map.setPaintProperty('osm-bld-3d', 'fill-extrusion-height', [
    '*',
    ['coalesce', ['get', 'render_height'], 6],
    viewerState.lift
  ]);
  set('people', $('tPeople').checked && viewerState.tab !== 'safety');
  set('cars', $('tCars').checked && viewerState.tab !== 'safety');
  set('roads-cut', viewerState.tab !== 'safety');
  set('roads-dmg', viewerState.tab !== 'safety');
}
function paintDetails() {
  map.setPaintProperty('roads-cut', 'line-opacity', [
    'case',
    ['>', over(), TravelThresholds.carDepth],
    0.95,
    0
  ]);
  map.setPaintProperty('roads-dmg', 'line-opacity', [
    'case',
    ['all', ['>', overMax(), TravelThresholds.carDepth], ['<=', over(), TravelThresholds.carDepth]],
    0.9,
    0
  ]); // water has gone: road may be damaged or covered in mud
  map.setPaintProperty('people', 'circle-color', [
    'case',
    ['>', over(), 0.01],
    css('--people-risk'),
    css('--people')
  ]);
}
function recolorDetails() {
  DCOL.forEach(([id, p, v]) => map.getLayer(id) && map.setPaintProperty(id, p, css(v)));
  map.setPaintProperty('osm-road', 'line-color', [
    'match',
    ['get', 'class'],
    MAJOR,
    css('--osm-major'),
    css('--osm-road')
  ]);
  ['osm-river-name', 'osm-street-name', 'osm-place'].forEach((id) =>
    map.setPaintProperty(id, 'text-halo-color', css('--osm-halo'))
  );
}
function addLiveLayers() {
  map.addLayer({
    id: 'people',
    type: 'circle',
    source: 'people',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 1.1, 16, 3.4],
      'circle-color': css('--people'),
      'circle-opacity': 0.85
    }
  });
  map.addLayer({
    id: 'cars',
    type: 'circle',
    source: 'cars',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2, 17, 5],
      'circle-color': ['case', ['==', ['get', 'k'], 1], css('--cut'), css('--car')],
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 1
    }
  });
}

/* ---------- people: 1 dot ≈ N residents. Real data: dots sit on the residential buildings that hold them (pop per building).
   Demo data only: dots are spread inside their cell. Rounding carries over so the dot total matches the residents. ---------- */
let perDot = 1;
function buildPeople() {
  const onB = activeDataset.blds.some((b) => b.pop > 0),
    src = onB ? activeDataset.blds.filter((b) => b.pop > 0 && b.ci >= 0) : activeDataset.cells,
    tot = src.reduce((s, x) => s + x.pop, 0),
    R = rng(11),
    f = [];
  let carry = 0;
  perDot = Math.max(1, Math.ceil(tot / 4000));
  src.forEach((x) => {
    carry += x.pop / perDot;
    let n = Math.floor(carry);
    carry -= n;
    const c = onB ? activeDataset.cells[x.ci] : x,
      b = onB ? null : bboxOf([c.ring]);
    while (n-- > 0)
      f.push({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: onB ? x.c : [b[0] + R() * (b[2] - b[0]), b[1] + R() * (b[3] - b[1])]
        },
        properties: depthProps(c)
      });
  });
  map.getSource('people').setData({ type: 'FeatureCollection', features: f });
  drawLegend();
}

export function bindMapDetails() {
  [
    'tRiv',
    'tRoad',
    'tTree',
    'tOsmB',
    'tNames',
    'tPeople',
    'tCars',
    'tCols',
    'tPlaces',
    'tZones'
  ].forEach(
    (id) =>
      ($(id).onchange = () => {
        applyLayers();
        drawLegend();
      })
  );
}

export {
  addLiveLayers,
  buildPeople,
  detailLayers,
  detailVisibility,
  halo,
  paintDetails,
  perDot,
  recolorDetails
};
