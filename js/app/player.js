import { viewerState } from './state.js';
import { reduce } from '../map/camera.js';
import { render } from '../map/map.js';
import { waterLive } from '../map/water.js';
import { $ } from '../ui/dom.js';

// player.js - Video-style player: play/pause, restart, timeline, speed, loop.

/* ---------- video player ---------- */
let anim = null,
  last = 0;
const DUR = 60000; // 1× speed: the whole event in 60 s
function setPlaying(on) {
  viewerState.playing = on;
  $('play').textContent = on ? '❚❚' : '▶';
  $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
  cancelAnimationFrame(anim);
  waterLive(on && !reduce);
  if (!on) return;
  if (viewerState.timelineFraction >= 1) viewerState.timelineFraction = 0;
  last = performance.now();
  const step = (t) => {
    const dt = t - last;
    last = t;
    viewerState.timelineFraction += (dt * viewerState.speed) / DUR;
    if (viewerState.timelineFraction >= 1) {
      if ($('loop').checked) viewerState.timelineFraction = 0;
      else {
        viewerState.timelineFraction = 1;
        render();
        setPlaying(false);
        return;
      }
    }
    render();
    anim = requestAnimationFrame(step);
  };
  anim = requestAnimationFrame(step);
}

const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 3, 5, 10]; // ×1 = the whole event in 60 s; ×0.1 = 10 min
const setSpeed = (i) => {
  viewerState.speed = SPEEDS[i];
  $('speed').value = i;
  $('speedV').textContent = '×' + viewerState.speed;
};

export function bindPlayer() {
  $('play').onclick = () => setPlaying(!viewerState.playing);

  $('restart').onclick = () => {
    viewerState.timelineFraction = 0;
    render();
  };

  $('time').oninput = (e) => {
    viewerState.timelineFraction = e.target.value / 1000;
    render();
  };

  $('speed').oninput = (e) => setSpeed(+e.target.value);
}

export { setPlaying, setSpeed };
