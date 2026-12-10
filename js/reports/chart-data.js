import { agreeStats } from '../app/panels.js';
import {
  activeDataset,
  viewerState,
  activeStudy,
  isDemo,
  selectedReturnPeriod
} from '../app/state.js';
import { DEPTH_BANDS } from '../config/depth.js';
import { cellAt } from '../map/roads.js';
import { AB } from '../map/places.js';
import { costChart } from './costs.js';
import { DIAGS } from './diagram-list.js';
import { fwChart } from './framework.js';
import { weatherState } from '../app/weather-session.js';
import { fmt } from '../shared/utils.js';
import { peak, sizeWord } from '../simulation/analysis.js';
import { nowDepth } from '../simulation/hydrology.js';
import { scenarioSettings, clock, effRain, exposureT, rainT } from '../simulation/scenario.js';
import { css } from '../ui/dom.js';

function chartData() {
  const M = viewerState.metric,
    ml = M === 'people' ? 'Residents' : 'Buildings',
    src = isDemo
      ? 'DEMO DATA (synthetic) — not real figures'
      : 'Sources: EFAS flood hazard maps, GHS-POP, GHS-OBAT, Copernicus EMS (EMSR517/518/520)';
  if (viewerState.diag === 'size') {
    const rows = activeDataset.rps.map((r) => ({
      label: `${sizeWord(r)} (1-in-${r})`,
      value: peak(r)[M],
      color: css('--c-mod')
    }));
    if (activeDataset.hasObs)
      rows.push({ label: 'Real flood, July 2021', value: peak('obs')[M], color: css('--c-obs') });
    return {
      kind: 'bar',
      title: `${ml} in flooded areas, by flood size`,
      sub: 'At peak water level. 2021 = inside the satellite flood outline.',
      rows,
      src,
      csv: [
        ['flood_size', 'return_period_years', 'residents', 'buildings', 'area_km2'],
        ...activeDataset.rps.map((r) => [
          sizeWord(r),
          r,
          Math.round(peak(r).people),
          peak(r).bld,
          peak(r).area.toFixed(3)
        ]),
        ...(activeDataset.hasObs
          ? [
              [
                'July 2021 observed',
                '',
                Math.round(peak('obs').people),
                peak('obs').bld,
                peak('obs').area.toFixed(3)
              ]
            ]
          : [])
      ]
    };
  }
  if (viewerState.diag === 'depth') {
    const r = selectedReturnPeriod(),
      cc = peak(r).cc,
      cols = ['--w1', '--w2', '--w3'];
    return {
      kind: 'bar',
      title: `${ml} by water depth — ${sizeWord(r).toLowerCase()} flood (1-in-${r})`,
      sub: 'At peak water level.',
      src,
      rows: DEPTH_BANDS.map((c, k) => ({ label: c.name, value: cc[k][M], color: css(cols[k]) })),
      csv: [
        ['depth_class', 'residents', 'buildings', 'area_km2'],
        ...DEPTH_BANDS.map((c, k) => [
          c.name,
          Math.round(cc[k].people),
          cc[k].bld,
          (cc[k].area / 1e6).toFixed(3)
        ])
      ]
    };
  }
  if (viewerState.diag === 'zones') {
    const z = activeDataset.zoneTot,
      names = ['Green: safer', 'Yellow: caution', 'Red: high risk'],
      cols = ['--zg', '--zy', '--zr'],
      tot = (k) => z.reduce((s, x) => s + x[k], 0) || 1;
    const order = [2, 1, 0];
    return {
      kind: 'stack',
      title: 'Share in each safety zone',
      sub: `Red = floods in 1-in-${activeDataset.zoneRule.lo}, or over 1.5 m in 1-in-${activeDataset.zoneRule.mid}. Yellow = floods in rarer floods or in 2021. Green = always dry.`,
      src,
      legend: order.map((i) => ({ name: names[i], color: css(cols[i]) })),
      rows: [
        ['Residents', 'people'],
        ['Buildings', 'bld']
      ].map(([l, k]) => ({
        label: l,
        parts: order.map((i) => ({
          name: names[i],
          value: (z[i][k] / tot(k)) * 100,
          raw: z[i][k],
          color: css(cols[i])
        }))
      })),
      pct: true,
      csv: [
        ['zone', 'residents', 'buildings'],
        ...order.map((i) => [names[i], Math.round(z[i].people), z[i].bld])
      ]
    };
  }
  const steps = Array.from({ length: 25 }, (_, i) => i / 24),
    cat = ['--c-mod', '--wave2', '--crit', '--c-obs'],
    xs = steps.map((t) => clock(t));
  if (viewerState.diag === 'rainT') {
    const R = weatherState.data?.replayRain,
      L = weatherState.data?.rainLevels?.q;
    if (!R)
      return {
        kind: 'empty',
        title: 'Rainfall vs time',
        sub: 'Load the July 2021 replay in the Alert tab.',
        src,
        csv: [['note'], ['no rain data']]
      };
    return {
      kind: 'line',
      title: `Rain in the catchment, July 2021 (${activeStudy.name})`,
      sub: 'Catchment mean of 4 points (ERA5). Dashed: 48-hour rain levels from 1984–2020 records.',
      x: R.map((r) => r.t.slice(5)),
      yTitle: 'mm',
      series: [
        { name: 'Rain per day', color: css('--w2'), values: R.map((r) => r.mm) },
        { name: 'Rain over 48 hours', color: css('--w3'), values: R.map((r) => r.mm48) }
      ],
      refs: L ? [10, 100, 500].map((T) => ({ v: L[T], label: '1-in-' + T })) : [],
      src: 'Source: Open-Meteo ERA5 archive (external, not challenge data)',
      csv: [
        ['date', 'rain_mm', 'rain_48h_mm'],
        ...R.map((r) => [r.t, r.mm.toFixed(1), r.mm48.toFixed(1)])
      ]
    };
  }
  if (viewerState.diag === 'depthT') {
    const r0 = selectedReturnPeriod(),
      p =
        AB.a ||
        activeDataset.cells.filter((c) => c.depth[r0] > 0.5).sort((a, b) => b.pop - a.pop)[0]?.c,
      c = p && cellAt(p);
    if (!c)
      return {
        kind: 'empty',
        title: 'Water depth vs time',
        sub: 'Click a place on the map first.',
        src,
        csv: [['note'], ['no place']]
      };
    return {
      kind: 'line',
      title: `Water depth over time at ${c.c[1].toFixed(4)}, ${c.c[0].toFixed(4)}`,
      sub: `${['', 'Green', 'Yellow', 'Red'][c.z]} zone · ${fmt(c.pop)} residents in this cell. Clock = event length set in Evacuate (${scenarioSettings.mins} min).`,
      x: xs,
      yTitle: 'm',
      series: activeDataset.rps.map((r, i) => ({
        name: `1-in-${r}${r === activeDataset.custom ? ' (your rain)' : ''}`,
        color: css(cat[i % 4]),
        values: steps.map((t) => nowDepth(c, r, t))
      })),
      src,
      csv: [
        ['clock', ...activeDataset.rps.map((r) => 'depth_m_rp' + r)],
        ...steps.map((t, i) => [
          xs[i],
          ...activeDataset.rps.map((r) => nowDepth(c, r, t).toFixed(2))
        ])
      ]
    };
  }
  if (viewerState.diag === 'areaT') {
    const v = activeDataset.rps.map((r) =>
      steps.map(
        (t) =>
          activeDataset.cells.reduce((a, c) => a + (nowDepth(c, r, t) > 0.01 ? c.area : 0), 0) / 1e6
      )
    );
    return {
      kind: 'line',
      title: 'Area under water over time',
      sub: 'Each valley section fills from its riverbed; upstream first. The order follows the data, the timing is illustrative.',
      x: xs,
      yTitle: 'km²',
      series: activeDataset.rps.map((r, i) => ({
        name: `1-in-${r}${r === activeDataset.custom ? ' (your rain)' : ''}`,
        color: css(cat[i % 4]),
        values: v[i]
      })),
      src,
      csv: [
        ['clock', ...activeDataset.rps.map((r) => 'km2_rp' + r)],
        ...steps.map((t, j) => [xs[j], ...v.map((a) => a[j].toFixed(3))])
      ]
    };
  }
  if (viewerState.diag === 'scen') {
    if (!weatherState.data?.rainLevels)
      return {
        kind: 'empty',
        title: 'Risk comparison',
        sub: 'Needs the rain records (Alert tab, July 2021 replay).',
        src,
        csv: [['note'], ['no rain data']]
      };
    const keep = { ...scenarioSettings },
      rows = [];
    for (const [k, lab] of [
      ['drain', 'Drains remove'],
      ['perm', 'Soil soaks up']
    ])
      for (const v of [0, 20, 40, 60]) {
        Object.assign(scenarioSettings, keep, { [k]: v });
        const T = Math.min(
          Math.max(...(activeDataset.base || activeDataset.rps)),
          Math.round(rainT(effRain()))
        );
        rows.push({
          label: `${lab} ${v}% (1-in-${T})`,
          value: Math.round(exposureT(T).people),
          color: css(k === 'drain' ? '--c-mod' : '--c-both')
        });
      }
    Object.assign(scenarioSettings, keep);
    return {
      kind: 'bar',
      title: 'Residents in the water: same rain, different drains and soil',
      sub: `Your rain: ${scenarioSettings.rain} mm/h for ${scenarioSettings.dur} min. Other settings as in "Build your own rain scenario".`,
      rows,
      src: src + ' · Open-Meteo rain records',
      csv: [['scenario', 'residents'], ...rows.map((r) => [r.label, r.value])]
    };
  }
  if (viewerState.diag[0] === 'm')
    return {
      kind: 'img',
      title: DIAGS.find((x) => x.k === viewerState.diag).t,
      sub: '',
      src:
        'Sources: EFAS, GHS-OBAT, GHS-POP, OpenStreetMap, Copernicus DEM' +
        (isDemo ? ' · DEMO DATA' : ''),
      csv: null
    };
  if (viewerState.diag.startsWith('fw')) return fwChart(viewerState.diag);
  if (viewerState.diag.startsWith('cost')) return costChart(viewerState.diag);
  const names = ['Flooded in both', 'Only on the hazard map', 'Only in 2021'],
    cols = ['--c-both', '--c-mod', '--c-obs'];
  if (!activeDataset.hasObs)
    return {
      kind: 'empty',
      title: 'Model vs the real 2021 flood',
      sub: 'Load the 2021 flood file (Copernicus EMS) to draw this diagram.',
      src,
      csv: [['note'], ['no 2021 file loaded']]
    };
  return {
    kind: 'stack',
    title: 'Hazard map vs the real 2021 flood (area, km²)',
    sub: 'How much of each flood-size map overlaps the satellite outline of July 2021.',
    src,
    legend: names.map((n, i) => ({ name: n, color: css(cols[i]) })),
    rows: activeDataset.rps.map((r) => {
      const a = agreeStats(r);
      return {
        label: `${sizeWord(r)} (1-in-${r})`,
        parts: [a.both, a.mod, a.obs].map((v, i) => ({
          name: names[i],
          value: v,
          raw: v,
          color: css(cols[i])
        }))
      };
    }),
    csv: [
      ['flood_size', 'return_period_years', 'both_km2', 'model_only_km2', '2021_only_km2'],
      ...activeDataset.rps.map((r) => {
        const a = agreeStats(r);
        return [sizeWord(r), r, a.both.toFixed(3), a.mod.toFixed(3), a.obs.toFixed(3)];
      })
    ]
  };
}

export { chartData };
