// Scenario controls and the study registry update these model settings.
// Depths are metres. Arrival lag is a fraction of the playback cycle.
const DEFAULT_ARRIVAL_LAG = 0.15;
const TravelThresholds = { carDepth: 0.3, footDepth: 0.15 };
const WaterConditions = { arrivalLag: DEFAULT_ARRIVAL_LAG, initialDepth: 0 };

// Rescue mobilisation is in scenario minutes. Squeeze and doorBoost are fractions.
const DrillSettings = {
  storeyHeight: 3,
  rescueMobilization: 30,
  supportMultiplier: 3,
  squeeze: 0.3,
  doorBoost: 0
};

export { DEFAULT_ARRIVAL_LAG, DrillSettings, TravelThresholds, WaterConditions };
