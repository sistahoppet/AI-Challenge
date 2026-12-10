// Active normalized dataset. Production code replaces it through load() in app/main.js.
let activeDataset = null,
  isDemo = true,
  activeStudy = { name: 'Study area' };

function setActiveDataset(data, demo, study) {
  activeDataset = data;
  isDemo = demo;
  activeStudy = study;
}
// Viewer settings. timelineFraction runs from 0 to 1 and speed is a multiplier.
const viewerState = {
  returnPeriodIndex: 1,
  timelineFraction: 0.5,
  playing: false,
  speed: 2,
  exag: 1,
  mode: '2d',
  l3d: false,
  lift: 0,
  tab: 'sim',
  diag: 'size',
  metric: 'people',
  cmp: 'both',
  basemap:
    (() => {
      try {
        return localStorage.getItem('fse-basemap');
      } catch (e) {
        return null;
      }
    })() || 'satellite'
};

const selectedReturnPeriod = () => activeDataset.rps[viewerState.returnPeriodIndex];

export { activeDataset, viewerState, activeStudy, isDemo, selectedReturnPeriod, setActiveDataset };
