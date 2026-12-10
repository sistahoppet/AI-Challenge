import { $ } from '../ui/dom.js';

export function bindReportsNotes() {
  /* ---------- Q2 notes (desk research), kept in this browser and printed in the report ---------- */
  (() => {
    const t = $('q2Notes');
    if (!t) return;
    try {
      t.value = localStorage.getItem('fse-q2') || '';
    } catch (e) {}
    t.oninput = () => {
      try {
        localStorage.setItem('fse-q2', t.value);
      } catch (e) {}
    };
  })();
}
