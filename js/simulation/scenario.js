import { WET_DEPTH_METRES } from '../config/depth.js';
import { load } from '../app/main.js';
import { activeDataset, viewerState, isDemo, selectedReturnPeriod } from '../app/state.js';
import { DEFAULT_ARRIVAL_LAG, WaterConditions } from '../config/model-settings.js';
import { render } from '../map/map.js';
import { weatherState } from '../app/weather-session.js';
import { fmt } from '../shared/utils.js';
import { sizeWord } from './analysis.js';
import { makePlan } from './evac.js';
import { floodStart } from './hydrology.js';
import { $, toast } from '../ui/dom.js';

// scenario.js - "Your rain scenario": rain, soil and drains → which flood size it matches → a flood map built for it.
// The same scenario settings drive the event clock and alert thresholds.
//
// How rain becomes a flood here (a simple index, NOT a rainfall-runoff model):
//   rain reaching the river = intensity × duration × (1 − soaked into the ground) × (1 − removed by drains)
//   → compared with the catchment's real 48-hour rain records (Gumbel levels, data/weather.json) → "1-in-T years"
//   → flood depths for T interpolated between the EFAS maps on a log scale (below 1-in-10: scaled down to 0 at 1-in-2).

const scenarioSettings = {
  rain: 30,
  dur: 180,
  init: 0,
  perm: 20,
  drain: 10,
  slope: 1,
  pop: 100,
  mins: 2880,
  alertN: 1000,
  leadMin: 180
};
// Gumbel levels → yearly chance for a rain total
function rainT(mm) {
  const L = weatherState.data?.rainLevels?.q;
  if (!L) return null;
  const y = (T) => -Math.log(-Math.log(1 - 1 / T)),
    b = (L[100] - L[10]) / (y(100) - y(10)),
    mu = L[10] - b * y(10);
  const p = 1 - Math.exp(-Math.exp(-(mm - mu) / b));
  return p <= 0 ? 1e4 : Math.max(1.01, 1 / p);
}
const effRain = () =>
  ((scenarioSettings.rain * scenarioSettings.dur) / 60) *
  (1 - scenarioSettings.perm / 100) *
  (1 - scenarioSettings.drain / 100);
// depth of a cell for any return period T: interpolate the water LEVEL in the nearby channel (L) on a log scale,
// then depth = level − ground (ground above the channel = L − depth of the mapped flood), so a cell gets water only once the level reaches it.
function depthAtT(c, T) {
  const B = activeDataset.base || activeDataset.rps,
    d = (r) => c.depth[r] || 0,
    L = (r) => c.L?.[r] || d(r),
    lvl = (a, b, f) => Math.max(0, L(a) + (L(b) - L(a)) * f - (L(b) - d(b)));
  if (T <= 2) return 0;
  if (T < B[0]) {
    const f = Math.log(T / 2) / Math.log(B[0] / 2);
    return Math.max(0, d(B[0]) - (1 - f) * L(B[0]));
  }
  for (let i = 0; i < B.length - 1; i++)
    if (T <= B[i + 1]) {
      const a = B[i],
        b = B[i + 1];
      return lvl(a, b, Math.log(T / a) / Math.log(b / a));
    }
  return d(B[B.length - 1]);
} // rarer than the rarest map: no data beyond it, shown as that map
function exposureT(T) {
  let people = 0,
    area = 0;
  for (const c of activeDataset.cells)
    if (depthAtT(c, T) > WET_DEPTH_METRES) {
      people += c.pop;
      area += c.area;
    }
  return { people, area: area / 1e6 };
}

