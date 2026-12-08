import { SERIES_CEILING } from '../constants.js';
import { quoteIdent, quoteLiteral, filterClause } from './query.js';
import { columnIndex } from './chart-math.js';

/* ------------------------------------------- widgets built without SQL -- */

/* A structured widget names what it wants (database, table, metric,
 * aggregation, slices, time) and deterministic code turns that into SQL,
 * always through quoteIdent and quoteLiteral, always through the statement
 * gate. One render path for hand-written SQL tiles and built widgets. */

const AGGS = { sum: 'SUM', avg: 'AVG', min: 'MIN', max: 'MAX', count: 'COUNT', latest: 'LATEST' };
const AGG_LABELS = { sum: 'Add up', avg: 'Average', min: 'Lowest', max: 'Highest', count: 'Count rows', latest: 'Latest value' };
const PRESETS = { '7d': { days: 7 }, '30d': { days: 30 }, '90d': { days: 90 }, '12m': { months: 12 }, all: null };
const PRESET_LABELS = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', '12m': 'Last 12 months', all: 'All time' };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_GLOBAL_TIMEFRAME = { preset: '90d' };

/* Is this a usable timeframe value? 'global' means: follow the dashboard. */
function validTimeframe(tf, allowGlobal) {
  if (tf === undefined || tf === null) return true;
  if (tf === 'global') return !!allowGlobal;
  if (typeof tf !== 'object') return false;
  if (tf.preset !== undefined) return Object.prototype.hasOwnProperty.call(PRESETS, tf.preset);
  if (tf.from !== undefined || tf.to !== undefined) return DATE_RE.test(String(tf.from)) && DATE_RE.test(String(tf.to));
  return false;
}

/* A widget set to "global" takes the dashboard's range; a fixed one keeps
 * its own; nothing at all falls back to the dashboard as well. */
function resolveTimeframe(tf, globalTf) {
  const fallback = globalTf || DEFAULT_GLOBAL_TIMEFRAME;
  if (tf === undefined || tf === null || tf === 'global') return fallback;
  return tf;
}

/* The filter operators, in plain words. Each maps one filter row to one
 * SQL condition, always through quoteIdent and quoteLiteral. */
const FILTER_OPS = {
  eq: { label: 'is', sql: (c, v) => quoteIdent(c) + ' = ' + quoteLiteral(v) },
  ne: { label: 'is not', sql: (c, v) => quoteIdent(c) + ' <> ' + quoteLiteral(v) },
  contains: { label: 'contains', sql: (c, v) => filterClause(c, v) },
  not_contains: { label: 'does not contain', sql: (c, v) => 'NOT (' + filterClause(c, v) + ')' },
  gt: { label: 'greater than', sql: (c, v) => quoteIdent(c) + ' > ' + quoteLiteral(v) },
  gte: { label: 'at least', sql: (c, v) => quoteIdent(c) + ' >= ' + quoteLiteral(v) },
  lt: { label: 'less than', sql: (c, v) => quoteIdent(c) + ' < ' + quoteLiteral(v) },
  lte: { label: 'at most', sql: (c, v) => quoteIdent(c) + ' <= ' + quoteLiteral(v) },
  empty: { label: 'is empty', noValue: true, sql: (c) => '(' + quoteIdent(c) + " IS NULL OR " + quoteIdent(c) + " = '')" },
  not_empty: { label: 'is not empty', noValue: true, sql: (c) => '(' + quoteIdent(c) + " IS NOT NULL AND " + quoteIdent(c) + " <> '')" },
};

function filterConditionOf(row) {
  const op = FILTER_OPS[row.op || 'eq'];
  if (!op) return '';
  return op.sql(row.column, row.value);
}

/* Every filter row of a source as one AND chain. */
function filtersCondOf(s) {
  const rows = Array.isArray(s.filters) ? s.filters : [];
  return rows.map(filterConditionOf).filter(Boolean).join(' AND ');
}

/* The WHERE pieces for a timeframe. Presets anchor on the newest row the
 * table has (per filter), not on today, so a chart over a data set that
 * stopped updating still shows its last days instead of nothing.
 * `shift` widens the view backwards: 'previous' is the period before the
 * current one, 'year' is the same period one year earlier. */
