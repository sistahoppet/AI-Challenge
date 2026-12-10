import { API_DEFAULT, isLegacyServiceUrl } from '../config/services.js';
import { ServiceEndpoints } from './endpoints.js';
import { awaitServiceJob, readServiceJson } from './jobs.js';
import { store } from '../shared/storage.js';

// Flood service address, results, HTTP transport and asynchronous jobs.
const storedApi = store.get('fse-api');
const floodApiState = {
  url:
    ServiceEndpoints.baseUrl(new URLSearchParams(location.search).get('api')) ||
    (!isLegacyServiceUrl(storedApi) && ServiceEndpoints.baseUrl(storedApi)) ||
    API_DEFAULT,
  ok: false,
  area: null,
  pick: null,
  corner: null,
  helper: null,
  req: null,
  shelters: null,
  busy: 0,
  cells: [],
  res: {}
};

// The Live model panel subscribes at startup. Transport remains DOM-independent.
let notifyDisconnected = () => {},
  notifyResults = () => {};
function watchFloodApi({ onDisconnected, onResults }) {
  notifyDisconnected = onDisconnected;
  notifyResults = onResults;
}

/* ---------- calls ---------- */
// a busy server sometimes drops a request (gateway error without CORS = network error in the browser): 3 tries, 4 s apart
async function fetchRetry(u, o, n = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(u, o);
      if (r.status < 502 || r.status > 504 || i >= n) return r;
    } catch (e) {
      if (i >= n) throw e;
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
}
async function api(path, body, method) {
  const endpoint = floodApiState.url;
  let r;
  try {
    r = await fetchRetry(endpoint + path, {
      method: method || (body ? 'POST' : 'GET'),
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (e) {
    if (floodApiState.url === endpoint) notifyDisconnected();
    throw new Error(
      "The API can't be reached at " +
        endpoint +
        '. Check the address and your internet connection.'
    );
  }
  const j = await readServiceJson(r);
  if (floodApiState.url !== endpoint)
    throw new Error('The flood service address changed while loading.');
  keepRes(path, j);
  return j;
}
// Keep completed model results available to the policy panel for its next request.
function keepRes(path, j) {
  const k = path.split('?')[0].slice(1);
  if (
    ['flood', 'evacuation', 'timeline', 'region', 'impact', 'models'].includes(k) &&
    j &&
    !j.job
  ) {
    floodApiState.res[k] = j;
    notifyResults();
  }
}
// slow runs (new areas, help zones): ?async=1 returns a job at once, then poll /jobs/{id} so the browser never waits minutes on one request
async function apiJob(path, body, update) {
  const endpoint = floodApiState.url;
  const first = await api(path + (path.includes('?') ? '&' : '?') + 'async=1', body);
  const result = await awaitServiceJob(endpoint, first, {
    request: fetchRetry,
    isCurrent: () => floodApiState.url === endpoint,
    update
  });
  keepRes(path, result);
  return result;
}
const fileUrl = (u) =>
  typeof u === 'string' && u.startsWith('/files/') ? floodApiState.url + u : null;

export { floodApiState, api, apiJob, fetchRetry, fileUrl, watchFloodApi };
