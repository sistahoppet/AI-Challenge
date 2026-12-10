import { loadImpact, loadModels } from './diagnostics.js';
import { activeDataset } from '../state.js';
import { setArea, startPick } from '../../map/live-model.js';
import { map } from '../../map/map.js';
import { floodApiState, apiJob, fileUrl, watchFloodApi } from '../../services/api.js';
import { ServiceEndpoints } from '../../services/endpoints.js';
import { policyForm, policyInit } from './policy-panel.js';
import { store } from '../../shared/storage.js';
import { esc, fmt, fmtFull } from '../../shared/utils.js';
import { $ } from '../../ui/dom.js';

// Common Live model controls, response rendering and connection status.
function setApiOk(ok) {
  floodApiState.ok = ok;
  const b = $('apiBadge');
  b.textContent = ok ? 'API ONLINE' : 'API OFFLINE';
  b.classList.toggle('real', ok);
  $('apiState').textContent = ok
    ? `Connected to ${floodApiState.url}`
    : `Not connected. The Live model tab needs the team API at ${floodApiState.url}.`;
  $('apiState').classList.toggle('err', !ok);
}
async function apiConnect() {
  const endpoint = floodApiState.url;
  $('apiState').textContent = 'Connecting…';
  try {
    const r = await fetch(endpoint + '/health', { cache: 'no-store' });
    if (floodApiState.url !== endpoint) return;
    setApiOk(r.ok);
  } catch {
    if (floodApiState.url !== endpoint) return;
    setApiOk(false);
  }
  if (floodApiState.ok) {
    loadModels();
    loadImpact();
  }
}
// one button = one run: the button shows "Running…" and long model runs (up to minutes) can't be started twice
async function run(btn, out, f) {
  if (btn.disabled) return;
  const lbl = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Running…';
  floodApiState.busy++;
  out.innerHTML = '<p class="hint">Working… big areas can take a few minutes.</p>';
  try {
    await f();
  } catch (e) {
    out.innerHTML = `<p class="hint err">✗ ${esc(e.message)}</p>`;
  } finally {
    btn.disabled = false;
    btn.textContent = lbl;
    floodApiState.busy--;
  }
}

function runModelJob(path, body, out) {
  return apiJob(path, body, (seconds) => {
    out.innerHTML = `<p class="hint">Working… ${seconds} s (big areas can take a few minutes).</p>`;
  });
}

/* ---------- small renderers ---------- */
const stat = (v, l) =>
  `<div class="stat"><b>${v == null || v === '' ? '–' : typeof v === 'number' ? fmt(v) : esc(v)}</b><span>${esc(l)}</span></div>`;
const dist = (m) => (m == null || !isFinite(m) ? 'none nearby' : fmtFull(m) + ' m');
function links(files) {
  const out = [];
  const walk = (o, pre) => {
    for (const [k, v] of Object.entries(o || {})) {
      const u = fileUrl(v);
      if (u)
        out.push(
          `<a class="btn sm" href="${esc(u)}" target="_blank" rel="noopener">${esc((pre ? pre + ' ' : '') + k.replace(/_/g, ' '))}</a>`
        );
      else if (v && typeof v === 'object') walk(v, k);
    }
  };
  walk(files, '');
  return out.length
    ? `<div class="row" style="justify-content:flex-start;margin-top:8px">${out.join('')}</div>`
    : '';
}
const table = (rows, cols) =>
  rows?.length
    ? `<div class="apiScroll"><table class="apiT"><tr>${cols.map((c) => `<th>${esc(c[1])}</th>`).join('')}</tr>${rows
        .map(
          (r) =>
            `<tr>${cols
              .map((c) => {
                const v = r[c[0]];
                return `<td>${typeof v === 'number' ? (Math.abs(v) < 10 && v % 1 ? v.toFixed(2) : fmtFull(v)) : esc(v ?? '')}</td>`;
              })
              .join('')}</tr>`
        )
        .join('')}</table></div>`
    : '<p class="hint">No rows.</p>';
const mins = (s) => (s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

function apiInit() {
  apiConnect();
  policyInit();
}

export function bindLiveModelPanel() {
  watchFloodApi({ onDisconnected: () => setApiOk(false), onResults: policyForm });
  /* ---------- connection + area buttons ---------- */
  $('apiUrl').value = floodApiState.url;

  $('apiGo').onclick = () => {
    const url = ServiceEndpoints.baseUrl($('apiUrl').value.trim());
    if (!url) {
      $('apiState').textContent =
        'Enter an HTTP or HTTPS service address without credentials or a query string.';
      return;
    }
    if (floodApiState.url !== url) floodApiState.res = {};
    floodApiState.url = url;
    $('apiUrl').value = url;
    store.set('fse-api', url);
    apiConnect();
  };

  $('aStudy').onclick = () => activeDataset && setArea(activeDataset.bbox);

  $('aView').onclick = () => {
    const b = map.getBounds();
    setArea([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
  };

  $('aDraw').onclick = () => startPick('box', 'Click one corner of the area on the map');
}

export { apiInit, dist, links, mins, run, runModelJob, stat, table };
