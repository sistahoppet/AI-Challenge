import { RISE_END } from '../simulation/flood-timing.js';
import { activeDataset, selectedReturnPeriod } from '../app/state.js';
import { TravelThresholds } from '../config/model-settings.js';
import { PARAMS } from '../config/parameter-registry.js';
import { frameworkSettings } from './framework.js';
import { sizeWord } from '../simulation/analysis.js';
import { simulate } from '../simulation/drill-model.js';
import { segAt } from '../simulation/drill-timeline.js';
import { drillState, drillOpts, drillPrep } from '../simulation/drill-preparation.js';
import { distanceMetres } from '../shared/geography.js';
import { scenarioSettings } from '../simulation/scenario.js';
import { evacuationState } from '../simulation/shelters.js';

/* ---------- towns: each grid cell belongs to the closest named place (OpenStreetMap), hamlets only when very close ---------- */
function townIndex() {
  if (!activeDataset.towns?.length) return null;
  if (activeDataset.townOf) return activeDataset.townOf;
  const near = (c) => {
    let b = -1,
      bd = Infinity;
    activeDataset.towns.forEach((t, i) => {
      const d = distanceMetres(c, t.c) * (t.cls === 'hamlet' ? 2.5 : 1);
      if (d < bd) {
        bd = d;
        b = i;
      }
    });
    return b;
  };
  return (activeDataset.townOf = activeDataset.cells.map((c) => near(c.c)));
}
function townStats(R = drillState.run) {
  const ti = townIndex();
  if (!ti) return [];
  const r = selectedReturnPeriod(),
    T = activeDataset.towns.map((t) => ({
      ...t,
      res: 0,
      bld: 0,
      area: 0,
      unsafe: 0,
      danger: 0,
      noplace: 0,
      shel: 0,
      places: 0,
      up: 0
    }));
  activeDataset.cells.forEach((c, i) => {
    if (c.depth[r] > 0.01) {
      T[ti[i]].res += c.pop;
      T[ti[i]].area += c.area;
    }
  });
  activeDataset.blds.forEach((b) => {
    if (b.ci >= 0 && activeDataset.cells[b.ci].depth[r] > 0.01) T[ti[b.ci]].bld++;
  });
  if (R) {
    const raw = R.peak.trap + R.peak.stuck,
      f0 = R.co.reduce((s, c) => {
        const x = segAt(c, R.peakT);
        return s + (x[1] === 'stuck' ? c.n : x[1] === 'wet' ? c.n * (1 - (c.up ?? c.g.up)) : 0);
      }, 0),
      f = f0 ? (raw / f0) * (R.peak.danger / (raw || 1)) : 0;
    for (const c of R.co) {
      const x = segAt(c, R.peakT),
        i = activeDataset.G.at(c.g.c[0], c.g.c[1]),
        t = T[i >= 0 ? ti[i] : 0];
      if (!t) continue;
      if (x[1] === 'stuck') t.danger += c.n * f;
      else if (x[1] === 'wet') {
        t.danger += c.n * (1 - (c.up ?? c.g.up)) * f;
        t.up += c.n * (c.up ?? c.g.up);
      } else if (x[1] === 'noplace') t.noplace += c.n;
      else if (x[1] === 'shel') t.shel += c.n;
    }
    R.sh.forEach((s) => {
      if (s.extra && !s.load) return;
      const i = activeDataset.G.at(s.c[0], s.c[1]);
      if (i >= 0) T[ti[i]].places += s.cap;
    });
  }
  if (R) {
    const ru = T.reduce((a, t) => a + t.up, 0),
      k = ru ? (R.peak.up || 0) / ru : 0;
    T.forEach((t) => (t.up *= k));
  }
  T.forEach((t) => (t.unsafe = t.danger + t.noplace + t.up));
  /* same parts as the headline: in danger + no place + upstairs (last resort) */ return T.filter(
    (t) => t.res >= 1
  ).sort((a, b) => b.res - a.res);
}

