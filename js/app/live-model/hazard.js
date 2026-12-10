import { dist, links, run, runModelJob, stat, table } from './panel.js';
import { load } from '../main.js';
import { setTab } from '../panels.js';
import { setPlaying } from '../player.js';
import { activeDataset } from '../state.js';
import { tryAutoLoad } from '../../data/data-loader.js';
import { makeDemo } from '../../data/demo-data.js';
import { ingest } from '../../data/ingest.js';
import { gridFromService } from '../../data/server-grid.js';
import { drawPts, needArea, pts, r4, runName, startPick } from '../../map/live-model.js';
import { empty, map, ready } from '../../map/map.js';
import { floodApiState, api, fileUrl } from '../../services/api.js';
import { readServiceJson } from '../../services/jobs.js';
import { pipPoly, polysOf } from '../../shared/geometry.js';
import { esc, fmt, fmtFull } from '../../shared/utils.js';
import { $, toast } from '../../ui/dom.js';

const floodLabel = (k) =>
  ({
    rp10: '1-in-10-year flood',
    rp100: '1-in-100-year flood',
    rp500: '1-in-500-year flood',
    observed: 'July 2021 (satellite)'
  })[k] || k.replace('risk_ge_', 'model risk ≥ ');

/* ---------- flood layer from the area check (cells.geojson: r = risk, d10/d100/d500 = EFAS depth m) ---------- */
const DEPTH = [
    [0.01, '#c6dbef'],
    [0.3, '#6baed6'],
    [1, '#2171b5'],
    [3, '#08306b']
  ],
  RISK = [
    [0.2, '#fee391'],
    [0.5, '#fe9929'],
    [0.8, '#cc4c02']
  ];
function floodStyle() {
  if (!ready || !map.getLayer('api-flood')) return;
  const k = $('rShow').value,
    ramp = k === 'r' ? RISK : DEPTH;
  map.setFilter('api-flood', k ? ['>=', ['get', k], ramp[0][0]] : ['==', 1, 0]);
  if (k)
    map.setPaintProperty('api-flood', 'fill-color', [
      'step',
      ['get', k],
      ramp[0][1],
      ...ramp.slice(1).flat()
    ]);
  const lab = (v, i) => (k === 'r' ? `≥ ${v}` : i ? `≥ ${v} m` : '> 0 m');
  $('rLegend').innerHTML =
    !floodApiState.cells.length || !k
      ? ''
      : (k === 'r' ? 'Model risk (a ranking):' : 'EFAS water depth:') +
        ramp
          .map(([v, c], i) => `<span class="swatch" style="background:${c}"></span>${lab(v, i)}`)
          .join('');
}

async function loadCells(url) {
  floodApiState.cells = [];
  $('rAnim').disabled = true;
  map?.getSource('apiFlood')?.setData(empty());
  const u = fileUrl(url);
  if (!u) return;
  const endpoint = floodApiState.url;
  const g = await readServiceJson(await fetch(u));
  if (floodApiState.url !== endpoint) return;
  if (!Array.isArray(g.features)) throw new Error('The service returned invalid map cells.');
  floodApiState.cells = g.features;
  $('rAnim').disabled = !floodApiState.cells.length;
  map?.getSource('apiFlood')?.setData(g);
  floodStyle();
}

async function restoreLocalArea() {
  const previous = activeDataset;
  if (!(await tryAutoLoad()) && activeDataset === previous) load(ingest(makeDemo()).data, true);
}

