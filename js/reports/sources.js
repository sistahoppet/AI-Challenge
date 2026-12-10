import { activeDataset, activeStudy, selectedReturnPeriod } from '../app/state.js';
import { kindName } from '../map/places.js';
import { areaCountry, eur, floodCost } from './costs.js';
import { prepareDocument } from './history.js';
import { openReport } from './report.js';
import { esc, fmtFull } from '../shared/utils.js';
import { peak, sizeWord } from '../simulation/analysis.js';
import { drillState } from '../simulation/drill-preparation.js';
import { $ } from '../ui/dom.js';

// Present provenance and study coverage for the active dataset and report annex.
const SRC_ROWS = () => {
  const s = !!activeStudy.server,
    d = s
      ? `team flood API, ${activeStudy.server}`
      : activeDataset.sourceDirectory
        ? activeDataset.sourceDirectory + ' (scripts/export_area.py)'
        : 'loaded file or demo';
  return [
    [
      'Flood water depth, 1-in-10 / 100 / 500 years',
      'EFAS flood hazard maps (challenge data, JRC)',
      `model scenarios, not forecasts; ~90 m${s ? ', on 100 m server cells' : ' (native cells)'}; rivers under 500 km² catchment left out`,
      d
    ],
    [
      'Residents per cell',
      'GHS-POP 2020 (challenge data, JRC), 1 km',
      'split over GHS-OBAT buildings (challenge data); residents only, no commuters or visitors',
      d
    ],
    [
      'Ground height',
      'Copernicus DEM GLO-30 (external, public)',
      '30 m surface model (includes buildings and trees); used for terrain risk and water timing',
      d
    ],
    [
      'Terrain risk (0–1)',
      s
        ? 'Team risk model (risk_model.py): terrain + EFAS, trained on points inside the 2021 Copernicus EMS areas labelled flooded / not flooded'
        : 'not loaded for this area',
      'a ranking, not a probability; checked on held-out areas (Live model › 8)',
      s ? d : '–'
    ],
    [
      'Who must leave, cut-off buildings, roads closed',
      s
        ? 'Team access model (flood_tool.py) on EFAS + GHS-OBAT + OpenStreetMap roads'
        : 'App model (js/simulation/evac.js, js/simulation/drill.js) on the same data',
      'per 1 km cell; evacuation levels with reasons',
      s ? d : 'computed in the browser'
    ],
    [
      'Buildings (height, use, outline)',
      s
        ? 'not sent by the server for this area'
        : 'GHS-OBAT (challenge data) + OpenStreetMap outlines',
      s ? 'building counts come from the server summary instead' : 'height from GHS-OBAT',
      s ? '–' : d
    ],
    [
      'Hospitals, fire stations, police, shelters',
      'OpenStreetMap',
      s
        ? 'from the server; shelter size not known, so no shelter capacity'
        : 'with floor area from OpenStreetMap / GHS-OBAT',
      s ? d : 'data/places.geojson'
    ],
    [
      'July 2021 flood outline',
      'Copernicus EMS rapid mapping (challenge data)',
      s
        ? 'used by the server for training and the damage table'
        : 'drawn on the map, satellite check',
      s ? 'Live model › 7' : d
    ],
    [
      'Building damage and losses 2021',
      'Team impact model: EMS outlines × GHS-OBAT',
      'money uses an assumed rebuild cost per m²',
      'team flood API /impact'
    ],
    [
      'Policy advice',
      'Team policy advisor: 14 policies from our Policy Brief',
      'AI only picks and orders catalogue policies; every number checked against the model facts',
      'team policy API /advise'
    ],
    [
      'Water timing during a run, behaviour (follow rate, speeds, rescue)',
      'Assumptions (sliders)',
      'not data: marked as assumptions everywhere; the report tests their effect',
      'the controls under the map'
    ]
  ];
};
function openSources(title = 'Data sources') {
  const publish = prepareDocument(title),
    rows = SRC_ROWS(),
    fl = activeStudy.flood?.floods,
    r0 = selectedReturnPeriod();
  const res = activeDataset.rps.map((r) => ({ r, pk: peak(r), c: floodCost(r) })),
    crit = (activeDataset.places || []).filter(
      (p) => p.group === 'critical' && p.ci >= 0 && activeDataset.cells[p.ci].depth[r0] > 0.01
    );
  publish(
    `<!doctype html><meta charset="utf-8"><style>body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#1b1b1b}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f2f2f2}h1{font-size:20px}</style>
    <h1>${esc(title)} · ${esc(activeStudy.name)}${activeStudy.server ? ` <small>(${esc(activeStudy.server)})</small>` : ''}</h1>
    ${
      title !== 'Data sources'
        ? `<h2>Results on the map (EFAS water depth × GHS-POP residents)</h2><table><tr><th>Flood</th><th>Residents in flooded cells</th><th>km² under water</th><th>Direct damage (proxy, ${esc(areaCountry())} JRC values)</th></tr>${res
            .map(
              (x) =>
                `<tr><td>1-in-${x.r} (${esc(sizeWord(x.r).toLowerCase())})</td><td>${fmtFull(Math.round(x.pk.people))}</td><td>${x.pk.area.toFixed(2)}</td><td>${eur(x.c.damage)}</td></tr>`
            )
            .join('')}</table>
      <p>Hospitals, fire stations, police and ambulance posts in the water at 1-in-${r0}: <b>${crit.length}</b>${
        crit.length
          ? ` (${crit
              .slice(0, 12)
              .map((p) => esc(p.name || kindName(p.kind)))
              .join(', ')}${crit.length > 12 ? '…' : ''})`
          : ''
      }.</p>
      ${activeDataset.blds.length ? '' : '<p>Building damage needs building data, which the server does not send for this area: damage here counts roads only.</p>'}`
        : ''
    }${activeStudy.part ? `<p><b>Coverage:</b> the map shows ${esc(activeStudy.part)}.</p>` : ''}<p>Every layer on the map and every number in the app comes from one of these. Nothing is random or invented; assumptions are named as such.</p>
    <table><tr><th>What</th><th>Source</th><th>Note</th><th>Where we get it</th></tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>` +
      (fl
        ? `<h2>Server results for this area</h2><table><tr><th>Flood</th><th>People flooded or cut off</th><th>Buildings</th><th>Flooded</th><th>Cut off</th><th>Road km closed</th></tr>${[
            'rp10',
            'rp100',
            'rp500'
          ]
            .filter((k) => fl[k])
            .map(
              (k) =>
                `<tr><td>1-in-${k.slice(2)}</td><td>${fmtFull(fl[k].people_flooded_or_cut_off)}</td><td>${fmtFull(fl[k].buildings)}</td><td>${fmtFull(fl[k].buildings_flooded)}</td><td>${fmtFull(fl[k].buildings_cut_off)}</td><td>${fl[k].roads_closed_km}</td></tr>`
            )
            .join('')}</table>
      <p>Datasets the server says it used: challenge ${(activeStudy.flood.sources?.challenge || []).map(esc).join(', ')}; external ${(activeStudy.flood.sources?.external || []).map(esc).join(', ')}.</p><p>Limits stated by the server:</p><ul>${(activeStudy.flood.caveats || []).map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`
        : '') +
      `<p style="color:#666">Generated by Flood Scenario Explorer on ${new Date().toLocaleString()}.</p>`
  );
}
// one report: after a run, the data sources are its Annex D

export function bindReportsSources() {
  $('srcBtn').onclick = () => (drillState.run ? openReport() : openSources());
}

export { SRC_ROWS, openSources };
