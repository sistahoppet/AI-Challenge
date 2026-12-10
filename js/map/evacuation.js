import { flyTo } from '../app/panels.js';
import { FX } from '../app/render-hooks.js';
import { activeDataset, viewerState, selectedReturnPeriod } from '../app/state.js';
import { TravelThresholds } from '../config/model-settings.js';
import { rng } from '../data/demo-data.js';
import { drawLegend } from './annotations.js';
import { reduce } from './camera.js';
import { pointAlongRoute } from '../shared/geography.js';
import { depthAt, roadsReset } from './roads.js';
import { perDot } from './details.js';
import { addDrillLayers, carIcon, drillWalkers, pinVis, selectShelter } from './drill.js';
import { apiPick } from './live-model.js';
import { map, ready, render } from './map.js';
import { AB, STAY, abPick, abRoute, chips, drawCritical, inspect, kindName } from './places.js';
import { drawCosts } from '../reports/costs.js';
import { checkPlace } from '../reports/respond.js';
import { bboxOf } from '../shared/geometry.js';
import { esc, fmt, fmtFull } from '../shared/utils.js';
import { sizeWord } from '../simulation/analysis.js';
import { drillState } from '../simulation/drill-preparation.js';
import { drillReset, drillRun } from '../simulation/drill.js';
import { makePlan } from '../simulation/evac.js';
import { distanceMetres } from '../shared/geography.js';
import { drawImpact } from '../simulation/impact.js';
import { invalidateRoadNetwork } from '../simulation/network.js';
import { evacuationState, asShelter, capOf, evacReset } from '../simulation/shelters.js';
import { $, css, toast } from '../ui/dom.js';

let markers = [];

