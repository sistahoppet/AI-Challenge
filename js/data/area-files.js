import { Csv } from '../shared/csv.js';

// Footprints include the building attributes. Fetch the point layer only as a fallback.
const AreaFiles = (() => {
  /**
   * Fetch the area layers concurrently. Missing files and failed reads yield
   * null values. The caller validates and publishes the normalized result.
   * @param {string} directory Relative data directory, including its trailing slash.
   * @param {typeof fetch} request
   */
  async function read(directory, request) {
    /** @param {string} name */
    async function optional(name, csv = false) {
      try {
        const response = await request(directory + name, { cache: 'no-cache' });
        if (!response.ok) return null;
        return csv ? Csv.records(await response.text()) : await response.json();
      } catch {
        return null;
      }
    }
    async function buildings() {
      return (await optional('buildings_fp.geojson')) ?? optional('buildings.geojson');
    }
    const names = {
      grid: 'grid',
      observed: 'observed_2021',
      places: 'places',
      roads: 'roads',
      towns: 'towns',
      rivers: 'rivers',
      munis: 'municipalities'
    };
    const entries = Object.entries(names).map(async ([key, name]) => [
      key,
      await optional(name + '.geojson')
    ]);
    const [features, buildingLayer, q2, shelterCap, prm] = await Promise.all([
      Promise.all(entries),
      buildings(),
      optional('q2_measures.json'),
      optional('shelter_capacity.csv', true),
      optional('prm.csv', true)
    ]);
    return { ...Object.fromEntries(features), buildings: buildingLayer, q2, shelterCap, prm };
  }
  return { read };
})();

export { AreaFiles };
