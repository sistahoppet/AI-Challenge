import { HEAD_DEPTH_METRES, WET_DEPTH_METRES } from '../config/depth.js';
const ForecastModel = (() => {
  const FC_NPOS = 9; // r0 r1 r2 R3 R7 api sqR3 R3xapi dry30 (≥ 0), then season sin, cos (free)
  /**
   * Build one feature vector per date from aligned daily series. Rain on the
   * forecast date is part of the vector. The first 29 days and incomplete
   * feature vectors are unavailable because the model needs a 30-day window.
   * @param {number[]} R Daily precipitation in millimetres.
   * @param {number[]} E Daily reference evapotranspiration in millimetres.
   * @param {string[]} dates ISO calendar dates aligned with both series.
   * @returns {(number[]|null)[]}
   */
  function dailyFeatures(R, E, dates) {
    const out = [],
      k = 0.9;
    let v = 0;
    for (let i = 0; i < R.length; i++) {
      const api = v;
      v = v * k + (i >= 3 ? R[i - 3] || 0 : 0);
      if (i < 29) {
        out.push(null);
        continue;
      } // api: wetness from rain up to 3 days before
      const sum = (a, m) => {
          let t = 0;
          for (let j = i - m + 1; j <= i; j++) t += a[j];
          return t;
        },
        R3 = sum(R, 3),
        d = new Date(dates[i]);
      const doy = (d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5,
        w = (2 * Math.PI * doy) / 365.25;
      const f = [
        R[i],
        R[i - 1],
        R[i - 2],
        R3,
        sum(R, 7),
        api,
        Math.sqrt(R3),
        (R3 * api) / 100,
        -sum(E, 30),
        Math.sin(w),
        Math.cos(w)
      ];
      out.push(f.every(Number.isFinite) ? f : null);
    }
    return out;
  }
  /**
   * Fit ridge regression to standardised features and log1p river flow.
   * Coordinate descent constrains the hydrological feature weights to be
   * nonnegative and leaves the seasonal features free.
   * @param {number[][]} X Nonempty, rectangular feature matrix.
   * @param {number[]} y Aligned log1p discharge values.
   * @param {number} [lam] Ridge penalty.
   * @param {number} [it] Coordinate-descent sweeps.
   */
  function fitFlow(X, y, lam = 1, it = 500) {
    const n = X.length,
      p = X[0].length,
      mu = Array(p).fill(0),
      sd = Array(p).fill(0);
    X.forEach((r) => r.forEach((v, j) => (mu[j] += v / n)));
    X.forEach((r) => r.forEach((v, j) => (sd[j] += (v - mu[j]) ** 2 / n)));
    for (let j = 0; j < p; j++) sd[j] = Math.sqrt(sd[j]) || 1;
    const ym = y.reduce((s, v) => s + v, 0) / n,
      G = Array.from({ length: p }, () => Array(p).fill(0)),
      c = Array(p).fill(0),
      b = Array(p).fill(0);
    X.forEach((r, i) => {
      const z = r.map((v, j) => (v - mu[j]) / sd[j]);
      for (let j = 0; j < p; j++) {
        c[j] += z[j] * (y[i] - ym);
        for (let l = 0; l < p; l++) G[j][l] += z[j] * z[l];
      }
    });
    for (let t = 0; t < it; t++)
      for (let j = 0; j < p; j++) {
        let s = c[j];
        for (let l = 0; l < p; l++) if (l !== j) s -= G[j][l] * b[l];
        const v = s / (G[j][j] + lam);
        b[j] = j < FC_NPOS ? Math.max(0, v) : v;
      }
    return { mu, sd, ym, b };
  }
  const logFlow = (m, f) => m.ym + f.reduce((s, v, j) => s + ((v - m.mu[j]) / m.sd[j]) * m.b[j], 0);
  const flow = (m, f) => (f ? Math.max(0, Math.expm1(logFlow(m, f))) : null);
  // flow ↔ return period: Gumbel on yearly maxima (method of moments)
  const returnLevel = (g, T) => g.mu - g.b * Math.log(-Math.log(1 - 1 / T)),
    returnPeriod = (g, q) => 1 / (1 - Math.exp(-Math.exp(-(q - g.mu) / g.b)));

  /**
   * Join the series by day, evaluate the last seven years on a holdout fit,
   * then refit to all usable years for forecasts. Return levels use annual
   * maxima of reference discharge. The returned NSE is for log flow.
   * @param {string[]} dates ISO calendar dates of the daily weather series.
   * @param {number[]} R Daily precipitation in millimetres.
   * @param {number[]} E Daily reference evapotranspiration in millimetres.
   * @param {Map<string, number|null>} flowByDate Discharge in cubic metres per second.
   * @param {number} y1 Final complete year of the requested archive.
   */
  function calibrate(dates, R, E, flowByDate, y1) {
    const qBy = flowByDate,
      F = dailyFeatures(R, E, dates),
      rows = [];
    dates.forEach((t, i) => {
      const q = qBy.get(t);
      if (F[i] && q != null && q >= 0)
        rows.push({ t, y: +t.slice(0, 4), f: F[i], ly: Math.log1p(q) });
    });
    if (rows.length < 3650) throw new Error('not enough river-flow history for this point');
    // honest skill: train without the last 7 years, test on them; then train on everything
    const cut = y1 - 6,
      trn = rows.filter((r) => r.y < cut),
      tst = rows.filter((r) => r.y >= cut);
    if (!trn.length || tst.length < 2)
      throw new Error('River history must cover both training and evaluation years');
    const m0 = fitFlow(
      trn.map((r) => r.f),
      trn.map((r) => r.ly)
    );
    const om_ = tst.reduce((s, r) => s + r.ly, 0) / tst.length,
      nse =
        1 -
        tst.reduce((s, r) => s + (r.ly - logFlow(m0, r.f)) ** 2, 0) /
          tst.reduce((s, r) => s + (r.ly - om_) ** 2, 0);
    const m = fitFlow(
        rows.map((r) => r.f),
        rows.map((r) => r.ly)
      ),
      am = {};
    rows.forEach((r) => {
      const q = Math.expm1(r.ly);
      am[r.y] = Math.max(am[r.y] || 0, q);
    });
    const x = Object.values(am),
      mean = x.reduce((s, v) => s + v, 0) / x.length,
      sdv = Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) / (x.length - 1)),
      gb = (sdv * Math.sqrt(6)) / Math.PI,
      g = { mu: mean - 0.5772 * gb, b: gb };
    if (!(gb > 0) || !Number.isFinite(nse))
      throw new Error('River history has insufficient variation');
    const et0m = Array(12).fill(0),
      cnt = Array(12).fill(0);
    dates.forEach((t, i) => {
      if (Number.isFinite(E[i])) {
        const k = +t.slice(5, 7) - 1;
        et0m[k] += E[i];
        cnt[k]++;
      }
    });
    const i13 = dates.indexOf('2021-07-13');
    let p21 = null;
    if (i13 >= 30) {
      const fq = dates.slice(i13 - 3, i13 + 8).map((t) => qBy.get(t) ?? 0),
        mq = [...Array(11)].map((_, j) => flow(m, F[i13 - 3 + j]) || 0);
      p21 = {
        rain: [R[i13], R[i13 + 1], R[i13 + 2]].map((v) => Math.round(v)),
        past30: Math.round(R.slice(i13 - 30, i13).reduce((s, v) => s + (v || 0), 0)),
        model: Math.max(...mq),
        glofas: Math.max(...fq)
      };
    }
    return {
      ...m,
      g,
      q: {
        10: returnLevel(g, 10),
        100: returnLevel(g, 100),
        500: returnLevel(g, 500)
      },
      nse,
      test: [cut, y1],
      years: [1984, y1],
      et0m: et0m.map((s, k) => s / (cnt[k] || 1)),
      p21,
      maxSeen: Math.max(...x)
    };
  }
  /* ---------- people and buildings in the water for any flood size (EFAS depths blended on log T, as in risk_model.blend_T) ---------- */
  function blendDepth(c, T, periods) {
    if (T <= 2) return 0;
    let lo = 2,
      dlo = 0;
    for (const r of periods) {
      const d = c.depth[r];
      if (T <= r) {
        const w = (Math.log(T) - Math.log(lo)) / (Math.log(r) - Math.log(lo));
        return (1 - w) * dlo + w * d;
      }
      lo = r;
      dlo = d;
    }
    return dlo;
  } // above the rarest map: keep its depth (no extrapolation)
  function impact(dataset, T) {
    let people = 0,
      area = 0,
      deep = 0,
      bld = 0;
    for (const c of dataset.cells) {
      const d = blendDepth(c, T, dataset.rps);
      if (d > WET_DEPTH_METRES) {
        bld += c.buildingCount;
        people += c.pop;
        area += c.area;
        if (d > HEAD_DEPTH_METRES) deep += c.pop;
      }
    }
    return { people, area: area / 1e6, deep, bld };
  }

  return { calibrate, impact, dailyFeatures, fitFlow, logFlow, flow, returnLevel, returnPeriod };
})();

export { ForecastModel };
