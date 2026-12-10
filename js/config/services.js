// Public defaults. Credentials are supplied per session through the policy panel.
const API_DEFAULT = 'https://dev.nsrddyn.com/api';
const POLICY_DEFAULT = 'https://dev.nsrddyn.com/policy';

/**
 * Ignore saved destinations from retired private service deployments.
 * Explicit overrides in the current session are validated separately.
 * @param {string | null | undefined} value
 */
function isLegacyServiceUrl(value) {
  if (!value) return true;
  try {
    const { hostname, port } = new URL(value);
    const [first, second] = hostname.split('.').map(Number);
    const isSharedAddress = first === 100 && second >= 64 && second <= 127;
    const isShortHostname = hostname !== 'localhost' && !/[.:]/.test(hostname);
    return (
      isSharedAddress || isShortHostname || hostname.endsWith('.ts.net') || /^808\d$/.test(port)
    );
  } catch {
    return true;
  }
}

export { API_DEFAULT, POLICY_DEFAULT, isLegacyServiceUrl };
