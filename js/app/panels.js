import { exceededWarningPeriod, mapIndexForPeriod } from '../simulation/weather-alerts.js';
import { drawForecast } from './forecast-panel.js';
import { activeDataset, viewerState, isDemo, selectedReturnPeriod } from './state.js';
import { drawLegend } from '../map/annotations.js';
import { setOrbit } from '../map/camera.js';
import { apiShow } from '../map/live-model.js';
import { applyLayers, map, render } from '../map/map.js';
import { WV, pixAt, pixDepth } from '../map/water.js';
import { drawCosts } from '../reports/costs.js';
import { drawData } from '../reports/data-view.js';
import { drawDiagram } from '../reports/diagrams.js';
import { drawCoord } from '../reports/respond.js';
import { weatherState } from './weather-session.js';
import { bboxOf, pipPoly, polysOf, ringArea } from '../shared/geometry.js';
import { fmt } from '../shared/utils.js';
import { chance, peak, sizeWord } from '../simulation/analysis.js';
import { makePlan } from '../simulation/evac.js';
import { metresPerLongitudeDegree, distanceMetres } from '../shared/geography.js';
import { drawImpact } from '../simulation/impact.js';
import { evacuationState } from '../simulation/shelters.js';
import { $ } from '../ui/dom.js';

// panels.js - Right-hand tabs: flood size slider, Safety tab, Policy tab.

/* ---------- flood size ---------- */
function drawSize() {
  const r = selectedReturnPeriod();
  $('size').max = activeDataset.rps.length - 1;
  $('size').value = viewerState.returnPeriodIndex;
  $('sizeWord').textContent = `${sizeWord(r)} flood`;
  $('sizeHint').textContent =
    `Expected about once every ${r} years (a ${chance(r)} chance each year).`;
  $('sizeTicks').innerHTML = activeDataset.rps
    .map((x) => `<span>${x === activeDataset.custom ? '<b>Your rain</b>' : sizeWord(x)}</span>`)
    .join('');
}

/* ---------- tabs ---------- */
function setTab(t) {
  viewerState.tab = t;
  document
    .querySelectorAll('.tabs [data-t]')
    .forEach((b) => b.setAttribute('aria-selected', b.dataset.t === t));
  ['sim', 'safety', 'coord', 'fc', 'diag', 'api', 'policy', 'data'].forEach(
    (k) => ($('tab-' + k).hidden = k !== t)
  );
  $('stage').hidden = t !== 'diag';
  if (t === 'diag') drawDiagram();
  if (t === 'coord') drawCoord();
  if (t === 'policy') {
    drawCosts();
    drawImpact();
  }
  if (t === 'fc') drawForecast();
  if (t === 'data') drawData();
  else $('dataStage').hidden = true;
  drawLegend();
  applyLayers();
  apiShow();
}

/* ---------- safety ---------- */
function drawZones() {
  const r = activeDataset.zoneRule;
  $('zoneLegend').innerHTML = [
    [
      3,
      '--zr',
      'Red: high risk',
      `Floods even in a frequent flood (1-in-${r.lo}), or water over 1.5 m in a 1-in-${r.mid} flood`
    ],
    [2, '--zy', 'Yellow: caution', `Under water in a 1-in-${r.mid} flood, less than 1.5 m`],
    [
      1,
      '--zg',
      'Green: safer',
      `Dry up to 1-in-${r.mid} (hover the map: some flood in the extreme one)`
    ]
  ]
    .map(
      ([z, v, t, s]) =>
        `<div class="crow" style="align-items:start"><span class="sw" style="background:var(${v});margin-top:3px"></span><span><b>${t}</b><br><span class="hint" style="margin:0">${s}</span></span><span class="mono">${fmt(activeDataset.zoneTot[z - 1].people)} people</span></div>`
    )
    .join('');
}
function flyTo(k) {
  setOrbit(false);
  if (viewerState.tab !== 'safety' && viewerState.tab !== 'coord') setTab('safety');
  map.flyTo({ center: evacuationState.shelters[k].c, zoom: 16, duration: 1400 });
}

