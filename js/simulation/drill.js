import { drawDock } from '../app/drill-controls.js';
import { activeDataset } from '../app/state.js';
import { drawDrill, extraPins, selectShelter } from '../map/drill.js';
import { map, ready, render } from '../map/map.js';
import { esc, fmt } from '../shared/utils.js';
import { applyQueueDelays, routeLines } from './congestion.js';
import { simulate } from './drill-model.js';
import {
  drillState,
  referenceDrillSettings,
  EXTRA_LEAD,
  drillOpts,
  drillPrep
} from './drill-preparation.js';
import { scenarioSettings } from './scenario.js';
import { $ } from '../ui/dom.js';

/* ---------- runs: yours (with low/high range), starting point, best ---------- */
function rangeOf(options, centralScore) {
  const better = simulate({
    ...options,
    comply: Math.min(1, options.comply + 0.1),
    v: options.v * 1.2,
    mob: options.mob * 0.75
  }).score;
  const worse = simulate({
    ...options,
    comply: Math.max(0, options.comply - 0.15),
    v: options.v * 0.8,
    mob: options.mob * 1.5
  }).score;
  return [Math.min(centralScore, better, worse), Math.max(centralScore, better, worse)];
}
function updateDrillScores(options) {
  drillState.run = simulate(options);
  drillState.range = rangeOf(options, drillState.run.score);
  drillState.base = simulate(
    drillOpts(
      {},
      {
        comply: referenceDrillSettings.comply / 100,
        capX: referenceDrillSettings.capX / 100,
        rate: referenceDrillSettings.rescue,
        lead: referenceDrillSettings.lead,
        mob: referenceDrillSettings.mob,
        delay: referenceDrillSettings.delay,
        v: (referenceDrillSettings.speed * 1000) / 60
      }
    )
  );
}
function drillReset() {
  if (!$('dk-size') || +$('dk-size').max !== activeDataset.rps.length - 1) drawDock();
  drillState.prep = drillPrep();
  drillState.best = null;
  drillState.sel = null;
  drillRun();
  if (ready && drillState.prep) {
    map.getSource('catch')?.setData(drillState.prep.catchFC);
    selectShelter(null);
  }
}
let drT = null;
// saved = not evacuated with no evacuation order (same flood, everyone stays home) − not evacuated with the plan (upstairs counts as not evacuated)
// can be negative: sending everyone out when shelters are too small leaves people at full shelters ("no place")
const savedBy = (run) => (drillState.none?.score ?? 0) - (run?.score ?? 0);
const savedTxt = (run) => {
  const v = Math.round(savedBy(run));
  return v >= 0
    ? `${fmt(v)} more people evacuated`
    : `${fmt(-v)} more people left in danger or without a place`;
};
function drillRun() {
  routeLines().forEach((line) => (line.qd = 0));
  clearTimeout(drT);
  if (!drillState.prep) {
    drillState.run = null;
    drillState.none = null;
    drillState.best = null;
    applyQueueDelays();
    return;
  }
  const o = drillOpts();
  updateDrillScores(o);
  drillState.none = simulate({ ...o, comply: 0, door: false });
  drT = setTimeout(() => {
    drillState.best = bestPlan();
    drawDrill();
  }, 250);
  drawDrill();
  extraPins();
  if (ready) render();
  applyQueueDelays();
}
// every combination of the choices; best = fewest people not evacuated at the peak, then fewest changes
function bestPlan() {
  if (!drillState.prep) return null;
  let best = null;
  for (const early of EXTRA_LEAD)
    for (const order of ['plan', 'door', 'tall', 'near'])
      for (const full of ['redirect', 'pack'])
        for (const help of ['local', 'nat']) {
          const dec = { early, order, full, help },
            run = simulate(drillOpts(dec)),
            n = (early > 0) + (order !== 'plan') + (full !== 'redirect') + (help === 'nat');
          if (
            !best ||
            run.score < best.run.score - 0.5 ||
            (Math.abs(run.score - best.run.score) <= 0.5 && n < best.n)
          )
            best = { dec, run, n };
        }
  const def = { early: 0, order: 'plan', full: 'redirect', help: 'local' };
  best.gain = {};
  for (const k in def)
    if (best.dec[k] !== def[k])
      best.gain[k] = simulate(drillOpts({ ...best.dec, [k]: def[k] })).score - best.run.score;
  best.range = rangeOf(drillOpts(best.dec), best.run.score);
  return best;
}

