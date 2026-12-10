const assert = require('node:assert/strict');
const test = require('node:test');
const {
  forgetPolicyCredential,
  policyEndpoint,
  requestAdvice,
  savedPolicyCredential
} = require('../js/services/policy-client.js');

const root = 'https://team.example/policy';
function fixture() {
  const values = new Map([
    ['fse-claude-key', 'legacy-placeholder'],
    ['fse-policy-key:' + root, 'local-placeholder']
  ]);
  const storage = {
    get: (name) => values.get(name) || null,
    persistent: (name) => values.has(name),
    set: (name, value) => values.set(name, value),
    del: (name) => values.delete(name)
  };
  const requests = [];
  const request = async (url, options) => {
    requests.push({ url, options });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  return { storage, request, requests };
}

test('a different query endpoint starts without any saved provider key', async () => {
  const { storage, request, requests } = fixture();
  const endpoint = policyEndpoint('?policy=https://other.example/policy', storage);
  assert.equal(savedPolicyCredential(endpoint, storage).key, '');
  await requestAdvice(endpoint, { provider: 'claude' }, { request, storage });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.headers['x-anthropic-key'], undefined);
});

test('credentialed requests stay at their configured endpoint and reject redirects', async () => {
  const { storage, request, requests } = fixture();
  const { key } = savedPolicyCredential(root, storage);
  assert.equal(key, 'local-placeholder');
  await assert.rejects(
    requestAdvice(
      root,
      { provider: 'claude' },
      {
        key,
        selected: 'https://elsewhere.example',
        storage,
        request
      }
    ),
    /Connect/
  );
  assert.equal(requests.length, 0);
  await requestAdvice(root, { provider: 'claude' }, { key, storage, request });
  const req = requests[0];
  assert.equal(req.url, root + '/advise?async=1');
  assert.equal(req.options.redirect, 'error');
  assert.equal(req.options.headers['x-anthropic-key'], 'local-placeholder');
  assert.equal(req.options.body.includes('local-placeholder'), false);
  forgetPolicyCredential(root, storage);
  assert.equal(savedPolicyCredential(root, storage).key, '');
});
