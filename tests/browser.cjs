// Exercise the real map and UI with shipped data. Intercept every external request
// so tests never submit a model job or rely on a remote tile, font or credential.
const playwright = require('playwright');
const engine = process.env.EXPLORER_BROWSER || 'chromium';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { serviceHost, serviceReply } = require('./fixtures/flood-service.cjs');
const { dailyWeather } = require('./fixtures/weather.cjs');
const {
  browserBaseline,
  browserFingerprint,
  fingerprint
} = require('./fixtures/regression-fingerprints.cjs');
const weatherHosts = new Map([
  ['archive-api.open-meteo.com', 'archive'],
  ['api.open-meteo.com', 'forecast'],
  ['flood-api.open-meteo.com', 'flood']
]);
const { createInterface } = require('node:readline');
const root = path.resolve(process.env.EXPLORER_TEST_ROOT || '.');
const datasetFiles = ['vesdre', 'ahr'];
const mapLibrary = require.resolve('maplibre-gl/dist/maplibre-gl.js');

async function serve() {
  const proc = spawn(
    process.env.PYTHON || 'python',
    [
      '-u',
      path.resolve('scripts/serve.py'),
      '--directory',
      root,
      '--bind',
      '127.0.0.1',
      '--port',
      '0'
    ],
    { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const lines = createInterface({ input: proc.stdout });
  const url = await new Promise((resolve, reject) => {
    proc.once('error', reject);
    proc.once('exit', (code) => reject(new Error('Server exited: ' + code)));
    lines.on('line', (line) => {
      const match = line.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) resolve(match[0]);
    });
  });
  return { proc, url };
}

async function checkWeatherAndForecast(page, requests, delay) {
  // The actual browser calls use controlled provider responses and the shipped Ahr registry.
  await page.evaluate(() => {
    setTab('fc');
    $('fcTrain').click();
  });
  await page.waitForFunction(() => /Trained on/.test($('fcModel').textContent));
  assert.match(await page.locator('#fcModel').textContent(), /Ahr at Altenahr/);
  assert.ok(requests.some((url) => url.hostname === 'archive-api.open-meteo.com'));
  for (const url of requests) {
    const lon = url.searchParams.get('longitude').split(',').map(Number);
    assert.ok(lon.every((point) => point > 6.7 && point < 7.5));
  }
  await page.locator('#fcLive').evaluate((node) => node.click());
  await page.waitForFunction(() => /GloFAS forecast .* peaks at/.test($('fcLOut').textContent));
  assert.match(await page.locator('#fcLOut').textContent(), /GloFAS/);

  await page.evaluate(() => loadWeather('live'));
  assert.ok(await page.evaluate(() => weatherState.data.liveRain.length > 10));
  const studyKeptWeather = await page.evaluate(() => {
    const study = activeStudy;
    const weather = weatherState.data;
    const forecast = $('fcLOut').textContent;
    load(activeDataset, isDemo);
    return (
      activeStudy === study && weatherState.data === weather && $('fcLOut').textContent === forecast
    );
  });
  assert.equal(studyKeptWeather, true);

  // Importing another dataset cancels the forecast and clears the previous results.
  let started;
  const pending = new Promise((resolve) => (started = resolve));
  let finish;
  delay.release = new Promise((resolve) => (finish = resolve));
  delay.started = started;
  try {
    await page.locator('#fcLive').evaluate((node) => node.click());
    await pending;
    await page.evaluate(() => load(ingest(makeDemo()).data, true));
    await page.waitForFunction(
      () => !weatherState.data && !$('fcChart').innerHTML && !$('fcSOut').innerHTML
    );
  } finally {
    finish();
  }

  await page.evaluate(() => {
    const files = makeDemo();
    for (const cell of files.grid.features) {
      const properties = cell.properties;
      for (const field of Object.keys(properties)) {
        if (field.startsWith('depth_rp') && field !== 'depth_rp100') delete properties[field];
      }
    }
    load(ingest(files).data, false);
    weatherState.mode = 'replay';
    weatherState.data = {
      rainLevels: { q: { 10: 20, 100: 80, 500: 160 } },
      replayRain: [{ t: '2021-07-15', mm: 30, mm48: 40 }]
    };
    setTab('coord');
  });
  assert.match(await page.locator('#wxPlan').textContent(), /below the smallest loaded flood map/);
  assert.equal(await page.locator('#wxShow').count(), 0);
}

async function check(browser, host, area) {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 840 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
    serviceWorkers: 'block'
  });
  try {
    const page = await context.newPage(),
      errors = [],
      localFiles = [],
      weatherRequests = [],
      delay = {};
    const testWeather = area === 'ahr' && engine === 'chromium';
    const testService = area === 'vesdre' && engine === 'chromium';
    page.setDefaultTimeout(30000);
    page.on('pageerror', (error) => errors.push(error.message));
    await context.addInitScript(() => {
      try {
        localStorage.setItem('fse-basemap', 'none');
      } catch {}
    });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/test-tiles/'))
        return route.fulfill({ body: Buffer.alloc(0), contentType: 'application/x-protobuf' });
      if (url.origin === host && url.pathname === '/browser-probe.mjs')
        return route.fulfill({
          path: path.join(__dirname, 'fixtures/browser-probe.mjs'),
          contentType: 'text/javascript'
        });
      if (url.origin === host || url.protocol === 'file:') {
        localFiles.push(url.pathname);
        return route.continue();
      }
      const cors = { 'access-control-allow-origin': '*' };
      if (testService && url.hostname === serviceHost)
        return route.fulfill({ ...serviceReply(url, route.request().method()), headers: cors });
      const weather = testWeather && weatherHosts.get(url.hostname);
      if (weather) {
        weatherRequests.push(url);
        if (weather === 'forecast' && delay.release) {
          delay.started();
          await delay.release;
          // The page aborted this request when it switched datasets.
          return route.abort().catch(() => {});
        }
        return route.fulfill({ json: dailyWeather(weather, url), headers: cors });
      }
      if (url.href === 'https://tiles.openfreemap.org/planet')
        return route.fulfill({
          headers: cors,
          json: {
            tilejson: '3.0.0',
            tiles: [host + '/test-tiles/{z}/{x}/{y}.pbf'],
            vector_layers: []
          }
        });
      if (
        url.href ===
        'https://cdn.jsdelivr.net/npm/maplibre-gl@' +
          require('../package.json').devDependencies['maplibre-gl'] +
          '/dist/maplibre-gl.js'
      )
        return route.fulfill({
          headers: cors,
          path: mapLibrary,
          contentType: 'application/javascript'
        });
      return route.abort();
    });
    const fileEntry = area === 'file-entry';
    const demo = area === 'bundle' || fileEntry;
    const address = demo
      ? pathToFileURL(
          path.join(root, fileEntry ? 'index.html' : 'dist/flood-scenario-explorer.html')
        ).href
      : host +
        (area === 'ahr' ? '/?area=cities/ahr' : testService ? '/?api=https://' + serviceHost : '/');
    if (fileEntry) {
      await page.goto(address, { waitUntil: 'commit', timeout: 45000 });
      await page.waitForURL('**/dist/flood-scenario-explorer.html');
    } else {
      await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 120000 });
    }
    if (!demo) await page.evaluate(() => import('/browser-probe.mjs'));
    await page
      .waitForFunction(
        (demo) =>
          demo
            ? document.querySelector('#dataBadge')?.textContent === 'DEMO DATA' &&
              document.querySelector('#sPeople')?.textContent !== '–'
            : ready && !isDemo && drillState.run && drillState.best,
        demo,
        { polling: 200, timeout: 45000 }
      )
      .catch(async (error) => {
        const status = await page.evaluate(() => ({
          mapLibrary: typeof maplibregl,
          area: document.getElementById('dataBadge')?.textContent,
          drill: typeof drillState === 'undefined' ? null : Boolean(drillState.run)
        }));
        throw new Error(engine + ' ' + area + ' startup: ' + JSON.stringify({ status, errors }), {
          cause: error
        });
      });
    if (demo) {
      assert.equal(await page.locator('#dataBadge').textContent(), 'DEMO DATA');
      await page.locator('#openData').evaluate((el) => el.click());
      await page.locator('#fGrid').setInputFiles({
        name: 'grid.geojson',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify({
            features: [
              {
                type: 'Feature',
                properties: { depth_rp10: 1, pop: 9 },
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [5, 50],
                      [5.001, 50],
                      [5.001, 50.001],
                      [5, 50.001],
                      [5, 50]
                    ]
                  ]
                }
              }
            ]
          })
        )
      });
      await page.waitForFunction(
        () =>
          !document.getElementById('mApply').disabled &&
          document.getElementById('slotGrid').classList.contains('ok')
      );
      await page.locator('#mApply').evaluate((el) => el.click());
      await page.locator('#time').evaluate((node) => {
        node.value = '500';
        node.dispatchEvent(new Event('input'));
      });
      await page.waitForFunction(() => document.getElementById('sPeople')?.textContent === '9');
      assert.equal(await page.locator('#dataBadge').textContent(), 'TEAM DATA');
    } else {
      const expected = browserBaseline[area];
      await page.waitForFunction(() => weatherState.data?.rainLevels);
      await page.waitForFunction(
        async (expectedFingerprint) => {
          const score = drillState.run?.score;
          if (!drillState.best || score == null) return false;
          const rounded = JSON.stringify(Math.round(score * 1e6) / 1e6);
          const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rounded));
          const actualFingerprint = Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(16).padStart(2, '0')
          ).join('');
          return actualFingerprint === expectedFingerprint;
        },
        expected.score,
        { polling: 200, timeout: 120000 }
      );
      const actual = await page.evaluate(() => ({
        periods: activeDataset.rps,
        cells: activeDataset.cells.length,
        buildings: activeDataset.blds.length,
        zones: activeDataset.zoneTot,
        peaks: activeDataset.rps.map(peak),
        shelters: evacuationState.shelters.length,
        score: drillState.run.score,
        best: drillState.best.run.score,
        plan: [evacuationState.plan.total, evacuationState.plan.moved, evacuationState.plan.over],
        at: [0, 0.25, 0.5, 1].map((t) => countAt(drillState.run, t * drillState.run.M)),
        area: activeStudy.name
      }));
      if (!process.env.EXPLORER_TEST_ROOT) {
        assert.equal(
          localFiles.some((f) => f.endsWith('/buildings.geojson')),
          false
        );
        assert.equal(await page.locator('#agreeHead').isVisible(), true);
        if (area === 'ahr') {
          // Original model sampled after the Ahr water raster was ready.
          const agreement = await page.evaluate(() => agreePix(selectedReturnPeriod()).pct);
          assert.equal(fingerprint(Math.round(agreement * 1e6) / 1e6), expected.agreement);
          assert.equal(
            await page.locator('#agreeHead b').first().textContent(),
            Math.round(agreement) + '%'
          );
        }
      }
      await page.evaluate(() => {
        map.stop();
        map.fitBounds(activeDataset.bbox, { padding: 50, duration: 0 });
      });
      // The toast has a 2.6 s lifetime. Wait for the settled UI before capturing.
      await page.locator('#toast').waitFor({ state: 'hidden', timeout: 15000 });
      const shots = process.env.EXPLORER_SCREENSHOTS;
      if (shots)
        await page.screenshot({
          path: path.join(shots, area + '-map.png'),
          animations: 'disabled'
        });
      await page.locator('[data-t="diag"]').evaluate((el) => el.click());
      const chart = await page.locator('#chartbox').innerHTML();
      actual.chart = crypto.createHash('sha256').update(chart).digest('hex');
      // Verify the area units within each engine. Exact totals are covered in the model suite.
      for (const peak of actual.peaks) {
        const classArea = peak.cc.reduce((sum, group) => sum + group.area, 0);
        assert.ok(Math.abs(peak.area - classArea / 1e6) < 1e-6);
      }
      assert.equal(browserFingerprint(actual), expected.results);
      if (shots)
        await page.screenshot({
          path: path.join(shots, area + '-chart.png'),
          animations: 'disabled'
        });
      const downloaded = page.waitForEvent('download');
      await page.locator('#dlCsv').evaluate((el) => el.click());
      const csv = await downloaded;
      assert.ok(csv.suggestedFilename().endsWith('.csv'));
      assert.match(fs.readFileSync(await csv.path(), 'utf8'), /return_period_years/);
      await page.locator('#stageClose').evaluate((el) => el.click());
      await page.locator('#v3d').evaluate((el) => el.click());
      assert.equal(await page.evaluate(() => viewerState.mode), '3d');
      await page.locator('#v3d').evaluate((el) => el.click());
      await page.locator('#time').evaluate((el) => {
        el.value = '500';
        el.dispatchEvent(new Event('input'));
      });
      assert.equal(await page.evaluate(() => viewerState.timelineFraction), 0.5);
      await page.locator('[data-t="safety"]').evaluate((el) => el.click());
      assert.equal(await page.locator('#tab-safety').isVisible(), true);
      if (area === 'vesdre') {
        await page.evaluate(() => openReport());
        const report = page.frameLocator('#docFrame');
        await report.locator('h1').first().waitFor({ timeout: 30000 });
        assert.ok((await report.locator('body').textContent()).includes('Annex'));
        await page.locator('#docClose').evaluate((el) => el.click());
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('[data-t="diag"]').evaluate((el) => el.click());
      assert.equal(await page.locator('#stage').isVisible(), true);
      if (shots)
        await page.screenshot({
          path: path.join(shots, area + '-mobile.png'),
          animations: 'disabled'
        });
    }
    if (testService) {
      await page.evaluate(() => {
        setTab('api');
        $('rRun').click();
      });
      await page.waitForFunction(() => floodApiState.cells.length === 1 && !$('rRun').disabled);
      assert.match(await page.locator('#rOut').textContent(), /Emergency places/);
      await page.locator('#rAnim').evaluate((node) => node.click());
      assert.equal(await page.evaluate(() => peak(100).people), 17);
      assert.equal(await page.locator('#dataBadge').textContent(), 'LIVE AREA');
      await page.locator('#rBack').evaluate((node) => node.click());
      await page.waitForFunction(() => activeStudy.name.includes('Vesdre') && !isDemo);
    }
    if (testWeather) await checkWeatherAndForecast(page, weatherRequests, delay);
    assert.deepEqual(errors, []);
    console.log(engine + ': ' + area + ' browser checks passed');
  } finally {
    await context.close();
  }
}
(async () => {
  const external = process.env.EXPLORER_TEST_URL;
  const server = external ? { url: external } : await serve();
  let browser;
  try {
    assert.ok(['chromium', 'firefox', 'webkit'].includes(engine), 'Unknown browser engine');
    const headless = process.env.EXPLORER_HEADED !== '1';
    const launchOptions = { headless };
    if (engine === 'chromium') {
      launchOptions.executablePath = process.env.CHROME_PATH || undefined;
      launchOptions.args = [
        '--enable-unsafe-swiftshader',
        '--use-angle=swiftshader',
        '--disable-background-networking'
      ];
    }
    if (engine === 'firefox' && process.platform === 'linux' && !headless) {
      // Firefox may block WebGL 2 on virtual displays without a GPU.
      launchOptions.firefoxUserPrefs = { 'webgl.force-enabled': true };
    }
    browser = await playwright[engine].launch(launchOptions);
    const areas = process.argv.slice(2);
    for (const area of areas.length ? areas : [...datasetFiles, 'bundle', 'file-entry'])
      await check(browser, server.url, area);
  } finally {
    await browser?.close();
    server.proc?.kill();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