/* ---------- map layers ---------- */
const walkCol = () => [
  'match',
  ['get', 'st'],
  'stuck',
  css('--cut'),
  'noplace',
  css('--people-risk'),
  css('--walk')
]; // drill: stuck in water / turned away
const waveCol = () => [
  'match',
  ['get', 'wave'],
  1,
  css('--wave1'),
  2,
  css('--wave2'),
  css('--wave3')
];
function addEvacLayers() {
  map.addLayer({
    id: 'routes-case',
    type: 'line',
    source: 'routes',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#fff', 'line-width': 6, 'line-opacity': 0.8 }
  });
  map.addLayer({
    id: 'routes',
    type: 'line',
    source: 'routes',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': waveCol(),
      'line-width': 3,
      'line-opacity': ['case', ['==', ['get', 'ok'], 1], 0.95, 0.55]
    }
  });
  map.addLayer({
    id: 'groups',
    type: 'circle',
    source: 'groups',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'pop']], 0, 5, 40, 20],
      'circle-color': waveCol(),
      'circle-opacity': 0.85,
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 1.5
    }
  });
  map.addLayer({
    id: 'groups-lab',
    type: 'symbol',
    source: 'groups',
    layout: {
      'text-field': ['get', 'lab'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-allow-overlap': true
    },
    paint: { 'text-color': '#fff' }
  });
  const ic = carIcon();
  if (ic && !map.hasImage('evcar')) map.addImage('evcar', ic, { sdf: true }); // evacuees drive: one car icon, coloured by status, turned along the road
  map.addLayer({
    id: 'walkers',
    type: 'symbol',
    source: 'walkers',
    layout: {
      'icon-image': 'evcar',
      'icon-size': [
        'interpolate',
        ['exponential', 2],
        ['zoom'],
        12,
        0.12,
        15,
        0.15,
        17,
        0.6,
        19,
        2.4
      ],
      'icon-rotate': ['-', ['get', 'b'], 90],
      'icon-rotation-alignment': 'map',
      'icon-pitch-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true
    },
    paint: { 'icon-color': walkCol(), 'icon-halo-color': '#000', 'icon-halo-width': 1 }
  });
  addDrillLayers();
}
function evacVisibility() {
  const on = viewerState.tab === 'safety' && !!evacuationState.plan;
  ['routes-case', 'routes', 'groups', 'groups-lab', 'catch-fill', 'catch-line'].forEach((id) =>
    map.setLayoutProperty(
      id,
      'visibility',
      on || (id.startsWith('catch') && drillState.sel != null) ? 'visible' : 'none'
    )
  );
  const cars = (on || viewerState.tab === 'sim') && evacuationState.plan;
  map.setLayoutProperty('walkers', 'visibility', cars && !viewerState.l3d ? 'visible' : 'none');
  map.setLayoutProperty('cars-3d', 'visibility', cars && viewerState.l3d ? 'visible' : 'none');
  pinVis();
}
function recolorEvac() {
  ['routes', 'groups'].forEach((id) =>
    map.setPaintProperty(id, id === 'routes' ? 'line-color' : 'circle-color', waveCol())
  );
  map.setPaintProperty('walkers', 'icon-color', walkCol());
}
function drawPlan() {
  const P = evacuationState.plan;
  if (!P) return;
  drawShelterList();
  drawEvacPanel();
  drawCritical();
  if (typeof drillReset === 'function') drillReset();
  if (viewerState.tab === 'policy') {
    drawCosts();
    drawImpact();
  }
  if (!ready) return;
  const F = (fs) => ({ type: 'FeatureCollection', features: fs }),
    pt = (c, p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: c },
      properties: p
    });
  map.getSource('routes').setData(
    F(
      P.routes.map((r) => ({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: r.pts },
        properties: { wave: r.wave, ok: r.ok ? 1 : 0, k: r.k }
      }))
    )
  );
  map
    .getSource('groups')
    .setData(F(P.groups.map((g) => pt(g.c, { pop: g.pop, wave: g.wave, lab: fmt(g.pop) }))));
  // moving dots: about one per 2 dots of residents, capped for speed
  const R = rng(3),
    per = Math.max(perDot * 2, P.moved / 1200);
  evacuationState.walkers = [];
  P.routes.forEach((r, i) => {
    for (let n = Math.max(1, Math.round(r.people / per)); n > 0; n--)
      evacuationState.walkers.push({ r: i, s0: R() });
  });
  drawShelters();
  evacVisibility();
  drillRun();
}
function stepWalkers(now) {
  const P = evacuationState.plan;
  if (
    !P ||
    !(viewerState.tab === 'safety' || viewerState.tab === 'sim') ||
    !evacuationState.walkers.length
  )
    return;
  if (drillState.run) return drillWalkers();
  const t = reduce ? 0 : now / 1000,
    v = (evacuationState.speed / 3.6) * 60,
    f = []; // 60× faster than real
  for (const w of evacuationState.walkers) {
    const r = P.routes[w.r];
    if (!r.len) continue;
    f.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: pointAlongRoute(r, ((w.s0 + (t * v) / r.len) % 1) * r.len)
      },
      properties: { wave: r.wave }
    });
  }
  map.getSource('walkers').setData({ type: 'FeatureCollection', features: f });
}

// best-placed overnight sites when none has a known capacity (same ranking as the plan, 400 m apart): amber pins + list, not in the run
const recSites = () =>
  evacuationState.shelters.length
    ? []
    : (evacuationState.cands || [])
        .filter((c) => c.stay === 'overnight' && c.access !== false && c.near)
        .sort((a, b) => b.score - a.score)
        .filter((c, i, a) => a.slice(0, i).every((p) => distanceMetres(p.c, c.c) > 400))
        .slice(0, 5);
