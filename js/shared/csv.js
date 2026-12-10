/** CSV used by the data tab, server imports, diagrams and report downloads. */
const Csv = (() => {
  /** @param {string} text */
  function parse(text) {
    /** @type {string[][]} */
    const rows = [];
    /** @type {string[]} */
    let row = [];
    let field = '',
      quoted = false;
    function finishRow() {
      row.push(field);
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
      field = '';
    }
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') {
        if (quoted && text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = !quoted;
      } else if (!quoted && (ch === ',' || ch === ';')) {
        row.push(field);
        field = '';
      } else if (!quoted && (ch === '\n' || ch === '\r')) {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        finishRow();
      } else field += ch;
    }
    finishRow();
    return rows;
  }
  /** @param {string} text */
  function records(text) {
    const [header, ...rows] = parse(text);
    if (!header) return [];
    const keys = header.map((value) => value.trim().toLowerCase());
    return rows.map((row) =>
      Object.fromEntries(keys.map((key, i) => [key, (row[i] ?? '').trim()]))
    );
  }
  /** @param {unknown[][]} rows @param {boolean} [quoteSemicolons] */
  function encode(rows, quoteSemicolons = true) {
    /** @param {unknown} value */
    const escapeField = (value) => {
      let text = String(value ?? '');
      // Spreadsheet programs can interpret imported place names as formulas.
      // Keep ordinary signed numeric strings (coordinates, percentages) numeric.
      if (typeof value === 'string' && /^\s*[=+@-]/.test(text) && !Number.isFinite(Number(text)))
        text = "'" + text;
      return /[",\r\n]/.test(text) || (quoteSemicolons && text.includes(';'))
        ? '"' + text.replaceAll('"', '""') + '"'
        : text;
    };
    return rows.map((row) => row.map(escapeField).join(',')).join('\n');
  }
  return { parse, records, encode };
})();

export { Csv };
