const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { ingest } = require('../js/data/ingest.js');
const { makeDemo } = require('../js/data/demo-data.js');
const { Routing } = require('../js/simulation/routing.js');
const { ForecastModel } = require('../js/simulation/forecast-model.js');
const { peak, exposure, resetExposureCache } = require('../js/simulation/analysis.js');
const { waterLevel, roadClosureTime } = require('../js/simulation/flood-timing.js');
const { exceededWarningPeriod, mapIndexForPeriod } = require('../js/simulation/weather-alerts.js');
const { countAt } = require('../js/simulation/drill-timeline.js');
const { computeZones, riverbank } = require('../js/simulation/zones.js');
const { setActiveDataset, viewerState } = require('../js/app/state.js');

function calculate(files) {
  const { data } = ingest(files);
  setActiveDataset(data, false, { name: 'Test area' });
  computeZones(data);
  riverbank(data);
  resetExposureCache();
  return {
    counts: [data.cells.length, data.blds.length],
    zones: data.zoneTot,
    safe: data.safe.map((site) => site.i),
    bank: data.bankN,
    peak: data.rps.map(peak),
    observed: peak('obs'),
    frame: data.rps.map((period) => {
      viewerState.timelineFraction = 0.3;
      const frame = exposure(period, true);
      return [frame.people, frame.bld, frame.area];
    })
  };
}
const { fingerprint, modelBaseline } = require('./fixtures/regression-fingerprints.cjs');
for (const area of ['demo', 'vesdre', 'ahr'])
  test('main baseline for ' + area, () => {
    let dataset;
    if (area === 'demo') dataset = makeDemo();
    else {
      const dir = area === 'ahr' ? 'data/cities/ahr' : 'data';
      dataset = Object.fromEntries(
        Object.entries({
          grid: 'grid',
          buildings: 'buildings_fp',
          observed: 'observed_2021',
          roads: 'roads',
          places: 'places',
          rivers: 'rivers',
          towns: 'towns',
          munis: 'municipalities'
        }).map(([key, name]) => [
          key,
          JSON.parse(fs.readFileSync(dir + '/' + name + '.geojson', 'utf8'))
        ])
      );
    }
    assert.equal(fingerprint(calculate(dataset)), modelBaseline[area]);
  });
const feature = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties });
const collection = (features) => ({ type: 'FeatureCollection', features });
const square = (x) => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, 0],
      [x + 0.001, 0],
      [x + 0.001, 0.001],
      [x, 0.001],
      [x, 0]
    ]
  ]
});
test('all grid rows and case variants contribute return periods', () => {
  const rows = Array.from({ length: 501 }, (_, i) =>
    feature(square(i * 0.001), i === 500 ? { DEPTH_RP025: 1.75 } : { depth_rp10: 0 })
  );
  const { data } = ingest({ grid: collection(rows) });
  assert.deepEqual(data.rps, [10, 25]);
  assert.equal(data.cells.at(-1).depth[25], 1.75);
  assert.equal(data.cells[0].depth[25], 0);
});
test('invalid inputs return a diagnostic before publishing any dataset', () => {
  const valid = feature(square(0), { depth_rp10: 1 });
  const projections = square(0);
  projections.coordinates[0][2][1] = 100;
  for (const grid of [
    null,
    collection([]),
    collection([null]),
    collection([feature({ type: 'Point', coordinates: [1, 2] }, { depth_rp10: 1 })]),
    collection([feature(projections, { depth_rp10: 1 })]),
    collection([feature(square(0), { depth_rp0: 1 })]),
    collection([feature({ type: 'Polygon', coordinates: [] }, { depth_rp10: 1 })])
  ]) {
    const result = ingest({ grid });
    assert.equal(result.data, undefined);
    assert.ok(result.log.some((l) => l.e));
  }
  assert.equal(ingest({ grid: collection([valid]), observed: { features: {} } }).data, undefined);
});
test('observed holes and buildings outside the grid keep their original semantics', () => {
  const polygon = square(0);
  polygon.coordinates.push([
    [0.0004, 0.0004],
    [0.0006, 0.0004],
    [0.0006, 0.0006],
    [0.0004, 0.0006],
    [0.0004, 0.0004]
  ]);
  const { data } = ingest({
    grid: collection([feature(square(0), { depth_rp10: 1, pop: 'Infinity' })]),
    observed: collection([feature(polygon)]),
    buildings: collection([
      feature({ type: 'Point', coordinates: [0.0001, 0.0001] }),
      feature({ type: 'Point', coordinates: [1, 1] })
    ])
  });
  assert.equal(data.cells[0].obs, false);
  assert.equal(data.cells[0].pop, 0);
  assert.deepEqual(
    data.blds.map((b) => [b.ci, b.obs, b.h]),
    [
      [0, true, 8],
      [-1, false, 8]
    ]
  );
});
test('weighted routes, unreachable nodes and empty networks', () => {
  const graph = {
    pts: [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0]
    ],
    adj: [[1, 5, 2, 1], [0, 5, 2, 1], [0, 1, 1, 1], []]
  };
  const tree = Routing.shortestPaths(graph, 0);
  assert.deepEqual([...tree.dist], [0, 2, 1, Infinity]);
  assert.deepEqual([...tree.prev], [-1, 2, 0, -1]);
  assert.deepEqual([...Routing.componentSizes(graph)], [3, 3, 3, 1]);
  assert.ok([...Routing.shortestPaths(graph, -1).dist].every((v) => v === Infinity));
  assert.equal(Routing.nearestNode({ pts: [], adj: [] }, [0, 0]), -1);
});
test('water level at the start, peak, recession and end', () => {
  assert.deepEqual([-0.1, 0, 0.45, 0.5, 0.6, 1, 1.1].map(waterLevel), [0, 0, 1, 1, 1, 0, 0]);
});
test('drill counts conserve people through vertical shelter and rescue', () => {
  const run = {
    co: [
      {
        n: 20,
        g: { up: 0.25 },
        segs: [
          [-Infinity, 'home'],
          [5, 'wet']
        ]
      },
      { n: 3, segs: [[-Infinity, 'away']] }
    ],
    R: [0, 5, 5],
    tStart: 0,
    step: 5
  };
  assert.equal(countAt(run, 0).home, 20);
  const state = countAt(run, 10);
  assert.deepEqual([state.up, state.resc, state.away], [5, 5, 3]);
  assert.ok(Math.abs(state.trap - 10) < 1e-10);
});

