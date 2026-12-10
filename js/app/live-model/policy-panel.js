import { loadImpact, loadModels } from './diagnostics.js';
import { run } from './panel.js';
import { activeStudy } from '../state.js';
import { needArea } from '../../map/live-model.js';
import { floodApiState } from '../../services/api.js';
import { ServiceEndpoints } from '../../services/endpoints.js';
import {
  forgetPolicyCredential,
  policyEndpoint,
  requestAdvice,
  savedPolicyCredential
} from '../../services/policy-client.js';
import { store } from '../../shared/storage.js';
import { esc, fmtFull } from '../../shared/utils.js';
import { $ } from '../../ui/dom.js';

// Policy panel. "Live model" tab, section 9: policy advice. Sends the model results this page already got from the flood API
// (A.res, filled by api.js) to the team's policy API (flood-policy-advisor), which answers which of the team's policies to take.
// Answer by: Claude (key typed here, sent only to the policy API for that one request), the local model on the server, or rules only.
// Policy API address: ?policy=http://host:port in the page URL, or the field (remembered in this browser).

const P = { url: policyEndpoint(location.search), health: null };
const POLICY_INPUTS = [
  ['flood', '2 · Flood risk'],
  ['evacuation', '3 · Evacuation'],
  ['timeline', '4 · Timeline'],
  ['region', '5 · Area check'],
  ['impact', '7 · Damage 2021'],
  ['models', '8 · Model checks']
];

async function policyConnect() {
  $('pState').textContent = 'Connecting…';
  try {
    const r = await fetch(P.url + '/health', { cache: 'no-store' });
    P.health = r.ok ? await r.json() : null;
  } catch (e) {
    P.health = null;
  }
  const h = P.health,
    loc = $('pProv').querySelector('[value=local]');
  if (!h) {
    $('pState').textContent =
      `Policy API not reachable at ${P.url} (check the address and your internet connection).`;
    $('pState').classList.add('err');
    return;
  }
  $('pState').classList.remove('err');
  loc.disabled = !h.providers?.local;
  loc.textContent = h.providers?.local
    ? `Local model on the server (${h.providers.local}, slow: ~15 min)`
    : 'Local model (not running on the server)';
  $('pState').textContent =
    `Connected to ${P.url} · ${h.policies} policies · Claude key on server: ${h.providers?.claude?.server_key ? 'yes' : 'no'}`;
  policyForm();
  policyCatalogue();
}

// the closed catalogue the advisor picks from (team Policy Brief + Policies since 2021)
async function policyCatalogue() {
  try {
    const j = await (await fetch(P.url + '/policies', { cache: 'no-store' })).json();
    P.cat = j.policies || [];
    $('pCat').innerHTML =
      `<summary class="hint" style="cursor:pointer">All ${P.cat.length} policies the advisor can choose from</summary>` +
      P.cat
        .map(
          (
            p
          ) => `<details style="margin:6px 0"><summary style="cursor:pointer"><b>${esc(p.title)}</b> <span class="tag">${esc(p.horizon)} term</span> <span class="hint">${esc(p.id)} · ${esc(p.pillar)}</span></summary>
      <p class="hint">${esc(p.what)}</p><p class="hint">2021: ${esc(p.lesson_2021)}</p><p class="hint">Source: ${esc(p.source)}</p></details>`
        )
        .join('');
  } catch (e) {
    $('pCat').innerHTML = '';
  }
}

// one click: every flood API model for the chosen area, then the advice (all data the advisor can use)
async function policyAll(btn) {
  const steps = [
    ['fRun', 'flood risk'],
    ['eRun', 'evacuation'],
    ['tRun', 'timeline'],
    ['rRun', 'area check']
  ];
  if (!floodApiState.ok) throw new Error('The flood API is not connected.');
  needArea();
  ['flood', 'evacuation', 'timeline', 'region'].forEach((k) => delete floodApiState.res[k]);
  for (const [id, l] of steps) {
    $('pOut').innerHTML =
      `<p class="hint">Running ${l}… (${steps.findIndex((s) => s[0] === id) + 1}/4, big areas take minutes)</p>`;
    const b = $(id);
    await b.onclick({ target: b });
    if (
      !floodApiState.res[
        { fRun: 'flood', eRun: 'evacuation', tRun: 'timeline', rRun: 'region' }[id]
      ]
    )
      throw new Error(`The ${l} run failed: see its section above.`);
  }
  if (!floodApiState.res.impact) await loadImpact();
  if (!floodApiState.res.models) await loadModels();
  await policyAdvise();
}

function policyForm() {
  const prov = $('pProv').value,
    h = P.health;
  $('pKeyRow').hidden = prov !== 'claude';
  $('pKeyHint').textContent = h?.providers?.claude?.server_key
    ? 'Optional: the server has its own key. A key typed here is used instead.'
    : 'Needed: the server has no Claude key.';
  $('pInputs').innerHTML =
    'Uses: ' +
    POLICY_INPUTS.map(
      ([k, l]) =>
        `<span class="tag${floodApiState.res?.[k] ? ' data' : ''}">${floodApiState.res?.[k] ? '✓' : '–'} ${esc(l)}</span>`
    ).join(' ') +
    (Object.keys(floodApiState.res || {}).some((k) =>
      POLICY_INPUTS.some((p) => p[0] === k && k !== 'impact' && k !== 'models')
    )
      ? ''
      : '<br>Run 2, 3, 4 or 5 first for advice about this area.');
}

