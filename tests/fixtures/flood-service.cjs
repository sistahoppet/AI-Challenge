const serviceHost = 'explorer-api.test.invalid';

function serviceReply(url, method) {
  switch (url.pathname) {
    case '/health':
      return { json: {} };
    case '/impact':
      return { json: { aois: [] } };
    case '/models':
      return { json: { models: [], evaluation: [] } };
    case '/region':
      if (method === 'POST' && url.searchParams.get('async') === '1')
        return { status: 202, json: { status: 'running', job: 'example' } };
      break;
    case '/jobs/example':
      return { json: { area_km2: 1, files: { cells: '/files/test-cells.geojson' } } };
    case '/files/test-cells.geojson':
      return {
        json: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [5.8, 50.55],
                    [5.801, 50.55],
                    [5.801, 50.551],
                    [5.8, 50.551],
                    [5.8, 50.55]
                  ]
                ]
              },
              properties: { d10: 0.1, d100: 1, d500: 2, pop: 17, elev: 100 }
            }
          ]
        }
      };
  }
  return { status: 404, json: { error: 'Unexpected test request' } };
}

module.exports = { serviceHost, serviceReply };
