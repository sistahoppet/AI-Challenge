import { DSETS } from './data-catalogue.js';
import { activeDataset, viewerState } from '../app/state.js';
import { PARAMS } from '../config/parameter-registry.js';
import { drawLegend } from '../map/annotations.js';
import { markers } from '../map/evacuation.js';
import { applyLayers, map, ready } from '../map/map.js';
import { saveFile } from './diagrams.js';
import { Csv } from '../shared/csv.js';
import { geometryBounds } from '../shared/geometry.js';
import { esc, fmtFull } from '../shared/utils.js';
import { $, css } from '../ui/dom.js';

// data-view.js - Data tab: every dataset the app uses, shown as it is (raw values on the map, tables with CSV download),
// plus your own GeoJSON / CSV files (e.g. exported from Colab). Nothing here changes the simulation.

const DV = { on: new Set(), user: [], hooked: false };
const allSets = () => [...DSETS, ...DV.user];

/* ---------- assumptions and sources: the parameter registry (data/params.json) ---------- */
const PTAG = {
  sourced: '<span class="tag data">sourced</span>',
  assumption: '<span class="tag">assumption</span>',
  placeholder: '<span class="tag">placeholder</span>'
};
function paramsCard() {
  const P = PARAMS || {},
    n = (k) => Object.values(P).filter((x) => x.status === k).length;
  return `<div class="dcard"><div class="dhead"><b>Assumptions and sources</b><span class="tag">data/params.json</span></div>
    <div class="hint" style="margin:2px 0">Every number the model uses: ${n('sourced')} sourced, ${n('assumption')} team assumptions, ${n('placeholder')} placeholders until data arrives. Edit the file to change them.</div>
    <details class="cands"><summary>Show all ${Object.keys(P).length}</summary><table class="tbl"><thead><tr><th>Name</th><th>Value</th><th>Status</th><th>Source / note</th></tr></thead><tbody>${Object.entries(
      P
    )
      .map(
        ([k, x]) =>
          `<tr><td class="mono">${esc(k)}</td><td class="mono">${esc(x.value)} ${esc(x.unit || '')}</td><td>${PTAG[x.status] || esc(x.status || '')}</td><td class="hint">${esc([x.source, x.note].filter(Boolean).join(' · ') || '—')}</td></tr>`
      )
      .join('')}</tbody></table></details></div>`;
}

/* ---------- cards ---------- */
function drawData() {
  if (!activeDataset) return;
  $('dataCards').innerHTML =
    paramsCard() +
    allSets()
      .map(
        (
          d
        ) => `<div class="dcard"><div class="dhead"><b>${esc(d.name)}</b><span class="tag ${d.kind === 'challenge' ? 'data' : ''}">${d.kind === 'challenge' ? 'challenge data' : d.kind === 'user' ? 'your file' : 'external source'}</span></div>
    <div class="hint" style="margin:2px 0">${esc(d.src)}</div><div class="mono dfile">${esc(d.file)}</div>
    <div style="font-size:13px;margin:4px 0">${esc(d.count())}<br><span class="hint" style="margin:0">Fields: ${esc(d.fields())}</span></div>
    <div class="row" style="justify-content:flex-start">${d.layer ? `<button class="btn sm" data-show="${d.id}" aria-pressed="${DV.on.has(d.id)}">${DV.on.has(d.id) ? 'Hide on map' : 'Show on map'}</button>` : ''}<button class="btn sm" data-table="${d.id}">Table</button>${d.kind === 'user' ? `<button class="btn sm" data-zoom="${d.id}">Zoom to</button><button class="btn sm" data-del="${d.id}">Remove</button>` : ''}</div></div>`
      )
      .join('');
  hookData();
  applyLayers();
  drawLegend();
}

