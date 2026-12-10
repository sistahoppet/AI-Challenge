import { selectedReturnPeriod } from '../app/state.js';
import { loadAt } from '../map/drill.js';
import { RUNS } from './history.js';
import { runSettings, townStats } from './metrics.js';
import { Csv } from '../shared/csv.js';
import { countAt } from '../simulation/drill-timeline.js';
import { drillState } from '../simulation/drill-preparation.js';
import { savedBy } from '../simulation/drill.js';
import { evacuationState } from '../simulation/shelters.js';
import { toast } from '../ui/dom.js';

/* ---------- data files of the run (for re-analysis) ---------- */
const reportCsv = (rows) => Csv.encode(rows, false);
const dl = (name, text, type = 'text/csv') => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
function downloadAll() {
  const R = drillState.run;
  if (!R) return;
  const r = selectedReturnPeriod(),
    tag = `rp${r}`,
    steps = [];
  for (let t = Math.ceil(R.tStart / 15) * 15; t <= R.M; t += 15) steps.push(t);
  const files = [
    [
      `timeline_${tag}.csv`,
      reportCsv([
        [
          'minute',
          'at_home',
          'driving',
          'sheltered',
          'upstairs',
          'in_danger',
          'no_place',
          'rescued',
          'left_to_family_friends'
        ],
        ...steps.map((t) => {
          const k = countAt(R, t);
          return [
            t,
            ...['home', 'walk', 'shel', 'up', 'danger', 'noplace', 'resc', 'away'].map((x) =>
              Math.round(k[x] || 0)
            )
          ];
        })
      ])
    ],
    [
      `shelters_${tag}.csv`,
      reportCsv([
        ['id', 'name', 'lon', 'lat', 'places', 'people_in', 'full_at_minute', 'next_best_site'],
        ...R.sh.map((s, i) => [
          i < evacuationState.shelters.length
            ? i + 1
            : '+' + (i - evacuationState.shelters.length + 1),
          s.name,
          s.c[0].toFixed(5),
          s.c[1].toFixed(5),
          Math.round(s.cap),
          Math.round(s.load),
          s.full != null ? Math.round(s.full) : '',
          s.extra ? 1 : 0
        ])
      ])
    ],
    [
      `shelter_fill_${tag}.csv`,
      (() => {
        const U = R.sh.map((s, i) => ({ s, i })).filter((x) => x.s.load > 0);
        return reportCsv([
          ['minute', ...U.map((x) => x.s.name)],
          ...steps.map((t) => [t, ...U.map((x) => Math.round(loadAt(x.s, t)))])
        ]);
      })()
    ],
    [
      `towns_${tag}.csv`,
      reportCsv([
        [
          'place',
          'class',
          'lon',
          'lat',
          'residents_in_water',
          'buildings_in_water',
          'unsafe_at_peak',
          'in_danger',
          'no_place',
          'sheltered',
          'shelter_places'
        ],
        ...townStats(R).map((t) => [
          t.name,
          t.cls,
          t.c[0],
          t.c[1],
          ...['res', 'bld', 'unsafe', 'danger', 'noplace', 'shel', 'places'].map((k) =>
            Math.round(t[k])
          )
        ])
      ])
    ],
    [
      `plan_${tag}.geojson`,
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          ...evacuationState.plan.routes.map((x) => ({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: x.pts },
            properties: {
              kind: 'route',
              people: Math.round(x.people),
              shelter: x.k + 1,
              wave: x.wave,
              minutes: Math.round(x.min)
            }
          })),
          ...R.sh.map((s, i) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: s.c },
            properties: {
              kind: 'shelter',
              name: s.name,
              places: Math.round(s.cap),
              people_in: Math.round(s.load),
              next_best_site: !!s.extra
            }
          })),
          ...evacuationState.plan.groups.map((g) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: g.c },
            properties: { kind: 'resident_group', people: Math.round(g.pop), wave: g.wave }
          }))
        ]
      }),
      'application/geo+json'
    ],
    [
      `settings_${tag}.json`,
      JSON.stringify(
        {
          ...runSettings(),
          result: {
            unsafe: Math.round(R.score),
            saved: Math.round(savedBy(R)),
            unsafe_no_order: Math.round(drillState.none.score),
            range: drillState.range.map(Math.round),
            peak: Object.fromEntries(Object.entries(R.peak).map(([k, v]) => [k, Math.round(v)]))
          },
          runs: RUNS
        },
        null,
        1
      ),
      'application/json'
    ]
  ];
  files.forEach(([n, t, ty], i) => setTimeout(() => dl(n, t, ty), i * 350));
  toast(`${files.length} files: timeline, shelters, shelter fill, towns, plan (GeoJSON), settings`);
}

export { downloadAll };
