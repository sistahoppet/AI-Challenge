// Count cohort states and distribute the rescue queue at one event time.
/** @typedef {'home'|'walk'|'shel'|'away'|'up'|'trap'|'stuck'|'noplace'} CohortState */
/** @typedef {readonly [number, CohortState|'wet', ...unknown[]]} TimelineSegment */
/**
 * @typedef {{
 *   n:number,
 *   up?:number,
 *   g?:{up:number},
 *   segs:readonly [TimelineSegment, ...TimelineSegment[]]
 * }} Cohort
 */
/** @typedef {{co:readonly Cohort[], R:readonly number[], tStart:number, step:number}} DrillTimeline */

/** @param {Cohort} cohort @param {number} minute */
function segAt(cohort, minute) {
  let current = cohort.segs[0];
  for (const segment of cohort.segs) {
    if (segment[0] > minute) break;
    current = segment;
  }
  return current;
}

/** @param {DrillTimeline} run @param {number} minute */
function countAt(run, minute) {
  const counts = {
    home: 0,
    walk: 0,
    shel: 0,
    away: 0,
    up: 0,
    trap: 0,
    stuck: 0,
    noplace: 0,
    resc: 0,
    danger: 0
  };
  for (const cohort of run.co) {
    const [, state] = segAt(cohort, minute);
    if (state !== 'wet') {
      counts[state] += cohort.n;
      continue;
    }
    const upstairs = cohort.up ?? cohort.g?.up ?? 0;
    counts.up += cohort.n * upstairs;
    counts.trap += cohort.n * (1 - upstairs);
  }
  // The rescue curve is cumulative and sampled at regular event-minute intervals.
  const rescueIndex = Math.max(
    0,
    Math.min(run.R.length - 1, Math.floor((minute - run.tStart) / run.step))
  );
  const rescued = run.R[rescueIndex] || 0;
  const atRisk = counts.trap + counts.stuck;
  const remainingFraction = atRisk > 0 ? Math.max(0, 1 - rescued / atRisk) : 1;
  counts.resc = Math.min(atRisk, rescued);
  counts.trap *= remainingFraction;
  counts.stuck *= remainingFraction;
  counts.danger = counts.trap + counts.stuck;
  return counts;
}

export { countAt, segAt };
