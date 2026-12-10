import { load } from './main.js';
import { makeDemo } from '../data/demo-data.js';
import { ingest } from '../data/ingest.js';
import { srvMsg } from '../services/server-areas.js';
import { esc } from '../shared/utils.js';
import { $ } from '../ui/dom.js';

// A slow older file read must never overwrite the latest selection for that slot.
export function bindImportDialog() {
  const picked = {};
  const pending = new Set();
  for (const [id, key, slot] of [
    ['fGrid', 'grid', 'slotGrid'],
    ['fObs', 'observed', 'slotObs'],
    ['fBld', 'buildings', 'slotBld']
  ]) {
    const input = $(id),
      label = $(slot),
      status = label.querySelector('.st');
    let revision = 0;
    input.onchange = async () => {
      const request = ++revision,
        file = input.files[0];
      delete picked[key];
      label.classList.remove('ok');
      pending.delete(key);
      if (file) pending.add(key);
      $('mApply').disabled = pending.size > 0;
      status.textContent = file ? 'Reading…' : '';
      if (!file) return;
      try {
        const collection = JSON.parse(await file.text());
        if (request !== revision) return;
        if (!Array.isArray(collection?.features)) throw new Error('Expected features');
        picked[key] = collection;
        status.textContent = `✓ ${file.name} · ${collection.features.length.toLocaleString()} features`;
        label.classList.add('ok');
      } catch {
        if (request === revision)
          status.textContent =
            '✗ Not valid GeoJSON. Export with gdf.to_file(..., driver="GeoJSON").';
      } finally {
        if (request === revision) {
          pending.delete(key);
          $('mApply').disabled = pending.size > 0;
        }
      }
    };
  }
  const modal = $('modal');
  let closeTimer;
  $('openData').onclick = () => {
    clearTimeout(closeTimer);
    modal.hidden = false;
    $('log').replaceChildren();
  };
  $('mClose').onclick = () => (modal.hidden = true);
  modal.onclick = (e) => {
    if (e.target === modal) modal.hidden = true;
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') modal.hidden = true;
  });
  $('mApply').onclick = () => {
    const result = ingest(picked);
    $('log').innerHTML = result.log
      .map((entry) => `<li class="${entry.e ? 'err' : ''}">${esc(entry.m)}</li>`)
      .join('');
    if (!result.data) return;
    srvMsg('');
    load(result.data, false);
    closeTimer = setTimeout(() => (modal.hidden = true), 1200);
  };
  $('useDemo').onclick = () => {
    srvMsg('');
    load(ingest(makeDemo()).data, true);
    modal.hidden = true;
  };
}
