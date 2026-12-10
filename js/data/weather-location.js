// Resolve both weather panels from the active dataset's metadata and WGS84 bounds.
/** @typedef {[number, number]} WeatherPoint */
/** @typedef {[number, number, number, number]} StudyBounds */
/** @typedef {{dir?: string, gauge?: string, gaugeAt?: WeatherPoint, rainPoints?: WeatherPoint[]}} WeatherStudy */
const WeatherLocation = (() => {
  /** @type {WeatherPoint[]} */
  const vesdreRain = [
    [6.05, 50.52],
    [5.95, 50.6],
    [5.86, 50.59],
    [5.8, 50.57]
  ];
  /** @type {WeatherPoint} */
  const vesdreGauge = [5.807, 50.567];

  /** @param {unknown} value @returns {value is WeatherPoint} */
  function isPoint(value) {
    return (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === 'number' &&
      Math.abs(value[0]) <= 180 &&
      typeof value[1] === 'number' &&
      Math.abs(value[1]) <= 90
    );
  }

  /**
   * Area corners sample the available map when the team has provided no catchment
   * points. The resulting average describes the mapped area.
   * @param {StudyBounds} bounds
   * @param {WeatherStudy} study
   */
  function resolve(bounds, study) {
    const [west, south, east, north] = bounds;
    /** @type {WeatherPoint} */
    const center = [(west + east) / 2, (south + north) / 2];
    const isVesdre = study.dir === '';
    const c = isPoint(study.gaugeAt) ? study.gaugeAt : isVesdre ? vesdreGauge : center;
    const name = study.gauge || (isVesdre ? 'Vesdre at Pepinster' : 'area centre');
    const hasRain =
      Array.isArray(study.rainPoints) &&
      study.rainPoints.length > 0 &&
      study.rainPoints.every(isPoint);
    /** @type {WeatherPoint[]} */
    const corners = [
      [west, south],
      [east, south],
      [west, north],
      [east, north]
    ];
    const rain = hasRain && study.rainPoints ? study.rainPoints : isVesdre ? vesdreRain : corners;
    return { name, c, rain, useAreaRain: !hasRain && !isVesdre };
  }

  return { resolve };
})();

export { WeatherLocation };
