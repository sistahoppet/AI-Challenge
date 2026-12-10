import { mapIndexForPeriod } from '../simulation/weather-alerts.js';
import { selectFloodSize, setTab } from './panels.js';
import { activeDataset } from './state.js';
import { fetchLiveForecast, trainForecast } from '../services/forecast.js';
import { weatherState } from './weather-session.js';
import { store } from '../shared/storage.js';
import { esc, fmt } from '../shared/utils.js';
import { sizeWord } from '../simulation/analysis.js';
import { ForecastModel } from '../simulation/forecast-model.js';
import { $, toast } from '../ui/dom.js';

// River forecast panel. Calibration belongs to ForecastModel and I/O to OpenMeteo.
const forecastState = { model: null, live: null, lastT: null, scope: null };

function resetForecast() {
  forecastState.scope?.abort();
  forecastState.scope = new AbortController();
  forecastState.model = null;
  forecastState.live = null;
  forecastState.lastT = null;
  $('fcTrain').disabled = $('fcLive').disabled = false;
}

// The same gauge with a different rain sample needs a separate fitted model.
const fcKey = () =>
  'fse-fc2:' + JSON.stringify([weatherState.location.c, weatherState.location.rain]);

const tLabel = (T) =>
  !isFinite(T) || T > 500
    ? 'beyond 1-in-500'
    : T < 2
      ? 'below 1-in-2 (normal flow)'
      : `1-in-${T < 20 ? T.toFixed(1) : Math.round(T)}`;

/* ---------- sandbox: build a 60-day series from the sliders, predict the next 5 days ---------- */
const FCS = ['fcR1', 'fcR2', 'fcR3', 'fcPast'];
function fcSandbox() {
  const m = forecastState.model,
    mo = +$('fcMonth').value,
    rain = FCS.slice(0, 3).map((id) => +$(id).value),
    past = +$('fcPast').value,
    N = 60,
    R = [],
    E = [],
    dates = [];
  for (let i = 0; i < N + 5; i++) {
    R.push(i < N ? past / 30 : i < N + 3 ? rain[i - N] : 0);
    E.push(m.et0m[mo - 1]);
    dates.push(`2023-${String(mo).padStart(2, '0')}-15`);
  }
  const F = ForecastModel.dailyFeatures(R, E, dates),
    Q = Math.max(...F.slice(N).map((f) => ForecastModel.flow(m, f))),
    base = ForecastModel.flow(m, F[N - 1]);
  return { Q, base, T: ForecastModel.returnPeriod(m.g, Q) };
}
function fcLabels() {
  FCS.forEach((id) => ($(id + 'V').textContent = $(id).value + ' mm'));
}
function drawSandbox() {
  fcLabels();
  const box = $('fcSOut');
  if (!fcReady()) {
    box.innerHTML = '';
    return;
  }
  const s = fcSandbox();
  forecastState.lastT = { T: s.T, src: 'sandbox' };
  box.innerHTML = fcResult(s.Q, s.T, `flow before the rain ~${s.base.toFixed(0)} m³/s`);
}
function fcResult(Q, T, extra) {
  const m = forecastState.model,
    Tc = Math.min(isFinite(T) ? T : 500, 500),
    im = ForecastModel.impact(activeDataset, Tc),
    k = mapIndexForPeriod(activeDataset.rps, Tc),
    warn = T >= 10;
  return `<div class="stats"><div class="stat${warn ? ' warn' : ''}"><b>${Q.toFixed(0)}</b><span>m³/s peak river flow (1-in-10: ${m.q[10].toFixed(0)}, 1-in-100: ${m.q[100].toFixed(0)})</span></div>
    <div class="stat${warn ? ' warn' : ''}"><b>${!isFinite(T) || T > 500 ? '>500' : T < 2 ? '<2' : Math.round(T)}</b><span>years: flood size (${tLabel(T)})</span></div>
    <div class="stat"><b>${fmt(im.people)}</b><span>residents in the water${im.deep ? `, ${fmt(im.deep)} over 1.5 m` : ''}</span></div></div>
    <p class="hint">${fmt(im.bld)} buildings · ${im.area.toFixed(2)} km² wet in the loaded area${extra ? ' · ' + esc(extra) : ''}.
    ${k == null ? 'Below the smallest flood map: no map to show.' : `Map: the ${sizeWord(activeDataset.rps[k]).toLowerCase()} flood map (1-in-${activeDataset.rps[k]}), the rarest one not beyond this flood.`}</p>`;
}
const fcReady = () => forecastState.model && forecastState.model.key === fcKey();

