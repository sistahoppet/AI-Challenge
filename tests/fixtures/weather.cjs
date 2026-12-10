// Deterministic daily values with variation across years and no production data.
function dailyWeather(kind, url) {
  const utcDay = 864e5;
  const forecast = url.searchParams.has('forecast_days');
  const end = url.searchParams.get('end_date');
  const today = Date.parse(new Date().toISOString().slice(0, 10));
  const start = forecast
    ? today - Number(url.searchParams.get('past_days')) * utcDay
    : Date.parse(url.searchParams.get('start_date'));
  const stop = forecast
    ? today + (Number(url.searchParams.get('forecast_days')) - 1) * utcDay
    : Date.parse(end);
  const time = [];
  for (let ts = start; ts <= stop; ts += utcDay) time.push(new Date(ts).toISOString().slice(0, 10));
  const lon = url.searchParams.get('longitude').split(',').map(Number);
  const lat = url.searchParams.get('latitude').split(',').map(Number);
  function payload(longitude, latitude) {
    const daily = { time };
    if (kind === 'flood') {
      daily.river_discharge = time.map(
        (date, i) => 4 + (i % 23) + (Number(date.slice(0, 4)) - 1980) * 0.4
      );
      if (forecast) {
        daily.river_discharge_median = daily.river_discharge;
        daily.river_discharge_max = daily.river_discharge.map((flow) => flow * 1.2);
      }
    } else {
      daily.precipitation_sum = time.map(
        (date, i) => (i % 23) * 0.8 + (Number(date.slice(0, 4)) - 1980) * 0.2
      );
      daily.et0_fao_evapotranspiration = time.map((_, i) => 2 + (i % 5));
    }
    return { longitude, latitude, daily };
  }
  return lon.length === 1 ? payload(lon[0], lat[0]) : lon.map((x, i) => payload(x, lat[i]));
}
module.exports = { dailyWeather };
