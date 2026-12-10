// Field naming and depth bands shared by imports, exposure and display.
const RETURN_PERIOD_FIELD = /^depth_rp(\d+)$/i;
const WET_DEPTH_METRES = 0.01;
const KNEE_DEPTH_METRES = 0.5;
const HEAD_DEPTH_METRES = 1.5;

const DEPTH_BANDS = [
  { name: 'Ankle to knee (< 0.5 m)', v: '--w1' },
  { name: 'Knee to chest (0.5–1.5 m)', v: '--w2' },
  { name: 'Over head height (> 1.5 m)', v: '--w3' }
];
/** @param {number} depth Metres of water above ground. */
const depthBandIndex = (depth) =>
  depth < KNEE_DEPTH_METRES ? 0 : depth < HEAD_DEPTH_METRES ? 1 : 2;

export {
  DEPTH_BANDS,
  RETURN_PERIOD_FIELD,
  WET_DEPTH_METRES,
  KNEE_DEPTH_METRES,
  HEAD_DEPTH_METRES,
  depthBandIndex
};