test('forecast features, ridge projection and return levels match main', () => {
  const days = Array.from({ length: 45 }, (_, day) => day);
  const F = ForecastModel;
  const rows = F.dailyFeatures(
    days.map((i) => i % 7),
    days.map((i) => 1 + (i % 3)),
    days.map((i) => new Date(Date.UTC(2020, 0, i + 1)).toISOString())
  );
  assert.deepEqual(rows.slice(0, 29), Array(29).fill(null));
  const training = rows.slice(29),
    last = training.at(-1);
  const fit = F.fitFlow(
    training,
    training.map((_, i) => Math.log1p(i + 5))
  );
  const expected = [
    2, 1, 0, 3, 21, 30.851956400690632, 1.7320508075688772, 0.925558692020719, -60,
    0.6990793005655562, 0.7150441465537444
  ];
  assert.equal(last.length, expected.length);
  expected.forEach((v, i) => assert.ok(Math.abs(last[i] - v) < 1e-10));
  assert.ok(Math.abs(F.flow(fit, last) - 20.793677977479916) < 1e-9);
  assert.equal(F.flow(fit, null), null);
  const g = { mu: 32, b: 7 };
  assert.ok(Math.abs(F.returnLevel(g, 100) - 64.20104458743606) < 1e-10);
  assert.ok(Math.abs(F.returnPeriod(g, 64.20104458743606) - 100) < 1e-10);
});

test('road closure uses the shared rise curve and never closes at an exact peak match', () => {
  const closeAt = roadClosureTime(1.3, 2, 0.1, 0.3, 0);
  assert.ok(Math.abs(closeAt - 0.325) < 1e-12);
  assert.ok(Math.abs(waterLevel(closeAt - 0.1) - 0.5) < 1e-12);
  assert.equal(roadClosureTime(0.3, 2, 0.1, 0.3, 0), Infinity);
  assert.equal(roadClosureTime(1.3, 2, 0.1, 0.3, 1.1), 0);
});

test('weather thresholds only select a return period present in the loaded maps', () => {
  const levels = { q: { 10: 20, 100: 80, 500: 160 } };
  const warning = exceededWarningPeriod(40, levels);
  assert.equal(warning, 10);
  assert.equal(mapIndexForPeriod([100, 500], warning), null);
  assert.equal(mapIndexForPeriod([10, 25, 100], 100), 2);
  assert.equal(mapIndexForPeriod([10, 25, 100], 50), 1);
  assert.equal(mapIndexForPeriod([], 500), null);
  assert.equal(exceededWarningPeriod(0, levels), null);
});

test('nearest road node prefers a connected network near an isolated driveway', () => {
  const pts = [
    [5, 50],
    ...Array.from({ length: 100 }, (_, index) => [5.001 + index * 0.000001, 50])
  ];
  const adj = pts.map((_, index) => [
    ...(index > 1 ? [index - 1, 1] : []),
    ...(index > 0 && index < pts.length - 1 ? [index + 1, 1] : [])
  ]);
  const graph = { pts, adj };
  assert.equal(Routing.nearestNode(graph, pts[0]), 1);
  assert.deepEqual(Object.keys(graph), ['pts', 'adj']);
});
