import { drawCities } from '../app/area-picker.js';
import { load } from '../app/main.js';
import { activeDataset, activeStudy, selectedReturnPeriod } from '../app/state.js';
import { ingest } from '../data/ingest.js';
import { gridFromService } from '../data/server-grid.js';
import { drawShelterList } from '../map/evacuation.js';
import { km2, r4, setArea } from '../map/live-model.js';
import { map } from '../map/map.js';
import { townIndex } from '../reports/metrics.js';
import { floodApiState, apiJob, fetchRetry, fileUrl } from './api.js';
import { Csv } from '../shared/csv.js';
import { esc, fmt, fmtFull } from '../shared/utils.js';
import { distanceMetres } from '../shared/geography.js';
import { $, toast } from '../ui/dom.js';

// server-areas.js - every July 2021 mapped area (Copernicus EMS AOI) loaded straight from the team flood API, no local file:
//   list of areas        = GET /impact (one row per AOI, with people affected in 2021)
//   area box             = the 1 km cells returned by POST /flood on the AOI code (their lon/lat), + 800 m
//   map cells (100 m)    = POST /region on that box: EFAS depth per flood size, GHS-POP residents, ground height, terrain risk
//   emergency places     = the facilities file of that /region run (OpenStreetMap)
// The same results feed the Live model tab and the policy advice. Missing service layers remain empty.

let AOIS = [];
async function aoiList() {
  if (AOIS.length) return AOIS;
  try {
    const j = await (await fetch(floodApiState.url + '/impact', { cache: 'no-store' })).json();
    AOIS = (j.aois || [])
      .map((a) => ({
        code: `${a.activation}_${a.aoi}_${a.product}`,
        country: a.country,
        affected: Math.round(a.affected || 0),
        flooded: Math.round(a.flooded || 0)
      }))
      .sort((a, b) => b.affected - a.affected);
  } catch (e) {}
  return AOIS;
}
// server facility kinds → map places (critical sites are checked for water; shelters are shown, their size is not known)
const FAC = {
  hospital: 'critical',
  fire_station: 'critical',
  police: 'critical',
  ambulance_station: 'critical',
  shelter: 'shelter',
  candidate_shelter: 'shelter'
};