const LEVEL = { danger: 'In danger', at_risk: 'At risk', safe: 'Not in the flood maps' };
async function dangerAt(p) {
  pts.here = p;
  drawPts();
  const out = $('dOut');
  out.innerHTML = '<p class="hint">Checking…</p>';
  try {
    const j = await api(`/point?lon=${r4(p[0])}&lat=${r4(p[1])}`);
    const cell = floodApiState.cells.find((c) =>
        polysOf(c.geometry).some((ring) => pipPoly(p[0], p[1], ring))
      ),
      inArea =
        floodApiState.area &&
        p[0] >= floodApiState.area[0] &&
        p[0] <= floodApiState.area[2] &&
        p[1] >= floodApiState.area[1] &&
        p[1] <= floodApiState.area[3];
    if (!Object.hasOwn(LEVEL, j.level)) throw new Error('The service sent an unknown risk level.');
    let level = j.level,
      extra = '';
    if (cell && cell.properties.r >= 0.5) {
      if (level === 'safe') level = 'at_risk';
      extra = `Flood-prone terrain: model risk ${cell.properties.r.toFixed(2)} for this 100 m cell (≥ 0.5 = high; a ranking, not a probability).`;
    } else if (cell)
      extra = `Model risk ${cell.properties.r.toFixed(2)} for this 100 m cell (below the 0.5 high-risk line).`;
    else if (inArea && floodApiState.cells.length) extra = 'Model risk below 0.2 for this cell.';
    else extra = 'Run "Check area" (5) on an area around this place to add the model risk.';
    out.innerHTML =
      `<div class="verdict ${level}">${LEVEL[level]} · ${r4(p[1])}, ${r4(p[0])}</div>` +
      `<ul class="log">${j.by_scenario.map((s) => `<li><b>${esc(floodLabel(s.scenario))}:</b> ${esc(s.text)}${s.efas_depth_m ? ` (${esc(s.efas_depth_m)} m)` : ''}</li>`).join('')}</ul>` +
      `<p class="hint">${esc(extra)}</p><p class="hint">Limits: ${j.caveats.map(esc).join(' · ')}</p>`;
  } catch (e) {
    out.innerHTML = `<p class="hint err">✗ ${esc(e.message)}</p>`;
  }
}

const flyLL = (e) => {
  const b = e.target.closest('[data-ll]');
  if (b) map.flyTo({ center: b.dataset.ll.split(',').map(Number), zoom: 15, duration: 1200 });
};

