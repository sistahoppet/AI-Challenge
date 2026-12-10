import { activeDataset } from '../app/state.js';
import { kindName, placesData } from '../map/places.js';
import { TravelThresholds } from '../config/model-settings.js';
import { roadGraph } from './network.js';
import { pickShelters, shelterCandidates } from './shelter-candidates.js';
import { makePlan, tsCache } from './evac.js';
import { RS } from './response.js';

// Prepare selected shelters and their capacities for the current study.

/* ---------- choices (shelter capacity, speed and warning time are user assumptions, not data) ---------- */
const evacuationState = {
  shelters: [],
  who: 'water',
  cap: 0,
  speed: 4,
  lead: 3,
  adding: false,
  plan: null,
  walkers: []
};
// start from real buildings (schools, sports halls…) when the places file is loaded, else from the safest grid spots
function evacReset() {
  RS.out = null;
  RS.cmp = null;
  for (const k in tsCache) delete tsCache[k];
  const graph = activeDataset.places?.length
    ? roadGraph(activeDataset.rps.at(-1), 'car', TravelThresholds.carDepth)
    : null;
  const sc = shelterCandidates(activeDataset, graph);
  evacuationState.cands = sc.list;
  evacuationState.out = sc.out;
  const real = pickShelters(sc.list, 8, evacuationState.cap);
  evacuationState.shelters = real.length
    ? real.map(asShelter)
    : activeDataset.safe.map((s, k) => ({
        c: s.c,
        auto: true,
        name: `Safe place ${k + 1}`,
        cap: null,
        demo: true,
        stay: 'overnight',
        desc: `${s.b} buildings · ${Math.round(s.dmin)} m from flood water`
      }));
  placesData();
  makePlan();
} // map colours: sites with capacity to be checked
const asShelter = (p) => ({
  ...p,
  auto: true,
  src: p,
  name: p.name || kindName(p.kind),
  cap: p.cap || null,
  capSrc: p.capSrc
});
const capOf = (k) => {
  const s = evacuationState.shelters[k];
  return (
    s.userCap ??
    s.cap ??
    (s.demo ? evacuationState.cap || 500 : s.stay === 'assembly' ? 0 : evacuationState.cap)
  );
}; // set by hand > floor area > 'places when size unknown' (default 0 = not counted; demo data only: 500)

export { evacuationState, asShelter, capOf, evacReset };
