import { drawCmp } from './panels.js';
import { activeStudy } from './state.js';
import { drawWeather } from './weather-panel.js';
import { WeatherLocation } from '../data/weather-location.js';
import { OpenMeteo } from '../services/open-meteo.js';
import { store } from '../shared/storage.js';
import { esc } from '../shared/utils.js';
import { $, toast } from '../ui/dom.js';

// Historical replay and current alerts for the active weather location.
const REPLAY = ['2021-07-08', '2021-07-24'];
const WEATHER_HISTORY = { start_date: '1984-01-01', end_date: '2021-12-31' };
const weatherState = {
  mode: 'replay',
  data: null,
  day: null,
  location: null,
  scope: null,
  request: null
};

function weatherCacheKey(location) {
  return 'fse-weather2:' + JSON.stringify([location.c, location.rain]);
}

// Replacing the dataset aborts the old fetches, including a pending archive read.
async function setWeatherDataset(dataset) {
  weatherState.scope?.abort();
  weatherState.request?.abort();
  weatherState.request = null;
  $('wxLoad').disabled = false;
  const scope = new AbortController();
  weatherState.scope = scope;
  weatherState.location = WeatherLocation.resolve(dataset.bbox, activeStudy);
  weatherState.data = null;
  weatherState.day = null;
  $('wxTip').hidden = true;
  try {
    weatherState.data = JSON.parse(store.get(weatherCacheKey(weatherState.location)) || 'null');
  } catch {
    // Invalid browser cache can be replaced by the archived replay or a fresh load.
  }
  drawWeather();
  if (!dataset.sourceDirectory || !/^https?:$/.test(location.protocol)) return;
  try {
    const response = await fetch(dataset.sourceDirectory + 'weather.json', {
      cache: 'no-store',
      signal: scope.signal
    });
    if (!response.ok) return;
    const archive = await response.json();
    if (scope.signal.aborted || weatherState.request) return;
    // Keep an already-loaded live forecast when restoring the shipped replay.
    weatherState.data = { ...archive, ...weatherState.data };
    drawWeather();
    drawCmp();
  } catch {
    // Replay is optional for custom areas.
  }
}

function meanRain(data) {
  const { points, dates } = OpenMeteo.dailySeries(data, ['precipitation_sum']);
  return dates
    .map((t, i) => ({
      t,
      mm:
        points.reduce((sum, point) => sum + (Number(point.daily.precipitation_sum[i]) || 0), 0) /
        points.length
    }))
    .map((x, i, arr) => ({ ...x, mm48: x.mm + (arr[i - 1]?.mm || 0) }));
}

// levels for 1-in-10/100/500 years: Gumbel fit (method of moments) on yearly maxima 1984–2020 (2021 left out: what was known before the event)
function gumbel(rows, k) {
  const mx = {};
  rows.forEach((r) => {
    const y = r.t.slice(0, 4);
    if (y < '2021' && r[k] != null) mx[y] = Math.max(mx[y] || 0, r[k]);
  });
  const x = Object.values(mx),
    n = x.length,
    m = x.reduce((s, v) => s + v, 0) / n,
    sd = Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1)),
    b = (sd * Math.sqrt(6)) / Math.PI,
    mu = m - 0.5772 * b;
  if (n < 2) throw new Error('The provider returned fewer than two years of weather history');
  const q = {};
  [10, 100, 500].forEach((T) => (q[T] = +(mu - b * Math.log(-Math.log(1 - 1 / T))).toFixed(1)));
  return { q, years: n, maxSeen: Math.max(...x) };
}
async function loadWeather(mode) {
  const box = $('wxStatus');
  const weather = weatherState.location;
  weatherState.request?.abort();
  const request = new AbortController(),
    { signal } = request;
  weatherState.request = request;
  $('wxLoad').disabled = true;
  box.textContent = 'Loading from Open-Meteo…';
  const d = { ...(weatherState.data || {}) };
  let riverError = '';
  try {
    if (!d.rainLevels || (mode === 'replay' && !d.replayRain)) {
      const rain = meanRain(
        await OpenMeteo.get(
          'archive',
          weather.rain,
          {
            ...WEATHER_HISTORY,
            daily: 'precipitation_sum'
          },
          signal
        )
      );
      d.rainLevels = gumbel(rain, 'mm48');
      d.replayRain = rain.filter((row) => row.t >= REPLAY[0] && row.t <= REPLAY[1]);
    }
    if (mode === 'live') {
      d.liveRain = meanRain(
        await OpenMeteo.get(
          'forecast',
          weather.rain,
          {
            daily: 'precipitation_sum',
            past_days: 3,
            forecast_days: 16
          },
          signal
        )
      );
      d.liveAt = new Date().toISOString();
    }
    try {
      if (!d.levels) {
        const flow = await OpenMeteo.get(
          'flood',
          [weather.c],
          {
            ...WEATHER_HISTORY,
            daily: 'river_discharge'
          },
          signal
        );
        const { dates } = OpenMeteo.dailySeries(flow, ['river_discharge']);
        const rows = dates.map((t, i) => ({ t, q: flow.daily.river_discharge[i] }));
        d.levels = gumbel(rows, 'q');
        d.gaugeAt = [flow.longitude, flow.latitude];
        d.replayQ = rows.filter((row) => row.t >= REPLAY[0] && row.t <= REPLAY[1]);
      }
      if (mode === 'live') {
        const flow = await OpenMeteo.riverForecast(weather.c, signal);
        d.liveQ = flow.daily.time.map((t, i) => ({
          t,
          q: flow.daily.river_discharge_median?.[i] ?? flow.daily.river_discharge[i],
          qmax: flow.daily.river_discharge_max?.[i] ?? null
        }));
      }
    } catch (error) {
      riverError = error.message;
      if (mode === 'live') delete d.liveQ;
    }
    if (signal.aborted) return;
    weatherState.data = d;
    store.set(weatherCacheKey(weather), JSON.stringify(d));
    weatherState.day = null;
    drawWeather();
    drawCmp();
    if (riverError)
      $('wxStatus').insertAdjacentHTML(
        'afterbegin',
        `<span style="color:var(--err)">River flow unavailable (${esc(riverError)}): using 48-hour rain instead.</span> `
      );
    toast('Forecast data loaded');
  } catch (error) {
    if (!signal.aborted)
      box.innerHTML = `<span style="color:var(--err)">Could not load: ${esc(error.message)}.</span> Open-Meteo limits free requests per day: try later, or use data/weather.json.`;
  } finally {
    if (weatherState.request === request) {
      weatherState.request = null;
      $('wxLoad').disabled = false;
    }
  }
}

export { weatherState, loadWeather, setWeatherDataset };