/* ---------- raw layers only in the Data tab (simulation layers hidden there) ---------- */
const SIMLAYERS = [
  'water-img',
  'water-3d',
  'bld-2d',
  'bld-hit',
  'bld-3d',
  'bld-rb',
  'people',
  'cars',
  'roads-cut',
  'roads-dmg',
  'zones',
  'zones-tex',
  'obs-fill',
  'obs-line',
  'places',
  'places-lab',
  'places-name',
  'ab-safe',
  'ab-normal'
];
function applyDataLayers() {
  if (!ready) return;
  const inData = viewerState.tab === 'data';
  if (inData)
    SIMLAYERS.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', 'none'));
  allSets().forEach((d) => {
    const l = 'raw-' + d.id;
    if (map.getLayer(l))
      map.setLayoutProperty(l, 'visibility', inData && DV.on.has(d.id) ? 'visible' : 'none');
  });
  markers.forEach((m) => (m.getElement().hidden = m.getElement().hidden || inData));
}
function drawDataLegend() {
  const on = allSets().filter((d) => DV.on.has(d.id) && d.ramp);
  $('legend').innerHTML = on.length
    ? on
        .map(
          (d) =>
            `<div class="t">${esc(d.legend())}</div>${d
              .ramp()
              .map(
                ([c, t]) =>
                  `<div class="li"><span class="sw" style="background:${c}"></span>${esc(t)}</div>`
              )
              .join('')}`
        )
        .join('')
    : '<div class="t">Data</div><div class="li">Press "Show on map" on a dataset.</div>';
}
// hover: exact values of the feature under the mouse
function hookData() {
  if (DV.hooked || !ready) return;
  DV.hooked = true;
  map.on('mousemove', (ev) => {
    if (viewerState.tab !== 'data') return;
    const ls = allSets()
        .map((d) => 'raw-' + d.id)
        .filter((l) => map.getLayer(l) && DV.on.has(l.slice(4))),
      f = ls.length && map.queryRenderedFeatures(ev.point, { layers: ls })[0],
      tip = $('tip');
    if (!f) {
      tip.hidden = true;
      return;
    }
    const p = f.properties,
      id = f.layer.id.slice(4);
    const rows =
      id === 'efas'
        ? activeDataset.rps.map((r) => [`Depth 1-in-${r}`, `${(+p['r' + r]).toFixed(2)} m`])
        : id === 'dem'
          ? [['Ground height', `${(+p.elev).toFixed(1)} m`]]
          : id === 'pop'
            ? [['Residents', (+p.pop).toFixed(1)]]
            : id === 'obat'
              ? [
                  ['Height', `${p.h} m`],
                  [
                    'Use',
                    Number(p.use) === 1
                      ? 'residential'
                      : Number(p.use) === 2
                        ? 'non-residential'
                        : 'unknown'
                  ],
                  ['Footprint', `${fmtFull(+p.area)} m²`],
                  ['Residents placed', (+p.bpop).toFixed(1)]
                ]
              : Object.entries(p)
                  .filter(([k]) => !/^(r|L)\d+$|^lag$/.test(k))
                  .slice(0, 10);
    tip.innerHTML =
      `<b>${esc(allSets().find((d) => d.id === id)?.name || id)}</b><br>` +
      rows.map(([k, v]) => `${esc(k)}: <span class="mono">${esc(String(v))}</span>`).join('<br>');
    tip.hidden = false;
    const w = $('map').clientWidth;
    tip.style.left = Math.min(ev.point.x + 14, w - 250) + 'px';
    tip.style.top = ev.point.y + 14 + 'px';
  });
}

/* ---------- table view ---------- */
let dsCur = null;
function showTable(d) {
  const rows = d.rows(),
    head = rows[0],
    body = rows.slice(1),
    N = 500;
  dsCur = { d, rows };
  $('dsTitle').textContent = `${d.name} · ${fmtFull(body.length)} rows`;
  $('dsTable').innerHTML = !body.length
    ? '<div class="empty">No rows in this dataset.</div>'
    : `<table class="tbl"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body
        .slice(0, N)
        .map((r) => `<tr>${r.map((v) => `<td class="mono">${esc(v)}</td>`).join('')}</tr>`)
        .join(
          ''
        )}</tbody></table>${body.length > N ? `<p class="hint">Showing the first ${N} rows: download the CSV for all ${fmtFull(body.length)}.</p>` : ''}`;
  $('dataStage').hidden = false;
}

/* ---------- your own file (GeoJSON or CSV with lon/lat) ---------- */
let nextUserLayer = 1;

