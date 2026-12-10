import {
  distanceMetres,
  metresPerLongitudeDegree,
  METRES_PER_LATITUDE_DEGREE
} from '../shared/geography.js';

/** @typedef {import('../shared/geography.js').Position} Position */
/**
 * Immutable node positions and adjacency lists. Each list alternates neighbour
 * indices and non-negative edge costs.
 * @typedef {{ pts: readonly Position[], adj: readonly (readonly number[])[] }} RoadGraph
 */

const BUCKET_DEGREES = 0.0025;
const MAX_SEARCH_RINGS = 60;
const MAIN_NETWORK_MIN_NODES = 100;
const NETWORK_SNAP_METRES = 300;

/** @type {WeakMap<RoadGraph, Map<string, number[]>>} */
const spatialIndexes = new WeakMap();
/** @type {WeakMap<RoadGraph, Int32Array>} */
const connectedSizes = new WeakMap();

/** @param {number} column @param {number} row */
const bucketKey = (column, row) => column + ':' + row;

/** @param {RoadGraph} graph */
function nodeBuckets(graph) {
  const cached = spatialIndexes.get(graph);
  if (cached) return cached;
  /** @type {Map<string, number[]>} */
  const buckets = new Map();
  graph.pts.forEach(([lon, lat], index) => {
    const key = bucketKey(Math.floor(lon / BUCKET_DEGREES), Math.floor(lat / BUCKET_DEGREES));
    const bucket = buckets.get(key);
    if (bucket) bucket.push(index);
    else buckets.set(key, [index]);
  });
  spatialIndexes.set(graph, buckets);
  return buckets;
}

// Return -1 for an empty graph or when no node is found within the search rings.
/** @param {RoadGraph} graph @param {Position} point */
function nearestNode(graph, point) {
  if (!graph.pts.length) return -1;
  const buckets = nodeBuckets(graph);
  const centerX = Math.floor(point[0] / BUCKET_DEGREES);
  const centerY = Math.floor(point[1] / BUCKET_DEGREES);
  const metresPerBucket =
    BUCKET_DEGREES * Math.min(metresPerLongitudeDegree(point[1]), METRES_PER_LATITUDE_DEGREE);
  let nearest = -1;
  let bestDistance = Infinity;

  /** @param {number} col @param {number} row */
  const inspect = (col, row) => {
    for (const index of buckets.get(bucketKey(col, row)) ?? []) {
      const distance = distanceMetres(point, graph.pts[index]);
      if (distance < bestDistance) {
        bestDistance = distance;
        nearest = index;
      }
    }
  };

  // Visit only the new perimeter. Column-major order preserves ties.
  for (let radius = 0; radius < MAX_SEARCH_RINGS; radius++) {
    const left = centerX - radius,
      right = centerX + radius;
    const bottom = centerY - radius,
      top = centerY + radius;
    for (let col = left; col <= right; col++) {
      if (col === left || col === right) {
        for (let row = bottom; row <= top; row++) inspect(col, row);
      } else {
        inspect(col, bottom);
        inspect(col, top);
      }
    }
    if (nearest >= 0 && bestDistance < radius * metresPerBucket) break;
  }

  if (nearest < 0) return nearest;
  const component = componentSizes(graph);
  if (component[nearest] >= MAIN_NETWORK_MIN_NODES) return nearest;
  // A tile-edge fragment or short driveway may end immediately. Prefer the
  // main network only when a connected node is close enough to walk to.
  let connectedDistance = NETWORK_SNAP_METRES;
  for (let col = centerX - 2; col <= centerX + 2; col++)
    for (let row = centerY - 2; row <= centerY + 2; row++)
      for (const index of buckets.get(bucketKey(col, row)) ?? []) {
        if (component[index] < MAIN_NETWORK_MIN_NODES) continue;
        const distance = distanceMetres(point, graph.pts[index]);
        if (distance < connectedDistance) {
          connectedDistance = distance;
          nearest = index;
        }
      }
  return nearest;
}

/** @param {RoadGraph} graph */
function componentSizes(graph) {
  const cached = connectedSizes.get(graph);
  if (cached) return cached;
  const component = new Int32Array(graph.pts.length).fill(-1);
  /** @type {number[]} */
  const sizes = [];
  for (let origin = 0; origin < component.length; origin++) {
    if (component[origin] >= 0) continue;
    const stack = [origin];
    component[origin] = sizes.length;
    let size = 0;
    while (stack.length) {
      const node = stack[stack.length - 1];
      stack.length--;
      size++;
      const edges = graph.adj[node];
      for (let index = 0; index < edges.length; index += 2) {
        const neighbour = edges[index];
        if (component[neighbour] !== -1) continue;
        component[neighbour] = sizes.length;
        stack.push(neighbour);
      }
    }
    sizes.push(size);
  }
  const sizeByNode = Int32Array.from(component, (index) => sizes[index]);
  connectedSizes.set(graph, sizeByNode);
  return sizeByNode;
}

/** @param {RoadGraph} graph @param {number} source */
function shortestPaths(graph, source) {
  const size = graph.pts.length;
  const dist = new Float64Array(size).fill(Infinity);
  const prev = new Int32Array(size).fill(-1);
  /** @type {number[]} */
  const costs = [];
  /** @type {number[]} */
  const nodes = [];

  // A binary min-heap stores candidate paths. Predecessors reconstruct routes.
  /** @param {number} cost @param {number} node */
  const push = (cost, node) => {
    let index = costs.length;
    costs.push(cost);
    nodes.push(node);
    while (index) {
      const parent = (index - 1) >> 1;
      if (costs[parent] <= cost) break;
      costs[index] = costs[parent];
      nodes[index] = nodes[parent];
      index = parent;
    }
    costs[index] = cost;
    nodes[index] = node;
  };
  const pop = () => {
    const node = nodes[0];
    const last = costs.length - 1;
    const cost = costs[last];
    const lastNode = nodes[last];
    costs.length = nodes.length = last;
    if (last === 0) return node;
    let index = 0;
    for (;;) {
      let child = 2 * index + 1;
      if (child >= costs.length) break;
      if (child + 1 < costs.length && costs[child + 1] < costs[child]) child++;
      if (costs[child] >= cost) break;
      costs[index] = costs[child];
      nodes[index] = nodes[child];
      index = child;
    }
    costs[index] = cost;
    nodes[index] = lastNode;
    return node;
  };

  if (!Number.isInteger(source) || source < 0 || source >= size) return { dist, prev };
  dist[source] = 0;
  push(0, source);
  while (costs.length) {
    const currentCost = costs[0];
    const current = pop();
    if (currentCost > dist[current]) continue;
    const edges = graph.adj[current];
    for (let index = 0; index < edges.length; index += 2) {
      const neighbour = edges[index];
      const candidate = currentCost + edges[index + 1];
      if (!(candidate < dist[neighbour])) continue;
      dist[neighbour] = candidate;
      prev[neighbour] = current;
      push(candidate, neighbour);
    }
  }
  return { dist, prev };
}

const Routing = { nearestNode, componentSizes, shortestPaths };
export { Routing };