function timeframeConditions({ table, timeColumn, frame, filterCond, shift }) {
  if (!timeColumn || !frame) return [];
  const col = quoteIdent(timeColumn);
  if (frame.preset !== undefined) {
    const span = PRESETS[frame.preset];
    if (!span) return []; /* 'all' has no previous period either */
    const step = span.days ? span.days + ' day' : span.months + ' month';
    const anchor = '(SELECT MAX(' + col + ') FROM ' + quoteIdent(table) + (filterCond ? ' WHERE ' + filterCond : '') + ')';
    if (shift === 'previous') {
      return [
        col + ' >= date(' + anchor + ", '-" + (span.days ? span.days * 2 + ' day' : span.months * 2 + ' month') + "')",
        col + ' < date(' + anchor + ", '-" + step + "')",
      ];
    }
    if (shift === 'year') {
      return [
        col + ' >= date(' + anchor + ", '-1 year', '-" + step + "')",
        col + " <= date(" + anchor + ", '-1 year')",
      ];
    }
    return [col + ' >= date(' + anchor + ", '-" + step + "')"];
  }
  if (shift === 'previous') {
    const spanDays = "(julianday(" + quoteLiteral(frame.to) + ") - julianday(" + quoteLiteral(frame.from) + ") + 1)";
    return [
      col + ' >= date(' + quoteLiteral(frame.from) + ", '-' || " + spanDays + " || ' day')",
      col + ' < ' + quoteLiteral(frame.from),
    ];
  }
  if (shift === 'year') {
    return [
      col + ' >= date(' + quoteLiteral(frame.from) + ", '-1 year')",
      col + ' <= date(' + quoteLiteral(frame.to) + ", '-1 year')",
    ];
  }
  return [
    col + ' >= ' + quoteLiteral(frame.from),
    col + ' <= ' + quoteLiteral(frame.to),
  ];
}

/* Descriptor to SQL. Charts come back as (x[, series], value); stats as a
 * single value row. Pure and deterministic: the same descriptor and the
 * same global range always produce the same string. `shift` produces the
 * comparison period's twin query. */
function sqlForWidget(tile, globalTf, shift) {
  const s = tile.source;
  const table = quoteIdent(s.table);
  const filterCond = filtersCondOf(s);
  const conds = filterCond ? [filterCond] : [];
  const frame = resolveTimeframe(s.timeframe, globalTf);
  conds.push(...timeframeConditions({ table: s.table, timeColumn: s.timeColumn, frame, filterCond, shift }));
  const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';

  if (tile.viz === 'stat') {
    if (s.agg === 'latest') {
      return 'SELECT ' + quoteIdent(s.metric) + ' AS value' + (s.timeColumn ? ', ' + quoteIdent(s.timeColumn) + ' AS at' : '') +
        ' FROM ' + table + where +
        (s.timeColumn ? ' ORDER BY ' + quoteIdent(s.timeColumn) + ' DESC' : '') + ' LIMIT 1';
    }
    const expr = s.agg === 'count' ? 'COUNT(*)' : AGGS[s.agg] + '(' + quoteIdent(s.metric) + ')';
    return 'SELECT ' + expr + ' AS value FROM ' + table + where;
  }

  const groupBy = s.groupBy || s.timeColumn;
  const expr = s.agg === 'count' ? 'COUNT(*)' : AGGS[s.agg] + '(' + quoteIdent(s.metric) + ')';
  let sql = 'SELECT ' + quoteIdent(groupBy) + ' AS x';
  if (s.series) sql += ', ' + quoteIdent(s.series) + ' AS series';
  sql += ', ' + expr + ' AS value FROM ' + table + where;
  sql += ' GROUP BY ' + quoteIdent(groupBy) + (s.series ? ', ' + quoteIdent(s.series) : '');
  sql += ' ORDER BY ' + quoteIdent(groupBy);
  return sql;
}

/* Long (x, series, value) rows to wide columns, one per series, so the
 * chart renderer sees the same shape a hand-written multi-column query
 * produces. Series are ordered by total, biggest first, capped at 8. */
function pivotSeries(table) {
  const xi = columnIndex(table.columns, 'x');
  const si = columnIndex(table.columns, 'series');
  const vi = columnIndex(table.columns, 'value');
  if (xi < 0 || si < 0 || vi < 0) return table;
  const totals = new Map();
  for (const row of table.rows) {
    const key = String(row[si]);
    totals.set(key, (totals.get(key) || 0) + (Number(row[vi]) || 0));
  }
  const ranked = [...totals.keys()].sort((a, b) => (totals.get(b) || 0) - (totals.get(a) || 0));
  /* The extent is bounded by design, never by data: at six or more series
   * the top four keep their lenses and the rest aggregate as Other. */
  const degrade = ranked.length > SERIES_CEILING;
  const names = degrade ? ranked.slice(0, SERIES_CEILING - 1) : ranked;
  const index = new Map(names.map((n, i) => [n, i]));
  const otherSlot = degrade ? names.length : -1;
  const width = names.length + (degrade ? 1 : 0);
  const xOrder = [];
  const byX = new Map();
  for (const row of table.rows) {
    const x = row[xi];
    const key = String(x);
    if (!byX.has(key)) { byX.set(key, new Array(width).fill(null)); xOrder.push(x); }
    let slot = index.get(String(row[si]));
    if (slot === undefined) slot = otherSlot;
    if (slot >= 0) {
      const cells = byX.get(key);
      const v = Number(row[vi]);
      if (Number.isFinite(v)) cells[slot] = (cells[slot] || 0) + v;
    }
  }
  const columns = ['x', ...names];
  if (degrade) columns.push('Other');
  return { columns, rows: xOrder.map((x) => [x, ...byX.get(String(x))]) };
}

/* What the renderer needs for any tile: the tile's own axes for a raw SQL
 * tile, generated axes (and a pivot when there is a series) for a built
 * one. Pure, so the live path and the cache path share it. */
