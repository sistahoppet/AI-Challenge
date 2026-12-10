// Only a service's exact configured base URL can reuse its saved credential.
const ServiceEndpoints = (() => {
  /** @param {string} value */
  function baseUrl(value) {
    try {
      const url = new URL(value);
      if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        return null;
      return url.href.replace(/\/+$/, '');
    } catch {
      return null;
    }
  }
  /** @param {string} base */
  function credentialSlot(base) {
    const url = new URL(base);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
    return 'fse-policy-key:' + base;
  }
  return { baseUrl, credentialSlot };
})();

export { ServiceEndpoints };
