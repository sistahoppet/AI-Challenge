// Playwright serves this module only while testing the local explorer.
import * as state from '/js/app/state.js';
import * as panels from '/js/app/panels.js';
import * as map from '/js/map/map.js';
import { load } from '/js/app/main.js';
import { ingest } from '/js/data/ingest.js';
import { makeDemo } from '/js/data/demo-data.js';
import { weatherState, loadWeather } from '/js/app/weather-session.js';
import { floodApiState } from '/js/services/api.js';
import { drillState } from '/js/simulation/drill-preparation.js';
import { countAt } from '/js/simulation/drill-timeline.js';
import { evacuationState } from '/js/simulation/shelters.js';
import { peak } from '/js/simulation/analysis.js';
import { openReport } from '/js/reports/report.js';
import { $ } from '/js/ui/dom.js';

const views = [
  state,
  panels,
  map,
  {
    load,
    ingest,
    makeDemo,
    weatherState,
    loadWeather,
    floodApiState,
    drillState,
    countAt,
    evacuationState,
    peak,
    openReport,
    $
  }
];
for (const view of views)
  for (const name of Object.keys(view))
    Object.defineProperty(globalThis, name, { get: () => view[name], configurable: true });
