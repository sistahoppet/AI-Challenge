// Scenario timing as fractions of the event. These values drive charts,
// per-cell calculations and the matching MapLibre paint expression.
const RISE_END = 0.45;
const PEAK_END = 0.6;
const RECESSION_LENGTH = 1 - PEAK_END;

/** @param {number} time Local event fraction after the arrival delay. */
function waterLevel(time) {
  if (time <= 0) return 0;
  if (time < RISE_END) return (1 - Math.cos((Math.PI * time) / RISE_END)) / 2;
  if (time < PEAK_END) return 1;
  return Math.max(0, 1 - (time - PEAK_END) / RECESSION_LENGTH);
}

/** @param {number} time Global event fraction. */
function floodPhase(time) {
  return time < RISE_END ? 0 : time < PEAK_END ? 1 : 2;
}

/** @param {number} levelFraction Target water level during the rise (0 through 1). */
function timeToWaterLevel(levelFraction) {
  return (RISE_END * Math.acos(1 - 2 * levelFraction)) / Math.PI;
}

/**
 * Calculate the first time a road is closed by water. Use Infinity when its
 * mapped peak never exceeds the limit, including an exact match.
 * @param {number} mappedDepth Peak depth at the road, in metres.
 * @param {number} channelDepth Peak depth of the nearby channel, in metres.
 * @param {number} delay Fraction of the event before water starts to rise.
 * @param {number} closureDepth Road closure threshold, in metres.
 * @param {number} initialDepth Channel water present at event start, in metres.
 * @returns {number} Event fraction measured from the start, or Infinity.
 */
function roadClosureTime(mappedDepth, channelDepth, delay, closureDepth, initialDepth) {
  if (!(mappedDepth > closureDepth) || !(channelDepth > 0)) return Infinity;
  const levelFraction = 1 - (mappedDepth - closureDepth) / channelDepth;
  if (initialDepth / channelDepth >= levelFraction) return 0;
  return delay + timeToWaterLevel(levelFraction);
}

export {
  RISE_END,
  PEAK_END,
  RECESSION_LENGTH,
  waterLevel,
  floodPhase,
  timeToWaterLevel,
  roadClosureTime
};
