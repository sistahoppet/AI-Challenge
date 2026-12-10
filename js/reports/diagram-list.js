import { viewerState } from '../app/state.js';
import { drawDiagram } from './diagrams.js';
import { $ } from '../ui/dom.js';

// Diagram catalogue. Keys identify chart builders and download formats in the diagram studio.
const DIAGS = [
  {
    g: 'Results',
    k: 'size',
    t: 'People & buildings per flood size',
    s: 'How exposure grows from frequent to extreme floods, with the real 2021 flood for reference.',
    metric: true
  },
  {
    g: 'Results',
    k: 'depth',
    t: 'How deep is the water?',
    s: 'People or buildings by water depth, for the flood size you picked.',
    metric: true
  },
  {
    g: 'Results',
    k: 'zones',
    t: 'Safety zones share',
    s: 'Share of residents and buildings in red, yellow and green zones.',
    metric: false
  },
  {
    g: 'Results',
    k: 'scen',
    t: 'Risk comparison: drains and soil',
    s: 'Residents in the water for your rain with different drainage and soil soaking.',
    metric: false
  },
  {
    g: 'Results',
    k: 'agree',
    t: 'Predicted vs observed (2021)',
    s: 'Area flooded in both, only on the hazard map, or only in the 2021 satellite outline.',
    metric: false
  },
  {
    g: 'Over time',
    k: 'rainT',
    t: 'Rainfall vs time (July 2021)',
    s: 'Daily and 48-hour catchment rain, with the 1-in-10/100/500 rain levels.',
    metric: false
  },
  {
    g: 'Over time',
    k: 'depthT',
    t: 'Water depth vs time at a place',
    s: 'At the last place you clicked (or the most populated flooded spot), per flood size.',
    metric: false
  },
  {
    g: 'Over time',
    k: 'areaT',
    t: 'Flooded area vs time',
    s: 'How the area under water grows and shrinks during the event, per flood size.',
    metric: false
  },
  {
    g: 'Maps',
    k: 'mhaz',
    t: 'Flood hazard map',
    s: 'Red / yellow / green safety zones over the real map.',
    metric: false
  },
  {
    g: 'Maps',
    k: 'mheat',
    t: 'Water depth heatmap',
    s: 'Water depth at the peak of the flood size you picked.',
    metric: false
  },
  {
    g: 'Maps',
    k: 'mprog',
    t: 'Flood progression',
    s: 'Three moments: early, rising, peak.',
    metric: false
  },
  {
    g: 'Maps',
    k: 'mevac',
    t: 'Evacuation route map',
    s: 'Closed roads, shelters, evacuation routes and groups.',
    metric: false
  },
  {
    g: 'Costs',
    k: 'costItems',
    t: 'Cost of this flood, item by item',
    s: 'Damage to homes, businesses, roads, and response costs (2022 €).',
    metric: false
  },
  {
    g: 'Costs',
    k: 'costRP',
    t: 'Damage per flood size',
    s: 'Direct damage for each flood size, with the average per year (AAL).',
    metric: false
  },
  {
    g: 'Costs',
    k: 'costCurves',
    t: 'Depth–damage curves used',
    s: 'Share of value lost by water depth (JRC 2017, Europe).',
    metric: false
  },
  {
    g: 'Policy framework',
    k: 'fwArch',
    t: 'Five modules and what the app covers',
    s: 'Architecture of the AI-assisted crisis management framework.',
    metric: false
  },
  {
    g: 'Policy framework',
    k: 'fwMethods',
    t: 'Review of the calculation methods',
    s: 'Which formulas are supported and what replaces the rest.',
    metric: false
  },
  {
    g: 'Policy framework',
    k: 'fwStages',
    t: 'Framework stages and status in the app',
    s: '8 stages, methods, references, and what is built.',
    metric: false
  },
  {
    g: 'Policy framework',
    k: 'fwClear',
    t: 'Evacuation clearance time',
    s: 'Mobilisation + travel + delay vs time before the water arrives (real routes).',
    metric: false
  },
  {
    g: 'Policy framework',
    k: 'fwG6',
    t: 'Safe evacuation coverage (inspired by UNDRR G-6)',
    s: 'Share of at-risk residents protected, per flood size.',
    metric: false
  },
  {
    g: 'Policy framework',
    k: 'fwAAL',
    t: 'Risk curve (AAL logic)',
    s: 'Residents in flooded areas vs yearly chance (real data).',
    metric: false
  },
  {
    g: 'Policy framework',
    k: 'fwCost',
    t: 'Cost–loss model (ECMWF)',
    s: 'When acting is worth it: p* = C / L (hypothetical €).',
    metric: false
  },
  {
    g: 'Policy framework',
    k: 'fwBCR',
    t: 'Benefit–cost ratio',
    s: 'Avoided damage vs cost (hypothetical €).',
    metric: false
  },
  {
    g: 'Policy framework',
    k: 'fwFill',
    t: 'Fill rate of emergency teams',
    s: 'Requests for help that get a team, nearest vs priority.',
    metric: false
  }
];
function drawDList() {
  let g = '';
  $('dlist').innerHTML = DIAGS.map(
    (d) =>
      (d.g !== g ? `<div class="dg">${(g = d.g)}</div>` : '') +
      `<button data-k="${d.k}" aria-pressed="${viewerState.diag === d.k}"><b>${d.t}</b><span>${d.s}</span></button>`
  ).join('');
}

export function bindReportsDiagramList() {
  $('dlist').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    viewerState.diag = b.dataset.k;
    drawDList();
    drawDiagram();
  };

  $('metricSeg').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    viewerState.metric = b.dataset.m;
    $('metricSeg')
      .querySelectorAll('button')
      .forEach((x) => x.setAttribute('aria-pressed', x === b));
    drawDiagram();
  };
}

export { DIAGS, drawDList };