function drawLive() {
  const box = $('fcChart'),
    out = $('fcLOut'),
    L = forecastState.live;
  if (!L?.days.length || !fcReady()) {
    box.innerHTML = '';
    out.innerHTML = L ? '<p class="hint">Train the model for this area, then load again.</p>' : '';
    return;
  }
  const m = forecastState.model,
    n = L.days.length,
    W = 340,
    pl = 34,
    pr = 56,
    H = 150,
    top = 14,
    cw = (W - pl - pr) / n,
    cx = (i) => pl + i * cw + cw / 2,
    ti = L.days.indexOf(L.today);
  const vals = [...L.qm, ...L.qg].filter((v) => v != null),
    mx = Math.max(m.q[100], ...vals) * 1.1,
    y = (v) => H - (v / mx) * (H - top);
  const path = (a) =>
    a
      .map((v, i) =>
        v == null
          ? ''
          : `${i && a[i - 1] != null ? 'L' : 'M'}${cx(i).toFixed(1)},${y(v).toFixed(1)}`
      )
      .join('');
  const thr = [10, 100, 500]
    .filter((T) => m.q[T] < mx)
    .map(
      (T) =>
        `<line x1="${pl}" x2="${W - pr}" y1="${y(m.q[T])}" y2="${y(m.q[T])}" stroke="var(--muted)" stroke-dasharray="3 3"/><text x="${W - pr + 4}" y="${y(m.q[T]) + 4}" font-size="10" fill="var(--muted)">1-in-${T}</text>`
    )
    .join('');
  const rMax = Math.max(10, ...L.rain.filter(Number.isFinite)),
    tick = (i) =>
      `<text x="${cx(i)}" y="${H + 14}" font-size="10" text-anchor="middle" fill="var(--muted)">${L.days[i].slice(8)}/${L.days[i].slice(5, 7)}</text>`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H + 20}" role="img" aria-label="Predicted river flow per day with flood levels">
    <text x="0" y="9" font-size="10" fill="var(--muted)">River flow, m³/s: solid = our model from rain${L.hasG ? ', dashed = GloFAS forecast' : ''}; bars = rain</text>
    ${L.rain.map((v, i) => (Number.isFinite(v) ? `<rect x="${pl + i * cw + 1}" y="${H - (v / rMax) * 40}" width="${Math.max(1, cw - 2)}" height="${(v / rMax) * 40}" fill="var(--w1)" opacity=".6"/>` : '')).join('')}
    <line x1="${pl}" x2="${W - pr}" y1="${H}" y2="${H}" stroke="var(--line)"/>${thr}
    <path d="${path(L.qg)}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 3"/>
    <path d="${path(L.qm)}" fill="none" stroke="var(--w3)" stroke-width="2" stroke-linejoin="round"/>
    <text x="${pl - 4}" y="${y(Math.round(mx / 1.1)) + 4}" font-size="10" text-anchor="end" fill="var(--muted)">${Math.round(mx / 1.1)}</text>
    ${ti >= 0 ? `<line x1="${cx(ti)}" x2="${cx(ti)}" y1="${top}" y2="${H}" stroke="var(--ink)"/><text x="${cx(ti) + 3}" y="${top + 8}" font-size="10" fill="var(--ink)">today</text>` : ''}
    ${tick(0)}${ti > 0 ? tick(ti) : ''}${tick(n - 1)}</svg>`;
  const fut = L.days
      .map((t, i) => ({ t, q: L.qm[i], g: L.qg[i] }))
      .filter((x) => x.t >= L.today && x.q != null),
    pk = fut.reduce((b, x) => (x.q > b.q ? x : b), fut[0] || { q: 0, t: L.today });
  const gpk = fut.filter((x) => x.g != null).reduce((b, x) => (!b || x.g > b.g ? x : b), null),
    T = ForecastModel.returnPeriod(m.g, pk.q);
  forecastState.lastT = { T, src: 'now' };
  out.innerHTML =
    fcResult(pk.q, T, `peak on ${pk.t}`) +
    (gpk
      ? `<p class="hint">GloFAS forecast (Copernicus river model) peaks at ${gpk.g.toFixed(0)} m³/s on ${gpk.t}: ${tLabel(ForecastModel.returnPeriod(m.g, gpk.g))}. When the two disagree, trust neither alone: check the official gauges.</p>`
      : '<p class="hint">GloFAS forecast not available right now (free daily quota): model only.</p>') +
    `<p class="hint">Loaded ${L.at.slice(0, 16).replace('T', ' ')} UTC.</p>`;
}

/* ---------- panel ---------- */
function drawModel() {
  const el = $('fcModel'),
    P = weatherState.location;
  if (!fcReady()) {
    try {
      const m = JSON.parse(store.get(fcKey()) || 'null');
      if (m) forecastState.model = m;
    } catch (e) {}
  }
  if (!fcReady()) {
    el.innerHTML = `River point: ${esc(P.name)}. <b>Train the model</b> to use the sandbox and today's data (downloads ~2 MB from Open-Meteo once).`;
    $('fc21').disabled = true;
    return;
  }
  const m = forecastState.model;
  $('fc21').disabled = !m.p21;
  el.innerHTML = `River point: ${esc(m.name)} (GloFAS cell ${m.gauge.map((v) => v.toFixed(3)).join(', ')}). Trained on ${m.years[0]}–${m.years[1]}.
    Skill on ${m.test[0]}–${m.test[1]} (left out): NSE ${m.nse.toFixed(2)} on log flow (1 = perfect, 0 = no better than the average).
    ${m.p21 ? `July 2021 (inside the training years): model ${m.p21.model.toFixed(0)} m³/s, GloFAS ${m.p21.glofas.toFixed(0)} m³/s (1-in-500 flow ${m.q[500].toFixed(0)}).` : ''}`;
}
function drawForecast() {
  drawModel();
  drawSandbox();
  drawLive();
}

