const assert = require('node:assert/strict');
const test = require('node:test');
const { Csv } = require('../js/shared/csv.js');
const { AreaFiles } = require('../js/data/area-files.js');
const { ServiceEndpoints } = require('../js/services/endpoints.js');

test('CSV preserves delimiters, newlines, quotes and negative numeric coordinates', () => {
  const rows = [['a,b', 'quote "here"', 'two\rlines', 'semi;colon', '-1.23', '']];
  assert.deepEqual(Csv.parse(Csv.encode(rows)), rows);
  assert.deepEqual(Csv.records(' Lon ;NAME\r\n1;"site; A"'), [{ lon: '1', name: 'site; A' }]);
  assert.equal(Csv.encode([['=placeholder']]), "'=placeholder");
});
for (const footprints of [true, false])
  test('building fallback with footprints ' + footprints, async () => {
    const seen = [];
    const read = async (name) => {
      seen.push(name);
      const ok = footprints || !name.endsWith('buildings_fp.geojson');
      return { ok, json: async () => name, text: async () => '' };
    };
    const data = await AreaFiles.read('data/', read);
    assert.equal(
      data.buildings,
      footprints ? 'data/buildings_fp.geojson' : 'data/buildings.geojson'
    );
    assert.equal(seen.includes('data/buildings.geojson'), !footprints);
  });
test('saved credentials belong to one secure service base', () => {
  const a = ServiceEndpoints.baseUrl('https://example.test/a/');
  assert.equal(a, 'https://example.test/a');
  assert.notEqual(
    ServiceEndpoints.credentialSlot(a),
    ServiceEndpoints.credentialSlot('https://example.test/b')
  );
  assert.equal(ServiceEndpoints.credentialSlot('http://example.test/a'), null);
  assert.ok(ServiceEndpoints.credentialSlot('http://localhost:8000/policy'));
  for (const value of [
    'invalid',
    'ftp://example.test',
    'https://user@example.test',
    'https://example.test/?q=1'
  ])
    assert.equal(ServiceEndpoints.baseUrl(value), null);
});
