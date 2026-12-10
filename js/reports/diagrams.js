import { activeDataset, viewerState, isDemo, selectedReturnPeriod } from '../app/state.js';
import { chartData } from './chart-data.js';
import { DIAGS, drawDList } from './diagram-list.js';
import { mapFigure } from './figures.js';
import { buildSvg } from './svg.js';
import { Csv } from '../shared/csv.js';
import { $, toast } from '../ui/dom.js';

let current = null;

function drawDiagram() {
  if (!activeDataset) return;
  drawDList();
  const d = DIAGS.find((x) => x.k === viewerState.diag);
  $('stageTitle').textContent = d.t;
  $('metricSeg').hidden = !d.metric;
  current = chartData();
  $('dlCsv').hidden = !current.csv;
  if (current.kind === 'img') {
    $('chartbox').innerHTML = '<p class="hint">Drawing the map…</p>';
    const want = viewerState.diag;
    mapFigure(want).then((f) => {
      if (viewerState.diag !== want) return;
      Object.assign(current, f);
      $('chartbox').innerHTML = buildSvg(current);
    });
    return;
  }
  $('chartbox').innerHTML = buildSvg(current);
}
const fileBase = () =>
  `flood-${viewerState.diag}${DIAGS.find((x) => x.k === viewerState.diag).metric ? '-' + viewerState.metric : ''}${viewerState.diag === 'depth' ? '-rp' + selectedReturnPeriod() : ''}${isDemo ? '-DEMO' : ''}`;
async function saveFile(filename, data) {
  try {
    if (window.claude?.use) {
      const dl = await window.claude.use('downloads');
      if (dl) {
        await dl.save({ filename, data });
        toast('Saved ' + filename);
        return;
      }
    }
  } catch (e) {
    if (e?.code === 'declined') {
      toast('Download cancelled');
      return;
    }
    if (e?.code === 'rate_limited') {
      toast('A download is already waiting for your OK');
      return;
    }
  }
  const blob = data instanceof Blob ? data : new Blob([data], { type: 'application/octet-stream' }),
    a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  toast('Downloading ' + filename);
}

export function bindReportsDiagrams() {
  $('dlSvg').onclick = () => saveFile(fileBase() + '.svg', buildSvg(current));

  $('dlCsv').onclick = () => saveFile(fileBase() + '.csv', Csv.encode(current.csv));

  $('dlPng').onclick = () => {
    const svg = buildSvg(current),
      img = new Image(),
      m = svg.match(/viewBox="0 0 (\d+) (\d+)"/),
      W = +m[1],
      H = +m[2];
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = W * 2;
      cv.height = H * 2;
      const g = cv.getContext('2d');
      g.scale(2, 2);
      g.drawImage(img, 0, 0);
      cv.toBlob(
        (b) => (b ? saveFile(fileBase() + '.png', b) : toast('Could not make the image')),
        'image/png'
      );
    };
    img.onerror = () => toast('Could not make the image');
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  };
}

export { drawDiagram, saveFile };
