import { FX } from '../app/render-hooks.js';
import { activeDataset, viewerState, isDemo } from '../app/state.js';
import { SVGI } from '../map/drill.js';
import { downloadAll } from './downloads.js';
import { RUNS, saveRuns } from './history.js';
import { runSettings } from './metrics.js';
import { openReport } from './report.js';
import { openSources } from './sources.js';
import { fmt } from '../shared/utils.js';
import { drillState } from '../simulation/drill-preparation.js';
import { savedBy, savedTxt } from '../simulation/drill.js';
import { $ } from '../ui/dom.js';

/* ---------- end of a run: keep it, offer the report ---------- */
let played = false,
  endDone = false;

function runEnded() {
  const R = drillState.run,
    s = runSettings();
  if (!R) {
    const b = $('runEnd'); // no car drill here (no buildings or shelter sizes from the server): report of the water, people, places and server results
    b.innerHTML = `<div class="ih">${SVGI('<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M9 13h6M9 17h6"/>')}<b>Run finished</b></div>
    <p>No evacuation drill for this area (the server sends no buildings or shelter sizes): the report covers the water, residents, emergency places, costs and the server's model results.</p>
    <div class="iopts row"><button class="btn sm primary" id="reOpen">Area report (PDF)</button><button class="btn sm" id="reNo">Not now</button></div>`;
    b.hidden = false;
    $('reOpen').onclick = () => {
      b.hidden = true;
      openSources('Area report');
    };
    $('reNo').onclick = () => (b.hidden = true);
    return;
  }
  RUNS.push({
    at: new Date().toLocaleString('en-GB'),
    ...s,
    unsafe: Math.round(R.score),
    saved: Math.round(savedBy(R)),
    danger: Math.round(R.peak.danger),
    noplace: Math.round(R.peak.noplace),
    shel: Math.round(R.peak.shel),
    up: Math.round(R.peak.up),
    away: Math.round(R.peak.away || 0),
    range: drillState.range.map(Math.round),
    extra: R.sh.filter((x) => x.extra && x.load > 0).length
  });
  saveRuns();
  const b = $('runEnd');
  b.innerHTML = `<div class="ih">${SVGI('<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M9 13h6M9 17h6"/>')}<b>Run finished</b></div>
    <p><b>${savedTxt(R)}</b> than with no evacuation order (${fmt(drillState.none.score)} → ${fmt(R.score)} not evacuated).</p>
    <p><b>${fmt(R.score)}</b> people not evacuated at the peak (range ${fmt(drillState.range[0])}–${fmt(drillState.range[1])}), ${fmt(R.peak.shel)} in shelters${R.peak.away ? `, ${fmt(R.peak.away)} with family or friends` : ''}. Run ${RUNS.length} saved for comparison.</p>
    <div class="iopts row"><button class="btn sm primary" id="reOpen">Download the report</button><button class="btn sm" id="reData">Data files</button><button class="btn sm" id="reNo">Not now</button></div>`;
  b.hidden = false;
  $('reOpen').onclick = () => {
    b.hidden = true;
    openReport();
  };
  $('reData').onclick = downloadAll;
  $('reNo').onclick = () => (b.hidden = true);
}

export function bindReportsRunSummary() {
  FX.push(() => {
    if (viewerState.playing) played = true;
    if (viewerState.timelineFraction < 0.99) endDone = false;
    if (
      viewerState.timelineFraction >= 1 &&
      !viewerState.playing &&
      played &&
      !endDone &&
      activeDataset &&
      !isDemo
    ) {
      endDone = true;
      played = false;
      runEnded();
    }
  });

  $('reportBtn').onclick = () => openReport();
}