function drawShelters() {
  markers.forEach((m) => m.remove());
  markers = [];
  if (!ready) return;
  recSites().forEach((c, k) => {
    const el = document.createElement('div');
    el.className = 'pin unk';
    el.innerHTML = `<span>${k + 1}</span>`;
    el.title = `${c.name || kindName(c.kind)}${nearTown(c.c) ? ' near ' + nearTown(c.c) : ''}: recommended site, capacity to be checked`;
    el.onclick = (e) => {
      e.stopPropagation();
      map.flyTo({ center: c.c, zoom: 16, duration: 1000 });
    };
    markers.push(
      new maplibregl.Marker({ element: el, anchor: 'bottom-left' }).setLngLat(c.c).addTo(map)
    );
  });
  evacuationState.shelters.forEach((s, k) => {
    const el = document.createElement('div');
    el.className = 'pin' + (s.auto ? '' : ' you');
    el.innerHTML = `<span>${k + 1}</span>`;
    el.title = `${s.name}: ${fmtFull(evacuationState.plan?.load[k] || 0)} of ${fmtFull(capOf(k))} places used`;
    el.onclick = (e) => {
      e.stopPropagation();
      selectShelter(k);
      flyTo(k);
    };
    markers.push(
      new maplibregl.Marker({ element: el, anchor: 'bottom-left' }).setLngLat(s.c).addTo(map)
    );
  });
  pinVis();
}