export function bindReportsDataView() {
  $('dataCards').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = b.dataset.show || b.dataset.table || b.dataset.zoom || b.dataset.del,
      d = allSets().find((x) => x.id === id);
    if (!d) return;
    if (b.dataset.show) {
      if (DV.on.has(id)) DV.on.delete(id);
      else {
        if (!map.getLayer('raw-' + id)) map.addLayer(d.layer(), 'obs-line');
        DV.on.add(id);
      }
      drawData();
    }
    if (b.dataset.table) showTable(d);
    if (b.dataset.zoom && d.bbox) map.fitBounds(d.bbox, { padding: 60 });
    if (b.dataset.del) {
      DV.on.delete(id);
      if (map.getLayer('raw-' + id)) map.removeLayer('raw-' + id);
      if (map.getSource(id)) map.removeSource(id);
      DV.user = DV.user.filter((x) => x !== d);
      drawData();
    }
  };

  $('dsClose').onclick = () => ($('dataStage').hidden = true);

  $('dsCsv').onclick = () => {
    if (!dsCur) return;
    saveFile(`${dsCur.d.id}.csv`, Csv.encode(dsCur.rows));
  };

  $('fUser').onchange = () => {
    const file = $('fUser').files[0],
      st = $('slotUser').querySelector('.st');
    if (!file) return;
    st.textContent = 'Reading…';
    const rd = new FileReader();
    rd.onload = () => {
      try {
        let fc;
        if (/\.csv$/i.test(file.name)) {
          const rows = Csv.parse(rd.result),
            h = rows[0].map((x) => x.trim()),
            lo = h.findIndex((x) => /^(lon|lng|long|longitude|x)$/i.test(x)),
            la = h.findIndex((x) => /^(lat|latitude|y)$/i.test(x));
          if (lo < 0 || la < 0)
            throw new Error(
              `no longitude/latitude columns found (columns: ${h.slice(0, 8).join(', ')})`
            );
          fc = {
            type: 'FeatureCollection',
            features: rows
              .slice(1)
              .filter((r) => isFinite(+r[lo]) && isFinite(+r[la]) && r[lo] !== '' && r[la] !== '')
              .map((r) => ({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [+r[lo], +r[la]] },
                properties: Object.fromEntries(h.map((k, i) => [k, r[i]]))
              }))
          };
        } else fc = JSON.parse(rd.result);
        if (!Array.isArray(fc.features) || !fc.features.length)
          throw new Error('no features found (expected a GeoJSON FeatureCollection)');
        const bb = geometryBounds(fc.features),
          [x0, y0, x1, y1] = activeDataset.bbox,
          overlap = bb[0] < x1 && bb[2] > x0 && bb[1] < y1 && bb[3] > y0,
          id = 'user' + nextUserLayer++,
          types = new Set(fc.features.map((f) => f.geometry?.type)),
          col = css(['--crit', '--wave2', '--c-both', '--accent'][DV.user.length % 4]);
        map.addSource(id, { type: 'geojson', data: fc });
        const keys = [...new Set(fc.features.flatMap((f) => Object.keys(f.properties || {})))];
        DV.user.push({
          id,
          name: file.name,
          src: 'Your file',
          file: file.name,
          kind: 'user',
          bbox: bb,
          count: () => `${fmtFull(fc.features.length)} features (${[...types].join(', ')})`,
          fields: () => keys.slice(0, 12).join(', ') || 'none',
          layer: () => ({
            id: 'raw-' + id,
            type: [...types].some((t) => /Polygon/.test(t))
              ? 'fill'
              : [...types].some((t) => /Line/.test(t))
                ? 'line'
                : 'circle',
            source: id,
            paint: [...types].some((t) => /Polygon/.test(t))
              ? { 'fill-color': col, 'fill-opacity': 0.5, 'fill-outline-color': css('--ink') }
              : [...types].some((t) => /Line/.test(t))
                ? { 'line-color': col, 'line-width': 2 }
                : {
                    'circle-radius': 5,
                    'circle-color': col,
                    'circle-stroke-color': '#fff',
                    'circle-stroke-width': 1
                  }
          }),
          legend: () => file.name,
          ramp: () => [[col, `${fmtFull(fc.features.length)} features`]],
          rows: () => [keys, ...fc.features.map((f) => keys.map((k) => f.properties?.[k] ?? ''))]
        });
        DV.on.add(id);
        map.addLayer(DV.user[DV.user.length - 1].layer(), 'obs-line');
        st.textContent = `✓ ${file.name}: ${fmtFull(fc.features.length)} features${overlap ? '' : ' · outside the study area: press "Zoom to"'}`;
        $('slotUser').classList.add('ok');
        drawData();
      } catch (err) {
        st.textContent = '✗ ' + err.message;
        $('slotUser').classList.remove('ok');
      }
    };
    rd.readAsText(file);
  };
}

export { applyDataLayers, drawData, drawDataLegend };
