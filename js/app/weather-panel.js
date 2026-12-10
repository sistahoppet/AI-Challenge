import { exceededWarningPeriod, mapIndexForPeriod } from '../simulation/weather-alerts.js';
import { selectFloodSize } from './panels.js';
import { activeDataset } from './state.js';
import { saveFile } from '../reports/diagrams.js';
import { weatherState, loadWeather } from './weather-session.js';
import { esc } from '../shared/utils.js';
import { sizeWord } from '../simulation/analysis.js';
import { $, toast } from '../ui/dom.js';

// Alert panel: render and select dates in the active weather series.
/* ---------- charts: rain (mm) on top, river flow (m³/s) below when available: one axis per chart ---------- */
function drawWeather() {
  const d = weatherState.data,
    box = $('wxChart'),
    st = $('wxStatus');
  document
    .querySelectorAll('#wxMode [data-w]')
    .forEach((b) => b.setAttribute('aria-pressed', b.dataset.w === weatherState.mode));
  const live = weatherState.mode === 'live',
    R = live ? d?.liveRain : d?.replayRain,
    Q = (live ? d?.liveQ : d?.replayQ) || null,
    RL = d?.rainLevels,
    QL = Q && d?.levels;
  if (!R?.length || !RL) {
    box.innerHTML = '';
    $('wxPlan').innerHTML = '';
    st.innerHTML = live
      ? "Press <b>Load</b> to fetch today's 16-day forecast."
      : 'Press <b>Load</b> to fetch the July 2021 rain (and river flow if available).';
    return;
  }
  const days = R.map((x) => x.t),
    n = days.length,
    W = 340,
    pl = 34,
    pr = 56,
    cw = (W - pl - pr) / n,
    X = (i) => pl + i * cw,
    cx = (i) => X(i) + cw / 2;
  const H1 = 130,
    top1 = 14,
    rMax = Math.max(1, RL.q[500], ...R.map((x) => x.mm48)) * 1.08,
    y1 = (v) => H1 - (v / rMax) * (H1 - top1);
  const qv = QL ? days.map((t) => Q.find((x) => x.t === t) || { t, q: null }) : null,
    H2 = 130,
    top2 = H1 + 28,
    base2 = top2 + H2,
    qTop = QL ? Math.max(1, QL.q[500], ...Q.map((x) => Math.max(x.q || 0, x.qmax || 0))) * 1.08 : 1,
    y2 = (v) => base2 - (v / qTop) * (H2 - 8);
  const path = (arr, k, y) =>
    arr
      .map((x, i) =>
        x[k] == null
          ? ''
          : `${i && arr[i - 1][k] != null ? 'L' : 'M'}${cx(i).toFixed(1)},${y(x[k]).toFixed(1)}`
      )
      .join('');
  const thr = (L, y) =>
    [10, 100, 500]
      .map(
        (T) =>
          `<line x1="${pl}" x2="${W - pr}" y1="${y(L.q[T])}" y2="${y(L.q[T])}" stroke="var(--muted)" stroke-dasharray="3 3"/><text x="${W - pr + 4}" y="${y(L.q[T]) + 4}" font-size="10" fill="var(--muted)">1-in-${T}</text>`
      )
      .join('');
  const today = live ? days.indexOf(new Date().toISOString().slice(0, 10)) : -1,
    bottom = QL ? base2 : H1;
  const sel =
    weatherState.day ??
    (live
      ? R.reduce((b, x, i) => (x.mm48 > R[b].mm48 ? i : b), 0)
      : Math.max(0, days.indexOf('2021-07-15')));
  const tick = (i) =>
    `<text x="${cx(i)}" y="${bottom + 14}" font-size="10" text-anchor="middle" fill="var(--muted)">${days[i].slice(8)}/${days[i].slice(5, 7)}</text>`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${bottom + 20}" role="img" aria-label="Rain per day, 48-hour rain${QL ? ' and river flow' : ''} with flood levels">
    <text x="0" y="9" font-size="10" fill="var(--muted)">Rain, mm ${weatherState.location.useAreaRain && live ? '(study area grid)' : '(catchment mean)'}: bars = day, line = 48 hours</text>
    <line x1="${pl}" x2="${W - pr}" y1="${H1}" y2="${H1}" stroke="var(--line)"/>${thr(RL, y1)}
    ${R.map((x, i) => `<rect x="${X(i) + 1}" y="${y1(x.mm)}" width="${Math.max(1, cw - 2)}" height="${Math.max(0, H1 - y1(x.mm))}" rx="2" fill="var(--w1)"/>`).join('')}
    <path d="${path(R, 'mm48', y1)}" fill="none" stroke="var(--w3)" stroke-width="2" stroke-linejoin="round"/>
    <text x="${pl - 4}" y="${y1(Math.round(rMax / 1.08)) + 4}" font-size="10" text-anchor="end" fill="var(--muted)">${Math.round(rMax / 1.08)}</text>
    ${
      QL
        ? `<text x="0" y="${top2 - 6}" font-size="10" fill="var(--muted)">River flow, m³/s (${esc(weatherState.location.name)}${live ? ', median forecast; dotted = highest' : ''})</text>
      <line x1="${pl}" x2="${W - pr}" y1="${base2}" y2="${base2}" stroke="var(--line)"/>${thr(QL, y2)}
      ${live ? `<path d="${path(qv, 'qmax', y2)}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="2 3" opacity=".7"/>` : ''}
      <path d="${path(qv, 'q', y2)}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>`
        : ''
    }
    ${today >= 0 ? `<line x1="${cx(today)}" x2="${cx(today)}" y1="${top1}" y2="${bottom}" stroke="var(--ink)"/><text x="${cx(today) + 3}" y="${top1 + 8}" font-size="10" fill="var(--ink)">today</text>` : ''}
    <line x1="${cx(sel)}" x2="${cx(sel)}" y1="${top1}" y2="${bottom}" stroke="var(--ink)" stroke-dasharray="1 2"/>
    <circle cx="${cx(sel)}" cy="${y1(R[sel].mm48)}" r="4.5" fill="var(--w3)" stroke="var(--surface)" stroke-width="2"/>
    ${tick(0)}${tick(Math.floor(n / 2))}${tick(n - 1)}
    ${days.map((t, i) => `<rect class="hit" data-i="${i}" x="${X(i)}" y="0" width="${cw}" height="${bottom}" fill="transparent"/>`).join('')}</svg>`;
  const rain = R[sel];
  const river = qv?.[sel];
  const riverFlow = live && $('wxWorst').checked ? (river?.qmax ?? river?.q) : river?.q;
  const byRiver = QL && riverFlow != null;
  const source = byRiver ? 'River flow' : '48-hour rain';
  const warningPeriod = byRiver
    ? exceededWarningPeriod(riverFlow, QL)
    : exceededWarningPeriod(rain.mm48, RL);
  const mapIndex = mapIndexForPeriod(activeDataset.rps, warningPeriod);
  let advice = source + ' below the 1-in-10 level: watch, no plan triggered.';
  if (warningPeriod != null)
    advice = `${source} above the <b>1-in-${warningPeriod}</b> level, below the smallest loaded flood map.`;
  const plan = mapIndex == null ? '' : 'Plan ' + String.fromCharCode(65 + mapIndex);
  if (mapIndex != null)
    advice = `${source} above the <b>1-in-${warningPeriod}</b> level → <b>${plan}</b> (${sizeWord(activeDataset.rps[mapIndex]).toLowerCase()} flood map).`;
  $('wxPlan').innerHTML =
    `<p style="margin:0;font-size:14px"><b>${new Date(rain.t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</b>: rain ${rain.mm.toFixed(0)} mm (48 h: ${rain.mm48.toFixed(0)} mm)${river?.q != null ? `, river ${Math.round(river.q)} m³/s` : ''}.<br>
    ${advice}</p>${plan ? `<button class="btn primary sm" id="wxShow" style="margin-top:6px">Show ${plan} on the map</button>` : ''}`;
  if (mapIndex != null) {
    $('wxShow').onclick = () => {
      selectFloodSize(mapIndex);
      toast(`Flood size set to 1-in-${activeDataset.rps[mapIndex]}`);
    };
  }
  const lv = (L, u) =>
    `1-in-10 = ${Math.round(L.q[10])}, 1-in-100 = ${Math.round(L.q[100])}, 1-in-500 = ${Math.round(L.q[500])} ${u}`;
  st.innerHTML =
    `Levels from yearly maxima 1984–2020 (Gumbel fit; 1-in-500 is an extrapolation). 48-hour rain: ${lv(RL, 'mm')}.${QL ? ` River: ${lv(QL, 'm³/s')}.` : ' River flow not loaded: the plan uses rain, which assumes rare rain means a rare flood (soil wetness and snow are ignored).'}` +
    (live
      ? ` Updated ${new Date(d.liveAt).toLocaleString('en-GB')}.`
      : ' Replay = observed weather (ERA5, coarse: it underestimates local extremes), not the forecast issued at the time.');
  weatherState.day = sel;
}

export function bindWeatherPanel() {
  $('wxChart').addEventListener('click', (e) => {
    const h = e.target.closest('.hit');
    if (h) {
      weatherState.day = +h.dataset.i;
      drawWeather();
    }
  });

  $('wxChart').addEventListener('mousemove', (e) => {
    const h = e.target.closest('.hit'),
      tip = $('wxTip');
    if (!h) {
      tip.hidden = true;
      return;
    }
    const d = weatherState.data,
      live = weatherState.mode === 'live',
      R = live ? d.liveRain : d.replayRain,
      r = R[+h.dataset.i],
      x = ((live ? d.liveQ : d.replayQ) || []).find((y) => y.t === r.t);
    tip.innerHTML = `<b>${r.t}</b><br>Rain ${r.mm.toFixed(1)} mm · 48 h ${r.mm48.toFixed(1)} mm${x?.q != null ? `<br>River ${Math.round(x.q)} m³/s` : ''}${x?.qmax != null ? `<br>Highest forecast ${Math.round(x.qmax)} m³/s` : ''}`;
    const b = $('wxChart').getBoundingClientRect();
    tip.style.left = Math.min(e.clientX - b.left + 10, b.width - 130) + 'px';
    tip.style.top = e.clientY - b.top + 10 + 'px';
    tip.hidden = false;
  });

  $('wxChart').addEventListener('mouseleave', () => ($('wxTip').hidden = true));

  document.querySelector('#wxMode').onclick = (e) => {
    const b = e.target.closest('[data-w]');
    if (b) {
      weatherState.mode = b.dataset.w;
      weatherState.day = null;
      drawWeather();
    }
  };

  $('wxLoad').onclick = () => loadWeather(weatherState.mode);

  $('wxWorst').onchange = drawWeather;

  $('wxSave').onclick = () =>
    weatherState.data
      ? saveFile('weather.json', JSON.stringify(weatherState.data))
      : toast('Load the data first');
}

export { drawWeather };
