import { PEAK_END } from '../simulation/flood-timing.js';
import { floodCost } from './costs.js';
import {
  activeDataset,
  viewerState,
  activeStudy,
  isDemo,
  selectedReturnPeriod
} from '../app/state.js';
import { PARAMS } from '../config/parameter-registry.js';
import { applyLayers, draw, map, render } from '../map/map.js';
import { kindName } from '../map/places.js';
import { paintWater } from '../map/water.js';
import { COST, ddf, eur } from './costs.js';
import { RUNS, prepareDocument } from './history.js';
import { CH, runSettings, sensitivity, townIndex, townStats } from './metrics.js';
import { SRC_ROWS } from './sources.js';
import { esc, fmtFull } from '../shared/utils.js';
import { peak } from '../simulation/analysis.js';
import { drillState, clockM } from '../simulation/drill-preparation.js';
import { actionPlan, bestPlan } from '../simulation/drill.js';
import { scenarioSettings } from '../simulation/scenario.js';
import { evacuationState, capOf } from '../simulation/shelters.js';
import { toast } from '../ui/dom.js';

// The printable map uses the entire study at peak water. Restore the viewer's
// tab, camera and timeline even when canvas capture fails.
async function snapMap() {
  const cam = {
      center: map.getCenter(),
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing()
    },
    keep = { timelineFraction: viewerState.timelineFraction, tab: viewerState.tab };
  try {
    map.fitBounds(activeDataset.bbox, { padding: 20, pitch: 0, bearing: 0, duration: 0 });
    Object.assign(viewerState, { timelineFraction: PEAK_END, tab: 'sim' });
    applyLayers();
    draw();
    paintWater(performance.now(), 0, true);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await new Promise((resolve) => {
      map.once('render', resolve);
      map.triggerRepaint();
    });
    const cv = map.getCanvas(),
      url = cv.toDataURL('image/jpeg', 0.85);
    const pins = (drillState.run?.sh || [])
      .map((s, i) => ({ s, i }))
      .filter(({ s, i }) => i < evacuationState.shelters.length || s.load > 0)
      .map(({ s, i }) => {
        const p = map.project(s.c);
        return {
          x: (p.x / cv.clientWidth) * 100,
          y: (p.y / cv.clientHeight) * 100,
          n: i < evacuationState.shelters.length ? i + 1 : '+',
          full: s.full != null
        };
      });
    return { url, pins, ratio: cv.clientHeight / cv.clientWidth };
  } finally {
    Object.assign(viewerState, keep);
    map.jumpTo(cam);
    applyLayers();
    render();
  }
}

/**
 * Generate the active drill report in the in-app document frame.
 * The frame publisher ignores results from a render superseded by a new document.
 * The browser print controls handle saving as PDF.
 */