/* ---------- policy ---------- */
function drawActor() {
  const r = selectedReturnPeriod(),
    pk = peak(r),
    deep = pk.cc[2],
    lo = peak(activeDataset.rps[0]),
    hi = peak(activeDataset.rps[activeDataset.rps.length - 1]),
    o = activeDataset.hasObs ? peak('obs') : null,
    sc = `${sizeWord(r).toLowerCase()} (1-in-${r}-year) flood`,
    a = $('actorSel').value,
    inW = (p) => p.ci >= 0 && activeDataset.cells[p.ci].depth[r] > 0.01,
    critN = (activeDataset.places || []).filter((p) => p.group === 'critical' && inW(p)).length,
    schN = (activeDataset.places || []).filter((p) => p.kind === 'school' && inW(p)).length;
  const T = {
    muni: [
      `${fmt(deep.bld)} buildings sit where water goes over 1.5 m in a ${sc}. Which of them got rebuilding permits after 2021?`,
      `${critN} hospitals, care homes, emergency sites or town halls and ${schN} schools are in the water at this flood size (OpenStreetMap; listed in the Evacuate tab).`,
      `Show residents their own street at each flood size in a public meeting.`
    ],
    region: [
      `People in flooded areas grow from ${fmt(lo.people)} (frequent flood) to ${fmt(hi.people)} (extreme flood). Where the jump is biggest, zoning rules matter most.`,
      `Reconstruction money: start with the ${fmt(deep.people)} residents where water goes over 1.5 m.`,
      `Compare towns: which municipality carries most of the risk?`
    ],
    cp: [
      `${fmt(pk.people)} people live in areas that flood in a ${sc}; ${fmt(deep.people)} of them where water goes over head height.`,
      `Use the video to plan the evacuation order: low ground floods first.`,
      `Place shelters at the green "safest places" (Evacuate tab), outside every flood size.`
    ],
    eu: [
      o
        ? `The real 2021 flood covered areas where ${fmt(o.people)} people live. Compare with each flood size to see how rare 2021 looks on the hazard maps.`
        : `Load the 2021 flood file to compare the event with the hazard maps.`,
      `The same method works in Belgium, Germany and the Netherlands: comparable cross-border figures.`,
      `Where satellite and model disagree, hazard maps or mapping practice may need review.`
    ]
  };
  $('actorText').innerHTML = (
    isDemo ? ['<i>Demo numbers: replace with your team data before quoting.</i>'] : []
  )
    .concat(T[a])
    .map((t) => `<li>${t}</li>`)
    .join('');
}

function agreeStats(r) {
  let both = 0,
    mod = 0,
    obs = 0;
  activeDataset.cells.forEach((c) => {
    const w = c.depth[r] > 0.01;
    if (w && c.obs) both += c.area;
    else if (w) mod += c.area;
    else if (c.obs) obs += c.area;
  });
  return { both: both / 1e6, mod: mod / 1e6, obs: obs / 1e6 };
}
function drawAgree() {
  if (!activeDataset.hasObs) {
    $('agree').innerHTML =
      '<p class="hint" style="margin:0">Load the 2021 flood file to compare.</p>';
    return;
  }
  const r = selectedReturnPeriod(),
    a = agreeStats(r),
    hit = (a.both / (a.both + a.obs || 1)) * 100,
    inside = (a.both / (a.both + a.mod || 1)) * 100;
  $('agree').innerHTML =
    `<div class="crow" style="grid-template-columns:1fr auto"><span>Of the area flooded in 2021, the ${sizeWord(r).toLowerCase()} flood map also floods</span><b class="mono">${hit.toFixed(0)}%</b></div>
   <div class="crow" style="grid-template-columns:1fr auto;margin-top:6px"><span>Of the ${sizeWord(r).toLowerCase()} flood area, flooded in 2021 too</span><b class="mono">${inside.toFixed(0)}%</b></div>
   <p class="hint">Low overlap does not mean the model is wrong: the satellite misses some water, and 2021 may have been rarer or more common than this flood size.</p>`;
}

