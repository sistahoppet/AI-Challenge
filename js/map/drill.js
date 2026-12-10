import { drawChoices, restart0, syncDock } from '../app/drill-controls.js';
import { setPlaying } from '../app/player.js';
import { activeDataset, viewerState } from '../app/state.js';
import { pointAlongRoute } from '../shared/geography.js';
import { markers, walkCol } from './evacuation.js';
import { map, ready } from './map.js';
import { chips } from './places.js';
import { esc, fmt, fmtFull } from '../shared/utils.js';
import { appendCongestionSummary } from '../simulation/congestion.js';
import { countAt, segAt } from '../simulation/drill-timeline.js';
import { drillState, clockM } from '../simulation/drill-preparation.js';
import { actionPlan, drillRun, savedTxt } from '../simulation/drill.js';
import { makePlan } from '../simulation/evac.js';
import { metresPerLongitudeDegree } from '../shared/geography.js';
import { scenarioSettings } from '../simulation/scenario.js';
import { evacuationState } from '../simulation/shelters.js';
import { $, css, toast } from '../ui/dom.js';

/* ---------- on screen: live counts, shelter fill, cars ---------- */
const SVGI = (p) =>
  `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const HUDI = {
  away: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 14l2 2 4-4"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  walk: '<path d="M5 16l1.5-5h11L19 16"/><rect x="3" y="16" width="18" height="4" rx="1"/><circle cx="7" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/>',
  shel: '<path d="M12 3l9 5v13H3V8z"/><path d="M12 10v6M9 13h6"/>',
  up: '<path d="M4 20h4v-4h4v-4h4V8h4"/>',
  danger: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  noplace: '<circle cx="12" cy="12" r="9"/><path d="M7 7l10 10"/>',
  resc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M5.6 5.6l3.6 3.6M18.4 5.6l-3.6 3.6M5.6 18.4l3.6-3.6M18.4 18.4l-3.6-3.6"/>'
};
const HUDT = {
  away: 'Left to family or friends outside the flood (no shelter place needed)',
  home: 'At home, water not there yet',
  walk: 'Driving to a shelter',
  shel: 'In a shelter / places available',
  up: 'Water at home, building has a floor above it',
  danger: 'Trapped without a safe floor, or stuck in a flooded street',
  noplace: 'Reached a full shelter, no room in the area',
  resc: 'Taken out by rescue teams'
};
function drillTick() {
  syncDock();
  drawHud();
  drawPins();
}
function drawHud() {
  const h = $('hud'),
    R = drillState.run;
  if (!R) {
    h.hidden = true;
    return;
  }
  const t = viewerState.timelineFraction * R.M,
    k = countAt(R, t),
    room = R.sh.filter((x) => !x.extra || x.load > 0).reduce((s, x) => s + x.cap, 0);
  h.innerHTML = [
    ['home', 'home', k.home],
    ['walk', 'driving', k.walk],
    ['shel', `sheltered /${fmt(room)}`, k.shel],
    ['away', 'with family', k.away],
    ['up', 'upstairs', k.up],
    ['danger', 'danger', k.danger],
    ['noplace', 'no place', k.noplace],
    ['resc', 'rescued', k.resc]
  ]
    .map(
      ([c, t, v]) =>
        `<span title="${HUDT[c]}" class="hi ${c}${v >= 1 && (c === 'danger' || c === 'noplace') ? ' bad' : ''}">${SVGI(HUDI[c])}<b data-src="drill">${fmt(v)}</b><i>${t}</i></span>`
    )
    .join('');
  h.hidden = false;
}
const loadAt = (s, t) => {
  let ld = 0;
  for (const [tt, l] of s.tl) {
    if (tt > t) break;
    ld = l;
  }
  return ld;
};
function drawPins() {
  const R = drillState.run;
  if (!R) return;
  const t = viewerState.timelineFraction * R.M;
  [...markers.map((m, k) => [m, R.sh[k]]), ...drillState.mk.map(([m, i]) => [m, R.sh[i]])].forEach(
    ([m, s]) => {
      if (!s) return;
      const ld = loadAt(s, t),
        el = m.getElement(),
        pc = s.cap ? Math.min(1, ld / (s.cap * (R.o.full === 'pack' ? 1.3 : 1))) : 0;
      el.style.setProperty('--fill', Math.round(pc * 100) + '%');
      el.classList.toggle('full', pc >= 0.999);
      el.title = `${s.name}: ${fmtFull(ld)} of ${fmtFull(s.cap)} places taken`;
    }
  );
}
// pins for the next best shelters the run actually used
function extraPins() {
  drillState.mk.forEach(([m]) => m.remove());
  drillState.mk = [];
  if (!ready || !drillState.run) return;
  drillState.run.sh.forEach((s, i) => {
    if (!s.extra || !s.load) return;
    const el = document.createElement('div');
    el.className = 'pin extra';
    el.innerHTML = '<span>+</span>';
    el.onclick = () => selectShelter(i);
    drillState.mk.push([
      new maplibregl.Marker({ element: el, anchor: 'bottom-left' }).setLngLat(s.c).addTo(map),
      i
    ]);
  });
  pinVis();
}
function pinVis() {
  const on =
    viewerState.tab === 'safety' || viewerState.tab === 'sim' || viewerState.tab === 'coord';
  [...markers, ...drillState.mk.map((x) => x[0])].forEach((m) => (m.getElement().hidden = !on));
}
function drillWalkers() {
  const R = drillState.run,
    t = viewerState.timelineFraction * R.M,
    f = [];
  for (const c of R.co) {
    if (c.n < 1e-6) continue;
    const s = segAt(c, t);
    let p = null,
      b = 0;
    if (s[1] === 'walk') {
      if ((t - s[3]) * s[4] > s[2].len) continue;
      const d = (t - s[3]) * s[4],
        q = pointAlongRoute(s[2], Math.min(s[2].len, d + 8));
      p = pointAlongRoute(s[2], d);
      b =
        (Math.atan2((q[0] - p[0]) * metresPerLongitudeDegree(p[1]), (q[1] - p[1]) * 110540) * 180) /
        Math.PI;
    } else if (s[1] === 'stuck' || s[1] === 'noplace') p = s[2];
    if (!p) continue;
    f.push({
      type: 'Feature',
      geometry: viewerState.l3d ? carBox(p, b) : { type: 'Point', coordinates: p },
      properties: { wave: c.g.wave, st: s[1], b }
    });
  }
  map
    .getSource(viewerState.l3d ? 'cars3d' : 'walkers')
    .setData({ type: 'FeatureCollection', features: f });
}
// 3D: a real-size car (4.5 × 1.9 m footprint, turned along the road), extruded 1.6 m
function carBox(p, b) {
  const a = (b * Math.PI) / 180,
    kx = metresPerLongitudeDegree(p[1]),
    f = [Math.sin(a) * 2.25, Math.cos(a) * 2.25],
    s = [Math.cos(a) * 0.95, -Math.sin(a) * 0.95],
    pt = (i, j) => [p[0] + (f[0] * i + s[0] * j) / kx, p[1] + (f[1] * i + s[1] * j) / 110540];
  return { type: 'Polygon', coordinates: [[pt(1, 1), pt(1, -1), pt(-1, -1), pt(-1, 1), pt(1, 1)]] };
}
// car icon drawn once (signed-distance icon: one shape, coloured by status in the layer)
function carIcon() {
  const W = 40,
    H = 22,
    cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const x = cv.getContext('2d');
  if (!x?.getImageData) return null;
  x.fillStyle = '#000';
  x.beginPath();
  x.roundRect?.(3, 1, W - 6, H - 2, 6);
  x.fill();
  x.globalCompositeOperation = 'destination-out';
  x.fillRect(W - 14, 4, 6, H - 8);
  x.fillRect(8, 4, 5, H - 8);
  const d = x.getImageData(0, 0, W, H);
  return { width: W, height: H, data: new Uint8Array(d.data.buffer) };
}

/* ---------- shelter clicked: the area it serves + why it was chosen ---------- */
function addDrillLayers() {
  map.addSource('catch', {
    type: 'geojson',
    data: drillState.prep?.catchFC || { type: 'FeatureCollection', features: [] }
  });
  map.addLayer(
    {
      id: 'catch-fill',
      type: 'fill',
      source: 'catch',
      filter: ['==', ['get', 'k'], -9],
      paint: { 'fill-color': css('--accent'), 'fill-opacity': 0.35 }
    },
    'routes-case'
  );
  map.addLayer(
    {
      id: 'catch-line',
      type: 'line',
      source: 'catch',
      filter: ['==', ['get', 'k'], -9],
      paint: { 'line-color': css('--accent'), 'line-width': 1 }
    },
    'routes-case'
  );
  map.addSource('cars3d', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: 'cars-3d',
    type: 'fill-extrusion',
    source: 'cars3d',
    layout: { visibility: 'none' },
    paint: {
      'fill-extrusion-color': walkCol(),
      'fill-extrusion-height': 1.6,
      'fill-extrusion-opacity': 0.95
    }
  });
}
function selectShelter(k) {
  drillState.sel = k;
  const card = $('shelCard');
  if (!ready) return;
  const f = ['==', ['get', 'k'], k ?? -9];
  map.setFilter('catch-fill', f);
  map.setFilter('catch-line', f);
  map.setFilter('routes', k == null ? null : f);
  map.setFilter('routes-case', k == null ? null : f);
  if (k == null || !drillState.run) {
    card.hidden = true;
    return;
  }
  const s = drillState.run.sh[k],
    src =
      k < evacuationState.shelters.length
        ? evacuationState.shelters[k].src
        : (evacuationState.cands || []).find((c) => c.c === s.c),
    R = drillState.run;
  const served = drillState.prep.groups.filter((g) => g.main === k).reduce((a, g) => a + g.pop, 0),
    cars = R.co
      .filter((c) => c.segs.some((x) => x[1] === 'shel' && x[2] === k))
      .reduce((a, c) => a + c.n, 0);
  card.innerHTML = `<div class="ih">${SVGI(HUDI.shel)}<b>${esc(s.name)}</b><button class="x" aria-label="Close">✕</button></div>
    <div class="kv"><span>${fmtFull(s.cap)}</span><i>places${src?.capSrc ? ` (${esc(src.capSrc)})` : ''}</i><span>${fmtFull(cars)}</span><i>people arrive in this run</i>
      <span>${fmt(served)}</span><i>residents in the blue area</i><span>${isFinite(s.full) && s.full != null ? clockM(s.full) : 'never'}</span><i>full at</i></div>
    ${src ? `<div class="chips">${chips(src)}</div>` : ''}<p class="mini">${s.extra ? 'Next best site: used when the first shelters were full.' : 'Chosen by the app: far from the water, above it, room for many, people at risk nearby, dry road access.'}</p>`;
  card.hidden = false;
  card.querySelector('.x').onclick = () => selectShelter(null);
}

/* ---------- panel: scoreboard + best actions ---------- */
function drawDrill() {
  const box = $('drillOut');
  if (!box) return;
  const R = drillState.run,
    B = drillState.best,
    b0 = drillState.base;
  if (!R) {
    box.innerHTML = '<p class="hint">No evacuation plan yet.</p>';
    return;
  }
  const row = (t, f, src) =>
    `<tr><td>${t}</td>${[b0, R, B?.run].map((x) => `<td class="mono" data-src="${src}">${x ? fmt(f(x)) : '…'}</td>`).join('')}</tr>`;
  box.innerHTML = `<table class="tbl score"><thead><tr><th></th><th>Start</th><th>Yours</th><th>Best</th></tr></thead><tbody>
    ${row('<b>Not evacuated at the peak</b>', (x) => x.score, 'drill')}${row('in danger', (x) => x.peak.danger, 'drill')}${row('no shelter place', (x) => x.peak.noplace, 'drill')}${row('in shelters', (x) => x.peak.shel, 'drill')}${row('left to family/friends', (x) => x.peak.away, 'drill')}${row('upstairs at home (last resort)', (x) => x.peak.up, 'obat')}${row('rescued', (x) => x.peak.resc, 'rescue')}
    <tr><td class="hint">likely range</td><td></td><td class="mono hint">${fmt(drillState.range[0])}–${fmt(drillState.range[1])}</td><td class="mono hint">${B ? `${fmt(B.range[0])}–${fmt(B.range[1])}` : ''}</td></tr></tbody></table>
    <p class="hint">Not evacuated = in danger + no shelter place + upstairs at home. Upstairs at home is a last resort: in July 2021 fast water damaged houses in the Vesdre valley. Evacuating before the water is the goal. Riverbank homes (≤ ${Math.round(activeDataset.bankM || 0)} m from the river, ${activeDataset.bankSrc || ''}) never count as having a safe floor. Public shelter = share of evacuees who need a public place (${drillState.share}%); the others go to family or friends. Evidence: ~4.5% (Limburg 2021), ~13% planned in Verviers; default 25% keeps a margin. At the peak = clock ${clockM(R.peakT)}. Range: people react faster/slower (follow rate, driving speed ±20%, getting ready ×0.75–1.5).</p>
    <div class="row" style="justify-content:flex-start"><button class="btn primary sm" id="drDebrief">Best actions</button><button class="btn sm" id="drBest" ${B ? '' : 'disabled'}>Use best choices</button></div>`;
  $('drDebrief').onclick = showDebrief;
  $('drBest').onclick = useBest;
  appendCongestionSummary();
}
function useBest() {
  const B = drillState.best;
  if (!B) return;
  drillState.dec = { order: B.dec.order, full: B.dec.full, help: B.dec.help };
  if (B.dec.early) {
    scenarioSettings.leadMin += B.dec.early;
    $('sc-leadMin').value = scenarioSettings.leadMin;
    makePlan();
  }
  drawChoices();
  drillRun();
  restart0();
  toast('Best choices set: press ▶');
}
function showDebrief() {
  const B = drillState.best,
    R = drillState.run,
    st = $('drillStage');
  if (!B || !R) {
    toast('Still computing the best plan…');
    return;
  }
  setPlaying(false);
  $('drillBody').innerHTML =
    `<div class="stats"><div class="stat${R.score > B.run.score + 0.5 ? ' warn' : ''}"><b data-src="drill">${fmt(R.score)}</b><span>not evacuated at the peak with your choices (${fmt(drillState.range[0])}–${fmt(drillState.range[1])})</span></div>
    <div class="stat"><b data-src="drill">${fmt(B.run.score)}</b><span>with the best actions (${fmt(B.range[0])}–${fmt(B.range[1])})</span></div>
    <div class="stat"><b>${fmt(Math.max(0, R.score - B.run.score))}</b><span>more people evacuated</span></div></div>
    <p><b>Compared with no evacuation order</b> (${fmt(drillState.none.score)} not evacuated): <b>${savedTxt(R)}</b> with your choices, <b>${savedTxt(B.run)}</b> with the best actions.</p>
    <ol class="steps">${actionPlan(B)
      .map(
        ([t, x]) =>
          `<li><span class="mono">${isFinite(t) ? clockM(t) : 'Before'}</span><span>${x}</span></li>`
      )
      .join('')}</ol>
    <div class="row" style="justify-content:flex-start"><button class="btn primary sm" id="dbUse">Use these choices and play</button></div>
    <p class="hint">"Not evacuated" = in danger (trapped without a floor above the water, or stuck in a flooded street), without a shelter place, or upstairs at home, when the water is highest. Upstairs at home is a last resort: in July 2021 fast water damaged houses in the Vesdre valley. Evacuating before the water is the goal. ${3 * 4 * 2 * 2} combinations tested on the same flood. "Upstairs" is not risk-free: people must be checked on. A planning aid with assumptions, not a prediction of deaths.</p>`;
  st.hidden = false;
  $('dbUse').onclick = () => {
    st.hidden = true;
    useBest();
    setPlaying(true);
  };
  $('drillClose').focus();
}

export {
  SVGI,
  addDrillLayers,
  carIcon,
  drawDrill,
  drillTick,
  drillWalkers,
  extraPins,
  loadAt,
  pinVis,
  selectShelter,
  showDebrief
};