/* ---------- panel ---------- */
// closest town name (OpenStreetMap labels), to locate sites the data gives no name for
const nearTown = (p) => {
  let b = null,
    bd = Infinity;
  for (const t of activeDataset.towns || []) {
    const d = distanceMetres(p, t.c);
    if (d < bd) {
      bd = d;
      b = t;
    }
  }
  return bd < 4000 ? b.name : '';
};
function drawShelterList() {
  const ul = $('safeList'),
    P = evacuationState.plan;
  const best = recSites();
  ul.innerHTML = !evacuationState.shelters.length
    ? best.length
      ? `<li class="hint"><b>Recommended sites, capacity to be checked</b>: dry, outside every mapped flood, close to the people at risk. No published capacity or floor area for them, so they are not in the evacuation run: ask the commune for the places, or set "Places when size unknown" below.</li>` +
        best
          .map(
            (c, k) =>
              `<li class="shel"><button data-cand="${evacuationState.cands.indexOf(c)}"><span class="n">${k + 1}</span><span><b>${esc(c.name || kindName(c.kind))}</b> <span class="hint" style="margin:0">${c.name ? kindName(c.kind) + ' · ' : ''}${nearTown(c.c) ? 'near ' + esc(nearTown(c.c)) + ' · ' : ''}capacity to be checked</span><br>${chips(c)}</span></button></li>`
          )
          .join('')
      : '<li class="hint">No shelter found: no school, sports hall, community centre or shelter outside the mapped floods with a dry road. Add one on the map.</li>'
    : evacuationState.shelters
        .map((s, k) => {
          const ld = P?.load[k] || 0,
            full = ld >= capOf(k);
          return `<li class="shel"><button data-k="${k}"><span class="n${s.auto ? '' : ' you'}">${k + 1}</span><span><b>${esc(s.name)}</b> <span class="hint" style="margin:0">${s.kind ? `${kindName(s.kind)} · ${STAY[s.stay] || ''}` : s.auto ? '' : 'added by you'}</span>
      ${s.dmin != null && s.src ? `<br>${chips(s)}` : s.desc ? `<br><span class="hint" style="margin:0">${esc(s.desc)}</span>` : ''}</span></button>
      <span class="capbox"><span class="mono">${fmtFull(capOf(k))} places</span><span class="mono">${fmtFull(ld)} planned${full ? ' · FULL' : ''}</span>
      <span class="hint" style="margin:0">${s.capSrc && /places \(/.test(s.capSrc) ? 'published capacity' : s.cap ? 'from floor area' : s.userCap != null ? 'set by hand' : s.demo ? 'default (demo)' : evacuationState.cap ? 'your assumption' : 'capacity to be checked – not counted'}</span></span></li>`;
        })
        .join('');
  const inPlan = new Set(evacuationState.shelters.map((s) => s.src)),
    rest = (evacuationState.cands || []).filter((c) => !inPlan.has(c));
  $('candList').innerHTML =
    `<summary>Next best shelters (${rest.length}), used when the first ones are full · excluded: ${evacuationState.out?.zone || 0} in a flood zone, ${evacuationState.out?.near || 0} closer than 150 m to water, ${evacuationState.out?.y2021 || 0} flooded in July 2021 · ${(evacuationState.cands || []).filter((c) => c.stay === 'overnight' && !c.cap).length} sites with capacity to be checked (amber on the map): ${evacuationState.cap ? `counted as ${evacuationState.cap} places (your assumption)` : 'not counted'}</summary>` +
    rest
      .slice(0, 25)
      .map(
        (
          c
        ) => `<div class="cand"><span><b>${esc(c.name || kindName(c.kind))}</b> <span class="hint" style="margin:0">${kindName(c.kind)} · ${STAY[c.stay]} · ${c.cap ? fmtFull(c.cap) + ' places' : '<span style="color:var(--unk)">capacity to be checked – not counted</span>'} · score ${Math.round(c.score * 100)}</span><br>${chips(c)}</span>
      </div>`
      )
      .join('');
}
function drawEvacPanel() {
  const P = evacuationState.plan,
    r = selectedReturnPeriod(),
    pct = (n) => (P.total ? Math.round((n / P.total) * 100) + '%' : '–');
  $('evScen').textContent =
    `For the ${sizeWord(r).toLowerCase()} flood (1-in-${r} years) picked in Simulate.`;
  $('evStats').innerHTML =
    [
      [P.total, 'people to move'],
      [P.moved - P.slow, `reach a shelter in time by car (${pct(P.moved - P.slow)})`],
      [P.slow + P.over, 'need help: too far or no place left']
    ]
      .map(
        ([n, t], i) =>
          `<div class="stat${i === 2 && n > 0 ? ' warn' : ''}"><b>${fmt(n)}</b><span>${t}</span></div>`
      )
      .join('') +
    (typeof drillState !== 'undefined' && drillState.share != null
      ? `<p class="hint" style="margin:6px 0 0;grid-column:1/-1">Need a public shelter: <b>${fmt((P.total * drillState.share) / 100)}</b> of ${fmt(P.total)} (${drillState.share}%, the others go to family or friends)</p>`
      : '');
  $('evGroups').innerHTML =
    P.routes
      .slice(0, 14)
      .map(
        (x, i) =>
          `<li><button data-r="${i}"><span class="wv" style="background:var(--wave${x.wave})">${x.wave}</span><span>${fmtFull(x.people)} people → shelter ${x.k + 1}<br><span class="mono">${(x.len / 1000).toFixed(1)} km · ${Math.round(x.min)} min by car ${x.ok ? '✓' : '⚠ too slow'}</span></span></button></li>`
      )
      .join('') +
    (P.routes.length > 14
      ? `<li class="hint">+ ${P.routes.length - 14} more routes (in the downloads, Alert tab)</li>`
      : '') +
    (P.over
      ? `<li class="hint" style="color:var(--err)">${fmtFull(P.over)} people have no shelter place: add a shelter or raise the capacity.</li>`
      : '');
  $('evNote').textContent =
    (P.kind === 'streets'
      ? 'Routes follow OpenStreetMap streets and avoid deep water. '
      : P.kind === 'ground'
        ? 'Routes go over open ground (streets not loaded yet: zoom in on the area). '
        : '') +
    'Waves: wave 1 is where water arrives first in the video (low ground, upstream sections first). This is an order, not real timing. Capacity, speed and warning time are your assumptions.';
}

