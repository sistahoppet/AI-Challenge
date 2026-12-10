// Format numbers and escape externally supplied display text.
const fmt = (n) => (n >= 10000 ? Math.round(n / 1000) + 'k' : Math.round(n).toLocaleString('en'));
const fmtFull = (n) => Math.round(n).toLocaleString('en');
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );

export { esc, fmt, fmtFull };
