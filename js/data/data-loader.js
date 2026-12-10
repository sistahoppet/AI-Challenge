import { load } from '../app/main.js';
import { activeDataset } from '../app/state.js';
import { AreaFiles } from './area-files.js';
import { ingest } from './ingest.js';
import { applyParams } from './parameters.js';
import { toast } from '../ui/dom.js';

const DATA_AREA = (new URLSearchParams(location.search).get('area') || '')
    .replace(/[^\w\-\/]/g, '')
    .replace(/^\/+|\/+$/g, ''),
  DATA_DIR = DATA_AREA ? `data/${DATA_AREA}/` : 'data/';
// A Copernicus mapped area loads from the team API instead of the local export.
const SERVER_AOI = (new URLSearchParams(location.search).get('aoi') || '').replace(/[^\w]/g, '');

async function optionalAreaJson(path) {
  try {
    const response = await fetch(path, { cache: 'no-cache' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

// Load the public registry once. Attach metadata only when the matching grid wins.
let studyRegistry;
function studies() {
  studyRegistry ??= /^https?:$/.test(location.protocol)
    ? optionalAreaJson('data/cities/index.json').then((data) => (Array.isArray(data) ? data : []))
    : Promise.resolve([]);
  return studyRegistry;
}

async function tryAutoLoad() {
  if (!/^https?:$/.test(location.protocol)) return false;
  const previous = activeDataset;
  const [files, parameters, registry] = await Promise.all([
    AreaFiles.read(DATA_DIR, fetch),
    optionalAreaJson('data/params.json'),
    studies()
  ]);
  if (activeDataset !== previous || !files.grid) return false;
  const result = ingest(files);
  if (!result.data) {
    toast(
      'data/grid.geojson has a problem: ' +
        result.log
          .filter((entry) => entry.e)
          .map((entry) => entry.m)
          .join(' ')
    );
    return false;
  }
  if (parameters) applyParams(parameters);
  result.data.sourceDirectory = DATA_DIR;
  const study = registry.find((area) => (area.dir || '') === DATA_AREA) || { dir: DATA_AREA };
  load(result.data, false, study);
  toast('Team data loaded from the data folder');
  return true;
}

export { SERVER_AOI, studies, tryAutoLoad };