/* ---------- one-at-a-time sensitivity: each assumption moved down and up, same flood, same choices ---------- */
function sensitivity() {
  const o = drillOpts(),
    base = simulate(o).score,
    rows = [],
    run = (a) => simulate({ ...o, ...a }).score;
  rows.push([
    'People who follow the order',
    `${Math.round(o.comply * 100 - 15)}% / ${Math.round(o.comply * 100 + 15)}%`,
    run({ comply: Math.max(0, o.comply - 0.15) }),
    run({ comply: Math.min(1, o.comply + 0.15) })
  ]);
  rows.push([
    'Warning before the water',
    `${o.lead - 60} / ${o.lead + 60} min`,
    run({ lead: Math.max(0, o.lead - 60) }),
    run({ lead: o.lead + 60 })
  ]);
  rows.push([
    'Time to get ready',
    `${Math.round(o.mob * 1.5)} / ${Math.round(o.mob * 0.5)} min`,
    run({ mob: o.mob * 1.5 }),
    run({ mob: o.mob * 0.5 })
  ]);
  rows.push(['Driving speed', `−20% / +20%`, run({ v: o.v * 0.8 }), run({ v: o.v * 1.2 })]);
  rows.push([
    'Shelter places',
    `−30% / +30%`,
    run({ capX: o.capX * 0.7 }),
    run({ capX: o.capX * 1.3 })
  ]);
  const sr = PARAMS?.shelterShare?.range || [5, 50];
  rows.push([
    'People needing a public shelter',
    `${sr[0]}% / ${sr[1]}%`,
    run({ share: sr[0] / 100 }),
    run({ share: sr[1] / 100 })
  ]);
  rows.push([
    'Rescue capacity',
    `−50% / +50%`,
    run({ rate: o.rate * 0.5 }),
    run({ rate: o.rate * 1.5 })
  ]);
  // how fast the water rises changes every closing time: rebuild the inputs for each case, then restore
  const keep = scenarioSettings.mins,
    P = evacuationState.plan,
    clear = () => {
      P.routes.forEach((x) => delete x.cells);
      P.groups.forEach((g) => g.near && delete g.near.cells);
    },
    rise = (k) => {
      scenarioSettings.mins = Math.round(keep * k);
      clear();
      drillState.prep = drillPrep();
      return simulate(drillOpts()).score;
    };
  const cur = (keep * RISE_END) / 60,
    rh = PARAMS?.riseH?.range || [3, 6],
    fast = rise(rh[0] / cur),
    slow = rise(rh[1] / cur);
  scenarioSettings.mins = keep;
  clear();
  drillState.prep = drillPrep();
  drillState.run = simulate(drillOpts());
  rows.push([
    'Water rises in',
    `${rh[0]} h / ${rh[1]} h (this scenario ${Math.round(cur)} h)`,
    fast,
    slow
  ]);
  return {
    base,
    rows: rows
      .map(([n, v, lo, hi]) => ({ n, v, lo, hi, sw: Math.abs(hi - lo) }))
      .sort((a, b) => b.sw - a.sw)
  };
}

/* ---------- the run's settings, kept with every report and data file ---------- */
function runSettings() {
  const r = selectedReturnPeriod(),
    c = drillState.dec;
  return {
    flood: `1-in-${r} years (${sizeWord(r)})`,
    rise_h: +((scenarioSettings.mins * RISE_END) / 60).toFixed(1),
    event_min: scenarioSettings.mins,
    warning_min: scenarioSettings.leadMin,
    follow_pct: drillState.comply,
    ready_min: frameworkSettings.mob,
    delay_min: frameworkSettings.delay,
    speed_kmh: evacuationState.speed,
    places_pct: drillState.capX,
    rescue_per_h: drillState.rescue,
    car_limit_m: TravelThresholds.carDepth,
    order: c.order,
    when_full: c.full,
    rescue_support: c.help,
    data: 'EFAS flood maps, GHS-POP, GHS-OBAT (JRC); Copernicus EMS 2021; Copernicus DEM; OpenStreetMap (roads, sites, building outlines, names); Open-Meteo/ERA5 rain'
  };
}
const CH = {
  order: {
    plan: 'each street → its shelter',
    tall: 'places first for homes without an upper floor',
    door: '+ door-to-door',
    near: 'people choose'
  },
  full: { redirect: 'next best shelter', pack: 'squeeze in +30%' },
  help: { local: 'local teams', nat: '+ national support' }
};

export { CH, runSettings, sensitivity, townIndex, townStats };
