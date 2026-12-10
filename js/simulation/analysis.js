import { activeDataset } from '../app/state.js';
import { depthBandIndex } from '../config/depth.js';
import { summarizeExposure } from './exposure.js';
import { nowDepth } from './hydrology.js';

function exposure(period, atCurrentTime) {
  const depthOf = atCurrentTime ? (c) => nowDepth(c, period) : (c) => c.depth[period];
  return summarizeExposure(activeDataset.cells, depthOf, depthBandIndex);
}

let peakCache = {};
function resetExposureCache() {
  peakCache = {};
}

function peak(period) {
  if (peakCache[period]) return peakCache[period];
  if (period !== 'obs') return (peakCache[period] = exposure(period, false));
  let people = 0,
    area = 0;
  for (const cell of activeDataset.cells)
    if (cell.obs) {
      people += cell.pop;
      area += cell.area;
    }
  return (peakCache.obs = {
    people,
    bld: activeDataset.blds.filter((b) => b.obs).length,
    area: area / 1e6
  });
}
function sizeWord(r) {
  return r <= 30 ? 'Frequent' : r <= 150 ? 'Rare' : r <= 300 ? 'Very rare' : 'Extreme';
}
function chance(r) {
  const p = 100 / r;
  return p >= 1 ? `${Math.round(p)}%` : `${p.toFixed(1)}%`;
}

export { chance, exposure, peak, resetExposureCache, sizeWord };
