import { activeDataset, viewerState, selectedReturnPeriod } from '../app/state.js';
import { addZoneSymbols } from '../app/ux.js';
import { DEPTH_BANDS } from '../config/depth.js';
import { TravelThresholds } from '../config/model-settings.js';
import { perDot } from './details.js';
import { map, ready } from './map.js';
import { placesLegend } from './places.js';
import { drawDataLegend } from '../reports/data-view.js';
import { fmt } from '../shared/utils.js';
import { sizeWord } from '../simulation/analysis.js';
import { nowDepth } from '../simulation/hydrology.js';
import { $ } from '../ui/dom.js';

// Explain active layers in the legend and show feature values on the map.
function drawLegend() {
  if (viewerState.tab === 'data') drawDataLegend();
  else drawMapLegend();
  addZoneSymbols();
}
function drawMapLegend() {
  const L = $('legend'),
    dot = (v, t, st = '') =>
      `<div class="li"><span class="sw dot" style="background:var(${v});${st}"></span>${t}</div>`;
  if (viewerState.tab === 'safety') {
    L.innerHTML = `<div class="t">Safety zones</div>${[
      ['--zr', 'Red: high risk'],
      ['--zy', 'Yellow: caution'],
      ['--zg', 'Green: safer']
    ]
      .map(
        ([v, t]) =>
          `<div class="li"><span class="sw" style="background:var(${v})"></span>${t}</div>`
      )
      .join(
        ''
      )}<div class="li"><span class="pin" style="width:14px;height:14px;border-width:1px"></span>Shelters</div>
     <div class="t" style="margin-top:6px">Evacuation</div>${[1, 2, 3].map((w) => `<div class="li"><span class="sw" style="background:var(--wave${w});height:4px"></span>Wave ${w} route</div>`).join('')}${dot('--walk', 'People walking (sped up)', 'border:1px solid var(--ink)')}`;
    return;
  }
  L.innerHTML = `<div class="t">Water depth</div><div class="grad"></div><div class="gradlab"><span>0</span><span>0.5</span><span>1.5</span><span>2.5+ m</span></div>
   ${activeDataset?.hasObs && viewerState.cmp !== 'model' ? `<div class="li"><span class="sw" style="border:2px dashed var(--obs);background:color-mix(in srgb,var(--obs) 45%,transparent)"></span>Water seen by satellite, July 2021</div>` : ''}<div class="t" style="margin-top:6px">Buildings (real shape)</div>${[
     ['--bt0', 'Home'],
     ['--bt1', 'Shop, office, industry'],
     ['--bt3', 'School, sports hall'],
     ['--bt2', 'Hospital, fire, police, town hall']
   ]
     .map(
       ([v, t]) => `<div class="li"><span class="sw" style="background:var(${v})"></span>${t}</div>`
     )
     .join(
       ''
     )}<div class="t" style="margin-top:6px">Water reached buildings</div>${DEPTH_BANDS.map((c, k) => `<div class="li"><span class="sw dot" style="background:var(--hit${k + 1})"></span>${['under 0.5 m', '0.5–1.5 m', 'over 1.5 m: likely serious damage'][k]}</div>`).join('')}
   <div class="li"><span class="sw dot" style="background:var(--hit2);box-shadow:0 0 0 2px var(--w3)"></span>Blue ring: under water now</div>
   ${activeDataset?.bankN ? `<div class="li"><span class="sw" style="background:transparent;border:2px dashed var(--cut)"></span>Riverbank home: upstairs unreliable, evacuate early (≤ ${Math.round(activeDataset.bankM)} m from the river, assumption)</div>` : ''}
   <div class="li"><span class="sw" style="background:repeating-linear-gradient(90deg,var(--clog) 0 5px,transparent 5px 8px);height:5px"></span>Clog point: more evacuation cars than the road can carry</div><div class="li"><span class="sw" style="background:var(--cut);height:4px"></span>Street under water (≥ ${TravelThresholds.carDepth} m): closed</div><div class="li"><span class="sw" style="background:repeating-linear-gradient(90deg,var(--dmg) 0 4px,transparent 4px 7px);height:4px"></span>Was flooded: check before use</div>
   ${$('tPeople').checked ? dot('--people', `1 dot ≈ ${fmt(perDot)} resident${perDot > 1 ? 's' : ''}`) + dot('--people-risk', 'Residents in water') : ''}
   ${$('tCars').checked ? dot('--car', 'Cars: illustration only') : ''}
   ${activeDataset?.places?.length && $('tPlaces').checked ? dot('--crit', 'Hospital, fire, police, town hall') + dot('--shel', 'School, sports hall (possible shelter)') + (typeof placesLegend === 'function' ? placesLegend() : '') + '<div class="li"><span class="sw dot" style="border:3px solid var(--cut)"></span>Site in the water</div>' : ''}`;
}
function onHover(ev) {
  const layer = viewerState.tab === 'safety' ? 'zones' : 'water-2d',
    f = ready && map.queryRenderedFeatures(ev.point, { layers: [layer] })[0],
    tip = $('tip');
  if (!f) {
    tip.hidden = true;
    return;
  }
  const c = activeDataset.cells[f.properties.i];
  if (viewerState.tab !== 'safety' && nowDepth(c, selectedReturnPeriod()) <= 0.01) {
    tip.hidden = true;
    return;
  }
  tip.innerHTML = `<b>${['', 'Green zone', 'Yellow zone', 'Red zone'][c.z]}</b> · ${fmt(c.pop)} residents<br><i>Why: ${c.zr}</i><br>${activeDataset.rps.map((r) => `${sizeWord(r)} (1-in-${r}): <span class="mono">${c.depth[r].toFixed(2)} m</span>`).join('<br>')}${activeDataset.hasObs ? `<br>Flooded in 2021: ${c.obs ? 'yes' : 'no'}` : ''}`;
  tip.hidden = false;
  const w = $('map').clientWidth;
  tip.style.left = Math.min(ev.point.x + 14, w - 250) + 'px';
  tip.style.top = ev.point.y + 14 + 'px';
}

export { drawLegend, onHover };
