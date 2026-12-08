/* ---------------------------------------------------------- chart math -- */

/* A pleasant axis: round step sizes, ticks that land on round numbers. */
function niceScale(lo, hi, maxTicks) {
  let min = Number(lo);
  let max = Number(hi);
  if (!Number.isFinite(min)) min = 0;
  if (!Number.isFinite(max)) max = 0;
  if (min > max) { const t = min; min = max; max = t; }
  if (min === max) { max = min === 0 ? 1 : min + Math.abs(min) * 0.1; }
  const span = max - min;
  const count = Math.max(2, maxTicks || 5);
  const rough = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  let step = mag;
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (mag * m >= rough) { step = mag * m; break; }
  }
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = start; v <= end + step / 1e6; v += step) ticks.push(Math.round(v * 1e9) / 1e9);
  return { min: start, max: end, step, ticks };
}

/* Stacked bar segments: for each row, each series' [base, top]. Negative
 * values are clamped to zero rather than drawn downward; a stacked chart of
 * hours or counts has no meaningful negative direction. */
function stackRows(rows, seriesIdx) {
  return rows.map((row) => {
    let base = 0;
    return seriesIdx.map((i) => {
      const v = Math.max(0, Number(row[i]) || 0);
      const seg = [base, base + v];
      base += v;
      return seg;
    });
  });
}

function columnIndex(columns, name) { return columns.indexOf(name); }

/* The value a stat tile shows: the named y column of the first row, or the
 * first column when no y is named. The next column, if any, is the caption. */
function statOf(table, tile) {
  if (!table.rows.length) return { value: null, caption: '' };
  const row = table.rows[0];
  const yName = tile.y && tile.y.length ? tile.y[0] : table.columns[0];
  const yIdx = Math.max(0, columnIndex(table.columns, yName));
  const captionIdx = table.columns.findIndex((c, i) => i !== yIdx);
  return { value: row[yIdx], caption: captionIdx >= 0 ? String(row[captionIdx] === null ? '' : row[captionIdx]) : '' };
}

export { niceScale, stackRows, columnIndex, statOf };
