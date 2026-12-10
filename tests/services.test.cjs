const assert = require('node:assert/strict');
const test = require('node:test');
const { WeatherLocation: weather } = require('../js/data/weather-location.js');
const { OpenMeteo } = require('../js/services/open-meteo.js');
const { awaitServiceJob } = require('../js/services/jobs.js');

test('weather honours each study gauge and only uses Vesdre defaults for Vesdre', () => {
  const box = [6.9, 50.5, 7.3, 50.7],
    gaugeAt = [6.99, 50.52];
  const ahr = weather.resolve(box, { dir: 'cities/ahr', gaugeAt });
  assert.deepEqual(ahr.c, gaugeAt);
  assert.deepEqual(ahr.rain, [
    [6.9, 50.5],
    [7.3, 50.5],
    [6.9, 50.7],
    [7.3, 50.7]
  ]);
  assert.equal(ahr.useAreaRain, true);
  const known = weather.resolve(box, { gaugeAt, rainPoints: [[7.05, 50.46]] });
  assert.deepEqual(known.rain, [[7.05, 50.46]]);
  assert.equal(known.useAreaRain, false);
  assert.deepEqual(weather.resolve(box, { dir: '' }).c, [5.807, 50.567]);
  assert.equal(weather.resolve(box, {}).useAreaRain, true);
});

const response = (data, status = 200) => ({ status, ok: status < 400, json: async () => data });
test('river forecast retries smaller windows and retains the selected point', async () => {
  const urls = [];
  const flow = { daily: { time: ['2021-07-14'], river_discharge: [4] } };
  const request = async (url) => {
    urls.push(url);
    return urls.length < 3 ? response({ error: true }, 429) : response(flow);
  };
  const result = await OpenMeteo.riverForecast(
    [6.99, 50.52],
    new AbortController().signal,
    request
  );
  assert.deepEqual(result, flow);
  assert.deepEqual(
    urls.map((url) => url.searchParams.get('forecast_days')),
    ['30', '16', '7']
  );
  assert.ok(urls.every((url) => url.searchParams.get('longitude') === '6.99'));
  assert.throws(
    () =>
      OpenMeteo.dailySeries(
        [flow, { daily: { time: ['2021-07-15'], river_discharge: [5] } }],
        ['river_discharge']
      ),
    /incomplete daily series/
  );
});
test('job completion keeps polling across 202 and running responses', async () => {
  const statuses = [response({}, 202), response({ status: 'running' }), response({ count: 9 })];
  const result = await awaitServiceJob(
    'https://team.example',
    { status: 'running', job: 'example' },
    {
      pause: async () => {},
      request: async (url, opts) => {
        assert.equal(url, 'https://team.example/jobs/example');
        assert.equal(opts.headers, undefined);
        return statuses.shift();
      }
    }
  );
  assert.equal(result.count, 9);
  assert.equal(statuses.length, 0);
});
test('an old job cannot publish if the service changes while waiting', async () => {
  let current = true;
  await assert.rejects(
    awaitServiceJob(
      'https://team.example',
      { status: 'running', job: 'example' },
      {
        pause: async () => {
          current = false;
        },
        isCurrent: () => current,
        request: () => {
          assert.fail('superseded service was called');
        }
      }
    ),
    /address changed/
  );
});

test('missing or failed initial jobs produce service errors without polling', async () => {
  const endpoint = 'https://team.example';
  const options = { request: () => assert.fail('invalid job was polled') };
  await assert.rejects(awaitServiceJob(endpoint, null, options), /no job response/);
  await assert.rejects(awaitServiceJob(endpoint, { status: 'running' }, options), /job ID/);
  await assert.rejects(
    awaitServiceJob(endpoint, { status: 'failed', error: 'Job rejected' }, options),
    /Job rejected/
  );
});

test('a job response parsed after switching endpoints cannot be applied', async () => {
  let current = true;
  await assert.rejects(
    awaitServiceJob(
      'https://team.example',
      { status: 'running', job: 'example' },
      {
        pause: async () => {},
        isCurrent: () => current,
        request: async () => ({
          ok: true,
          status: 200,
          json: async () => {
            current = false;
            return { count: 9 };
          }
        })
      }
    ),
    /address changed/
  );
});