/* ---------- action sequence for "Best actions" and the decision card ---------- */
function actionPlan(b = drillState.best) {
  if (!b) return [];
  const R = b.run,
    d = b.dec,
    g = (k) =>
      b.gain[k] > 0.5 ? ` <span class="gain">−${fmt(b.gain[k])} not evacuated</span>` : '',
    out = [],
    pr = drillState.prep;
  const f = d.order === 'tall' ? R.f : 1,
    stay = pr.groups.reduce((s, x) => s + x.pop * R.comply * x.up * (1 - f), 0),
    used = R.sh.filter((s) => s.extra && s.load > 0);
  const noPl = R.peak.noplace || 0;
  if (noPl >= 1)
    out.push([
      -Infinity,
      `<b>Before the season</b>: <b>agree cross-border sheltering</b> with Dutch Limburg (Veiligheidsregio Zuid-Limburg) and Region Aachen through EMRIC: ${fmt(noPl)} people find no shelter place in this area at the peak, and no agreement for sheltering evacuees across the border exists yet.`
    ]); // only when the data show a shelter gap
  if (activeDataset.bankN)
    out.push([
      -Infinity,
      `<b>Before the season</b>: tell the ${fmt(activeDataset.bankN)} riverbank buildings (≤ ${Math.round(activeDataset.bankM)} m from the river) that going upstairs is unreliable there: they <b>evacuate early</b>, at the first warning.`
    ]);
  if (used.length)
    out.push([
      -Infinity,
      `<b>Before the season</b>: agree with the next best sites (${used
        .slice(0, 4)
        .map((x) => esc(x.name))
        .join(
          ', '
        )}${used.length > 4 ? '…' : ''}) that they open when the first shelters are full (+${fmt(used.reduce((s, x) => s + x.cap, 0))} places).`
    ]);
  if (d.early)
    out.push([
      R.W,
      `<b>Be ready to warn ${d.early / 60} h earlier</b> (${scenarioSettings.leadMin + d.early} min before the water): forecast watch + a pre-agreed trigger (EFAS / IRM-KMI warnings).${g('early')}`
    ]);
  const toGo = pr.groups.reduce((s, x) => s + x.pop * (1 - x.up * (1 - f)), 0);
  if (d.order === 'tall')
    out.push([
      R.W,
      `<b>Last resort: tell about ${fmt(stay)} residents who cannot get a shelter place and whose building has a floor above the water to go upstairs</b>: shelter places go first to people without a safe floor. Not a first choice: evacuating before the water is the goal.${g('order')}`
    ]);
  out.push([
    R.W,
    `<b>Order the evacuation</b> of ${fmt(toGo)} residents, wave 1 (low ground, upstream) first, each street told <b>which shelter</b> to drive to (SMS, BE-Alert, loudspeakers)${d.order === 'door' ? ' and <b>door-to-door</b> teams for people who do not react' : ''}.${d.order === 'tall' ? '' : g('order')}`
  ]);
  if (isFinite(R.firstFull))
    out.push([
      R.firstFull,
      d.full === 'pack'
        ? `<b>When a shelter is full</b>: open corridors and halls (+30% emergency places).${g('full')}`
        : `<b>When a shelter is full</b>: send cars on to the next shelter with room (staff at the door with the live count).`
    ]);
  if (R.firstDanger != null)
    out.push([
      R.firstDanger,
      `<b>Rescue teams</b> to people trapped in flooded homes or streets, single-storey homes first${d.help === 'nat' ? '; <b>ask for national support</b> (civil protection, army)' : ''}.${g('help')}`
    ]);
  out.push([
    R.peakT,
    `<b>At the peak</b>: ${fmt(R.peak.shel)} in shelters, ${fmt(R.peak.up)} upstairs at home (last resort, check on them), ${fmt(R.peak.danger + R.peak.noplace)} in danger or without a place: ${fmt(R.score)} not evacuated.`
  ]);
  return out.sort((a, b) => a[0] - b[0]);
}

export { actionPlan, bestPlan, drT, drillReset, drillRun, savedBy, savedTxt, updateDrillScores };
