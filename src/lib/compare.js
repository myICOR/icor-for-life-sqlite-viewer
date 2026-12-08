import { formatNumber } from './format.js';
import { resolveTimeframe } from './widgets.js';

/* --------------------------------------------------- comparison rules -- */

const COMPARE_LABELS = { none: 'No comparison', previous: 'Previous period', last_year: 'Same period last year' };

/* A widget can compare periods only when it has a time column, a bounded
 * frame, and no series split. */
function canCompare(tile, globalTf) {
  const s = tile.source;
  if (!s || !s.timeColumn || s.series) return false;
  const frame = resolveTimeframe(s.timeframe, globalTf);
  return !(frame.preset === 'all');
}

/* The comparison badge, and which direction is good. Good is a property
 * of the metric, never of the sign: weight going down is a win. */
function deltaBadge(current, previous, favorable) {
  if (current === null || current === undefined || current === '') return null;
  if (previous === null || previous === undefined || previous === '') return null;
  const cur = Number(current);
  const prev = Number(previous);
  if (!Number.isFinite(cur) || !Number.isFinite(prev)) return null;
  const diff = cur - prev;
  const direction = diff > 0 ? 'up' : (diff < 0 ? 'down' : 'flat');
  let label;
  if (prev === 0) label = diff === 0 ? '0%' : (diff > 0 ? '+' : '-') + '100%';
  else {
    const pct = Math.round((diff / Math.abs(prev)) * 1000) / 10;
    label = (pct > 0 ? '+' : '') + formatNumber(pct) + '%';
  }
  const good = direction === 'flat' ? null : (direction === (favorable === 'down' ? 'down' : 'up'));
  return { direction, label, good, diff };
}

/* The preview gate as a state machine: a widget that never previewed
 * green does not save. Only 'ok' unlocks Save; any change makes the
 * preview stale again. */
function nextPreviewState(state, event) {
  if (event === 'change') return 'stale';
  if (event === 'run') return 'running';
  if (event === 'ok') return state === 'running' ? 'ok' : state;
  if (event === 'error') return state === 'running' ? 'error' : state;
  return state;
}

function canSave(previewState) { return previewState === 'ok'; }

/* Size presets for the form: names a member can pick without thinking in
 * grid cells. */
const SIZE_PRESETS = {
  small: { label: 'Small (a square)', w: 1, h: 1 },
  medium: { label: 'Medium', w: 2, h: 2 },
  wide: { label: 'Wide', w: 3, h: 2 },
  large: { label: 'Large', w: 3, h: 3 },
};

function sizePresetOf(layout) {
  if (!layout) return '';
  for (const [key, p] of Object.entries(SIZE_PRESETS)) {
    if (p.w === layout.w && p.h === layout.h) return key;
  }
  return '';
}

export { COMPARE_LABELS, canCompare, deltaBadge, nextPreviewState, canSave, SIZE_PRESETS, sizePresetOf };
