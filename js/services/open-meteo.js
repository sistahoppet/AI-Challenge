// The two panels share provider paths, coordinate serialization and quota fallback.
const OpenMeteo = (() => {
  const endpoints = {
    archive: 'https://archive-api.open-meteo.com/v1/archive',
    forecast: 'https://api.open-meteo.com/v1/forecast',
    flood: 'https://flood-api.open-meteo.com/v1/flood'
  };

  async function get(kind, points, params, signal, request = fetch) {
    const url = new URL(endpoints[kind]);
    url.search = new URLSearchParams({
      latitude: points.map((point) => point[1]).join(','),
      longitude: points.map((point) => point[0]).join(','),
      ...(kind === 'flood' ? {} : { timezone: 'Europe/Brussels' }),
      ...params
    });
    const response = await request(url, { signal });
    const data = await response.json();
    if (!response.ok || data?.error) throw new Error(data?.reason || 'HTTP ' + response.status);
    return data;
  }

  function dailySeries(data, fields) {
    const points = Array.isArray(data) ? data : [data];
    const dates = points[0]?.daily?.time;
    if (
      !Array.isArray(dates) ||
      !dates.length ||
      !dates.every((date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) ||
      !points.every(
        (point) =>
          point?.daily?.time?.length === dates.length &&
          dates.every((date, index) => point.daily.time[index] === date) &&
          fields.every(
            (field) =>
              Array.isArray(point.daily[field]) && point.daily[field].length === dates.length
          )
      )
    ) {
      throw new Error('The provider returned an incomplete daily series');
    }
    return { points, dates };
  }

  async function riverForecast(location, signal, request = fetch) {
    for (const days of [30, 16, 7]) {
      try {
        const data = await get(
          'flood',
          [location],
          {
            daily: 'river_discharge,river_discharge_median,river_discharge_max',
            past_days: 3,
            forecast_days: days
          },
          signal,
          request
        );
        dailySeries(data, ['river_discharge']);
        return data;
      } catch (error) {
        if (signal.aborted || days === 7) throw error;
      }
    }
  }

  return { get, dailySeries, riverForecast };
})();

export { OpenMeteo };
