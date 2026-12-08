import { seriesPaletteFor } from '../constants.js';
import { formatNumber } from '../lib/format.js';
import { niceScale, stackRows, columnIndex, statOf } from '../lib/chart-math.js';
import { deltaBadge } from '../lib/compare.js';

/* ------------------------------------------------------------- charts -- */

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
  return el;
}

/* Charts are drawn to the size they are given, never stretched: the
 * viewBox is the real width and height of the chart's box, so text keeps
 * its size and nothing is cut by the tile edge. The box is measured, and
 * the chart is redrawn whenever the tile resizes. Where there is nothing
 * to measure (no layout yet, or the gates), the 640 x 260 frame stands in
 * and scales to the width, as before. */
const CHART_W = 640;
const CHART_H = 260;
/* Tick labels are 10px mono: about 0.6em a character. */
const TICK_CHAR_W = 6.2;
/* Below these the labels step aside before anything could be cut: no
 * x labels under CHART_MIN_X_H tall, no y labels under CHART_MIN_Y_W wide. */
const CHART_MIN_X_H = 90;
const CHART_MIN_Y_W = 140;
/* The legend goes before the plot gets shorter than this. */
const CHART_MIN_PLOT_WITH_LEGEND = 70;

/* The frame for a W x H chart: paddings, the plot, the y scale, and
 * which labels fit. Pure, so every size can be measured in the gates. */
function chartLayout(W, H, lo, hi, hasXLabels) {
  W = Math.max(1, Math.floor(W));
  H = Math.max(1, Math.floor(H));
  const top = 6;
  const right = 8;
  const showX = hasXLabels && H >= CHART_MIN_X_H;
  const bottom = showX ? 20 : 4;
  const plotH = Math.max(1, H - top - bottom);
  const scale = niceScale(lo, hi, Math.max(2, Math.min(5, Math.floor(plotH / 24))));
  const showY = W >= CHART_MIN_Y_W && plotH >= 30;
  const yText = scale.ticks.map((t) => formatNumber(t));
  const left = showY ? Math.ceil(Math.max(...yText.map((t) => t.length)) * TICK_CHAR_W) + 10 : 4;
  const plotW = Math.max(1, W - left - right);
  const yOf = (v) => top + plotH - ((v - scale.min) / (scale.max - scale.min)) * plotH;
  return { W, H, top, right, bottom, left, plotW, plotH, scale, showX, showY, yOf };
}

/* Which x labels to draw, where, and how anchored: thinned to what fits
 * the plot width, kept inside the chart, never overlapping. */
function xLabelPlan(L, xLabels, xOf) {
  if (!L.showX || !xLabels.length) return [];
  const texts = xLabels.map(shortXLabel);
  const n = texts.length;
  const widest = Math.max(...texts.map((t) => t.length)) * TICK_CHAR_W;
  const fit = Math.max(1, Math.floor(L.plotW / (widest + 10)));
  const every = Math.max(1, Math.ceil(n / Math.min(7, fit)));
  const out = [];
  let lastRight = -Infinity;
  for (let i = 0; i < n; i += every) {
    const half = (texts[i].length * TICK_CHAR_W) / 2;
    const x = Math.min(Math.max(xOf(i), half + 1), L.W - half - 1);
    if (x - half < lastRight + 6) continue;
    out.push({ i, x, text: texts[i] });
    lastRight = x + half;
  }
  return out;
}