const srvMsg = (m) => {
  const e = $('srvLoad');
  e.hidden = !m;
  e.innerHTML = m || '';
};
async function getJson(u) {
  if (!u) return null;
  try {
    const r = await fetchRetry(u, { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch (e) {
    return null;
  }
}

async function loadServerArea(code) {
  const previous = activeDataset;
  const nm = 'aoi_' + code,
    bn = 'aoibox_' + code,
    info = AOIS.find((a) => a.code === code) || (await aoiList()).find((a) => a.code === code);
  try {
    // 1. flood + evacuation model on the AOI (reuses the server's last run of this AOI when it has all 3 flood sizes)
    srvMsg(`<b>${esc(code)}</b> from the team server<br>1/3 · flood and evacuation model…`);
    let fl = await getJson(`${floodApiState.url}/files/regions/${nm}/summary.json`);
    if (!fl?.floods?.rp10 || !fl?.floods?.rp100 || !fl?.floods?.rp500)
      fl = await apiJob('/flood', {
        name: nm,
        region: { type: 'aoi', aoi: code },
        floods: ['rp10', 'rp100', 'rp500']
      });
    floodApiState.res.flood = fl;
    const csv = await fetch(`${floodApiState.url}/files/regions/${nm}/danger_rp100.csv`, {
      cache: 'no-store'
    })
      .then((r) => (r.ok ? r.text() : ''))
      .catch(() => '');
    // 1 km cells: lon, lat (last columns) and people (10th column, before any quoted text)
    const ll = Csv.parse(csv)
      .slice(1)
      .map((f) => {
        const x = f.slice(-2).map(Number);
        return [x[0], x[1], +f[9] || 0];
      })
      .filter((p) => isFinite(p[0]) && isFinite(p[1]));
    if (!ll.length) throw new Error('the server sent no cells for this area');
    // boxes to try, largest first: all cells (+800 m, +500 m); then, when the AOI is too big (> 3000 km²) or partly outside the
    // server's study region, the cells within 20 → 3 km of the 1 km cell with the most people affected
    const bx = (pts, pad) => {
      const px = pad / Math.cos((pts[0][1] * Math.PI) / 180);
      return [
        Math.min(...pts.map((p) => p[0])) - px,
        Math.min(...pts.map((p) => p[1])) - pad,
        Math.max(...pts.map((p) => p[0])) + px,
        Math.max(...pts.map((p) => p[1])) + pad
      ].map(r4);
    };
    const top = ll.reduce((a, p) => (p[2] > a[2] ? p : a), ll[0]);
    const tries = [
      [bx(ll, 0.008), ''],
      [bx(ll, 0.0045), ''],
      ...[20, 12, 8, 5, 3].map((R) => {
        const pts = ll.filter((p) => distanceMetres(p, top) <= R * 1000);
        return [
          bx(pts, 0.0045),
          `the ${R} km around the most affected spot (${r4(top[1])}, ${r4(top[0])}); the server could not run the whole 2021 area (too big, outside its study region, or a server error)`
        ];
      })
    ].filter(([t]) => km2(t) <= 3000);
    // 2. 100 m cells of that box (same fields as data/grid.geojson after renaming)
    srvMsg(
      `<b>${esc(code)}</b> from the team server<br>2/3 · 100 m cells: water depth, residents, terrain risk…`
    );
    let rg = null,
      b,
      part = '',
      err;
    for (const [t, why] of tries) {
      try {
        rg = await apiJob('/region', { name: bn, bbox: t, top_n: 20 });
        b = t;
        part = why;
        break;
      } catch (e) {
        err = e;
      }
    } // smaller box on any refusal (size, study region, a bad server tile, a dropped request)
    if (!rg) throw err;
    const cells = await getJson(fileUrl(rg.files?.cells)),
      fac = await getJson(fileUrl(rg.files?.facilities));
    if (!cells?.features?.length) throw new Error('the server sent no map cells for this area');
    floodApiState.cells = cells.features;
    // 3. into the app
    srvMsg(`<b>${esc(code)}</b> from the team server<br>3/3 · drawing…`);
    const grid = gridFromService(cells.features);
    const places = {
      type: 'FeatureCollection',
      features: (fac?.features || [])
        .filter((f) => FAC[f.properties?.kind] && f.geometry?.type === 'Point')
        .map((f) => ({
          type: 'Feature',
          geometry: f.geometry,
          properties: {
            kind: f.properties.kind,
            group: FAC[f.properties.kind],
            name: f.properties.name || ''
          }
        }))
    };
    const r = ingest({ grid, places });
    if (!r.data)
      throw new Error(
        r.log
          .filter((l) => l.e)
          .map((l) => l.m)
          .join(' ')
      );
    if (activeDataset !== previous) return false;
    const study = {
      name: `${info?.country || ''} · ${code.replace(/_/g, ' ')}${part ? ' (part)' : ''}`,
      part,
      gauge: 'area centre',
      gaugeAt: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2],
      server: code,
      flood: fl,
      region: rg,
      bbox: b,
      info
    };
    load(r.data, false, study);
    $('dataBadge').textContent = 'SERVER DATA';
    setArea(b);
    aoiTowns();
    srvMsg('');
    toast(
      `${code}: ${fmtFull(r.data.cells.length)} cells, ${fmt(r.data.cells.reduce((s, c) => s + c.pop, 0))} residents, from the team server${part ? ' · shows ' + part : ''}`
    );
    return true;
  } catch (e) {
    if (activeDataset !== previous) return false;
    srvMsg(
      `<b>${esc(code)}</b>: could not load from the team server (${esc(e.message)}).<br><button class="btn sm" data-default-area>Back to the default area</button>`
    );
    $('srvLoad').querySelector('[data-default-area]').onclick = () => {
      location.search = '';
    };
    return false;
  }
}

// town names: the OpenStreetMap place labels of the basemap tiles inside the area (the server sends no names);
// the town with most residents in water names the area, remembered for the menu
async function aoiTowns() {
  if (!map) return;
  const dataset = activeDataset;
  await new Promise((r) => setTimeout(r, 1500));
  await new Promise((r) => (map.loaded() ? r() : map.once('idle', r)));
  if (activeDataset !== dataset) return;
  const seen = new Set(),
    b = activeDataset.bbox,
    t = [];
  for (const f of map.querySourceFeatures('osm', { sourceLayer: 'place' })) {
    const p = f.properties || {},
      c = f.geometry?.coordinates;
    if (
      f.geometry?.type !== 'Point' ||
      !p.name ||
      !['city', 'town', 'village', 'suburb'].includes(p.class) ||
      seen.has(p.name)
    )
      continue;
    if (c[0] < b[0] || c[0] > b[2] || c[1] < b[1] || c[1] > b[3]) continue;
    seen.add(p.name);
    t.push({ name: p.name, cls: p.class, c });
  }
  if (!t.length) return;
  activeDataset.towns = t;
  activeDataset.townOf = null;
  const ti = townIndex(),
    r = activeDataset.zoneRule?.mid || selectedReturnPeriod(),
    n = t.map(() => 0);
  activeDataset.cells.forEach((c, i) => {
    if (c.depth[r] > 0.01) n[ti[i]] += c.pop;
  });
  // named after the city or town with most residents in water (a suburb or village only when no town has any)
  const best = (k) =>
      t
        .map((x, i) => i)
        .filter((i) => k.includes(t[i].cls))
        .sort((a, b) => n[b] - n[a])[0],
    ct = best(['city', 'town']);
  const big = t[ct != null && n[ct] > 0 ? ct : best(['city', 'town', 'village', 'suburb'])].name;
  activeStudy.name = `${activeStudy.info?.country || ''} · ${big} area${activeStudy.part ? ' (part)' : ''}`;
  activeStudy.near = big;
  try {
    const m = JSON.parse(localStorage.getItem('fse-aoi-names') || '{}');
    m[activeStudy.server] = big;
    localStorage.setItem('fse-aoi-names', JSON.stringify(m));
  } catch (e) {}
  drawCities();
  if (typeof drawShelterList === 'function') drawShelterList();
}
const aoiName = (code) => {
  try {
    return JSON.parse(localStorage.getItem('fse-aoi-names') || '{}')[code] || '';
  } catch (e) {
    return '';
  }
};

export { aoiList, aoiName, loadServerArea, srvMsg };
