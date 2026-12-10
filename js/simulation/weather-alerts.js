// Warning thresholds have a separate set of return periods from the map layers.
const WARNING_PERIODS = [10, 100, 500];

/**
 * @param {number|null} measurement
 * @param {{q: Record<number, number>}|null} levels
 */
function exceededWarningPeriod(measurement, levels) {
  if (!levels || measurement == null) return null;
  let period = null;
  for (const candidate of WARNING_PERIODS)
    if (measurement >= levels.q[candidate]) period = candidate;
  return period;
}

/** @param {number[]} periods Ascending mapped return periods.
 * @param {number|null} warningPeriod
 */
function mapIndexForPeriod(periods, warningPeriod) {
  if (!warningPeriod) return null;
  for (let index = periods.length - 1; index >= 0; index--)
    if (periods[index] <= warningPeriod) return index;
  return null;
}

export { exceededWarningPeriod, mapIndexForPeriod };