/* ---------- model vs real July 2021 ---------- */
// Model = EFAS flood-hazard map for the chosen flood size (what COULD happen). 2021 = Copernicus EMS satellite outline (what WAS seen).
// share of the 2021 satellite area that the model floods, checked every ~10 m on the drawn water (the outline can be smaller than one grid cell)
function agreePix(r) {
  if (!activeDataset.hasObs || WV?.dataset !== activeDataset) return null;
  const k = WV.agreement || (WV.agreement = {}),
    key = r;
  if (k[key]) return k[key];
  let n = 0,
    w = 0;
  for (const f of activeDataset.observed.features)
    for (const p of polysOf(f.geometry)) {
      const b = bboxOf([p[0]]),
        sx = 10 / metresPerLongitudeDegree(b[1]),
        sy = 10 / 110540;
      for (let x = b[0]; x <= b[2]; x += sx)
        for (let y = b[1]; y <= b[3]; y += sy)
          if (pipPoly(x, y, p)) {
            n++;
            if (pixDepth(pixAt([x, y]), r, 0, true) > 0.01) w++;
          }
    }
  return (k[key] = n ? { pct: (w / n) * 100, km2: n * 1e-4 } : null);
}
function drawAgreeHead() {
  const h = $('agreeHead'),
    r = activeDataset.hasObs ? selectedReturnPeriod() : 0,
    g = activeDataset.hasObs ? agreePix(r) : null;
  if (!g) {
    h.hidden = true;
    return;
  }
  const ok = g.pct >= 5,
    ic = ok
      ? '<path d="M4 12l5 5L20 6"/>'
      : '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16v.5"/>';
  // where the 2021 outline is, compared with the modelled water (km to the nearest flooded cell)
  const pc = bboxOf(
      activeDataset.observed.features.flatMap((f) => polysOf(f.geometry).map((p) => p[0]))
    ),
    cen = [(pc[0] + pc[2]) / 2, (pc[1] + pc[3]) / 2];
  let dm = Infinity;
  for (const c of activeDataset.cells)
    if (c.depth[r] > 0.01) {
      const d = distanceMetres(cen, c.c);
      if (d < dm) dm = d;
    }
  h.classList.toggle('warn', !ok);
  h.innerHTML =
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ic}</svg><span>` +
    (ok
      ? `Checked against July 2021: this flood map covers <b data-src="ems">${g.pct.toFixed(0)}%</b> of the area seen flooded by satellite (Copernicus EMS)${g.km2 < 1 ? ` <span class="hint" style="margin:0">(only ${g.km2.toFixed(2)} km² mapped here: a spot check)</span>` : ''}.`
      : `<b data-src="ems">July 2021 satellite check: inconclusive here.</b> The Copernicus EMS outline for this area is one ${g.km2.toFixed(2)} km² patch, ${(dm / 1000).toFixed(1)} km from the modelled flood, so it can neither confirm nor reject the flood map.`) +
    `</span>`;
  h.hidden = false;
}
function drawCmp() {
  drawAgreeHead();
  document
    .querySelectorAll('#cmpSeg [data-c]')
    .forEach((b) => b.setAttribute('aria-pressed', b.dataset.c === viewerState.cmp));
  const r = selectedReturnPeriod(),
    pk = peak(r),
    oa =
      (activeDataset.observed?.features || [])
        .flatMap((f) => polysOf(f.geometry))
        .reduce((s, p) => s + ringArea(p[0]) - p.slice(1).reduce((h, q) => h + ringArea(q), 0), 0) /
      1e6,
    a = activeDataset.hasObs ? agreeStats(r) : null,
    wx = weatherState?.data?.rainLevels,
    rain21 = weatherState?.data?.replayRain?.reduce((m, x) => Math.max(m, x.mm48), 0);
  const replayPeriod = exceededWarningPeriod(rain21 ?? null, wx ?? null);
  const replayMap = mapIndexForPeriod(activeDataset.rps, replayPeriod);
  $('cmpBox').innerHTML =
    `<div class="crow" style="grid-template-columns:14px 1fr auto"><span class="sw" style="background:var(--w2)"></span><span><b>Model</b>: flood map for a ${sizeWord(r).toLowerCase()} flood (1-in-${r}), EFAS</span><span class="mono">${pk.area.toFixed(1)} km²</span></div>
   <div class="crow" style="grid-template-columns:14px 1fr auto"><span class="sw" style="background:var(--obs)"></span><span><b>July 2021</b>: water seen by satellite, Copernicus EMS</span><span class="mono">${activeDataset.hasObs ? oa.toFixed(2) + ' km²' : 'not loaded'}</span></div>
   ${a ? `<p class="hint">Of the model area, ${((a.both / (a.both + a.mod || 1)) * 100).toFixed(0)}% was also seen as flooded in 2021.</p>` : ''}
   <p class="hint">${replayPeriod == null ? '' : `<b>The 2021 rain</b> (${Math.round(rain21)} mm in 48 h) matches the <b>1-in-${replayPeriod}</b> rain level${replayMap == null ? ', below the smallest loaded flood map.' : `, so the closest model scenario is the ${sizeWord(activeDataset.rps[replayMap]).toLowerCase()} flood map.`} `}
   Why the 2021 outline looks small here: the satellite images are from 15 July (only part of the valley) and 18 July, after most water had drained (true for the Vesdre; check for other areas); narrow streets and water under trees are also missed. So 2021 here is a minimum, not the full flood.</p>`;
}

function selectFloodSize(index) {
  if (!Number.isInteger(index) || index < 0 || !activeDataset?.rps[index]) return;
  viewerState.returnPeriodIndex = index;
  drawSize();
  render();
  drawActor();
  drawAgree();
  drawCmp();
  makePlan();
  if (viewerState.tab === 'diag') drawDiagram();
  if (viewerState.tab === 'coord') drawCoord();
}

export function bindPanels() {
  $('size').oninput = (event) => selectFloodSize(Number(event.target.value));

  document.querySelector('.tabs').onclick = (e) => {
    const b = e.target.closest('[data-t]');
    if (b) setTab(b.dataset.t);
  };

  $('stageClose').onclick = () => setTab('sim');

  $('actorSel').onchange = drawActor;

  document.querySelector('#cmpSeg').onclick = (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    viewerState.cmp = b.dataset.c;
    drawCmp();
    drawLegend();
    applyLayers();
  };
}

export {
  agreePix,
  agreeStats,
  drawActor,
  drawAgree,
  drawCmp,
  drawSize,
  drawZones,
  flyTo,
  selectFloodSize,
  setTab
};