export function bindLiveModelHazard() {
  // Flood, evacuation, timeline, area check and point-risk results.
  /* ---------- 1. flood risk + who must leave (/flood) ---------- */
  $('fRun').onclick = (e) =>
    run(e.target, $('fOut'), async () => {
      const floods = [...document.querySelectorAll('#fFloods input:checked')].map((i) => i.value);
      if (!floods.length) throw new Error('Pick at least one flood size.');
      const j = await runModelJob(
        '/flood',
        { name: runName('app'), region: needArea(), floods },
        $('fOut')
      );
      const fl = Object.entries(j.floods || {});
      pts.cells = (fl[0]?.[1].evacuation?.first_cells || []).map((c) => [c.lon, c.lat]);
      drawPts();
      $('fOut').innerHTML =
        fl
          .map(([k, f], n) => {
            const ev = f.evacuation || {};
            return (
              `<h3>${esc(floodLabel(k))}</h3><div class="stats">${stat(f.people_flooded_or_cut_off, 'people flooded or cut off')}${stat(ev.people_now, 'leave now')}${stat(ev.people_early, 'leave early')}
      ${stat(ev.people_by_boat_or_air, 'only by boat or air')}${stat(f.buildings_flooded, 'buildings flooded')}${stat(f.roads_closed_km, 'km of road closed')}</div>
      <p class="hint">km² cells by danger: ${Object.entries(f.cells || {})
        .map(([a, b]) => `${esc(a)} ${fmtFull(b)}`)
        .join(' · ')}</p>` +
              (n === 0 && ev.first_cells?.length
                ? `<h3>Evacuate first <span class="tag data">purple dots</span></h3><ol class="safe">${ev.first_cells
                    .slice(0, 8)
                    .map(
                      (c) =>
                        `<li><button data-ll="${esc(c.lon)},${esc(c.lat)}"><span class="n crit">${esc(c.evac_priority)}</span><span>${esc(c.evac_level)}<br><span class="hint">${esc(c.evac_reasons)}</span></span></button></li>`
                    )
                    .join('')}</ol>`
                : '')
            );
          })
          .join('') +
        (j.caveats?.length ? `<p class="hint">Limits: ${j.caveats.map(esc).join(' · ')}</p>` : '') +
        `<p class="hint">Area ${fmtFull(j.region_km2 || 0)} km² · mean relative risk ${esc(j.relative_risk?.mean ?? '–')}${j.outside_study_region_pct ? ` · ${esc(j.outside_study_region_pct)}% outside the study region` : ''}</p>` +
        links(j.files);
    });

  /* ---------- 2. evacuation flow (/evacuation) ---------- */
  $('eRun').onclick = (e) =>
    run(e.target, $('eOut'), async () => {
      const hours = $('eHours').value.split(/[ ,]+/).filter(Boolean).map(Number),
        weather = [...document.querySelectorAll('#eWeather input:checked')].map((i) => i.value);
      if (!weather.length) throw new Error('Pick at least one weather.');
      const j = await runModelJob(
        '/evacuation',
        {
          name: runName('app'),
          region: needArea(),
          flood: $('eFlood').value,
          hours,
          weekend: $('eWeekend').checked,
          weather
        },
        $('eOut')
      );
      $('eOut').innerHTML =
        `<p class="hint">${esc(j.roads || '')} · ${fmtFull(j.buildings_flooded || 0)} buildings flooded, ${fmtFull(j.buildings_cut_off || 0)} cut off</p>` +
        table(j.runs, [
          ['run', 'Run'],
          ['evacuees', 'Evacuees'],
          ['cars', 'Cars'],
          ['boat_or_air', 'Boat / air'],
          ['need_transport', 'Need transport'],
          ['roads_congested_km', 'km jammed'],
          ['time_to_safety_p95_h', 'Hours to safety (95 %)']
        ]) +
        (j.caveats?.length ? `<p class="hint">Limits: ${esc(j.caveats.at(-1))}</p>` : '') +
        links(j.files);
    });

  /* ---------- 3. timeline (/timeline, what-if flood) ---------- */
  $('tRun').onclick = (e) =>
    run(e.target, $('tOut'), async () => {
      const j = await runModelJob(
        '/timeline',
        {
          name: runName('app'),
          region: needArea(),
          driver: {
            type: 'whatif',
            peak_rp: +$('tPeak').value,
            rise_h: +$('tRise').value,
            fall_h: +$('tFall').value,
            step_h: +$('tStep').value
          }
        },
        $('tOut')
      );
      $('tOut').innerHTML =
        table(j.steps, [
          ['time', 'Time'],
          ['T', 'Flood size (1-in-N)'],
          ['flooded_km2', 'km² flooded'],
          ['buildings_flooded', 'Bldgs flooded'],
          ['roads_closed_km', 'km roads closed'],
          ['people_now', 'Leave now'],
          ['people_early', 'Leave early'],
          ['people_air', 'Boat / air']
        ]) + links(j.files);
    });

  /* ---------- 4. area check (/region) ---------- */
  $('rRun').onclick = (e) =>
    run(e.target, $('rOut'), async () => {
      needArea();
      const j = await runModelJob(
        '/region',
        { name: runName('app'), bbox: floodApiState.area, top_n: 20 },
        $('rOut')
      );
      const rk = j.risk,
        ck = j.region_check;
      pts.cells = (rk?.priority_cells || []).map((c) => [c.lon, c.lat]);
      drawPts();
      await loadCells(j.files?.cells).catch(() => {});
      const lvl = { critical: 'crit', high: 'crit', elevated: '', low: '' };
      $('rOut').innerHTML =
        `<div class="stats">${stat(j.area_km2, 'km² checked')}${stat(rk?.high_risk_km2, 'km² high risk')}${stat(rk?.people_in_high_risk_approx, 'people in high risk (approx.)')}</div>` +
        (rk?.by_scenario?.length
          ? '<h3>EFAS flood maps in this area</h3>' +
            table(
              rk.by_scenario.map((r) => ({ ...r, scenario: floodLabel(r.scenario) })),
              [
                ['scenario', 'Flood'],
                ['flooded_km2', 'km² wet'],
                ['deep_km2', 'km² ≥ 0.3 m'],
                ['people_approx', 'People in wet cells'],
                ['max_depth_m', 'Max depth m']
              ]
            )
          : '') +
        `<h3>Emergency places inside the area</h3><p class="hint">${
          Object.entries(j.facilities || {})
            .map(([k, v]) => `${esc(k.replace(/_/g, ' '))} ${v}`)
            .join(' · ') || 'none found'
        }</p>` +
        (rk?.priority_cells?.length
          ? `<h3>Top places to act first <span class="tag data">purple dots</span></h3><ol class="safe">${rk.priority_cells
              .slice(0, 8)
              .map((c) => {
                const why = (c.factors || [])
                  .filter((f) => f.level === 'high' || f.level === 'medium')
                  .map((f) => `${f.level === 'high' ? 'HIGH' : 'medium'}: ${esc(f.reason)}`)
                  .join('; ');
                return `<li><button data-ll="${esc(c.lon)},${esc(c.lat)}"><span class="n ${lvl[c.overall] ?? 'crit'}">${esc(c.rank)}</span><span>${esc(c.overall || '')} · ~${fmt(c.people)} people · risk ${c.risk.toFixed(2)}<br><span class="hint">${why || `fire station ${dist(c.dist_fire_station_m)} · hospital ${dist(c.dist_hospital_m)} (straight line)`}</span></span></button></li>`;
              })
              .join('')}</ol>
      <p class="hint">Road and building factors (cut off, bridges, flooded buildings) are not in this check: run “Flood risk + who must leave” for them.</p>`
          : '') +
        (ck
          ? `<p class="hint${ck.cells_outside_training_range_pct > 10 ? ' err' : ''}">Model fit: ${esc(ck.cells_outside_training_range_pct)}% of cells outside the training range · nearest training area ${esc(ck.nearest_training_aoi)} (${esc(ck.nearest_training_aoi_km)} km away, held-out AUC ${esc(ck.nearest_training_aoi_held_out_auc ?? '–')})</p>`
          : '') +
        (j.caveats?.length ? `<p class="hint">Limits: ${j.caveats.map(esc).join(' · ')}</p>` : '') +
        links(j.files);
    });

  $('rShow').onchange = floodStyle;

  // the checked area's cells become the app's grid (same fields as data/grid.geojson), so Simulate plays its water rising
  $('rAnim').onclick = () => {
    if (!floodApiState.cells.length) return;
    const r = ingest({ grid: gridFromService(floodApiState.cells) });
    if (!r.data) {
      toast(
        r.log
          .filter((l) => l.e)
          .map((l) => l.m)
          .join(' ')
      );
      return;
    }
    load(r.data, false);
    $('dataBadge').textContent = 'LIVE AREA';
    setTab('sim');
    setPlaying(true);
    const wet = r.data.cells.some((c) => activeDataset.rps.some((rp) => c.depth[rp] > 0));
    toast(
      wet
        ? `Animating the checked area (${r.data.cells.length.toLocaleString()} cells)${r.data.cells.some((c) => c.pop > 0) ? '' : ': no population in the API output yet, people show 0'}`
        : 'No EFAS water in this area: nothing to animate'
    );
  };

  $('rBack').onclick = () => restoreLocalArea();

  /* ---------- Am I in danger? (/point + the loaded area check) ---------- */
  $('dPick').onclick = () => startPick('danger', 'Click the place to check');

  $('rOut').onclick = flyLL;

  $('fOut').onclick = flyLL;
}

export { dangerAt, floodStyle };