function drawScenarioInfo() {
  const mm = effRain(),
    T = rainT(mm),
    box = $('scInfo');
  if (T == null) {
    box.innerHTML =
      '<span style="color:var(--err)">No rain records loaded (data/weather.json): load the July 2021 replay in Alert first.</span>';
    return;
  }
  const top = Math.max(...(activeDataset.base || activeDataset.rps)),
    Tr = Math.round(T),
    e = exposureT(Math.min(top, Tr));
  box.innerHTML = `Rain falling: <b>${Math.round((scenarioSettings.rain * scenarioSettings.dur) / 60)} mm</b> · reaching the river: <b>${Math.round(mm)} mm</b><br>
    That is like a <b>${Tr < 2 ? 'normal' : `1-in-${Tr}-year`}</b> rain (${Tr < 2 ? 'no flood expected' : `${sizeWord(Tr).toLowerCase()} flood`})${Tr > top ? ` — rarer than the rarest map (1-in-${top}): shown as 1-in-${top}, the real flood could be bigger` : ''} → about <b>${fmt(e.people)}</b> residents and ${e.area.toFixed(1)} km² in the water at the peak.`;
}
// build the flood map for the scenario and make it the selected flood size
function buildScenario() {
  const T0 = rainT(effRain());
  if (T0 == null) {
    toast('Rain records not loaded');
    return;
  }
  activeDataset.base = activeDataset.base || [...activeDataset.rps];
  const T = Math.min(Math.max(...activeDataset.base), Math.round(T0));
  if (activeDataset.custom)
    activeDataset.cells.forEach((c) => delete c.depth[activeDataset.custom]);
  activeDataset.cells.forEach((c) => {
    if (c.pop0 == null) c.pop0 = c.pop;
    c.pop = (c.pop0 * scenarioSettings.pop) / 100;
  });
  activeDataset.blds.forEach((b) => {
    if (b.pop0 == null) b.pop0 = b.pop;
    b.pop = (b.pop0 * scenarioSettings.pop) / 100;
  });
  WaterConditions.arrivalLag = DEFAULT_ARRIVAL_LAG / scenarioSettings.slope;
  WaterConditions.initialDepth = scenarioSettings.init / 100;
  if (T >= 2 && !activeDataset.base.includes(T)) {
    activeDataset.cells.forEach((c) => (c.depth[T] = +depthAtT(c, T).toFixed(2)));
    activeDataset.custom = T;
    activeDataset.rps = [...activeDataset.base, T].sort((a, b) => a - b);
  } else {
    activeDataset.custom = null;
    activeDataset.rps = [...activeDataset.base];
  }
  load(activeDataset, isDemo);
  const want =
    T < 2
      ? 0
      : activeDataset.rps.indexOf(
          activeDataset.custom ??
            activeDataset.base.reduce((b, r) =>
              Math.abs(Math.log(r / T)) < Math.abs(Math.log(b / T)) ? r : b
            )
        );
  viewerState.returnPeriodIndex = Math.max(0, want);
  $('size').value = viewerState.returnPeriodIndex;
  $('size').oninput({ target: $('size') });
  toast(T < 2 ? 'This rain does not flood the valley' : `Scenario built: 1-in-${T} years`);
}
const SCF = [
  ['rain', 'Rain intensity', 'mm/h', 1, 150, 1],
  ['dur', 'Rain duration', 'min', 10, 2880, 10],
  ['init', 'Water already in the river', 'cm', 0, 300, 10],
  ['perm', 'Soaks into the ground', '%', 0, 90, 5],
  ['drain', 'Removed by drains', '%', 0, 80, 5],
  ['slope', 'Terrain slope effect (how fast the wave runs downhill)', '×', 0.5, 3, 0.1],
  ['pop', 'People present (100 = residents only)', '%', 50, 200, 10]
];

/* ---------- event clock + alert to authorities (live, while the video plays) ---------- */
const clock = (T) => {
  const m = Math.round(T * scenarioSettings.mins),
    h = Math.floor(m / 60);
  return `${h} h ${String(m % 60).padStart(2, '0')}`;
};
let alerted = null,
  warned = null;
function resetAlerts() {
  alerted = warned = null;
}

