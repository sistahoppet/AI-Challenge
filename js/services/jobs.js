// Flood and policy services both return a job ID for long operations.
const MAX_JOB_WAIT_MS = 30 * 60 * 1000;
const POLL_INTERVAL_MS = 3000;

/** @param {number} milliseconds */
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * Read an API response. A 202 poll can be temporarily empty. A completed
 * response needs a JSON body, and service errors use the returned message.
 * @param {Pick<Response, 'json'|'ok'|'status'>} response
 */
async function readServiceJson(response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || (data == null && response.status !== 202)) {
    throw new Error(data?.error || 'HTTP ' + response.status);
  }
  return data;
}

/**
 * @typedef {{
 *  request?: (url:string, options:RequestInit)=>Promise<Pick<Response, 'json'|'ok'|'status'>>,
 *  isCurrent?: ()=>boolean,
 *  update?: (elapsedSeconds:number)=>void,
 *  pause?: (milliseconds:number)=>Promise<unknown>
 * }} JobOptions
 */

/**
 * Resolve a synchronous result or poll an asynchronous job at the same endpoint.
 * The caller's isCurrent callback prevents publication after a service switch.
 * @param {string} endpoint Configured base URL without a trailing slash.
 * @param {{status?: string, job?: string, error?: string}|null} first Initial response.
 * @param {JobOptions} [options]
 */
async function awaitServiceJob(
  endpoint,
  first,
  { request = fetch, isCurrent = () => true, update = () => {}, pause = wait } = {}
) {
  const started = Date.now();
  const checkActive = () => {
    if (!isCurrent())
      throw new Error('The service address changed while this request was running.');
    if (Date.now() - started > MAX_JOB_WAIT_MS)
      throw new Error('The service job exceeded the wait time.');
  };
  checkActive();
  if (first == null) throw new Error('The service returned no job response.');
  if (first.status === 'failed') throw new Error(first.error || 'The service job failed.');
  if (first.status !== 'running') return first;
  if (!first.job) throw new Error('The service did not return a job ID.');
  const url = endpoint + '/jobs/' + encodeURIComponent(first.job);
  while (true) {
    update(Math.round((Date.now() - started) / 1000));
    await pause(POLL_INTERVAL_MS);
    checkActive();
    const response = await request(url, { cache: 'no-store' });
    const data = await readServiceJson(response);
    checkActive();
    if (data?.status === 'failed') throw new Error(data.error || 'The service job failed.');
    if (response.status !== 202 && data?.status !== 'running') return data;
  }
}

export { readServiceJson, awaitServiceJob };
