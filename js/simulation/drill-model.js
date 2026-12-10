import { PEAK_END } from './flood-timing.js';
import { countAt } from './drill-timeline.js';
import { DrillSettings } from '../config/model-settings.js';
import { pointAlongRoute } from '../shared/geography.js';
import { drillState, NC, extraShelters, roadBetween } from './drill-preparation.js';
import { distanceMetres } from '../shared/geography.js';
import { evacuationState, capOf } from './shelters.js';

/**
 * Simulate one set of choices against the current prepared drill. Cohorts
 * carry representative headcounts, so state totals can be fractional.
 * Process shelter arrivals in time order because capacity on arrival can
 * change what the next cohort does. Rescue counts accumulate by time step.
 * @param {object} o Normalized options from drillOpts(). Times are scenario
 * minutes, travel speed is metres per minute, and rescue rate is people per hour.
 * @returns {object|null} Run and cohort timelines, or null before preparation.
 */
function simulate(o) {
  const pr = drillState.prep;
  if (!pr) return null;
  const M = pr.M,
    W = pr.first - o.lead,
    comply = Math.min(1, o.comply + (o.door ? DrillSettings.doorBoost : 0)),
    S0 = Math.max(0, Math.min(1, o.share ?? 1)); // S0: share of evacuees who need a public shelter, the others go to family/friends
  const sh = [
    ...evacuationState.shelters.map((s, k) => ({ c: s.c, name: s.name, cap: capOf(k) * o.capX })),
    ...extraShelters().map((x) => ({ ...x, cap: x.cap * o.capX, extra: true }))
  ].map((s) => ({ ...s, load: 0, full: null, tl: [] }));
  // "tall": shelter places go first to people without a safe upper floor; the share f of the others that still fits leaves too, the rest stays upstairs
  const C = sh.reduce((a, x) => a + x.cap, 0),
    need = pr.groups.reduce((a, g) => a + g.pop * comply * (1 - g.up) * S0, 0),
    upN = pr.groups.reduce((a, g) => a + g.pop * comply * g.up * S0, 0),
    f = o.tall ? Math.max(0, Math.min(1, (C - need) / (upN || 1))) : 1;
  const capAt = (s) => s.cap * (o.full === 'pack' ? 1 + DrillSettings.squeeze : 1),
    co = [],
    arr = [],
    danger = [];
  const wet = (c, t) => {
    c.segs.push([t, 'wet']);
    danger.push([t, c.n * (1 - (c.up ?? c.g.up))]);
  };
  for (const g of pr.groups) {
    if (comply < 1) {
      const c = { n: g.pop * (1 - comply), g, segs: [[-Infinity, 'home']] };
      wet(c, g.ts);
      co.push(c);
    } // did not follow the order
    if (o.tall && g.up * (1 - f) > 0) {
      const c = { n: g.pop * comply * g.up * (1 - f), g, up: 1, segs: [[-Infinity, 'home']] };
      wet(c, g.ts);
      co.push(c);
    } // told to stay upstairs
    const go = 1 - g.up * (1 - f);
    for (const L of o.guide === 'near' ? g.near : g.legs)
      for (let j = 0; j < NC; j++)
        for (const [part, away] of [
          [S0, false],
          [1 - S0, true]
        ]) {
          if (part <= 0) continue;
          const n = ((L.n * comply * go) / NC) * part,
            dep = W + (o.mob * 2 * (j + 0.5)) / NC,
            c = { n, g, segs: [[-Infinity, 'home']] };
          co.push(c);
          if (dep >= g.ts) {
            c.segs.push([g.ts, 'stuck', g.c]);
            danger.push([g.ts, n]);
            continue;
          } // water already at the door when they try to leave
          const v = L.l.len / Math.max(1, L.l.len / o.v + o.delay + (L.l.qd || 0));
          /* qd = queue minutes at clog points on this route (congestion.js, pessimistic) */ let stuck =
            null;
          for (const [s, t] of L.l.cells)
            if (dep + s / v >= t) {
              stuck = [dep + s / v, s];
              break;
            }
          c.segs.push([dep, 'walk', L.l, dep, v]);
          if (stuck) {
            c.segs.push([stuck[0], 'stuck', pointAlongRoute(L.l, stuck[1])]);
            danger.push([stuck[0], n]);
          } else if (away) c.segs.push([dep + L.l.len / v, 'away']);
          else arr.push({ t: dep + L.l.len / v, c, k: L.k });
        } // away: reaches family/friends outside the flood (same road, same risk)
  }
  arr.sort((a, b) => a.t - b.t);
  while (arr.length) {
    const a = arr.shift(),
      s = sh[a.k],
      inN = Math.min(Math.max(0, capAt(s) - s.load), a.c.n),
      rest = a.c.n - inN;
    if (inN > 0) {
      s.load += inN;
      s.tl.push([a.t, s.load]);
    }
    const done = rest <= 1e-6 ? a.c : { ...a.c, n: rest, segs: [...a.c.segs] };
    if (rest > 1e-6) {
      a.c.n = inN;
      co.push(done);
      s.full ??= a.t;
    }
    if (inN > 0) a.c.segs.push([a.t, 'shel', a.k]);
    if (rest <= 1e-6) continue;
    // full: drive on to the closest shelter with room (straight-line shortlist of 4, then by road)
    const near = sh
      .map((x, i) => [i, distanceMetres(s.c, x.c)])
      .filter(([i]) => i !== a.k && capAt(sh[i]) - sh[i].load > 0)
      .sort((x, y) => x[1] - y[1])
      .slice(0, 4);
    let best = null;
    for (const [i] of near) {
      const l = roadBetween(s.c, sh[i].c);
      if (l && (!best || l.len < best.l.len)) best = { i, l };
    }
    if (!best) {
      done.segs.push([a.t, 'noplace', s.c]);
      continue;
    }
    const t2 = a.t + best.l.len / o.v;
    done.segs.push([a.t, 'walk', best.l, a.t, o.v]);
    const at = { t: t2, c: done, k: best.i },
      i = arr.findIndex((x) => x.t > t2);
    i < 0 ? arr.push(at) : arr.splice(i, 0, at);
  }
  // rescue: queue served at a rate (people/h); national support multiplies it
  danger.sort((a, b) => a[0] - b[0]);
  const t0 = (danger[0]?.[0] ?? Infinity) + DrillSettings.rescueMobilization,
    step = 5,
    R = [];
  let A = 0,
    i = 0,
    q = 0;
  const tStart = Math.min(0, W);
  for (let t = tStart; t <= M; t += step) {
    while (i < danger.length && danger[i][0] <= t) A += danger[i++][1];
    const rate = t < t0 ? 0 : o.rate * (o.support ? DrillSettings.supportMultiplier : 1);
    q = Math.min(A, q + (rate * step) / 60);
    R.push(q);
  }
  const run = {
    o,
    W,
    f,
    comply,
    sh,
    co,
    R,
    tStart,
    step,
    M,
    firstDanger: danger[0]?.[0] ?? null,
    peakT: PEAK_END * M,
    firstFull: Math.min(...sh.map((s) => s.full ?? Infinity))
  };
  run.peak = countAt(run, run.peakT);
  run.score = run.peak.danger + run.peak.noplace + run.peak.up;
  return run;
} // not evacuated at the peak: upstairs at home is a last resort, not safe

export { simulate };