function prepareTileForRender(tile, table) {
  if (!tile.source) return { spec: tile, table };
  if (tile.viz === 'stat') {
    return { spec: { title: tile.title, viz: 'stat', y: ['value'], unit: tile.unit }, table };
  }
  if (tile.source.series) {
    const wide = pivotSeries(table);
    return {
      spec: { title: tile.title, viz: tile.viz, x: 'x', y: wide.columns.slice(1), unit: tile.unit, stack: tile.stack },
      table: wide,
    };
  }
  return { spec: { title: tile.title, viz: tile.viz, x: 'x', y: ['value'], unit: tile.unit, stack: false }, table };
}

/* Validate one structured source. Returns { ok } or { ok, reason }. */
function checkWidgetSource(s, viz, at) {
  if (!s || typeof s !== 'object') return { ok: false, reason: at + ': "source" must be an object.' };
  if (typeof s.table !== 'string' || !s.table) return { ok: false, reason: at + ' needs a "table".' };
  const agg = s.agg === undefined ? 'sum' : s.agg;
  if (!AGGS[agg]) return { ok: false, reason: at + ': "agg" must be one of sum, avg, min, max, count, latest.' };
  if (agg !== 'count' && (typeof s.metric !== 'string' || !s.metric)) return { ok: false, reason: at + ' needs a "metric" column.' };
  if (agg === 'latest' && viz !== 'stat') return { ok: false, reason: at + ': "latest" only works on a stat widget.' };
  const rawFilters = s.filters !== undefined ? s.filters
    : (s.filter !== undefined ? [Object.assign({ op: 'eq' }, s.filter)] : []);
  if (!Array.isArray(rawFilters)) return { ok: false, reason: at + ': "filters" must be a list of rows.' };
  const filters = [];
  for (const row of rawFilters) {
    if (!row || typeof row.column !== 'string' || !row.column) {
      return { ok: false, reason: at + ': every filter row needs a "column".' };
    }
    const op = row.op === undefined ? 'eq' : row.op;
    if (!FILTER_OPS[op]) {
      return { ok: false, reason: at + ': a filter "op" must be one of ' + Object.keys(FILTER_OPS).join(', ') + '.' };
    }
    if (!FILTER_OPS[op].noValue && (row.value === undefined || row.value === null)) {
      return { ok: false, reason: at + ': the filter on ' + row.column + ' needs a "value".' };
    }
    filters.push({ column: row.column, op, value: FILTER_OPS[op].noValue ? undefined : String(row.value) });
  }
  if (s.series !== undefined && (typeof s.series !== 'string' || !s.series)) return { ok: false, reason: at + ': "series" must be a column name.' };
  if (s.series && viz === 'stat') return { ok: false, reason: at + ': a stat widget cannot be split into series.' };
  if (s.groupBy !== undefined && (typeof s.groupBy !== 'string' || !s.groupBy)) return { ok: false, reason: at + ': "groupBy" must be a column name.' };
  if (s.timeColumn !== undefined && (typeof s.timeColumn !== 'string' || !s.timeColumn)) return { ok: false, reason: at + ': "timeColumn" must be a column name.' };
  if (!validTimeframe(s.timeframe, true)) return { ok: false, reason: at + ': "timeframe" must be "global", a preset like {"preset":"90d"}, or {"from":"YYYY-MM-DD","to":"YYYY-MM-DD"}.' };
  if (viz !== 'stat' && !s.groupBy && !s.timeColumn) return { ok: false, reason: at + ' needs a "groupBy" or a "timeColumn" to chart over.' };
  if (s.database !== undefined && (typeof s.database !== 'string' || !s.database)) return { ok: false, reason: at + ': "database" must be a vault path.' };
  return { ok: true, agg, filters };
}

/* Column-type helpers for the picker and the catalog. */
function isNumericType(type) { return /INT|REAL|FLOA|DOUB|NUM|DEC/i.test(String(type || '')); }
function isTextType(type) { const t = String(type || ''); return t === '' || /CHAR|TEXT|CLOB/i.test(t); }

/* A friendly guess at the time column: the names the tables actually
 * use, most specific first. Just a default; the picker lets it change. */
function guessTimeColumn(columns) {
  const names = columns.map((c) => c.name);
  for (const exact of ['local_date', 'batch_id', 'snapshot_date', 'period_end']) {
    if (names.includes(exact)) return exact;
  }
  return names.find((n) => /date|_at$|^at$|timestamp|day|week|month/i.test(n)) || '';
}

/* Case-insensitive word match for the picker lists: every word the member
 * typed must appear somewhere in the label or the detail. */
function matchesNeedle(needle, label, detail) {
  const hay = (String(label || '') + ' ' + String(detail || '')).toLowerCase();
  return String(needle || '').toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

export {
  AGG_LABELS, PRESET_LABELS, DATE_RE, DEFAULT_GLOBAL_TIMEFRAME, validTimeframe, resolveTimeframe, FILTER_OPS,
  filterConditionOf, filtersCondOf, timeframeConditions, sqlForWidget, pivotSeries, prepareTileForRender,
  checkWidgetSource, isNumericType, isTextType, guessTimeColumn, matchesNeedle,
};
