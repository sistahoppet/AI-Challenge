import { activeDataset, selectedReturnPeriod } from '../app/state.js';
import { map } from '../map/map.js';
import { kindName } from '../map/places.js';
import { weatherState } from '../app/weather-session.js';
import { fmt, fmtFull } from '../shared/utils.js';
import { css } from '../ui/dom.js';

// Map styles, columns and source notes for the built-in datasets shown in the Data tab.
const seq = (lo, hi, a, b) => ['interpolate', ['linear'], ['get', a], lo, b[0], hi, b[1]]; // one hue, light → dark
let elevationRange, maxPopulation;
const DSETS = [
  {
    id: 'efas',
    name: 'Water depth',
    src: 'EFAS flood hazard maps (Copernicus CEMS)',
    file: 'cems-efas/Europe_RP10 · RP100 · RP500_filled_depth.tif',
    kind: 'challenge',
    count: () => `${fmtFull(activeDataset.cells.length)} cells (~60 × 90 m)`,
    fields: () =>
      (activeDataset.base || activeDataset.rps).map((r) => 'depth_rp' + r).join(', ') + ' (m)',
    layer: () => ({
      id: 'raw-efas',
      type: 'fill',
      source: 'cells',
      paint: {
        'fill-color': [
          'step',
          ['get', 'r' + selectedReturnPeriod()],
          css('--w1'),
          0.5,
          css('--w2'),
          1.5,
          css('--w3')
        ],
        'fill-opacity': ['case', ['>', ['get', 'r' + selectedReturnPeriod()], 0], 0.85, 0]
      }
    }),
    legend: () => `Depth for 1-in-${selectedReturnPeriod()} (change the flood size in Simulate)`,
    ramp: () => [
      [css('--w1'), '< 0.5 m'],
      [css('--w2'), '0.5–1.5 m'],
      [css('--w3'), '> 1.5 m']
    ],
    rows: () => [
      ['cell', 'lon', 'lat', ...activeDataset.rps.map((r) => 'depth_rp' + r)],
      ...activeDataset.cells.map((c, i) => [
        i,
        c.c[0].toFixed(5),
        c.c[1].toFixed(5),
        ...activeDataset.rps.map((r) => c.depth[r])
      ])
    ]
  },
  {
    id: 'dem',
    name: 'Ground height',
    src: 'Copernicus DEM GLO-30 (AWS open data)',
    file: 'Copernicus_DSM_COG_10_N50_00_E005_00_DEM (lowest value per cell)',
    kind: 'external',
    count: () => `${fmtFull(activeDataset.cells.filter((c) => c.elev != null).length)} cells`,
    fields: () => 'elev (m above sea level)',
    layer: () => {
      const z = activeDataset.cells.map((c) => c.elev).filter((v) => v != null),
        lo = Math.min(...z),
        hi = Math.max(...z);
      elevationRange = [lo, hi];
      return {
        id: 'raw-dem',
        type: 'fill',
        source: 'cells',
        paint: {
          'fill-color': seq(lo, hi, 'elev', ['#f3ead8', '#6b4219']),
          'fill-opacity': ['case', ['>=', ['get', 'elev'], 0], 0.8, 0]
        }
      };
    },
    legend: () => 'Ground height',
    ramp: () => [
      ['#f3ead8', `${Math.round(elevationRange?.[0] ?? 0)} m`],
      ['#6b4219', `${Math.round(elevationRange?.[1] ?? 0)} m`]
    ],
    rows: () => [
      ['cell', 'lon', 'lat', 'elev_m'],
      ...activeDataset.cells.map((c, i) => [i, c.c[0].toFixed(5), c.c[1].toFixed(5), c.elev ?? ''])
    ]
  },
  {
    id: 'pop',
    name: 'Residents',
    src: 'GHS-POP R2023A, 2020 (JRC), ~1 km cells shared over residential buildings',
    file: 'ghs_pop/GHS_POP_E2020_GLOBE_R2023A_4326_30ss',
    kind: 'challenge',
    count: () =>
      `${fmtFull(activeDataset.cells.reduce((s, c) => s + c.pop, 0))} residents in the study area`,
    fields: () => 'pop (residents per cell)',
    layer: () => {
      const hi = Math.max(1, ...activeDataset.cells.map((c) => c.pop));
      maxPopulation = hi;
      return {
        id: 'raw-pop',
        type: 'fill',
        source: 'cells',
        paint: {
          'fill-color': seq(0, hi, 'pop', ['#fdeee6', '#9c2a12']),
          'fill-opacity': ['case', ['>', ['get', 'pop'], 0], 0.8, 0]
        }
      };
    },
    legend: () => 'Residents per cell',
    ramp: () => [
      ['#fdeee6', '0'],
      ['#9c2a12', fmt(maxPopulation || 0)]
    ],
    rows: () => [
      ['cell', 'lon', 'lat', 'residents'],
      ...activeDataset.cells.map((c, i) => [
        i,
        c.c[0].toFixed(5),
        c.c[1].toFixed(5),
        c.pop.toFixed(1)
      ])
    ]
  },
  {
    id: 'obat',
    name: 'Buildings',
    src: 'GHS-OBAT R2024A, 2020 (JRC)',
    file: 'obat_be/GHS_OBAT_GPKG_BEL_E2020_R2024A_V1_0.gpkg',
    kind: 'challenge',
    count: () => `${fmtFull(activeDataset.blds.length)} buildings`,
    fields: () =>
      'height (m), use (1 residential, 2 non-residential: check Annex 2), area (m²), residents placed',
    layer: () => ({
      id: 'raw-obat',
      type: 'circle',
      source: 'bldpt',
      paint: {
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['zoom'],
          11,
          ['interpolate', ['linear'], ['get', 'h'], 3, 1, 15, 2.5],
          16,
          ['interpolate', ['linear'], ['get', 'h'], 3, 3, 15, 8]
        ],
        'circle-color': [
          'match',
          ['get', 'use'],
          1,
          css('--c-mod'),
          2,
          css('--wave2'),
          css('--muted')
        ],
        'circle-stroke-color': '#fff',
        'circle-stroke-width': 0.5
      }
    }),
    legend: () => 'Buildings by use (size = height)',
    ramp: () => [
      [css('--c-mod'), 'Residential (use 1)'],
      [css('--wave2'), 'Non-residential (use 2)'],
      [css('--muted'), 'Unknown']
    ],
    rows: () => [
      ['lon', 'lat', 'height_m', 'use', 'area_m2', 'residents'],
      ...activeDataset.blds.map((b) => [
        b.c[0].toFixed(6),
        b.c[1].toFixed(6),
        b.h,
        b.use ?? '',
        b.area || '',
        (b.pop || 0).toFixed(2)
      ])
    ]
  },
  {
    id: 'ems',
    name: 'Water seen by satellite, July 2021',
    src: 'Copernicus EMS rapid mapping EMSR518 (images 15 and 18 July 2021)',
    file: 'ems_be/EMSR518_AOI01_DEL_*_observedEventA',
    kind: 'challenge',
    count: () => `${(activeDataset.observed?.features || []).length} polygons`,
    fields: () => 'event_type, notation, area',
    layer: () => ({
      id: 'raw-ems',
      type: 'fill',
      source: 'obs',
      paint: { 'fill-color': css('--obs'), 'fill-opacity': 0.6, 'fill-outline-color': css('--ink') }
    }),
    legend: () => 'Flooded area seen by satellite',
    ramp: () => [[css('--obs'), 'July 2021']],
    rows: () => {
      const f = activeDataset.observed?.features || [],
        k = [...new Set(f.flatMap((x) => Object.keys(x.properties || {})))];
      return [k, ...f.map((x) => k.map((c) => x.properties?.[c] ?? ''))];
    }
  },
  {
    id: 'places',
    name: 'Key sites',
    src: 'OpenStreetMap via OpenFreeMap tiles (© OSM contributors)',
    file: 'data/places.geojson',
    kind: 'external',
    count: () => {
      const c = {};
      (activeDataset.places || []).forEach((p) => (c[p.kind] = (c[p.kind] || 0) + 1));
      return (
        `${(activeDataset.places || []).length} sites: ` +
        Object.entries(c)
          .map(([k, n]) => `${n} ${kindName(k).toLowerCase()}`)
          .join(', ')
      );
    },
    fields: () => 'kind, name, footprint area (m²), height (m)',
    layer: () => ({
      id: 'raw-places',
      type: 'circle',
      source: 'places',
      paint: {
        'circle-radius': 6,
        'circle-color': [
          'match',
          ['get', 'group'],
          'critical',
          css('--crit'),
          'shelter',
          css('--shel'),
          css('--osm-wood3')
        ],
        'circle-stroke-color': '#fff',
        'circle-stroke-width': 1.5
      }
    }),
    legend: () => 'Key sites',
    ramp: () => [
      [css('--crit'), 'Hospital, fire, police, town hall'],
      [css('--shel'), 'School, sports hall, community centre'],
      [css('--osm-wood3'), 'Park']
    ],
    rows: () => [
      ['kind', 'name', 'lon', 'lat', 'footprint_m2', 'height_m'],
      ...(activeDataset.places || []).map((p) => [p.kind, p.name, p.c[0], p.c[1], p.area, p.h])
    ]
  },
  {
    id: 'roads',
    name: 'Roads and paths',
    src: 'OpenStreetMap via OpenFreeMap tiles (© OSM contributors)',
    file: 'data/roads.geojson',
    kind: 'external',
    count: () => `${fmtFull((activeDataset.roads || []).length)} road pieces`,
    fields: () => 'type, car allowed, walking allowed, bridge',
    layer: () => {
      if (!map.getSource('rawroads'))
        map.addSource('rawroads', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: activeDataset.roads || [] }
        });
      return {
        id: 'raw-roads',
        type: 'line',
        source: 'rawroads',
        paint: {
          'line-color': [
            'case',
            ['==', ['get', 'bridge'], 1],
            css('--wave2'),
            ['==', ['get', 'car'], 1],
            css('--ink'),
            css('--muted')
          ],
          'line-width': ['case', ['==', ['get', 'car'], 1], 1.6, 0.8]
        }
      };
    },
    legend: () => 'Roads',
    ramp: () => [
      [css('--ink'), 'Cars allowed'],
      [css('--muted'), 'Walking only'],
      [css('--wave2'), 'Bridge']
    ],
    rows: () => [
      ['type', 'car', 'foot', 'bridge', 'points'],
      ...(activeDataset.roads || []).map((f) => [
        f.properties.hw || f.properties.cls,
        f.properties.car,
        f.properties.foot,
        f.properties.bridge,
        f.geometry.coordinates.length
      ])
    ]
  },
  {
    id: 'rain',
    name: 'Rain records',
    src: 'Open-Meteo ERA5 archive, catchment mean of 4 points',
    file: 'data/weather.json',
    kind: 'external',
    count: () =>
      weatherState.data?.rainLevels
        ? `${weatherState.data.rainLevels.years} years of yearly maxima · July 2021 replay`
        : 'not loaded',
    fields: () => 'date, rain (mm), rain over 48 h (mm)',
    rows: () => [
      ['date', 'rain_mm', 'rain_48h_mm'],
      ...(weatherState.data?.replayRain || []).map((r) => [r.t, r.mm.toFixed(1), r.mm48.toFixed(1)])
    ]
  }
];
export { DSETS };