function onMapClick(e) {
  const p = [e.lngLat.lng, e.lngLat.lat];
  if (apiPick(p) || abPick(p)) return;
  if (evacuationState.adding) {
    evacuationState.adding = false;
    $('evAdd').setAttribute('aria-pressed', false);
    map.getCanvas().style.cursor = '';
    const d = depthAt(p),
      wet = d && activeDataset.rps.some((r) => d[r] > 0);
    evacuationState.shelters.push({
      c: p,
      auto: false,
      name: `Shelter ${String.fromCharCode(65 + (evacuationState.shelters.filter((s) => !s.auto).length % 26))}`
    });
    toast(wet ? 'Careful: this place floods in at least one flood size' : 'Shelter added');
    makePlan();
    return;
  }
  if (viewerState.tab === 'coord') checkPlace(p);
  else if (!viewerState.playing && viewerState.tab !== 'diag') inspect(p);
  else if (viewerState.playing) toast('Pause the video (space bar) and click to check a place');
}

export function bindMapEvacuation() {
  FX.push(stepWalkers);

  $('evCap').onchange = (e) => {
    const v = +e.target.value;
    if (v >= 0) {
      evacuationState.cap = v;
      evacReset();
    }
  };

  evacuationState.speed = 20;

  // km/h, OpenStreetMap streets in a town (CAR_KMH in places.js)
  $('evSpeedMs').onchange = (e) => {
    const v = +e.target.value;
    if (v > 0) {
      evacuationState.speed = v;
      makePlan();
    }
  };

  // km/h
  $('sf-foot').onchange = (e) => {
    const v = +e.target.value;
    if (v > 0) {
      TravelThresholds.footDepth = v;
      invalidateRoadNetwork();
      if (AB.a) abRoute(false);
    }
  };

  $('sf-car').onchange = (e) => {
    const v = +e.target.value;
    if (v > 0) {
      TravelThresholds.carDepth = v;
      roadsReset();
      render();
      drawLegend();
    }
  };

  $('evWho').onchange = (e) => {
    evacuationState.who = e.target.value;
    makePlan();
  };

  $('evAdd').onclick = () => {
    evacuationState.adding = !evacuationState.adding;
    $('evAdd').setAttribute('aria-pressed', evacuationState.adding);
    if (ready) map.getCanvas().style.cursor = evacuationState.adding ? 'crosshair' : '';
    if (evacuationState.adding) toast('Click the map where the shelter is');
  };

  $('evResetS').onclick = () => {
    evacReset();
    toast('Shelters reset to the safest places');
  };

  $('safeList').onchange = (e) => {
    const i = e.target.dataset.cap;
    if (i != null) {
      const v = +e.target.value;
      if (v >= 0) {
        evacuationState.shelters[+i].userCap = v;
        makePlan();
      }
    }
  };

  $('candList').onclick = (e) => {
    const b = e.target.closest('[data-add]');
    if (b) {
      evacuationState.shelters.push(asShelter(evacuationState.cands[+b.dataset.add]));
      makePlan();
      toast('Added to the plan');
    }
  };

  $('safeList').onclick = (e) => {
    if (e.target.closest('input')) return;
    const d = e.target.closest('[data-del]');
    if (d) {
      evacuationState.shelters.splice(+d.dataset.del, 1);
      makePlan();
      return;
    }
    const b = e.target.closest('[data-k]');
    if (b) flyTo(+b.dataset.k);
    const c = e.target.closest('[data-cand]');
    if (c)
      map.flyTo({ center: evacuationState.cands[+c.dataset.cand].c, zoom: 16, duration: 1000 });
  };

  $('evGroups').onclick = (e) => {
    const b = e.target.closest('[data-r]');
    if (!b) return;
    const r = evacuationState.plan.routes[+b.dataset.r];
    map.fitBounds(bboxOf([r.pts]), {
      padding: 80,
      duration: 1000,
      pitch: map.getPitch(),
      bearing: map.getBearing()
    });
  };
}

export {
  addEvacLayers,
  drawPlan,
  drawShelterList,
  drawShelters,
  evacVisibility,
  markers,
  onMapClick,
  recolorEvac,
  walkCol
};
