// The team API uses shorter depth field names than the local GeoJSON contract.
function gridFromService(cells) {
  return {
    type: 'FeatureCollection',
    features: cells.map((feature) => {
      const { d10, d100, d500, pop, elev } = feature.properties || {};
      return {
        type: 'Feature',
        geometry: feature.geometry,
        properties: { depth_rp10: d10, depth_rp100: d100, depth_rp500: d500, pop, elev }
      };
    })
  };
}

export { gridFromService };
