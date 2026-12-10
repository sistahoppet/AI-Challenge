import { $ } from '../ui/dom.js';

// Host printable documents in the application and retain runs for comparison.
// Each render gets a revision so an older asynchronous capture cannot replace a newer document.
let documentRevision = 0;
function prepareDocument(title) {
  const revision = ++documentRevision,
    frame = $('docFrame');
  $('docTitle').textContent = title;
  $('docStage').hidden = false;
  frame.srcdoc = '<p style="font:16px sans-serif;padding:24px">Preparing…</p>';
  return (html) => {
    if (revision === documentRevision) frame.srcdoc = html;
  };
}

const RUNS = (() => {
  try {
    const runs = JSON.parse(localStorage.getItem('fse-runs') || '[]');
    return Array.isArray(runs)
      ? runs.filter((x) => x && typeof x.flood === 'string').slice(-12)
      : [];
  } catch (e) {
    return [];
  }
})(); // finished runs, kept in this browser
const saveRuns = () => {
  try {
    localStorage.setItem('fse-runs', JSON.stringify(RUNS.slice(-12)));
  } catch (e) {}
};

export function bindReportsHistory() {
  $('docFrame').addEventListener('load', () => {
    const frame = $('docFrame');
    const button = frame.contentDocument?.querySelector('[data-print]');
    if (button) button.onclick = () => frame.contentWindow.print();
  });

  $('docPrint').onclick = () => $('docFrame').contentWindow?.print();

  $('docClose').onclick = () => {
    documentRevision++;
    $('docStage').hidden = true;
  };
}

export { RUNS, prepareDocument, saveRuns };
