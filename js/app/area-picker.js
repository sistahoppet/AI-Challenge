import { activeDataset, activeStudy, isDemo, selectedReturnPeriod } from './state.js';
import { SERVER_AOI, studies } from '../data/data-loader.js';
import { cityBox, map } from '../map/map.js';
import { townIndex } from '../reports/metrics.js';
import { aoiList, aoiName } from '../services/server-areas.js';
import { bboxOf } from '../shared/geometry.js';
import { esc, fmt } from '../shared/utils.js';
import { metresPerLongitudeDegree } from '../shared/geography.js';
import { $, toast } from '../ui/dom.js';

// Select a dataset or focus on a town while keeping the full valley simulation active.
async function drawCities() {
  const sel = $('citySel');
  sel.hidden = !activeDataset || isDemo;
  if (sel.hidden) return;
  // Registry and service results can arrive after another dataset has taken over.
  const dataset = activeDataset;
  const ti = townIndex(),
    r = activeDataset.zoneRule?.mid || selectedReturnPeriod(),
    n = (activeDataset.towns || []).map(() => 0);
  if (ti)
    activeDataset.cells.forEach((c, i) => {
      if (c.depth[r] > 0.01) n[ti[i]] += c.pop;
    });
  const towns = activeDataset.towns
    .map((t, i) => ({ t, i, n: n[i] }))
    .filter((x) => x.t.cls !== 'hamlet')
    .sort((a, b) => b.n - a.n || a.t.name.localeCompare(b.t.name));
  const [areas, aois] = await Promise.all([studies(), aoiList()]);
  if (activeDataset !== dataset) return;
  const here = activeStudy.server ? null : areas.find((x) => x.dir === activeStudy.dir);
  sel.innerHTML =
    `<option value="">${esc(activeStudy.server ? activeStudy.name : here?.name || 'Whole area')}</option>` +
    `<optgroup label="Areas with full detail (buildings, roads, shelters)">${areas
      .filter((x) => x !== here)
      .map((x) => `<option value="a${esc(x.dir || '')}">${esc(x.name)}</option>`)
      .join('')}</optgroup>` +
    (aois.length
      ? `<optgroup label="All July 2021 mapped areas · team server (people affected in 2021)">${aois
          .filter((a) => a.code !== SERVER_AOI)
          .map(
            (a) =>
              `<option value="s${esc(a.code)}">${esc(a.country)} · ${aoiName(a.code) ? esc(aoiName(a.code)) + ' · ' : ''}${esc(a.code.replace(/_/g, ' '))} · ${fmt(a.affected)}</option>`
          )
          .join('')}</optgroup>`
      : '') +
    (towns.length
      ? `<optgroup label="Zoom to a town (residents in water at 1-in-${r})">${towns.map((x) => `<option value="t${x.i}">${esc(x.t.name)} · ${fmt(x.n)}</option>`).join('')}</optgroup>`
      : '');
}

export function bindAreaPicker() {
  $('citySel').onchange = (e) => {
    const v = e.target.value,
      q = new URLSearchParams(location.search);
    if (v[0] === 'a') {
      q.delete('aoi');
      v.length > 1 ? q.set('area', v.slice(1)) : q.delete('area');
      location.search = q.toString();
      return;
    }
    if (v[0] === 's') {
      q.delete('area');
      q.set('aoi', v.slice(1));
      location.search = q.toString();
      return;
    }
    if (!v) {
      cityBox();
      map.fitBounds(activeDataset.bbox, { padding: 30 });
      return;
    }
    const ti = townIndex(),
      k = +v.slice(1),
      pts = activeDataset.cells.filter((c, i) => ti[i] === k && c.pop > 0).map((c) => c.c);
    if (!pts.length) pts.push(activeDataset.towns[k].c);
    const b = bboxOf([pts]),
      px = 600 / metresPerLongitudeDegree(b[1]),
      py = 600 / 110540,
      box = [b[0] - px, b[1] - py, b[2] + px, b[3] + py]; // the town's populated cells + 600 m
    cityBox(box);
    map.fitBounds(box, { padding: 30, duration: 900 });
    toast(
      `${activeDataset.towns[k].name}: the simulation still covers the whole area (water comes from upstream)`
    );
  };
}

export { drawCities };
