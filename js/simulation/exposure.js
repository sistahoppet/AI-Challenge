import { WET_DEPTH_METRES } from '../config/depth.js';
/**
 * Building exposure uses the containing cell's depth. Building counts are
 * indexed at dataset preparation, so playback only needs one pass over cells.
 * Class areas use square metres, while the top-level area is in square kilometres.
 * @template {{pop:number, area:number, buildingCount:number}} Cell
 * @param {Cell[]} cells
 * @param {(cell:Cell)=>number} depthOf
 * @param {(depth:number)=>number} depthClass
 */
function summarizeExposure(cells, depthOf, depthClass) {
  const cc = Array.from({ length: 3 }, () => ({ people: 0, bld: 0, area: 0 }));
  let people = 0,
    bld = 0,
    area = 0;
  for (const cell of cells) {
    const depth = depthOf(cell);
    if (depth <= WET_DEPTH_METRES) continue;
    const group = cc[depthClass(depth)];
    group.people += cell.pop;
    group.bld += cell.buildingCount;
    group.area += cell.area;
    people += cell.pop;
    bld += cell.buildingCount;
    area += cell.area;
  }
  return { people, bld, area: area / 1e6, cc };
}

export { summarizeExposure };