export function bindForecastPanel() {
  $('fcTrain').onclick = async () => {
    const b = $('fcTrain'),
      { signal } = forecastState.scope;
    if (b.disabled) return;
    b.disabled = $('fcLive').disabled = true;
    $('fcModel').textContent = 'Downloading 40 years of rain and river flow…';
    try {
      const key = fcKey();
      const model = await trainForecast(weatherState.location, key, signal);
      if (signal.aborted) return;
      forecastState.model = model;
      forecastState.live = null;
      store.set(key, JSON.stringify(model));
      toast('Forecast model trained');
      drawForecast();
    } catch (error) {
      if (!signal.aborted)
        $('fcModel').innerHTML =
          `<span style="color:var(--err)">Could not train: ${esc(error.message)}.</span> Open-Meteo limits free requests per day: try later.`;
    } finally {
      if (!signal.aborted) b.disabled = $('fcLive').disabled = false;
    }
  };

  $('fcLive').onclick = async () => {
    const b = $('fcLive'),
      { signal } = forecastState.scope;
    if (!fcReady()) {
      toast('Train the model first');
      return;
    }
    if (b.disabled) return;
    b.disabled = $('fcTrain').disabled = true;
    $('fcLOut').textContent = "Loading today's data…";
    try {
      const result = await fetchLiveForecast(weatherState.location, forecastState.model, signal);
      if (signal.aborted) return;
      forecastState.live = result;
      drawLive();
    } catch (error) {
      if (!signal.aborted)
        $('fcLOut').innerHTML =
          `<p class="hint" style="color:var(--err)">Could not load: ${esc(error.message)}.</p>`;
    } finally {
      if (!signal.aborted) b.disabled = $('fcTrain').disabled = false;
    }
  };

  FCS.forEach((id) => ($(id).oninput = drawSandbox));

  $('fcMonth').onchange = drawSandbox;

  $('fc21').onclick = () => {
    const p = forecastState.model?.p21;
    if (!p) return;
    ['fcR1', 'fcR2', 'fcR3'].forEach((id, i) => ($(id).value = p.rain[i]));
    $('fcPast').value = p.past30;
    $('fcMonth').value = 7;
    drawSandbox();
  };

  $('fcShow').onclick = () => {
    const t = forecastState.lastT;
    if (!t) {
      toast("Run the sandbox or load today's data first");
      return;
    }
    const k = mapIndexForPeriod(activeDataset.rps, Math.min(isFinite(t.T) ? t.T : 500, 500));
    if (k == null) {
      toast('Below the smallest flood map (1-in-' + activeDataset.rps[0] + '): nothing to show');
      return;
    }
    selectFloodSize(k);
    setTab('sim');
    toast(`Showing the 1-in-${activeDataset.rps[k]} flood map (${t.src})`);
  };

  fcLabels();
}

export { drawForecast, resetForecast };
