import { extraSvg } from './figures.js';
import { fwSvg } from './framework.js';
import { esc, fmtFull } from '../shared/utils.js';
import { css } from '../ui/dom.js';

function roundedBar(x, y, w, h, rL, rR) {
  rL = Math.min(rL, w / 2, h / 2);
  rR = Math.min(rR, w / 2, h / 2);
  return `M${x + rL},${y}H${x + w - rR}${rR ? `Q${x + w},${y} ${x + w},${y + rR}` : ''}V${y + h - rR}${rR ? `Q${x + w},${y + h} ${x + w - rR},${y + h}` : ''}H${x + rL}${rL ? `Q${x},${y + h} ${x},${y + h - rL}` : ''}V${y + rL}${rL ? `Q${x},${y} ${x + rL},${y}` : ''}Z`;
}
function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v))),
    n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
function buildSvg(c) {
  const W = 760,
    F = 'Arial, Helvetica, sans-serif',
    ink = css('--ink'),
    muted = css('--muted'),
    line = css('--line'),
    bg = css('--surface');
  const LW = 200,
    X0 = LW + 16,
    X1 = W - 80,
    top = 96,
    rh = 46,
    bh = 22;
  const n = c.rows?.length || 0,
    legendH = c.legend ? 30 : 0,
    H = top + legendH + n * rh + 70;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${F}" role="img" aria-label="${esc(c.title)}">
  <rect width="${W}" height="${H}" fill="${bg}"/>
  <text x="24" y="40" font-size="22" font-weight="700" fill="${ink}">${esc(c.title)}</text>
  <text x="24" y="64" font-size="13" fill="${muted}">${esc(c.sub)}</text>`;
  if (c.kind === 'empty')
    return (
      s + `<text x="24" y="${top + 20}" font-size="15" fill="${ink}">No data yet.</text></svg>`
    );
  if (c.kind === 'img' || c.kind === 'boxes' || c.kind === 'line')
    return extraSvg(c, W, F, ink, muted, line, bg);
  if (c.kind === 'table' || c.kind === 'dumbbell') return fwSvg(c, W, F, ink, muted, line, bg);
  let y = top;
  if (c.legend) {
    let lx = X0;
    c.legend.forEach((l) => {
      s += `<rect x="${lx}" y="${y}" width="12" height="12" rx="2" fill="${l.color}"/><text x="${lx + 18}" y="${y + 11}" font-size="13" fill="${ink}">${esc(l.name)}</text>`;
      lx += 18 + l.name.length * 7.2 + 22;
    });
    y += legendH;
  }
  if (c.kind === 'bar') {
    const max = niceMax(Math.max(...c.rows.map((r) => r.value))),
      sx = (v) => X0 + ((X1 - X0) * v) / max;
    for (let i = 0; i <= 4; i++) {
      const v = (max * i) / 4,
        x = sx(v);
      s += `<line x1="${x}" x2="${x}" y1="${y - 6}" y2="${y + n * rh}" stroke="${line}" stroke-width="1"/><text x="${x}" y="${y + n * rh + 18}" font-size="12" fill="${muted}" text-anchor="middle">${fmtFull(v)}</text>`;
    }
    c.rows.forEach((r, i) => {
      const yy = y + i * rh + (rh - bh) / 2,
        w = Math.max(2, sx(r.value) - X0);
      s += `<text x="${LW}" y="${yy + bh / 2 + 5}" font-size="14" fill="${ink}" text-anchor="end">${esc(r.label)}</text>
      <path d="${roundedBar(X0, yy, w, bh, 0, 4)}" fill="${r.color}"><title>${esc(r.label)}: ${r.txt ?? fmtFull(r.value)}</title></path>
      <text x="${X0 + w + 6}" y="${yy + bh / 2 + 5}" font-size="13" font-weight="700" fill="${ink}">${r.txt ?? fmtFull(r.value)}</text>`;
    });
  } else {
    const max = c.pct
        ? 100
        : niceMax(Math.max(...c.rows.map((r) => r.parts.reduce((a, p) => a + p.value, 0)))),
      sx = (v) => ((X1 - X0) * v) / max;
    for (let i = 0; i <= 4; i++) {
      const v = (max * i) / 4,
        x = X0 + sx(v);
      s += `<line x1="${x}" x2="${x}" y1="${y - 6}" y2="${y + n * rh}" stroke="${line}"/><text x="${x}" y="${y + n * rh + 18}" font-size="12" fill="${muted}" text-anchor="middle">${c.pct ? Math.round(v) + '%' : v.toFixed(v < 10 ? 1 : 0)}</text>`;
    }
    c.rows.forEach((r, i) => {
      const yy = y + i * rh + (rh - bh) / 2;
      let x = X0;
      const vis = r.parts.filter((p) => p.value > 0);
      s += `<text x="${LW}" y="${yy + bh / 2 + 5}" font-size="14" fill="${ink}" text-anchor="end">${esc(r.label)}</text>`;
      vis.forEach((p, j) => {
        const w = Math.max(1, sx(p.value) - (j < vis.length - 1 ? 2 : 0)),
          lab = c.pct ? `${p.value.toFixed(0)}%` : p.value.toFixed(2);
        s += `<path d="${roundedBar(x, yy, w, bh, j === 0 ? 4 : 0, j === vis.length - 1 ? 4 : 0)}" fill="${p.color}"><title>${esc(r.label)} · ${esc(p.name)}: ${c.pct ? fmtFull(p.raw) + ' (' + lab + ')' : lab + ' km²'}</title></path>`;
        if (w > 34)
          s += `<text x="${x + w / 2}" y="${yy + bh / 2 + 5}" font-size="12" font-weight="700" fill="${p.color === css('--zy') ? '#2a2300' : '#ffffff'}" text-anchor="middle">${lab}</text>`;
        x += sx(p.value);
      });
    });
  }
  s += `<text x="24" y="${H - 16}" font-size="11.5" fill="${muted}">${esc(c.src)} · Flood Scenario Explorer</text></svg>`;
  return s;
}

export { buildSvg, niceMax };
