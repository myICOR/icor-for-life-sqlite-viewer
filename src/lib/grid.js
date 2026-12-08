import { GRID_MIN_COLS, GRID_MAX_COLS, GRID_UNIT_PX, GRID_GAP_PX, SPAN_CAP } from '../grid-rules.js';

/* ----------------------------------------------------- the grid engine -- */

/* How many columns fit a container of this width, keeping cells roughly
 * GRID_UNIT_PX square. Phones get 2, wide panes get up to 6. */
function colsForWidth(width) {
  const w = Number(width) || 0;
  const cols = Math.floor((w + GRID_GAP_PX) / (GRID_UNIT_PX + GRID_GAP_PX));
  return Math.max(GRID_MIN_COLS, Math.min(GRID_MAX_COLS, cols));
}

/* The span a widget gets when its spec carries none (a 0.2.x file):
 * a stat is a small square, a chart a 2x2 block, a table a wide 3x2. */
function defaultSpanFor(tile) {
  if (tile.viz === 'stat') return { w: 1, h: 1 };
  if (tile.viz === 'table') return { w: 3, h: 2 };
  return { w: 2, h: 2 };
}

function clampLayout(l, cols) {
  const w = Math.max(1, Math.min(Math.floor(l.w) || 1, Math.min(cols, SPAN_CAP)));
  const h = Math.max(1, Math.min(Math.floor(l.h) || 1, SPAN_CAP));
  const x = Math.max(0, Math.min(Math.floor(l.x) || 0, cols - w));
  const y = Math.max(0, Math.floor(l.y) || 0);
  return { x, y, w, h };
}

function rectsCollide(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/* First free spot for a w x h rectangle, scanning rows top to bottom. */
function findSpot(placed, size, cols) {
  const w = Math.min(size.w, cols);
  for (let y = 0; ; y++) {
    for (let x = 0; x + w <= cols; x++) {
      const candidate = { x, y, w, h: size.h };
      if (!placed.some((p) => rectsCollide(candidate, p))) return candidate;
    }
  }
}

/* THE PACKING RULE, in plain words: the widget being placed stays exactly
 * where it was put; every other widget that overlaps it is pushed DOWN
 * until nothing overlaps; then everything floats UP into the gaps, in
 * reading order. Deterministic: the same input always packs the same. */
function packLayout(layouts, cols, anchorIndex) {
  const clamped = layouts.map((l) => clampLayout(l, cols));
  const order = clamped.map((l, i) => i).sort((a, b) =>
    (clamped[a].y - clamped[b].y) || (clamped[a].x - clamped[b].x) || (a - b));
  const out = new Array(clamped.length);
  const placed = [];
  /* The anchor claims its ground first. */
  if (anchorIndex >= 0 && anchorIndex < clamped.length) {
    out[anchorIndex] = Object.assign({}, clamped[anchorIndex]);
    placed.push(out[anchorIndex]);
  }
  /* Everyone else lands in reading order, pushed down past any overlap. */
  for (const i of order) {
    if (i === anchorIndex) continue;
    const l = Object.assign({}, clamped[i]);
    while (placed.some((p) => rectsCollide(l, p))) l.y++;
    out[i] = l;
    placed.push(l);
  }
  /* Float up: in reading order, every widget except the anchor rises while
   * the space above it is free. */
  const upOrder = out.map((l, i) => i).sort((a, b) =>
    (out[a].y - out[b].y) || (out[a].x - out[b].x) || (a - b));
  for (const i of upOrder) {
    if (i === anchorIndex) continue;
    const l = out[i];
    while (l.y > 0) {
      const above = { x: l.x, y: l.y - 1, w: l.w, h: l.h };
      if (out.some((other, j) => j !== i && rectsCollide(above, other))) break;
      l.y--;
    }
  }
  return out;
}

/* Layouts for every tile: the spec's own {x,y,w,h} where present, a
 * sensible default spot where not (the 0.2.x migration), everything
 * clamped to the column count and packed without overlaps. */
function normalizeLayout(tiles, cols) {
  const layouts = [];
  const placed = [];
  for (const tile of tiles) {
    if (tile.layout) {
      const l = clampLayout(tile.layout, cols);
      layouts.push(l);
      placed.push(l);
    } else {
      const spot = findSpot(placed, defaultSpanFor(tile), cols);
      layouts.push(spot);
      placed.push(spot);
    }
  }
  return packLayout(layouts, cols, -1);
}

/* The + tile shows only on an empty dashboard or in edit mode: a full
 * dashboard at rest is widgets and nothing else. */
function showAddTile(tileCount, editMode) {
  return tileCount === 0 || editMode === true;
}

/* What reaches the developer console: a stable line naming the place and
 * the error class, never SQL text and never database content. The full
 * message stays in the on-screen error UI. */
function safeLogLine(context, e) {
  return 'ICOR SQLite Viewer: ' + context + ' (' + ((e && e.name) || 'Error') + ')';
}

/* The sqlite3 path setting runs whatever it points to, so its shape is
 * checked before it is saved: absolute, and the file name says sqlite3. */
function checkSqlite3Path(path) {
  const p = String(path || '').trim();
  if (!p) return { ok: true, empty: true };
  const absolute = p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p);
  if (!absolute) return { ok: false, reason: 'Use a full path, for example /usr/bin/sqlite3.' };
  const base = p.split(/[\\/]/).pop().toLowerCase();
  if (!base.includes('sqlite3')) return { ok: false, reason: 'The file name should contain sqlite3. The plugin runs whatever this points to, so it only accepts a binary that at least says it is sqlite3.' };
  return { ok: true, path: p };
}

export {
  colsForWidth, defaultSpanFor, clampLayout, rectsCollide, findSpot, packLayout, normalizeLayout, showAddTile,
  safeLogLine, checkSqlite3Path,
};