async function policyAdvise() {
  const models = Object.fromEntries(
    POLICY_INPUTS.map(([k]) => [k, floodApiState.res?.[k]]).filter(([, v]) => v)
  );
  if (!Object.keys(models).length)
    throw new Error('No model results yet: run at least one of sections 2–5 first.');
  const prov = $('pProv').value,
    endpoint = P.url;
  const body = {
    area:
      (typeof activeStudy !== 'undefined' && activeStudy.name ? activeStudy.name + ', ' : '') +
      (floodApiState.area ? 'bbox ' + floodApiState.area.join(',') : ''),
    language: $('pLang').value,
    provider: prov,
    question: $('pQ').value.trim(),
    models
  };
  const out = $('pOut');
  const j = await requestAdvice(endpoint, body, {
    key: $('pKey').value.trim(),
    selected: $('pUrl').value,
    remember: $('pKeep').checked,
    isCurrent: () => P.url === endpoint,
    update(seconds) {
      out.innerHTML = `<p class="hint">Thinking… ${seconds} s${prov === 'local' ? ' (the local model is slow: ~15 min)' : ''}</p>`;
    }
  });
  policyShow(j);
}

function policyShow(j) {
  const who =
    {
      claude: `Claude (${j.model})`,
      local: `local model (${(j.model || '').replace('local:', '')})`,
      rules: 'rules (no AI)'
    }[j.source] || j.source;
  const pr = { now: 'crit', soon: '', later: '' };
  $('pOut').innerHTML =
    `<p style="margin:8px 0"><span class="tag data">${esc(who)}</span>${j.cached ? ' <span class="tag">cached</span>' : ''}</p>` +
    (j.ai_rejected
      ? `<p class="hint err">AI answer not used: ${esc(j.ai_rejected.reason)}${j.ai_rejected.problems ? ' (' + j.ai_rejected.problems.map(esc).join('; ') + ')' : ''}. Showing the rule-based advice.</p>`
      : '') +
    `<p style="font-size:14px">${esc(j.summary)}</p>` +
    `<ol class="safe">${(j.recommendations || [])
      .map(
        (
          r
        ) => `<li><span class="n ${pr[r.priority] ?? ''}">${esc(r.rank)}</span><span><b>${esc(r.title)}</b> <span class="tag">${esc(r.priority)}</span>${r.horizon ? ` <span class="hint">${esc(r.horizon)} term · ${esc(r.pillar || '')}</span>` : ''}<br>${esc(r.why)}
      <details><summary class="hint" style="cursor:pointer">What and why (2021)</summary><p class="hint">${esc(r.what)}</p><p class="hint">2021: ${esc(r.lesson_2021)}</p>
      <p class="hint">Model facts: ${(r.evidence || []).map((e) => `${esc(e.text)} = ${val(e.value)} <code>${esc(e.id || '')}</code>`).join(' · ') || '–'}</p><p class="hint">Source: ${esc(r.source)}</p></details></span></li>`
      )
      .join('')}</ol>` +
    (j.unknowns?.length
      ? `<h3>What the models don't tell</h3><ul>${j.unknowns.map((u) => `<li class="hint">${esc(u)}</li>`).join('')}</ul>`
      : '') +
    (j.facts?.length
      ? `<details><summary class="hint" style="cursor:pointer">All ${j.facts.length} model facts sent${j.inputs ? ' (from ' + j.inputs.map(esc).join(', ') + ')' : ''}</summary>
      <div class="apiScroll"><table class="apiT"><tr><th>Fact</th><th>Value</th><th>id</th></tr>${j.facts.map((f) => `<tr><td>${esc(f.text)}</td><td>${val(f.value)}</td><td><code>${esc(f.id)}</code></td></tr>`).join('')}</table></div></details>`
      : '') +
    (j.rules_triggered?.length
      ? `<details><summary class="hint" style="cursor:pointer">Rules that fired (${j.rules_triggered.length})</summary><ul>${j.rules_triggered
          .map(
            (t) =>
              `<li class="hint"><b>${esc(P.cat?.find((p) => p.id === t.policy_id)?.title || t.policy_id)}</b> · score ${val(t.score)}: ${(t.reasons || []).map(esc).join('; ')}</li>`
          )
          .join('')}</ul></details>`
      : '') +
    (j.model_caveats?.length
      ? `<details><summary class="hint" style="cursor:pointer">Model limits (${j.model_caveats.length})</summary><ul>${j.model_caveats.map((c) => `<li class="hint">${esc(c)}</li>`).join('')}</ul></details>`
      : '') +
    `<p class="hint">${esc(j.disclaimer || '')}</p>`;
}
const val = (v) => (typeof v === 'number' ? fmtFull(v) : esc(v));

function restorePolicyKey() {
  const { key, keep } = savedPolicyCredential(P.url);
  $('pKey').value = key;
  $('pKeep').checked = keep;
}

// called from apiShow / after each model run so the "Uses:" line stays current
function policyInit() {
  policyConnect();
}

export function bindPolicyPanel() {
  $('pUrl').value = P.url;

  restorePolicyKey();

  $('pGo').onclick = () => {
    const next = ServiceEndpoints.baseUrl($('pUrl').value.trim());
    if (!next) {
      $('pState').textContent =
        'Enter an HTTP or HTTPS service address without credentials or a query string.';
      return;
    }
    if (next !== P.url) {
      P.url = next;
      P.health = null;
      restorePolicyKey();
    }
    $('pUrl').value = P.url;
    store.set('fse-policy', P.url, true);
    policyConnect();
  };

  $('pProv').onchange = policyForm;

  $('pForget').onclick = () => {
    forgetPolicyCredential(P.url);
    $('pKey').value = '';
    $('pKeep').checked = false;
  };

  $('pRun').onclick = (e) => run(e.target, $('pOut'), policyAdvise);

  $('pAll').onclick = (e) => run(e.target, $('pOut'), () => policyAll(e.target));
}

export { policyForm, policyInit };
