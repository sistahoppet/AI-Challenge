// Approximate local WGS84 distances and interpolate over route geometry in metres.
/** @typedef {readonly number[]} Position Longitude, latitude and optional extra ordinates. */
/** @typedef {{pts: readonly Position[], cum: number[], len: number}} RouteLine */
const LONGITUDE_METRES_AT_EQUATOR = 111320;
const METRES_PER_LATITUDE_DEGREE = 110540;

/** @param {number} latitude Degrees north. */
const metresPerLongitudeDegree = (latitude) =>
  LONGITUDE_METRES_AT_EQUATOR * Math.cos((latitude * Math.PI) / 180);

/** @param {Position} from @param {Position} to */
function distanceMetres(from, to) {
  return Math.hypot(
    (from[0] - to[0]) * metresPerLongitudeDegree(from[1]),
    (from[1] - to[1]) * METRES_PER_LATITUDE_DEGREE
  );
}

/** @param {Position} point */
const roadNodeKey = (point) => point[0].toFixed(5) + ',' + point[1].toFixed(5);

/** @template {Position} Point @param {readonly Point[]} points */
function prepareRouteLine(points) {
  const cumulativeMetres = [0];
  for (let index = 1; index < points.length; index++)
    cumulativeMetres.push(
      cumulativeMetres[index - 1] + distanceMetres(points[index - 1], points[index])
    );
  return { pts: points, cum: cumulativeMetres, len: cumulativeMetres.at(-1) ?? 0 };
}

/** @param {RouteLine} line @param {number} metres */
function pointAlongRoute(line, metres) {
  if (line.pts.length === 1) return [line.pts[0][0], line.pts[0][1]];
  let end = 1;
  while (end < line.cum.length - 1 && line.cum[end] < metres) end++;
  const startPoint = line.pts[end - 1];
  const endPoint = line.pts[end];
  const portion = (metres - line.cum[end - 1]) / (line.cum[end] - line.cum[end - 1] || 1);
  return [
    startPoint[0] + (endPoint[0] - startPoint[0]) * portion,
    startPoint[1] + (endPoint[1] - startPoint[1]) * portion
  ];
}

export {
  METRES_PER_LATITUDE_DEGREE,
  metresPerLongitudeDegree,
  pointAlongRoute,
  roadNodeKey,
  distanceMetres,
  prepareRouteLine
};
