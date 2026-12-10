import { PARAMS, setParameters } from '../config/parameter-registry.js';
import { DrillSettings, TravelThresholds } from '../config/model-settings.js';
import { frameworkSettings } from '../reports/framework.js';
import { drillState, referenceDrillSettings } from '../simulation/drill-preparation.js';
import { impactSettings } from '../simulation/impact.js';
import { scenarioSettings } from '../simulation/scenario.js';
import { evacuationState } from '../simulation/shelters.js';
import { $ } from '../ui/dom.js';

// Apply the study's parameters to model settings and the visible form.
function applyParams(P) {
  setParameters(P);
  const set = (k, f) => {
    const v = PARAMS[k]?.value;
    if (v != null && isFinite(+v)) f(+v);
  };
  set('comply', (x) => (drillState.comply = x));
  set('doorBoost', (x) => (DrillSettings.doorBoost = x / 100));
  set('mob', (x) => (frameworkSettings.mob = x));
  set('delay', (x) => (frameworkSettings.delay = x));
  set('speedCar', (x) => (evacuationState.speed = x));
  set('carDepth', (x) => (TravelThresholds.carDepth = x));
  set('footDepth', (x) => (TravelThresholds.footDepth = x));
  set('leadMin', (x) => (scenarioSettings.leadMin = x));
  set('squeeze', (x) => (DrillSettings.squeeze = x / 100));
  set('rescueRate', (x) => (drillState.rescue = x));
  set('rescueMob', (x) => (DrillSettings.rescueMobilization = x));
  set('nationalX', (x) => (DrillSettings.supportMultiplier = x));
  set('shelterShare', (x) => (drillState.share = x));
  set('storey', (x) => (DrillSettings.storeyHeight = x));
  ['R0', 'Q0', 'R1', 'Q1', 'T0', 'T1', 'C', 'D0', 'D1'].forEach((k) =>
    set(k, (x) => (impactSettings[k] = x))
  );
  Object.assign(referenceDrillSettings, {
    comply: drillState.comply,
    rescue: drillState.rescue,
    lead: scenarioSettings.leadMin,
    mob: frameworkSettings.mob,
    delay: frameworkSettings.delay,
    speed: evacuationState.speed
  });
  const inp = {
    'sc-leadMin': scenarioSettings.leadMin,
    'fw-mob': frameworkSettings.mob,
    'fw-delay': frameworkSettings.delay,
    evSpeedMs: evacuationState.speed,
    'sf-car': TravelThresholds.carDepth,
    'sf-foot': TravelThresholds.footDepth
  };
  for (const id in inp) if ($(id)) $(id).value = inp[id];
  document
    .querySelectorAll('#impIn [data-im]')
    .forEach((i) => (i.value = impactSettings[i.dataset.im]));
}

export { applyParams };
