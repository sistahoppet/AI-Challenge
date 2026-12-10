import { drawCities } from './area-picker.js';
import { drawForecast, resetForecast } from './forecast-panel.js';
import { apiInit } from './live-model/panel.js';
import { drawActor, drawAgree, drawSize, drawZones } from './panels.js';
import { setPlaying } from './player.js';
import { activeDataset, activeStudy, viewerState, setActiveDataset } from './state.js';
import { SERVER_AOI, tryAutoLoad } from '../data/data-loader.js';
import { makeDemo } from '../data/demo-data.js';
import { ingest } from '../data/ingest.js';
import { drawLegend } from '../map/annotations.js';
import {
  applyLayers,
  buildSources,
  initMap,
  map,
  ready,
  recolor,
  refreshData,
  render
} from '../map/map.js';
import { drawDList } from '../reports/diagram-list.js';
import { drawDiagram } from '../reports/diagrams.js';
import { loadServerArea, srvMsg } from '../services/server-areas.js';
import { setWeatherDataset } from './weather-session.js';
import { store } from '../shared/storage.js';
import { resetExposureCache } from '../simulation/analysis.js';
import { drillState } from '../simulation/drill-preparation.js';
import { drT } from '../simulation/drill.js';
import { planT } from '../simulation/evac.js';
import { drawScenarioInfo } from '../simulation/scenario.js';
import { evacuationState } from '../simulation/shelters.js';
import { computeZones, riverbank } from '../simulation/zones.js';
import { $ } from '../ui/dom.js';

// Assemble startup and dataset publication at the boundary between the model and the UI.

/* ---------- guide ---------- */
function showGuide(on) {
  $('guide').hidden = !on;
  document.body.classList.toggle('explain', on);
  $('helpBtn').setAttribute('aria-expanded', on);
}

/**
 * Publish validated data, rebuild derived model state and refresh the view.
 * In-place scenario rebuilds retain the study and its weather session. A new
 * dataset or study resets forecast work and cancels outstanding requests.
 * @param {object} data Normalized dataset returned by ingest().
 * @param {boolean} demo Whether to label the active data as synthetic.
 * @param {object} [study] Registry metadata for the active area.
 */
function load(data, demo, study = data === activeDataset ? activeStudy : { name: 'Study area' }) {
  const areaChanged = data !== activeDataset || study !== activeStudy;
  clearTimeout(planT);
  clearTimeout(drT);
  evacuationState.plan = null;
  drillState.prep = null;
  drillState.run = null;
  drillState.best = null;
  setActiveDataset(data, demo, study);
  if (areaChanged) {
    setWeatherDataset(data);
    resetForecast();
  }
  computeZones(activeDataset);
  riverbank(activeDataset);
  resetExposureCache();
  viewerState.returnPeriodIndex = Math.min(1, activeDataset.rps.length - 1);
  viewerState.timelineFraction = 0;
  setPlaying(false);
  $('dataBadge').textContent = demo ? 'DEMO DATA' : 'TEAM DATA';
  $('dataBadge').classList.toggle('real', !demo);
  buildSources();
  drawSize();
  drawLegend();
  drawZones();
  drawActor();
  drawAgree();
  drawDList();
  if (!map) initMap();
  else if (ready) {
    refreshData();
    applyLayers();
    render();
    map.fitBounds(activeDataset.bbox, { padding: 50 });
  }
  if (viewerState.tab === 'diag') drawDiagram();
  if (viewerState.tab === 'fc') drawForecast();
  if (typeof drawCities === 'function') drawCities();
  if (typeof drawScenarioInfo === 'function') drawScenarioInfo();
}
const mq = matchMedia('(prefers-color-scheme: dark)');

export function startExplorer() {
  // also shows the explanations in the side panel
  $('helpBtn').onclick = () => showGuide($('guide').hidden);

  $('guideOk').onclick = () => {
    showGuide(false);
    store.set('fse-guide', '1');
  };

  mq.addEventListener?.('change', recolor);

  new MutationObserver(recolor).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme']
  });

  if (!window.maplibregl) {
    $('map').innerHTML =
      '<p style="padding:24px">The map library did not load. Check your internet connection and reload.</p>';
  } else {
    // demo first so the map shows at once (the team files take seconds to download), then team data replaces it
    load(ingest(makeDemo()).data, true);
    apiInit();
    // The loading overlay covers the temporary demo while a served study resolves.
    srvMsg('Loading the team data…');
    SERVER_AOI ? loadServerArea(SERVER_AOI) : tryAutoLoad().then(() => srvMsg(''));
  }
}

export { load };