async function openReport() {
  const R = drillState.run;
  if (!R) {
    toast('Run the simulation first');
    return;
  }
  const publish = prepareDocument('Report of this run');
  let sn;
  try {
    sn = await snapMap();
  } catch {
    publish('<p>Could not capture the map. Close this report and try again.</p>');
    return;
  }
  const B = drillState.best || bestPlan(),
    sens = sensitivity(),
    r = selectedReturnPeriod(),
    pk = peak(r),
    st = runSettings(),
    towns = townStats(R);
  const used = R.sh
    .map((s, i) => ({
      ...s,
      i,
      src:
        i < evacuationState.shelters.length
          ? evacuationState.shelters[i].src
          : (evacuationState.cands || []).find((c) => c.c === s.c)
    }))
    .filter((s) => !s.extra || s.load > 0);
  const crit = (activeDataset.places || [])
    .filter(
      (p) =>
        p.ci >= 0 &&
        (p.group === 'critical' || p.group === 'shelter') &&
        activeDataset.cells[p.ci].depth[r] > 0.01
    )
    .map((p) => ({ p, d: activeDataset.cells[p.ci].depth[r] }))
    .sort((a, b) => b.d - a.d);
  const plain = (s) => String(s).replace(/<span class="gain">(.*?)<\/span>/g, '<em>($1)</em>'),
    acts = actionPlan(B),
    top = towns.slice().sort((a, b) => b.unsafe - a.unsafe || b.res - a.res);
  const notes = (() => {
    try {
      return localStorage.getItem('fse-q2') || '';
    } catch (e) {
      return '';
    }
  })();
  const osm = (c) =>
      `https://www.openstreetmap.org/?mlat=${c[1].toFixed(5)}&mlon=${c[0].toFixed(5)}#map=17/${c[1].toFixed(5)}/${c[0].toFixed(5)}`,
    mx = Math.max(1, ...sens.rows.map((x) => Math.max(x.lo, x.hi, sens.base)));
  // one-minute summary inputs
  const share =
      typeof drillState !== 'undefined' && drillState.share != null ? +drillState.share : 100,
    toMove = P_total(),
    needPub = (toMove * share) / 100,
    places = evacuationState.shelters.reduce((s, x, k) => s + capOf(k), 0);
  const extraUsed = R.sh.filter((s) => s.extra && s.load > 0),
    extraPl = extraUsed.reduce((s, x) => s + x.cap, 0),
    unk = (evacuationState.cands || []).filter((c) => c.stay === 'overnight' && !c.cap).length;
  const medIn = crit.filter(({ p }) => ['hospital', 'clinic', 'care_home'].includes(p.kind)).length,
    schIn = crit.filter(({ p }) => p.kind === 'school').length,
    away = R.peak.away || 0;
  const q2 = Array.isArray(activeDataset.q2) && activeDataset.q2.length ? activeDataset.q2 : null,
    q2Ver = q2
      ? q2.filter((x) => x.verified === true || x.verified === 'yes' || x.verified === 1).length
      : 0;
  const isVer = (x) => x.verified === true || x.verified === 'yes' || x.verified === 1,
    srcLink = (x) =>
      /^https?:\/\//i.test(x.url || '')
        ? `<a href="${esc(x.url)}">${esc(x.source || 'source')}</a>`
        : esc(x.source || '');
  const P = typeof PARAMS === 'object' && PARAMS ? PARAMS : null,
    ptag = (s) =>
      /data/i.test(s || '')
        ? 'data'
        : /assum|unsourced|illustr|placeholder/i.test(s || '')
          ? 'as'
          : 'ext';
  const pf = (keys, def) => {
    if (P) for (const k of keys) if (P[k]) return { t: ptag(P[k].status), s: P[k].source || '' };
    return { t: def, s: '' };
  };

  // ---- numbers from the data pipeline (scripts/export_area.py → summary.json) when available, so the report matches the data files
  let SUM = null;
  if (activeDataset.sourceDirectory) {
    try {
      const response = await fetch(activeDataset.sourceDirectory + 'summary.json');
      if (response.ok) SUM = await response.json();
    } catch {
      /* Imported datasets and offline runs use the calculated peak values. */
    }
  }
  const ps = SUM?.['rp' + r],
    resIn = ps ? ps.residents_in_water : pk.people,
    bldIn = ps ? ps.buildings_in_water : pk.bld;
  // ---- emergency and public-service sites inside the flood
  crit.splice(
    0,
    crit.length,
    ...crit.filter(
      (x, i, A) =>
        x.p.name ||
        !A.some((y) => y !== x && y.p.name && y.p.kind === x.p.kind && Math.abs(y.d - x.d) < 0.01)
    )
  );
  const EMK = ['fire_station', 'police', 'town_hall', 'hospital', 'clinic', 'care_home'],
    emerg = crit.filter(({ p }) => EMK.includes(p.kind));
  // ---- buildings: what can be protected before the next flood (depth classes, thresholds in data/params.json)
  const dryM = +(PARAMS?.dryProofMaxM?.value ?? 0.9),
    wetM = +(PARAMS?.wetProofMaxM?.value ?? 2),
    ti = townIndex();
  const bEur = (b, h) => {
    if (!b.area) return 0;
    const v =
      b.use === 2
        ? (b.area * (COST.com * ddf('com', h) + COST.ind * ddf('ind', h))) / 2
        : b.area * COST.res * ddf('res', h);
    return v * COST.cpi;
  };
  const BC = [
    {
      k: 'low',
      lab: `Up to 0.3 m`,
      act: 'Simple household measures: sandbags or door boards, non-return valves on drains, valuables and electrics off the floor.'
    },
    {
      k: 'dry',
      lab: `0.3 – ${dryM} m`,
      act: 'Keep the water out (dry flood-proofing): certified door and window barriers, sealed walls and openings, backflow valves. Subsidy and advice priority.'
    },
    {
      k: 'wet',
      lab: `${dryM} – ${wetM} m`,
      act: 'Let the water in with limited damage (wet flood-proofing): raise meters, boiler and sockets, water-resistant ground-floor materials, safe upper floor or roof exit.'
    },
    {
      k: 'deep',
      lab: `Over ${wetM} m`,
      act: 'Protection of the building alone is not enough: candidates for voluntary buy-out, relocation or rebuilding with no living space on the ground floor; evacuate first.'
    }
  ].map((x) => ({ ...x, n: 0, eur: 0, town: {} }));
  for (const b of activeDataset.blds) {
    if (b.ci < 0) continue;
    const h = activeDataset.cells[b.ci].depth[r];
    if (!(h > 0)) continue;
    const c = BC[h <= 0.3 ? 0 : h <= dryM ? 1 : h <= wetM ? 2 : 3];
    c.n++;
    c.eur += bEur(b, h);
    const nm = ti ? activeDataset.towns[ti[b.ci]]?.name : '';
    if (nm) c.town[nm] = (c.town[nm] || 0) + 1;
  }
  const topT = (c) =>
    Object.entries(c.town)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([n, v]) => `${esc(n)} ${fmtFull(v)}`)
      .join(' · ');
  // ---- answer to Anna's question
  const warnN = q2 ? q2.filter((x) => x.type === 'warning').length : 0,
    noPl = R.peak.noplace || 0,
    spare = used.reduce((s, x) => s + Math.max(0, x.cap - x.load), 0);
  const verdict =
    warnN && (emerg.length || noPl >= 1 || R.score >= 1)
      ? 'Partly'
      : warnN
        ? 'Yes, for this scenario'
        : 'Not demonstrably';
  const mk = (k) => `<sup class="m">${{ data: 'D', ext: 'S', as: 'A', est: 'E' }[k]}</sup>`,
    hm = (m) =>
      `${Math.floor(Math.abs(m) / 60)} h ${String(Math.round(Math.abs(m) % 60)).padStart(2, '0')}`,
    whenTxt = (t) =>
      !isFinite(t) ? 'Before the flood season' : t < 0 ? `T − ${hm(t)}` : `T + ${hm(t)}`;
  const steps = acts.filter(([, x]) => !/At the peak/.test(x)),
    preS = [];
  if (emerg.length)
    preS.push([
      -Infinity,
      `<b>Before the season</b>: Plan back-up locations for the emergency and public services that sit inside the flood area (${emerg
        .slice(0, 4)
        .map(({ p, d }) => `${esc(p.name || kindName(p.kind))}, ${d.toFixed(1)} m`)
        .join(
          '; '
        )}${emerg.length > 4 ? '…' : ''}): fire engines, police and the crisis cell must be moved out before the water arrives.`
    ]);
  const pr = drillState.prep,
    G0 = pr?.groups || [],
    cmp = +(st.follow_pct || 80) / 100;
  // waves = one order per locality, from the simulation's own flood timing (g.ts = when the water reaches the group's homes):
  // each locality's deadline is its earliest group; the time span is split in three equal parts (wave 1 = water first)
  const TW = {},
    Bk = Math.max(1, Math.round(400 / activeDataset.G.m)),
    gOf = new Map(G0.map((g) => [g.key, g])),
    seen = new Set();
  activeDataset.cells.forEach((c, i) => {
    if (!(c.depth[r] > 0.01) || !c.pop) return;
    const g = gOf.get(Math.floor(c.gx / Bk) + ':' + Math.floor(c.gy / Bk));
    const n = (ti && activeDataset.towns[ti[i]]?.name) || 'Other';
    const t = (TW[n] = TW[n] || { n, pop: 0, noFloor: 0, first: Infinity, sk: {} });
    t.pop += c.pop;
    t.noFloor += c.pop * (1 - (g?.up ?? 0));
    if (g) {
      t.first = Math.min(t.first, g.ts);
      if (!seen.has(n + '|' + g.key)) {
        seen.add(n + '|' + g.key);
        g.legs.forEach((L) => {
          t.sk[L.k] = (t.sk[L.k] || 0) + L.n;
        });
      }
    }
  });
  Object.keys(TW).forEach((n) => {
    if (!isFinite(TW[n].first)) TW[n].first = Math.max(...G0.map((g) => g.ts));
  }); // cells outside any group: last deadline
  const TL = Object.values(TW),
    t0 = Math.min(...TL.map((t) => t.first)),
    t1 = Math.max(...TL.map((t) => t.first)),
    dt = (t1 - t0) / 3 || 1;
  TL.forEach((t) => (t.w = Math.min(3, 1 + Math.floor((t.first - t0) / dt))));
  const waves = [1, 2, 3]
    .map((w) => {
      const ts = TL.filter((t) => t.w === w).sort((a, b) => a.first - b.first);
      if (!ts.length) return null;
      const sk = {};
      ts.forEach((t) => {
        for (const k in t.sk) sk[k] = (sk[k] || 0) + t.sk[k];
      });
      const pop = ts.reduce((a, t) => a + t.pop, 0),
        first = ts[0].first;
      return {
        w,
        pop,
        first,
        order: first - scenarioSettings.leadMin,
        noFloor: ts.reduce((a, t) => a + t.noFloor, 0),
        stay: pop * (1 - cmp),
        places: ts
          .map((t) => `${esc(t.n)} (${fmtFull(Math.round(t.pop))}, water ${whenTxt(t.first)})`)
          .join(', '),
        shel: Object.entries(sk)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(
            ([k]) =>
              `${esc(evacuationState.shelters[k]?.name || 'shelter ' + (+k + 1))} (#${+k + 1})`
          )
          .join(', ')
      };
    })
    .filter(Boolean);
  const nowSteps = steps.filter(([t]) => isFinite(t)),
    prepSteps = [...preS, ...steps.filter(([t]) => !isFinite(t))]; // during the flood first (the evacuation policy), preparation after
  publish(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Flood preparedness report – ${esc(activeStudy.name)} – ${esc(st.flood)}</title><style>
  @page{size:A4;margin:16mm 14mm 16mm}
  body{font:11.5px/1.5 "Source Sans 3",Arial,sans-serif;color:#1a1f24;max-width:820px;margin:18px auto;padding:0 16px}
  .hdr{border-top:6px solid #1f3a5f;border-bottom:1px solid #1f3a5f;padding:8px 0 6px;margin-bottom:10px;display:flex;justify-content:space-between;gap:12px;font-size:10.5px;color:#3d4a57;text-transform:uppercase;letter-spacing:.05em}
  h1{font-size:21px;margin:4px 0 2px;color:#1f3a5f} .sub{color:#3d4a57;font-size:11.5px;margin-bottom:10px}
  h2{font-size:14px;margin:18px 0 6px;color:#1f3a5f;border-bottom:1.5px solid #1f3a5f;padding-bottom:2px} h3{font-size:12px;margin:10px 0 4px;color:#1f3a5f}
  table{width:100%;border-collapse:collapse;margin:4px 0} th{background:#e9eef4;font-weight:600} th,td{padding:3px 6px;border:1px solid #c9d2dc;text-align:left;vertical-align:top} td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
  .box{border:1.5px solid #1f3a5f;padding:8px 12px;margin:8px 0;background:#f5f7fa} .box p{margin:4px 0} .ans{font-size:14px}
  .k{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:8px 0}.k div{border:1px solid #c9d2dc;padding:5px 8px;background:#fff}.k b{display:block;font-size:17px;color:#1f3a5f}
  .s{color:#4d5a66;font-size:10.5px} sup.m{font-size:8px;font-weight:700;color:#1f3a5f;margin-left:1px}
  .map{position:relative}.map img{width:100%;display:block;border:1px solid #c9d2dc}.pin{position:absolute;transform:translate(-50%,-100%);background:#1f3a5f;color:#fff;border:2px solid #fff;width:18px;height:18px;font:700 10px/18px sans-serif;text-align:center;border-radius:50%}.pin.full{background:#9b1c1c}
  .bar{height:9px;background:#dbe2ea;position:relative}.bar i{position:absolute;top:0;height:9px;background:#1f3a5f}.bar u{position:absolute;top:-2px;width:2px;height:13px;background:#9b1c1c}
  .pb{page-break-before:always} .warn{color:#9b1c1c;font-weight:700} .foot{margin-top:14px;border-top:1px solid #c9d2dc;padding-top:4px}
  @media print{button{display:none} body{margin:0}}</style></head><body>
  <button data-print style="float:right;padding:6px 12px">Save as PDF / print</button>
  <div class="hdr"><span>Cross-border crisis coordination · Liège – Limburg – Aachen</span><span>Planning scenario – not a forecast · ${new Date().toLocaleDateString('en-GB')}</span></div>
  <h1>Flood report – ${esc(activeStudy.name)} – ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</h1>
  <div class="sub">Scenario: ${esc(st.flood)} flood (EFAS) · Report issued ${new Date().toLocaleString('en-GB')} · For the governor, the mayors and the municipal emergency planning teams${isDemo ? ' · <b>TEST DATA</b>' : ''}</div>
  <div class="k"><div><b>${fmtFull(Math.round(ps ? resIn : toMove))}</b>residents to evacuate${mk('data')}</div><div><b>${fmtFull(Math.round(needPub))}</b>need a public shelter (${share}%)${mk('as')}</div><div><b>${fmtFull(Math.round(places + extraPl))}</b>shelter places (${evacuationState.shelters.length} sites + ${extraUsed.length} back-up)${mk('est')}</div><div><b>${fmtFull(Math.round(R.score))}</b>not yet evacuated at the peak${mk('est')}</div></div>

  <h2>1. Decision card: evacuation by wave</h2>
  <table><thead><tr><th style="width:15%">When</th><th>Action</th></tr></thead><tbody>
   <tr><td>On the warning</td><td><b>Activate the crisis cell</b> outside the flood area${
     emerg.length
       ? `; move ${emerg
           .slice(0, 3)
           .map(({ p }) => esc(p.name || kindName(p.kind)))
           .join(', ')} out before the water`
       : ''
   }. <b>Open and staff ${used.length} shelters</b> (${fmtFull(Math.round(places + extraPl))} places, Section 1.2). Close roads once water exceeds ${st.car_limit_m} m.</td></tr>
   ${waves.map((v) => `<tr><td><b>Wave ${v.w}</b><br>order at the latest ${whenTxt(v.order)}<br><span class="s">water at first homes ${whenTxt(v.first)}</span></td><td><b>Order ${fmtFull(Math.round(v.pop))} residents to leave</b>, whole localities, in this order: ${v.places}.<br>About ${fmtFull(Math.round((v.pop * share) / 100))} need a public shelter: send them to ${v.shel}; when full, to the back-up sites (B).<br>First: ${fmtFull(Math.round(v.noFloor))} residents with no floor above the water and the riverbank streets. Door-to-door and loudspeakers for the ~${fmtFull(Math.round(v.stay))} expected not to leave on the first message. Departures over ${2 * st.ready_min} min; each locality out before its water time.</td></tr>`).join('')}
   ${nowSteps
     .filter(([, x]) => !/Order the evacuation/.test(x))
     .map(([t, x]) => `<tr><td>${whenTxt(t)}</td><td>${plain(x)}</td></tr>`)
     .join('')}
   <tr><td>At the peak</td><td><b>${fmtFull(Math.round(R.score))} residents still at home</b> (${fmtFull(Math.round(R.peak.up))} upstairs, ${fmtFull(Math.round(R.peak.danger))} in danger): rescue teams by boat, single-storey homes first, then upstairs residents (Section 2).</td></tr>
  </tbody></table>
  <p class="s">T = start of the flood event (T − = before it, T + = after it). Order of evacuation: ${esc(CH.order[st.order] || '')}; when a shelter is full: ${esc(CH.full[st.when_full] || '')}.</p>
  ${
    prepSteps.length
      ? `<h3>Before the next flood season</h3><table><tbody>${prepSteps
          .map(
            ([, x]) =>
              `<tr><td>${plain(x)
                .replace(/^<b>Before the season<\/b>:\s*/, '')
                .replace(/^(<b>)?([a-z])/, (m, t, c) => (t || '') + c.toUpperCase())}</td></tr>`
          )
          .join('')}</tbody></table>`
      : ''
  }
  <h3>1.2 Shelters to open</h3>
  <table><thead><tr><th>#</th><th>Site</th><th>Type</th><th class="n">Places</th><th class="n">Expected arrivals</th><th>Full at</th><th>Site check</th></tr></thead><tbody>${used
    .map(
      (
        s
      ) => `<tr><td>${s.i < evacuationState.shelters.length ? s.i + 1 : 'B'}</td><td><a href="${osm(s.c)}">${esc(s.name)}</a></td><td>${s.src ? esc(kindName(s.src.kind)) : ''}</td><td class="n">${fmtFull(s.cap)}</td><td class="n">${fmtFull(s.load)}</td><td>${s.full != null ? clockM(s.full) : '—'}</td>
    <td class="s">${s.src ? [s.src.margin != null ? `${Math.round(s.src.margin)} m above the water` : '', `${Math.round(s.src.dmin)} m from the water`, s.src.capSrc || ''].filter(Boolean).join(' · ') : ''}</td></tr>`
    )
    .join('')}</tbody></table>
  <p class="s">B = back-up site opened when the first shelters are full. Places = published capacity when known, otherwise floor area ÷ 3.5 m² per person (Sphere standard)${mk('ext')}: a maximum before beds, sanitation and staff. ${unk} further sites have no known capacity and are not counted: their capacity should be confirmed with the municipalities.</p>
  <p><b>Cross-border sheltering:</b> ${noPl >= 1 ? `<span class="warn">needed</span>: ${fmtFull(noPl)} people find no place in this area at the peak. An agreement with Dutch Limburg and Region Aachen (through EMRIC) is required; none exists for sheltering evacuees today.` : `not needed for this scenario: the shelters in this area cover everyone expected to need a public place (${fmtFull(spare)} places spare).`}</p>

  <h2>2. Where people remain exposed at the peak</h2>
  <p><b>${fmtFull(Math.round(R.score))}</b> residents are not yet evacuated at the peak${mk('est')}: ${fmtFull(Math.round(R.peak.danger))} in danger (trapped or stuck on the road), ${fmtFull(Math.round(R.peak.noplace))} without a shelter place and <b>${fmtFull(Math.round(R.peak.up))} sheltering upstairs at home</b>. Going upstairs is a last resort only: these residents remain to be evacuated or rescued.${away ? ` A further ${fmtFull(Math.round(away))} residents leave to family or friends.` : ''}</p>
  ${
    top.length
      ? `<table><thead><tr><th>Place</th><th class="n">Residents in the flood area</th><th class="n">Not yet evacuated</th><th class="n">of which upstairs (last resort)</th><th class="n">in danger</th><th class="n">no shelter place</th><th class="n">Shelter places in the place</th></tr></thead><tbody>${top
          .slice(0, 10)
          .map(
            (t) =>
              `<tr><td>${esc(t.name)}</td><td class="n">${fmtFull(t.res)}</td><td class="n"><b>${fmtFull(t.unsafe)}</b></td><td class="n">${fmtFull(t.up)}</td><td class="n">${fmtFull(t.danger)}</td><td class="n">${fmtFull(t.noplace)}</td><td class="n">${fmtFull(t.places)}</td></tr>`
          )
          .join(
            ''
          )}</tbody></table><p class="s">Top 10 of ${top.length} places, ranked by residents not yet evacuated. Places are OpenStreetMap localities.</p>`
      : ''
  }

  <h2>3. Emergency services and public buildings inside the flood area</h2>
  ${crit.length ? `<table><thead><tr><th>Site</th><th>Type</th><th class="n">Water depth</th></tr></thead><tbody>${crit.map(({ p, d }) => `<tr><td>${esc(p.name || kindName(p.kind))}</td><td>${esc(kindName(p.kind))}</td><td class="n">${d.toFixed(2)} m</td></tr>`).join('')}</tbody></table><p class="s">${crit.length} sites${mk('data')}: ${medIn} hospitals or care sites, ${schIn} schools, ${emerg.filter(({ p }) => !['hospital', 'clinic', 'care_home'].includes(p.kind)).length} fire, police or town-hall sites.</p>` : '<p>None in this flood.</p>'}

  <h2 class="pb">4. Flood area: residents and buildings</h2>
  <div class="map"><img src="${sn.url}" alt="Flood area at the peak with shelters">${sn.pins
    .filter((p) => p.x > 0 && p.x < 100 && p.y > 0 && p.y < 100)
    .map(
      (p) =>
        `<span class="pin${p.full ? ' full' : ''}" style="left:${p.x}%;top:${p.y}%">${p.n === '+' ? 'B' : p.n}</span>`
    )
    .join('')}</div>
  <p class="s">Flood area at the peak (blue, darker = deeper); shelters numbered, B = back-up site, dark red = full. Area shown about 25 × 10 km.</p>
  <p>The ${esc(st.flood)} flood map (EFAS) covers ${pk.area.toFixed(1)} km² with <b>${fmtFull(resIn)} residents</b> (GHS-POP) and <b>${fmtFull(bldIn)} buildings</b> (GHS-OBAT)${mk('data')}.</p>
  ${
    towns.length
      ? `<table><thead><tr><th>Place</th><th class="n">Residents</th><th class="n">Buildings</th><th class="n">Flooded area, km²</th></tr></thead><tbody>${towns
          .slice(0, 15)
          .map(
            (t) =>
              `<tr><td>${esc(t.name)}</td><td class="n">${fmtFull(t.res)}</td><td class="n">${fmtFull(t.bld)}</td><td class="n">${(t.area / 1e6).toFixed(2)}</td></tr>`
          )
          .join(
            ''
          )}</tbody></table>${towns.length > 15 ? `<p class="s">${towns.length - 15} more places in the data files.</p>` : ''}`
      : ''
  }

  <h2>5. Protecting buildings before the next flood</h2>
  <p>Buildings in the flood area by water depth${mk('data')}, the measures that fit each depth${mk('ext')} and the damage at stake (JRC depth–damage curves)${mk('est')}.</p>
  <table><thead><tr><th>Water depth</th><th class="n">Buildings</th><th class="n">Damage at stake</th><th>Measure</th><th>Most buildings in</th></tr></thead><tbody>${BC.map((c) => `<tr><td><b>${c.lab}</b></td><td class="n">${fmtFull(c.n)}</td><td class="n">${eur(c.eur)}</td><td>${c.act}</td><td class="s">${topT(c)}</td></tr>`).join('')}</tbody></table>
  <p class="s">${activeDataset.bankN ? `${fmtFull(activeDataset.bankN)} buildings stand within ${Math.round(activeDataset.bankM)} m of the river, where the current can damage the structure: they evacuate early, whatever their depth class. ` : ''}Depth limits are set in the data parameters (dry flood-proofing up to ${dryM} m, wet flood-proofing up to ${wetM} m).</p>

  <h2>6. Measures taken since 2021</h2>
  <p><b>Better prepared than in 2021? ${verdict}.</b> ${warnN ? `Warning has improved (${warnN} warning measures)${mk('ext')}; ` : ''}the flood area still holds ${fmtFull(resIn)} residents and ${fmtFull(bldIn)} buildings${mk('data')}${emerg.length ? `, including ${emerg.length} emergency or public-service sites` : ''}.</p>
  ${
    q2
      ? `<table><thead><tr><th>Area</th><th>Measure</th><th>Type</th><th>Date</th><th>Source</th></tr></thead><tbody>${q2.map((x) => `<tr><td>${esc(x.area || '')}</td><td>${esc(x.measure || '')}</td><td>${esc(x.type || '')}</td><td>${esc(x.date || '')}</td><td class="s">${srcLink(x)}${isVer(x) ? ' (official)' : ' (press)'}</td></tr>`).join('')}</tbody></table><p class="s">${q2.length} measures, ${q2Ver} from official sources${mk('ext')}.</p>`
      : notes
        ? `<div class="s" style="white-space:pre-wrap">${esc(notes)}</div>`
        : '<p class="s">Not documented yet.</p>'
  }

  <h2 class="pb">Annex A. Planning assumptions of this scenario</h2>
  <table><thead><tr><th>Factor</th><th>Value</th><th></th><th>Basis</th></tr></thead><tbody>${[
    ['Flood size', st.flood, ['flood'], 'data'],
    ['Water rises in', st.rise_h + ' h', ['rise', 'mins'], 'as'],
    ['Warning before the water', st.warning_min + ' min', ['leadMin'], 'as'],
    ['Residents who follow the order', st.follow_pct + '%', ['comply'], 'as'],
    [
      'Time to get ready / delay on the way',
      `${st.ready_min} / ${st.delay_min} min`,
      ['mob'],
      'as'
    ],
    ['Driving speed', st.speed_kmh + ' km/h', ['speedCar'], 'as'],
    ['Road closed to cars from', st.car_limit_m + ' m of water', ['carDepth'], 'ext'],
    ['Public shelter share', share + '% of residents who leave', ['shelterShare'], 'as'],
    ['Shelter places', st.places_pct + '% of floor-area capacity', ['capX'], 'as'],
    ['Rescue capacity', st.rescue_per_h + ' people/h', ['rescueRate'], 'as']
  ]
    .map(([a, b, keys, def]) => {
      const f = pf(keys, def);
      return `<tr><td>${a}</td><td><b>${esc(b)}</b></td><td>${mk(f.t)}</td><td class="s">${esc(f.s || (f.t === 'data' ? 'EFAS flood hazard map' : 'Planning assumption'))}</td></tr>`;
    })
    .join('')}</tbody></table>

  <h2>Annex B. Which assumption changes the result most</h2>
  <p class="s">Each assumption is moved to a lower and a higher value on its own, same flood. Result = residents not yet evacuated at the peak (bar: low → high; red line: this scenario, ${fmtFull(sens.base)}).</p>
  <table><thead><tr><th>Assumption</th><th>Lower / higher value</th><th class="n">Result (lower)</th><th class="n">Result (higher)</th><th style="width:28%"></th></tr></thead><tbody>${sens.rows
    .map(
      (
        x
      ) => `<tr><td>${x.n}</td><td class="s">${x.v}</td><td class="n">${fmtFull(x.lo)}</td><td class="n">${fmtFull(x.hi)}</td>
    <td><div class="bar"><i style="left:${(Math.min(x.lo, x.hi) / mx) * 100}%;width:${Math.max(1, (Math.abs(x.hi - x.lo) / mx) * 100)}%"></i><u style="left:${(sens.base / mx) * 100}%"></u></div></td></tr>`
    )
    .join('')}</tbody></table>
  ${
    RUNS.length > 1
      ? `<h2>Annex C. Scenarios compared</h2><table><thead><tr><th>Run</th><th>Flood</th><th class="n">Rise h</th><th class="n">Warning min</th><th class="n">Follow</th><th class="n">Not yet evacuated</th><th class="n">Sheltered</th></tr></thead><tbody>${RUNS.slice(
          -8
        )
          .map(
            (x, i) =>
              `<tr><td>${RUNS.length - Math.min(8, RUNS.length) + i + 1} <span class="s">${esc(x.at)}</span></td><td>${esc(x.flood.replace(/ \(.*\)/, ''))}</td><td class="n">${x.rise_h}</td><td class="n">${x.warning_min}</td><td class="n">${x.follow_pct}%</td><td class="n">${fmtFull(x.unsafe)}</td><td class="n">${fmtFull(x.shel)}</td></tr>`
          )
          .join('')}</tbody></table>`
      : ''
  }
  <h2 class="pb">Annex ${RUNS.length > 1 ? 'D' : 'C'}. Data sources and flood sizes</h2>
  <table><thead><tr><th>Flood</th><th class="n">Residents in the flood area</th><th class="n">Flooded area, km²</th><th class="n">Direct damage (JRC values)</th></tr></thead><tbody>${activeDataset.rps
    .map((x) => {
      const q = SUM?.['rp' + x],
        k = peak(x);
      return `<tr><td>1-in-${x} years${x === r ? ' (this scenario)' : ''}</td><td class="n">${fmtFull(Math.round(q ? q.residents_in_water : k.people))}</td><td class="n">${k.area.toFixed(1)}</td><td class="n">${eur(floodCost(x).damage)}</td></tr>`;
    })
    .join('')}</tbody></table>
  ${
    typeof SRC_ROWS === 'function'
      ? `<table><thead><tr><th>What</th><th>Source</th><th>Note</th><th>Where it comes from</th></tr></thead><tbody>${SRC_ROWS()
          .filter(
            (x) =>
              !/^Policy advice/.test(x[0]) &&
              !/^not loaded/.test(x[1]) &&
              (activeStudy.server || !/2021/.test(x[0]))
          )
          .map((x) => `<tr>${x.map((c) => `<td class="s">${esc(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`
      : ''
  }
  <p class="s foot">Source markers: <b>D</b> challenge datasets (EFAS flood maps, GHS-POP, GHS-OBAT, Copernicus EMS, OpenStreetMap) · <b>S</b> published source or standard · <b>E</b> estimate from this scenario · <b>A</b> planning assumption (Annex A). Full list of sources in Annex ${RUNS.length > 1 ? 'D' : 'C'}.</p>
  </body></html>`);
}
const P_total = () => evacuationState.plan?.total || 0;

export { openReport };