function drawAxes(svg, L, xLabels, xOf) {
  for (const tick of L.scale.ticks) {
    const y = L.yOf(tick);
    svg.appendChild(svgEl('line', { x1: L.left, y1: y, x2: L.left + L.plotW, y2: y, class: 'icor-sqlv-gridline' }));
    if (!L.showY) continue;
    const label = svgEl('text', { x: L.left - 6, y: y + 3, 'text-anchor': 'end', class: 'icor-sqlv-tick' });
    label.textContent = formatNumber(tick);
    svg.appendChild(label);
  }
  /* The baseline is the axis; it separates, it does not frame. */
  svg.appendChild(svgEl('line', {
    x1: L.left, y1: L.top + L.plotH, x2: L.left + L.plotW, y2: L.top + L.plotH,
    class: 'icor-sqlv-baseline',
  }));
  for (const { x, text } of xLabelPlan(L, xLabels, xOf)) {
    const label = svgEl('text', { x: x.toFixed(1), y: L.H - L.bottom + 14, 'text-anchor': 'middle', class: 'icor-sqlv-tick' });
    label.textContent = text;
    svg.appendChild(label);
  }
}

function shortXLabel(v) {
  const s = String(v === null || v === undefined ? '' : v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(5) : (s.length > 10 ? s.slice(0, 10) : s);
}

function legendFor(parentEl, names, palette) {
  if (names.length < 2) return null;
  const legend = parentEl.createDiv({ cls: 'icor-sqlv-legend' });
  names.forEach((name, i) => {
    const item = legend.createSpan({ cls: 'icor-sqlv-legend-item' });
    item.setAttribute('title', name);
    const chip = item.createSpan({ cls: 'icor-sqlv-legend-chip' });
    chip.style.background = palette[i];
    item.createSpan({ cls: 'icor-sqlv-legend-name', text: name });
  });
  return legend;
}

/* A ResizeObserver built from the element's own window. Obsidian gives
 * every node `win`, which in a popout is the popout's window; the main
 * window's constructor may deliver late or never there. The global is the
 * fallback. Null when there is no ResizeObserver at all. */
function resizeObserverFor(el, callback) {
  const win = el && el.win;
  const Ctor = (win && win.ResizeObserver) || (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
  return Ctor ? new Ctor(callback) : null;
}

/* The chart's box: a measured drawing area over a one-line legend. The
 * legend steps aside when the plot would get too short. Redraws only when
 * the measured size changes; stops when the tile is gone. `observers`, when
 * given, collects the box's observer so its owner can disconnect it. */
function chartBox(parentEl, names, palette, draw, observers) {
  const box = parentEl.createDiv({ cls: 'icor-sqlv-chart-box' });
  const host = box.createDiv({ cls: 'icor-sqlv-chart-host' });
  const legend = legendFor(box, names, palette);
  let last = '';
  const redraw = () => {
    if (legend) {
      legend.classList.remove('is-hidden');
      const boxH = box.clientHeight;
      if (boxH > 0 && boxH - (legend.offsetHeight || 0) < CHART_MIN_PLOT_WITH_LEGEND) legend.classList.add('is-hidden');
    }
    const w = host.clientWidth;
    const h = host.clientHeight;
    const measured = w > 0 && h > 0;
    const W = measured ? Math.floor(w) : CHART_W;
    const H = measured ? Math.floor(h) : CHART_H;
    const key = W + 'x' + H + (measured ? '' : '?');
    if (key === last) return;
    last = key;
    host.empty();
    const attrs = { viewBox: '0 0 ' + W + ' ' + H, class: 'icor-sqlv-chart' + (measured ? ' is-measured' : ''), role: 'img' };
    if (measured) { attrs.width = W; attrs.height = H; }
    const svg = svgEl('svg', attrs);
    host.appendChild(svg);
    draw(svg, W, H);
  };
  redraw();
  const observer = resizeObserverFor(box, () => {
    if (!box.isConnected) { observer.disconnect(); return; }
    redraw();
  });
  if (observer) {
    observer.observe(box);
    if (observers) observers.push(observer);
  }
  return { box, host, legend, redraw };
}

/* A bar with only its top corners rounded; square when narrow. */
function barPath(x, y, w, h, r) {
  if (r <= 0 || h < r) {
    return 'M ' + x.toFixed(1) + ' ' + (y + h).toFixed(1) + ' V ' + y.toFixed(1) + ' H ' + (x + w).toFixed(1) + ' V ' + (y + h).toFixed(1) + ' Z';
  }
  return 'M ' + x.toFixed(1) + ' ' + (y + h).toFixed(1) +
    ' V ' + (y + r).toFixed(1) +
    ' Q ' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ' + (x + r).toFixed(1) + ' ' + y.toFixed(1) +
    ' H ' + (x + w - r).toFixed(1) +
    ' Q ' + (x + w).toFixed(1) + ' ' + y.toFixed(1) + ' ' + (x + w).toFixed(1) + ' ' + (y + r).toFixed(1) +
    ' V ' + (y + h).toFixed(1) + ' Z';
}

/* The prior period as a dotted ghost, aligned point-for-point with the
 * current period. Dots mean "another time", a state, not a category. */
function drawGhost(svg, ghost, { xOf, yOf, scale, color, top, count }) {
  if (!ghost || !ghost.rows || !ghost.rows.length) return;
  const vi = columnIndex(ghost.columns, 'value');
  if (vi < 0) return;
  let d = '';
  /* Point for point with the current period, never past its last point. */
  ghost.rows.slice(0, count).forEach((row, i) => {
    const v = Number(row[vi]);
    if (!Number.isFinite(v)) return;
    const y = Math.max(top, Math.min(yOf(scale.min), yOf(v)));
    d += (d ? ' L ' : 'M ') + xOf(i).toFixed(1) + ' ' + y.toFixed(1);
  });
  if (!d) return;
  const path = svgEl('path', {
    d, fill: 'none', 'stroke-width': 1.5, 'stroke-linecap': 'round',
    'stroke-dasharray': '2 4', class: 'icor-sqlv-ghost',
  });
  path.setAttribute('stroke', color);
  svg.appendChild(path);
}

function renderLineChart(parentEl, table, tile, extras) {
  const xIdx = columnIndex(table.columns, tile.x);
  const seriesNames = tile.y.filter((c) => columnIndex(table.columns, c) >= 0);
  const seriesIdx = seriesNames.map((c) => columnIndex(table.columns, c));
  if (xIdx < 0 || seriesIdx.length === 0 || table.rows.length === 0) {
    parentEl.createDiv({ cls: 'icor-sqlv-empty', text: 'No rows to draw.' });
    return;
  }
  const values = [];
  for (const row of table.rows) for (const i of seriesIdx) { const v = Number(row[i]); if (Number.isFinite(v)) values.push(v); }
  const ghost = extras && extras.ghost;
  if (ghost && ghost.rows) {
    const vi = columnIndex(ghost.columns || [], 'value');
    if (vi >= 0) for (const row of ghost.rows) { const v = Number(row[vi]); if (Number.isFinite(v)) values.push(v); }
  }
  const palette = seriesPaletteFor(seriesIdx.length);
  const xLabels = table.rows.map((r) => r[xIdx]);
  const n = table.rows.length;
  chartBox(parentEl, seriesNames, palette, (svg, W, H) => {
    /* A snug axis: a heart rate line living between 60 and 90 should use
     * the whole plot, not hover above an empty run down to zero. */
    const L = chartLayout(W, H, Math.min(...values), Math.max(...values), true);
    const xOf = (i) => L.left + (n === 1 ? L.plotW / 2 : (i / (n - 1)) * L.plotW);
    const yOf = L.yOf;
    drawAxes(svg, L, xLabels, xOf);
    seriesIdx.forEach((colIdx, s) => {
      let d = '';
      table.rows.forEach((row, i) => {
        const v = Number(row[colIdx]);
        if (!Number.isFinite(v)) return;
        d += (d ? ' L ' : 'M ') + xOf(i).toFixed(1) + ' ' + yOf(v).toFixed(1);
      });
      if (!d) return;
      /* Ruled, not drawn: this surface measures. */
      const path = svgEl('path', { d, fill: 'none', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      path.setAttribute('stroke', palette[s]);
      svg.appendChild(path);
    });
    if (ghost) drawGhost(svg, ghost, { xOf, yOf, scale: L.scale, color: palette[0], top: L.top, count: n });

    /* Hover: the pen points. A solid marker guide, marker dots on the
     * hovered points, and the values on a small chip. */
    const guide = svgEl('line', { y1: L.top, y2: L.top + L.plotH, class: 'icor-sqlv-guide', visibility: 'hidden' });
    const chip = svgEl('rect', { class: 'icor-sqlv-readout-chip', rx: 4, height: 18, visibility: 'hidden' });
    const readout = svgEl('text', { class: 'icor-sqlv-readout', visibility: 'hidden' });
    const dots = seriesIdx.map(() => {
      const dot = svgEl('circle', { r: 3, class: 'icor-sqlv-hover-dot', visibility: 'hidden' });
      svg.appendChild(dot);
      return dot;
    });
    svg.appendChild(guide);
    svg.appendChild(chip);
    svg.appendChild(readout);
    const hover = svgEl('rect', { x: L.left, y: L.top, width: L.plotW, height: L.plotH, fill: 'transparent' });
    svg.appendChild(hover);
    hover.addEventListener('mousemove', (ev) => {
      const rect = svg.getBoundingClientRect();
      const px = ((ev.clientX - rect.left) / rect.width) * W;
      const i = Math.max(0, Math.min(n - 1, Math.round(((px - L.left) / L.plotW) * (n - 1))));
      const x = xOf(i);
      guide.setAttribute('x1', x); guide.setAttribute('x2', x); guide.setAttribute('visibility', 'visible');
      const parts = [String(xLabels[i])];
      seriesIdx.forEach((colIdx, s) => {
        const v = Number(table.rows[i][colIdx]);
        if (Number.isFinite(v)) {
          parts.push(seriesNames[s] + ' ' + formatNumber(v) + (tile.unit ? ' ' + tile.unit : ''));
          dots[s].setAttribute('cx', x); dots[s].setAttribute('cy', yOf(v)); dots[s].setAttribute('visibility', 'visible');
        } else {
          dots[s].setAttribute('visibility', 'hidden');
        }
      });
      readout.textContent = parts.join('  ·  ');
      const flip = x > W / 2;
      readout.setAttribute('x', flip ? x - 10 : x + 10);
      readout.setAttribute('y', L.top + 12);
      readout.setAttribute('text-anchor', flip ? 'end' : 'start');
      readout.setAttribute('visibility', 'visible');
      const textW = typeof readout.getComputedTextLength === 'function'
        ? readout.getComputedTextLength() : readout.textContent.length * 6;
      chip.setAttribute('width', Math.ceil(textW) + 12);
      chip.setAttribute('x', flip ? x - 16 - textW : x + 4);
      chip.setAttribute('y', L.top);
      chip.setAttribute('visibility', 'visible');
    });
    hover.addEventListener('mouseleave', () => {
      guide.setAttribute('visibility', 'hidden');
      chip.setAttribute('visibility', 'hidden');
      readout.setAttribute('visibility', 'hidden');
      for (const dot of dots) dot.setAttribute('visibility', 'hidden');
    });
  }, extras && extras.observers);
}

function renderBarChart(parentEl, table, tile, extras) {
  const xIdx = columnIndex(table.columns, tile.x);
  const seriesNames = tile.y.filter((c) => columnIndex(table.columns, c) >= 0);
  const seriesIdx = seriesNames.map((c) => columnIndex(table.columns, c));
  if (xIdx < 0 || seriesIdx.length === 0 || table.rows.length === 0) {
    parentEl.createDiv({ cls: 'icor-sqlv-empty', text: 'No rows to draw.' });
    return;
  }
  const stacked = tile.stack && seriesIdx.length > 1;
  let top = 0;
  if (stacked) {
    for (const segs of stackRows(table.rows, seriesIdx)) top = Math.max(top, segs[segs.length - 1][1]);
  } else {
    for (const row of table.rows) for (const i of seriesIdx) top = Math.max(top, Number(row[i]) || 0);
  }
  const xLabels = table.rows.map((r) => r[xIdx]);
  const n = table.rows.length;
  const titleOf = (rowI, s, v) =>
    String(xLabels[rowI]) + ' · ' + seriesNames[s] + ' ' + formatNumber(v) + (tile.unit ? ' ' + tile.unit : '');
  const palette = seriesPaletteFor(seriesIdx.length);
  const ghost = extras && extras.ghost;
  chartBox(parentEl, seriesNames, palette, (svg, W, H) => {
    const L = chartLayout(W, H, 0, top, true);
    const slot = L.plotW / n;
    const gap = Math.min(4, slot * 0.2);
    const yOf = L.yOf;
    const xOfBar = (i) => L.left + i * slot + slot / 2;
    drawAxes(svg, L, xLabels, xOfBar);
    if (stacked) {
      const stacks = stackRows(table.rows, seriesIdx);
      stacks.forEach((segs, rowI) => {
        const x = L.left + rowI * slot + gap / 2;
        const w = Math.max(0.5, slot - gap);
        segs.forEach(([lo, hi], s) => {
          if (hi <= lo) return;
          /* Segments separated by 1px of tile ground, not by stroke. */
          const yTop = yOf(hi);
          const pixelH = Math.max(0.5, yOf(lo) - yTop);
          const isTopmost = segs.slice(s + 1).every(([l2, h2]) => h2 <= l2);
          const inset = isTopmost ? 0 : 1;
          const bar = svgEl('rect', {
            x: x.toFixed(1), y: (yTop + inset).toFixed(1),
            width: w.toFixed(1), height: Math.max(0.5, pixelH - inset).toFixed(1),
          });
          bar.setAttribute('fill', palette[s]);
          const t = svgEl('title', {});
          t.textContent = titleOf(rowI, s, hi - lo);
          bar.appendChild(t);
          svg.appendChild(bar);
        });
      });
    } else {
      const inner = Math.max(0.5, (slot - gap) / seriesIdx.length);
      /* Flat tops when narrow, a 4px round at wide bars. */
      const r = inner >= 8 ? Math.min(4, inner / 2) : 0;
      table.rows.forEach((row, rowI) => {
        seriesIdx.forEach((colIdx, s) => {
          const v = Number(row[colIdx]) || 0;
          if (v <= 0) return;
          const x = L.left + rowI * slot + gap / 2 + s * inner;
          const h = Math.max(0.5, yOf(0) - yOf(v));
          const bar = svgEl('path', { d: barPath(x, yOf(v), inner, h, r) });
          bar.setAttribute('fill', palette[s]);
          const t = svgEl('title', {});
          t.textContent = titleOf(rowI, s, v);
          bar.appendChild(t);
          svg.appendChild(bar);
        });
      });
    }
    if (ghost) drawGhost(svg, ghost, { xOf: xOfBar, yOf, scale: L.scale, color: 'var(--sqlv-fg-dim)', top: L.top, count: n });
  }, extras && extras.observers);
}

function renderStatTile(parentEl, table, tile, extras) {
  const { value, caption } = statOf(table, tile);
  const wrap = parentEl.createDiv({ cls: 'icor-sqlv-stat' });
  if (value === null || value === undefined) {
    wrap.createDiv({ cls: 'icor-sqlv-stat-value', text: 'no data' });
    return;
  }
  const line = wrap.createDiv({ cls: 'icor-sqlv-stat-value' });
  line.createSpan({ text: formatNumber(typeof value === 'string' ? value : Number(value)) });
  if (tile.unit) line.createSpan({ cls: 'icor-sqlv-stat-unit', text: ' ' + tile.unit });
  /* The comparison badge: the triangle points where the number went; the
   * color says whether that direction is good FOR THIS metric. */
  if (extras && extras.ghost && extras.ghost.rows && extras.ghost.rows.length) {
    const prev = extras.ghost.rows[0][0];
    const badge = deltaBadge(value, prev, extras.favorable);
    if (badge) {
      const cls = badge.good === null ? 'is-flat' : (badge.good ? 'is-good' : 'is-bad');
      const pill = line.createSpan({ cls: 'icor-sqlv-delta ' + cls });
      pill.createSpan({ text: (badge.direction === 'up' ? '▲ ' : badge.direction === 'down' ? '▼ ' : '') + badge.label });
      pill.setAttribute('aria-label', 'Compared with the ' + (extras.compare === 'last_year' ? 'same period last year' : 'previous period') + ': ' + badge.label);
      pill.setAttribute('title', 'vs ' + formatNumber(Number(prev)) + (tile.unit ? ' ' + tile.unit : ''));
    }
  }
  if (caption) wrap.createDiv({ cls: 'icor-sqlv-stat-caption', text: caption });
}

/* INKLINERL (1.3.0): a column whose values are numbers reads right-aligned, its head too, in tabular figures. A column
 * is a number column when every value that is there is a number (empty cells do not count). */
function columnKinds(columns, rows) {
  return columns.map((_, ci) => {
    let seen = false;
    for (const row of rows) {
      const v = row[ci];
      if (v === null || v === undefined || v === '') continue;
      if (typeof v !== 'number') return 'text';
      seen = true;
    }
    return seen ? 'num' : 'text';
  });
}

/* The row's id reads quiet (text-3): it names the row, it is not the data. */
function keyColumn(name) {
  return /^(id|rowid|_id)$/i.test(String(name || ''));
}

function renderResultTable(parentEl, table, { maxRows } = {}) {
  const cap = maxRows || 200;
  const scroller = parentEl.createDiv({ cls: 'icor-sqlv-table-scroll' });
  const t = scroller.createEl('table', { cls: 'icor-sqlv-table icor-sqlv-table--dense' });
  const head = t.createEl('thead').createEl('tr');
  const kinds = columnKinds(table.columns, table.rows.slice(0, cap));
  table.columns.forEach((col, ci) => {
    const th = head.createEl('th', { text: col });
    if (kinds[ci] === 'num') th.addClass('icor-sqlv-num');
  });
  const body = t.createEl('tbody');
  for (const row of table.rows.slice(0, cap)) {
    const tr = body.createEl('tr');
    row.forEach((v, ci) => {
      const td = tr.createEl('td', { text: v === null || v === undefined ? '' : String(v) });
      if (typeof v === 'number' || (kinds[ci] === 'num' && (v === null || v === undefined))) td.addClass('icor-sqlv-num');
      if (keyColumn(table.columns[ci])) td.addClass('icor-sqlv-idcell');
    });
  }
  if (table.rows.length > cap) {
    parentEl.createDiv({ cls: 'icor-sqlv-note', text: 'Showing the first ' + cap + ' of ' + table.rows.length + ' rows.' });
  }
  return scroller;
}

function renderTile(tileEl, tileSpec, table, extras) {
  if (tileSpec.title) {
    const title = tileEl.createDiv({ cls: 'icor-sqlv-tile-title', text: tileSpec.title });
    title.setAttribute('title', tileSpec.title);
  }
  const body = tileEl.createDiv({ cls: 'icor-sqlv-tile-body' });
  if (tileSpec.viz === 'stat') renderStatTile(body, table, tileSpec, extras);
  else if (tileSpec.viz === 'line') renderLineChart(body, table, tileSpec, extras);
  else if (tileSpec.viz === 'bar') renderBarChart(body, table, tileSpec, extras);
  else renderResultTable(body, table, { maxRows: 50 });
}

export {
  TICK_CHAR_W, CHART_MIN_X_H, CHART_MIN_Y_W, chartLayout, xLabelPlan, resizeObserverFor, barPath, columnKinds,
  keyColumn, renderResultTable, renderTile,
};
