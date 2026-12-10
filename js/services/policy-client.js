import { POLICY_DEFAULT, isLegacyServiceUrl } from '../config/services.js';
import { store } from '../shared/storage.js';
import { ServiceEndpoints } from './endpoints.js';
import { awaitServiceJob, readServiceJson } from './jobs.js';

function policyEndpoint(query, storage = store) {
  const saved = storage.get('fse-policy');
  return (
    ServiceEndpoints.baseUrl(new URLSearchParams(query).get('policy')) ||
    (!isLegacyServiceUrl(saved) && ServiceEndpoints.baseUrl(saved)) ||
    POLICY_DEFAULT
  );
}

function savedPolicyCredential(endpoint, storage = store) {
  const slot = ServiceEndpoints.credentialSlot(endpoint);
  return {
    key: slot ? storage.get(slot) || '' : '',
    keep: Boolean(slot && storage.persistent(slot))
  };
}

function forgetPolicyCredential(endpoint, storage = store) {
  const slot = ServiceEndpoints.credentialSlot(endpoint);
  if (slot) storage.del(slot);
  storage.del('fse-claude-key');
}

/**
 * Submit model facts to the selected policy endpoint and resolve its job.
 * The provider key authorizes only the first request. Job polling uses its ID.
 * Credentialed requests reject redirects and store the key in the endpoint's slot.
 * @param {string} endpoint Normalized configured base address.
 * @param {object} body Policy provider, language, question and model evidence.
 * @param {object} [options] Credential, persistence and job callbacks.
 */
async function requestAdvice(
  endpoint,
  body,
  {
    key = '',
    selected = endpoint,
    remember = false,
    storage = store,
    request = fetch,
    isCurrent,
    update
  } = {}
) {
  const headers = { 'content-type': 'application/json' };
  const credentialed = body.provider === 'claude' && key;
  if (credentialed) {
    const slot = ServiceEndpoints.credentialSlot(endpoint);
    if (!slot) throw new Error('Use HTTPS or a loopback service for a provider key.');
    if (ServiceEndpoints.baseUrl(selected) !== endpoint)
      throw new Error('Connect to the selected policy service first.');
    headers['x-anthropic-key'] = key;
    storage.set(slot, key, remember);
  }
  let response;
  try {
    response = await request(endpoint + '/advise?async=1', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: credentialed ? 'error' : 'follow',
      referrerPolicy: 'no-referrer'
    });
  } catch {
    throw new Error("The policy API can't be reached at " + endpoint + '.');
  }
  return awaitServiceJob(endpoint, await readServiceJson(response), {
    request,
    isCurrent,
    update
  });
}

export { policyEndpoint, savedPolicyCredential, forgetPolicyCredential, requestAdvice };
