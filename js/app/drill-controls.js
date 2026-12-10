import { selectFloodSize } from './panels.js';
import { RISE_END } from '../simulation/flood-timing.js';
import { openCard } from './brief.js';
import { setPlaying } from './player.js';
import { activeDataset, viewerState } from './state.js';
import { showDebrief } from '../map/drill.js';
import { render } from '../map/map.js';
import { drillState } from '../simulation/drill-preparation.js';
import { drillRun } from '../simulation/drill.js';
import { makePlan } from '../simulation/evac.js';
import {
  scenarioSettings,
  buildScenario,
  drawScenarioInfo,
  resetAlerts
} from '../simulation/scenario.js';
import { evacuationState } from '../simulation/shelters.js';
import { $ } from '../ui/dom.js';

/* ---------- controls under the map: sliders + the choices, set before pressing play ---------- */
const restart0 = () => {
  setPlaying(false);
  viewerState.timelineFraction = 0;
  render();
};
const DOCK = [
  [
    'size',
    'Flood',
    0,
    2,
    1,
    () => viewerState.returnPeriodIndex,
    selectFloodSize,
    (v) => `1-in-${activeDataset.rps[v]}`
  ],
  [
    'rain',
    'Rain',
    1,
    150,
    1,
    () => scenarioSettings.rain,
    (v) => {
      scenarioSettings.rain = v;
      drawScenarioInfo();
    },
    (v) => v + ' mm/h'
  ],
  [
    'dur',
    'Hours',
    1,
    48,
    1,
    () => scenarioSettings.dur / 60,
    (v) => {
      scenarioSettings.dur = v * 60;
      drawScenarioInfo();
    },
    (v) => v + ' h'
  ],
  [
    'lead',
    'Warning',
    0,
    720,
    15,
    () => scenarioSettings.leadMin,
    (v) => {
      scenarioSettings.leadMin = v;
      $('sc-leadMin').value = v;
      resetAlerts();
      makePlan();
    },
    (v) => `${Math.floor(v / 60)} h ${v % 60 ? String(v % 60).padStart(2, '0') : ''}`
  ],
  [
    'rise',
    'Water rises in',
    2,
    24,
    1,
    () => Math.round((scenarioSettings.mins * RISE_END) / 60),
    (v) => {
      scenarioSettings.mins = Math.round((v * 60) / RISE_END);
      $('sc-mins').value = scenarioSettings.mins;
      resetAlerts();
      makePlan();
    },
    (v) => v + ' h'
  ],
  [
    'comply',
    'Follow',
    30,
    100,
    5,
    () => drillState.comply,
    (v) => {
      drillState.comply = v;
      drillRun();
    },
    (v) => v + '%'
  ],
  [
    'cap',
    'Places',
    50,
    300,
    10,
    () => drillState.capX,
    (v) => {
      drillState.capX = v;
      drillRun();
    },
    (v) => v + '%'
  ],
  [
    'share',
    'Public shelter',
    5,
    100,
    5,
    () => drillState.share,
    (v) => {
      drillState.share = v;
      drillRun();
    },
    (v) => v + '%'
  ],
  [
    'walk',
    'Speed',
    10,
    60,
    5,
    () => evacuationState.speed,
    (v) => {
      evacuationState.speed = v;
      $('evSpeedMs').value = v;
      makePlan();
    },
    (v) => v + ' km/h'
  ],
  [
    'resc',
    'Rescue',
    0,
    500,
    10,
    () => drillState.rescue,
    (v) => {
      drillState.rescue = v;
      drillRun();
    },
    (v) => v + '/h'
  ]
];
const CHOICES = [
  [
    'order',
    'Order',
    [
      ['plan', 'Each street → its shelter'],
      ['tall', 'Places first: no upper floor'],
      ['door', '+ door-to-door'],
      ['near', 'People choose']
    ]
  ],
  [
    'full',
    'Shelter full',
    [
      ['redirect', 'Next best shelter'],
      ['pack', 'Squeeze in +30%']
    ]
  ],
  [
    'help',
    'Rescue',
    [
      ['local', 'Local teams'],
      ['nat', '+ national support']
    ]
  ]
];
function drawDock() {
  $('dockIn').innerHTML =
    DOCK.map(([k, t, mi, ma, st, get, , lab]) => {
      const v = get(),
        mx = k === 'size' ? activeDataset.rps.length - 1 : ma;
      return `<label class="dk"><span>${t}</span><b class="mono" id="dkv-${k}">${lab(v)}</b><input type="range" id="dk-${k}" min="${mi}" max="${mx}" step="${st}" value="${v}" aria-label="${t}"></label>`;
    }).join('') +
    `<button class="btn sm" id="dkBuild" title="Turn this rain into a flood (compared with 37 years of rain records)">Build</button>`;
  drawChoices();
}
function drawChoices() {
  $('dockCh').innerHTML =
    CHOICES.map(
      ([k, t, o]) =>
        `<label class="dk ch"><span>${t}</span><select class="btn" data-ch="${k}" aria-label="${t}">${o.map(([v, l]) => `<option value="${v}"${drillState.dec[k] === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`
    ).join('') +
    `<button class="btn sm primary" id="dkBest" title="Best actions for this flood">Best actions</button>`;
}
const dkT = {};

// fold the simulation controls; the choice is remembered in this browser
function setDock(min) {
  $('dock').classList.toggle('min', min);
  $('dockHide').textContent = min ? 'Show controls ▴' : 'Hide controls ▾';
  $('dockHide').setAttribute('aria-expanded', !min);
  try {
    localStorage.setItem('fse-dock', min ? 'min' : '');
  } catch (e) {}
}

function syncDock() {
  if (!$('dk-size')) return;
  DOCK.forEach(([k, , , , , get, , lab]) => {
    const el = $('dk-' + k);
    if (el && document.activeElement !== el && +el.value !== get()) {
      el.value = get();
      $('dkv-' + k).textContent = lab(get());
    }
  });
}

export function bindDrillControls() {
  $('dockIn').oninput = (e) => {
    const k = e.target.id?.slice(3),
      d = DOCK.find((x) => x[0] === k);
    if (!d) return;
    const v = +e.target.value;
    $('dkv-' + k).textContent = d[7](v);
    clearTimeout(dkT[k]);
    dkT[k] = setTimeout(
      () => {
        d[6](v);
        restart0();
      },
      k === 'size' ? 0 : 200
    );
  };

  $('dockIn').onclick = (e) => {
    if (e.target.id === 'dkBuild') {
      buildScenario();
      restart0();
    }
  };

  $('dockCh').onchange = (e) => {
    const k = e.target.dataset.ch;
    if (!k) return;
    drillState.dec[k] = e.target.value;
    drillRun();
    restart0();
  };

  $('dockCh').onclick = (e) => {
    if (e.target.id === 'dkBest') showDebrief();
  };

  $('dockHide').onclick = () => setDock(!$('dock').classList.contains('min'));

  $('drillClose').onclick = () => {
    $('drillStage').hidden = true;
  };

  $('drillCard').onclick = () => openCard();
}

export { drawChoices, drawDock, restart0, setDock, syncDock };