function checkAlerts(nowPeople) {
  const r = selectedReturnPeriod(),
    b = $('alertBar');
  const first = Math.min(
      ...activeDataset.cells
        .filter((c) => c.pop > 0 && c.depth[r] > WET_DEPTH_METRES)
        .map((c) => floodStart(c, r))
    ),
    warnAt = first - scenarioSettings.leadMin / scenarioSettings.mins;
  if (viewerState.timelineFraction < 0.02) {
    alerted = warned = null;
  }
  if (warned == null && viewerState.timelineFraction >= warnAt && isFinite(warnAt))
    warned = viewerState.timelineFraction;
  if (alerted == null && nowPeople >= scenarioSettings.alertN)
    alerted = viewerState.timelineFraction;
  const parts = [];
  const short = [];
  if (warned != null)
    short.push(`📣 Warn ${clock(Math.max(0, warned))}${warnAt < 0 ? ' (late)' : ''}`);
  if (alerted != null) short.push(`🔔 Alert ${clock(alerted)}`);
  if (warned != null)
    parts.push(
      `📣 <b>Warning to residents</b> due at ${clock(Math.max(0, warned))} (${scenarioSettings.leadMin} min before water reaches the first homes at ${clock(first)})${warnAt < 0 ? ' — <b>too late</b>: the lead time is longer than the time available' : ''}`
    );
  if (alerted != null)
    parts.push(
      `🔔 <b>Alert sent to authorities</b> at ${clock(alerted)}: ${fmt(nowPeople)} residents in water now (threshold ${fmt(scenarioSettings.alertN)})`
    );
  b.innerHTML = short.join(' · ');
  b.title = parts.join('\n').replace(/<[^>]+>/g, '');
  b.hidden = !parts.length;
  $('clockLbl').textContent = `Clock ${clock(viewerState.timelineFraction)} of ${clock(1)}`;
}
// lead time and event length also change who is "in time"

export function bindSimulationScenario() {
  $('scIn').innerHTML = SCF.map(
    ([k, t, u, mi, ma, st]) =>
      `<label class="sl">${t} <span class="mono" id="scv-${k}">${scenarioSettings[k]} ${u}</span><input type="range" min="${mi}" max="${ma}" step="${st}" value="${scenarioSettings[k]}" data-sc="${k}" data-u="${u}"></label>`
  ).join('');

  $('scIn').oninput = (e) => {
    const k = e.target.dataset.sc;
    if (!k) return;
    scenarioSettings[k] = +e.target.value;
    $('scv-' + k).textContent = `${scenarioSettings[k]} ${e.target.dataset.u}`;
    drawScenarioInfo();
  };

  $('scBuild').onclick = buildScenario;

  $('scReset').onclick = () => {
    Object.assign(scenarioSettings, { init: 0, slope: 1, pop: 100 });
    WaterConditions.arrivalLag = DEFAULT_ARRIVAL_LAG;
    WaterConditions.initialDepth = 0;
    if (activeDataset.custom || activeDataset.base) {
      activeDataset.cells.forEach((c) => {
        if (activeDataset.custom) delete c.depth[activeDataset.custom];
        if (c.pop0 != null) c.pop = c.pop0;
      });
      activeDataset.blds.forEach((b) => {
        if (b.pop0 != null) b.pop = b.pop0;
      });
      activeDataset.custom = null;
      activeDataset.rps = [...(activeDataset.base || activeDataset.rps)];
      load(activeDataset, isDemo);
    }
    toast('Back to the mapped flood sizes');
  };

  ['alertN', 'leadMin', 'mins'].forEach(
    (k) =>
      ($('sc-' + k).onchange = (e) => {
        const v = +e.target.value;
        if (v > 0) {
          scenarioSettings[k] = v;
          alerted = warned = null;
          render();
          makePlan();
        }
      })
  );
}

export {
  scenarioSettings,
  buildScenario,
  checkAlerts,
  clock,
  drawScenarioInfo,
  effRain,
  exposureT,
  rainT,
  resetAlerts
};
