import { mins, run, runModelJob } from './panel.js';
import { drawPts, drawRoute, needArea, pts, runName, startPick } from '../../map/live-model.js';
import { map } from '../../map/map.js';
import { floodApiState, api } from '../../services/api.js';
import { bboxOf } from '../../shared/geometry.js';
import { esc, fmtFull } from '../../shared/utils.js';
import { $ } from '../../ui/dom.js';

// Help-a-friend flows, shelter lookups and assistance routes.
/* ---------- 5. Help a friend + shelters ---------- */
const zone = () => runName('zone');

const routeHtml = (r) =>
  `<p class="hint">${mins(r.eta_s)} · ${fmtFull(r.distance_m)} m${r.flooded_m ? ` · <b class="err">${fmtFull(r.flooded_m)} m through water</b>` : ''}</p><ol class="apiSteps">${(r.steps || []).map((s) => `<li>${esc(s.instruction)}${s.distance_m ? ` <span class="hint">${fmtFull(s.distance_m)} m</span>` : ''}</li>`).join('')}</ol>`;
function showRoute(r) {
  drawRoute(r.geometry);
  const c = r.geometry?.coordinates;
  if (c?.length) map.fitBounds(bboxOf([c]), { padding: 80, duration: 1000 });
}

export function bindLiveModelAssistance() {
  $('hZone').onclick = (e) =>
    run(e.target, $('hZoneOut'), async () => {
      needArea();
      const j = await runModelJob(
        '/help/zones',
        { name: zone(), bbox: floodApiState.area },
        $('hZoneOut')
      );
      $('hZoneOut').innerHTML =
        `<p class="hint">✓ Help zone ready: ${fmtFull(j.area_km2)} km² of roads loaded.</p>`;
      floodApiState.helper = null;
      floodApiState.req = null;
    });

  $('hShel').onclick = (e) =>
    run(e.target, $('hZoneOut'), async () => {
      needArea();
      const j = await api(`/help/zones/${zone()}/shelters?scenario=${$('hScen').value}`);
      pts.shelters = j.list || [];
      drawPts();
      $('hZoneOut').innerHTML =
        `<p class="hint">${esc(j.shelters)} shelters (green = dry, red = flooded at ${esc(j.scenario)}), ${esc(j.dry)} dry. Schools and sports halls are candidates, not official shelters.</p>`;
    });

  $('hHelpPick').onclick = () => startPick('helper', 'Click where the helper is');

  $('hNeedPick').onclick = () => startPick('person', 'Click where the person needing help is');

  $('hHelp').onclick = (e) =>
    run(e.target, $('hHelpOut'), async () => {
      if (!pts.helper) throw new Error('Click "Place on map" first.');
      const j = await api('/helpers', {
        zone: zone(),
        lon: pts.helper[0],
        lat: pts.helper[1],
        mode: $('hMode').value
      });
      floodApiState.helper = j.id;
      $('hHelpOut').innerHTML =
        `<p class="hint">✓ Helper #${esc(j.id)} registered (${esc($('hMode').value)}). Now place someone who needs help.</p><button class="btn sm" data-del="helper">Delete this helper's data</button>`;
    });

  // data minimisation: helpers and requests can be removed at once (the API also deletes them after 72 h)
  $('hHelpOut').onclick = async (e) => {
    if (!e.target.closest('[data-del]') || !floodApiState.helper) return;
    try {
      const j = await api(`/helpers/${floodApiState.helper}`, null, 'DELETE');
      pts.helper = null;
      drawPts();
      floodApiState.helper = null;
      $('hHelpOut').innerHTML =
        `<p class="hint">Helper #${esc(j.id)} deleted${j.requests_reopened ? `; ${esc(j.requests_reopened)} request(s) open again for other helpers` : ''}.</p>`;
    } catch (err) {
      $('hHelpOut').innerHTML = `<p class="hint err">✗ ${esc(err.message)}</p>`;
    }
  };

  $('hNeed').onclick = (e) =>
    run(e.target, $('hNeedOut'), async () => {
      if (!pts.person) throw new Error('Click "Place on map" first.');
      const j = await api('/help-requests', {
        zone: zone(),
        lon: pts.person[0],
        lat: pts.person[1],
        need: $('hNeedKind').value,
        urgent: $('hUrgent').checked,
        scenario: $('hScen').value
      });
      floodApiState.req = j.id;
      drawRoute(null);
      $('hNeedOut').innerHTML =
        `<p class="hint">Request #${esc(j.id)}: ${esc(j.status)} · ${j.risk?.in_risk_zone ? `in the flood zone (${esc(j.risk.efas_depth_m)} m at ${esc(j.risk.scenario)})` : 'outside the flood zone'}</p>` +
        (j.offers?.length
          ? `<ol class="safe">${j.offers.map((o, i) => `<li><button data-acc="${esc(o.helper_id)}"><span class="n">${i + 1}</span><span>Helper #${esc(o.helper_id)} (${esc(o.mode)}) · ${mins(o.eta_s)} · ${fmtFull(o.distance_m)} m${o.flooded_m ? ` · <b class="err">${fmtFull(o.flooded_m)} m in water</b>` : ''}<br><span class="hint">Click to accept and show the route</span></span></button></li>`).join('')}</ol>`
          : `<p class="hint err">${esc(j.message || 'No helper can reach this person.')}</p>`) +
        `<div class="row" style="justify-content:flex-start;margin-top:8px"><button class="btn sm" data-act="shelter">Route to nearest dry shelter</button><button class="btn sm" data-act="close">Close request</button><button class="btn sm" data-act="delete">Delete request data</button></div><div id="hRoute"></div>`;
    });

  $('hNeedOut').onclick = async (e) => {
    const b = e.target.closest('[data-acc],[data-act]');
    if (!b || !floodApiState.req) return;
    const out = $('hRoute');
    try {
      if (b.dataset.acc) {
        const j = await api(`/help-requests/${floodApiState.req}/accept`, {
          helper_id: +b.dataset.acc
        });
        showRoute(j.route);
        out.innerHTML = `<h3>Helper #${esc(j.helper_id)} → person</h3>` + routeHtml(j.route);
      } else if (b.dataset.act === 'shelter') {
        out.innerHTML = '<p class="hint">Finding a route…</p>';
        const j = await api(`/help-requests/${floodApiState.req}/shelter`);
        showRoute(j.route);
        out.innerHTML =
          `<h3>→ ${esc(j.shelter.name || j.shelter.kind)} (${esc(j.mode)})</h3>` +
          routeHtml(j.route);
      } else if (b.dataset.act === 'delete') {
        const j = await api(`/help-requests/${floodApiState.req}`, null, 'DELETE');
        drawRoute(null);
        pts.person = null;
        drawPts();
        floodApiState.req = null;
        $('hNeedOut').innerHTML =
          `<p class="hint">Request #${esc(j.id)} and its offers deleted.</p>`;
      } else {
        const j = await api(`/help-requests/${floodApiState.req}/close`, {});
        drawRoute(null);
        out.innerHTML = `<p class="hint">Request #${esc(j.id)} closed.</p>`;
      }
    } catch (err) {
      out.innerHTML = `<p class="hint err">✗ ${esc(err.message)}</p>`;
    }
  };
}
