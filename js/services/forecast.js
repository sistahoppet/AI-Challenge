import { OpenMeteo } from './open-meteo.js';
import { ForecastModel } from '../simulation/forecast-model.js';

// Data workflows shared by forecast controls. Each request carries the caller's area signal.
const FORECAST_FIELDS = ['precipitation_sum', 'et0_fao_evapotranspiration'];
function forecastWeather(data) {
  const { points, dates } = OpenMeteo.dailySeries(data, FORECAST_FIELDS);
  const mean = (field) =>
    dates.map((_, i) => {
      const values = points.map((point) => point.daily[field][i]);
      return values.every(Number.isFinite)
        ? values.reduce((sum, value) => sum + value, 0) / values.length
        : NaN;
    });
  return { dates, R: mean(FORECAST_FIELDS[0]), E: mean(FORECAST_FIELDS[1]) };
}

async function trainForecast(weather, key, signal) {
  const year = new Date().getUTCFullYear() - 1;
  const history = { start_date: '1984-01-01', end_date: year + '-12-31' };
  const [rain, flow] = await Promise.all([
    OpenMeteo.get(
      'archive',
      weather.rain,
      { ...history, daily: FORECAST_FIELDS.join(',') },
      signal
    ),
    OpenMeteo.get('flood', [weather.c], { ...history, daily: 'river_discharge' }, signal)
  ]);
  const { dates, R, E } = forecastWeather(rain);
  const flowDates = OpenMeteo.dailySeries(flow, ['river_discharge']).dates;
  const qBy = new Map(flowDates.map((date, index) => [date, flow.daily.river_discharge[index]]));
  return {
    key,
    name: weather.name,
    c: weather.c,
    ...ForecastModel.calibrate(dates, R, E, qBy, year),
    gauge: [flow.longitude, flow.latitude]
  };
}

/* ---------- now: last 60 days + 16-day forecast (rain) and the GloFAS flow forecast ---------- */
async function fetchLiveForecast(weather, model, signal) {
  const rain = await OpenMeteo.get(
    'forecast',
    weather.rain,
    {
      daily: FORECAST_FIELDS.join(','),
      past_days: 60,
      forecast_days: 16
    },
    signal
  );
  const { dates, R, E } = forecastWeather(rain);
  const F = ForecastModel.dailyFeatures(R, E, dates);
  if (!F.some(Boolean)) throw new Error('The provider returned too little rain and ET history');
  const g = await OpenMeteo.riverForecast(weather.c, signal).catch((error) => {
    if (signal.aborted) throw error;
    return null;
  });
  const gBy = g
    ? new Map(
        g.daily.time.map((t, i) => [
          t,
          g.daily.river_discharge_median?.[i] ?? g.daily.river_discharge[i]
        ])
      )
    : new Map();
  const today = new Date().toISOString().slice(0, 10),
    i0 = Math.max(29, dates.indexOf(today) - 7),
    days = dates.slice(i0);
  return {
    at: new Date().toISOString(),
    days,
    today,
    rain: R.slice(i0),
    qm: F.slice(i0).map((f) => ForecastModel.flow(model, f)),
    qg: days.map((t) => gBy.get(t) ?? null),
    hasG: !!g
  };
}

export { fetchLiveForecast, trainForecast };
