import { normalizePath } from 'obsidian';
import { VIZ_KINDS } from '../constants.js';
import { SPAN_CAP, DEFAULT_SETTINGS } from '../grid-rules.js';
import { stemOf } from './format.js';
import { gateStatement } from './gate.js';
import { DEFAULT_GLOBAL_TIMEFRAME, validTimeframe, sqlForWidget, checkWidgetSource } from './widgets.js';

/* ---------------------------------------------------- dashboard specs -- */

/* A dashboard is a JSON file: { id, title, database?, globalTimeframe?,
 * tiles: [...] }. A tile is either a raw SQL tile
 * { title, sql, viz, x, y, unit?, stack? } or a built widget
 * { title, viz, unit?, stack?, source: { database?, table, metric, agg,
 * filter?, series?, groupBy?, timeColumn?, timeframe? } }. Raw SQL passes
 * the statement gate at parse time; built widgets get their SQL generated
 * by sqlForWidget, through the same gate at query time. */
function parseDashboardSpec(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'This file is not valid JSON. ' + e.message };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'A dashboard file must be a JSON object.' };
  }
  if (typeof raw.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/i.test(raw.id)) {
    return { ok: false, reason: 'The dashboard needs an "id": lowercase letters, digits and hyphens.' };
  }
  if (typeof raw.title !== 'string' || !raw.title.trim()) {
    return { ok: false, reason: 'The dashboard needs a "title".' };
  }
  if (raw.database !== undefined && (typeof raw.database !== 'string' || !raw.database.trim())) {
    return { ok: false, reason: 'The "database" must be a vault path like "' + DEFAULT_SETTINGS.dataFolder + '/example.db".' };
  }
  if (!validTimeframe(raw.globalTimeframe, false)) {
    return { ok: false, reason: 'The "globalTimeframe" must be a preset like {"preset":"90d"} or {"from":"YYYY-MM-DD","to":"YYYY-MM-DD"}.' };
  }
  if (!Array.isArray(raw.tiles)) {
    return { ok: false, reason: 'The dashboard needs a "tiles" list. An empty list is fine; the builder adds widgets to it.' };
  }
  const database = raw.database ? normalizePath(raw.database.trim()) : '';
  const tiles = [];
  for (let i = 0; i < raw.tiles.length; i++) {
    const t = raw.tiles[i];
    const at = 'Tile ' + (i + 1);
    if (!t || typeof t !== 'object') return { ok: false, reason: at + ' must be a JSON object.' };
    if (!VIZ_KINDS.has(t.viz)) return { ok: false, reason: at + ' needs a "viz" of line, bar, stat or table.' };

    let layout;
    if (t.layout !== undefined) {
      const l = t.layout;
      const wholeAtLeast = (v, min) => Number.isInteger(v) && v >= min;
      if (!l || typeof l !== 'object'
        || !wholeAtLeast(l.x, 0) || !wholeAtLeast(l.y, 0)
        || !wholeAtLeast(l.w, 1) || !wholeAtLeast(l.h, 1)
        || l.w > SPAN_CAP || l.h > SPAN_CAP) {
        return { ok: false, reason: at + ': "layout" must be {x, y, w, h} in whole grid cells, w and h at least 1 and at most ' + SPAN_CAP + '.' };
      }
      layout = { x: l.x, y: l.y, w: l.w, h: l.h };
    }

    if (t.source !== undefined) {
      /* A built widget. */
      if (t.viz === 'table') return { ok: false, reason: at + ': a built widget draws a line, bar or stat; use an SQL tile for a table.' };
      const check = checkWidgetSource(t.source, t.viz, at);
      if (!check.ok) return check;
      if (!t.source.database && !database) return { ok: false, reason: at + ' needs a database, on the widget or on the dashboard.' };
      const compare = t.compare === undefined ? 'none' : t.compare;
      if (!['none', 'previous', 'last_year'].includes(compare)) {
        return { ok: false, reason: at + ': "compare" must be none, previous or last_year.' };
      }
      if (compare !== 'none' && t.source.series) {
        return { ok: false, reason: at + ': a widget split into series cannot also compare periods. Remove the dimension or the comparison.' };
      }
      const favorable = t.favorable === undefined ? 'up' : t.favorable;
      if (favorable !== 'up' && favorable !== 'down') {
        return { ok: false, reason: at + ': "favorable" must be "up" or "down" (which direction counts as good).' };
      }
      tiles.push({
        title: typeof t.title === 'string' ? t.title : '',
        viz: t.viz,
        unit: typeof t.unit === 'string' ? t.unit : '',
        stack: t.stack === true,
        layout,
        compare,
        favorable,
        source: {
          database: t.source.database ? normalizePath(t.source.database) : '',
          table: t.source.table,
          metric: typeof t.source.metric === 'string' ? t.source.metric : '',
          agg: check.agg,
          filters: check.filters,
          series: t.source.series || undefined,
          groupBy: t.source.groupBy || undefined,
          timeColumn: t.source.timeColumn || undefined,
          timeframe: t.source.timeframe === undefined ? 'global' : t.source.timeframe,
        },
      });
      continue;
    }

    /* A raw SQL tile. */
    if (typeof t.sql !== 'string' || !t.sql.trim()) return { ok: false, reason: at + ' needs an "sql" query or a "source".' };
    const gate = gateStatement(t.sql);
    if (!gate.ok) return { ok: false, reason: at + ': ' + gate.reason };
    if (!database) return { ok: false, reason: at + ' is an SQL tile, so the dashboard needs a top-level "database".' };
    const y = Array.isArray(t.y) ? t.y.slice() : (typeof t.y === 'string' && t.y ? [t.y] : []);
    if (y.some((c) => typeof c !== 'string' || !c)) return { ok: false, reason: at + ': every "y" entry must be a column name.' };
    if ((t.viz === 'line' || t.viz === 'bar')) {
      if (typeof t.x !== 'string' || !t.x) return { ok: false, reason: at + ' needs an "x" column for a ' + t.viz + ' chart.' };
      if (y.length === 0) return { ok: false, reason: at + ' needs a "y" column for a ' + t.viz + ' chart.' };
    }
    tiles.push({
      title: typeof t.title === 'string' ? t.title : '',
      sql: t.sql,
      viz: t.viz,
      x: typeof t.x === 'string' ? t.x : '',
      y,
      unit: typeof t.unit === 'string' ? t.unit : '',
      stack: t.stack === true,
      layout,
    });
  }
  return {
    ok: true,
    spec: {
      id: raw.id,
      title: raw.title.trim(),
      database,
      globalTimeframe: raw.globalTimeframe || DEFAULT_GLOBAL_TIMEFRAME,
      tiles,
    },
  };
}

/* The database a tile actually reads. */
function tileDatabase(tile, spec) {
  return (tile.source && tile.source.database) || spec.database || '';
}

/* The SQL a tile actually runs. */
function tileSql(tile, spec) {
  return tile.source ? sqlForWidget(tile, spec.globalTimeframe) : tile.sql;
}

/* A parsed spec back to the JSON the builder saves. The inverse of
 * parseDashboardSpec for everything the plugin understands; unknown keys
 * from hand-edited files are not carried (the parser ignored them too). */
function specToJson(spec) {
  const out = { id: spec.id, title: spec.title };
  if (spec.database) out.database = spec.database;
  out.globalTimeframe = spec.globalTimeframe || DEFAULT_GLOBAL_TIMEFRAME;
  out.tiles = spec.tiles.map((t) => {
    const tile = {};
    if (t.title) tile.title = t.title;
    tile.viz = t.viz;
    if (t.unit) tile.unit = t.unit;
    if (t.stack) tile.stack = true;
    if (t.layout) tile.layout = { x: t.layout.x, y: t.layout.y, w: t.layout.w, h: t.layout.h };
    if (t.compare && t.compare !== 'none') tile.compare = t.compare;
    if (t.favorable && t.favorable !== 'up') tile.favorable = t.favorable;
    if (t.source) {
      const s = {};
      if (t.source.database) s.database = t.source.database;
      s.table = t.source.table;
      if (t.source.metric) s.metric = t.source.metric;
      s.agg = t.source.agg;
      if (t.source.filters && t.source.filters.length) {
        s.filters = t.source.filters.map((row) => {
          const out = { column: row.column, op: row.op };
          if (row.value !== undefined) out.value = row.value;
          return out;
        });
      }
      if (t.source.series) s.series = t.source.series;
      if (t.source.groupBy) s.groupBy = t.source.groupBy;
      if (t.source.timeColumn) s.timeColumn = t.source.timeColumn;
      s.timeframe = t.source.timeframe === undefined ? 'global' : t.source.timeframe;
      tile.source = s;
    } else {
      tile.sql = t.sql;
      if (t.x) tile.x = t.x;
      if (t.y && t.y.length) tile.y = t.y.length === 1 ? t.y[0] : t.y;
    }
    return tile;
  });
  return JSON.stringify(out, null, 2) + '\n';
}

/* Where a dashboard's computed results live in the vault, so Obsidian Sync
 * carries them to devices that cannot open the database itself. Since
 * 0.2.0 a dashboard can read several databases, so the cache is keyed by
 * dashboard id; cachePathFor stays for reading a 0.1.x cache. */
function cachePathFor(cacheFolder, dbPath, dashboardId) {
  return normalizePath(cacheFolder + '/' + stemOf(dbPath) + '/' + dashboardId + '.json');
}

function dashCachePath(cacheFolder, dashboardId) {
  return normalizePath(cacheFolder + '/dashboards/' + dashboardId + '.json');
}

/* The catalog a desktop writes next to the cache: enough schema for the
 * mobile picker when the database itself cannot be opened there. */
/* A short stable key for a database: the stem stays readable, the FNV-1a
 * hash of the full vault path keeps two same-named databases apart. */
function shortHash(text) {
  let h = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function dbKeyOf(dbPath) {
  return stemOf(dbPath) + '-' + shortHash(normalizePath(dbPath));
}

/* Base64 decoding that works in every runtime the plugin sees: Node's
 * Buffer on the Electron desktop and in the gates, atob in the mobile
 * web view. Used for the embedded sql.js wasm at the end of this file. */
function bytesOfB64(b64) {
  if (typeof Buffer === 'function' && typeof Buffer.from === 'function') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function catalogPathFor(cacheFolder, dbPath) {
  return normalizePath(cacheFolder + '/catalogs/' + dbKeyOf(dbPath) + '.json');
}

/* Where a 0.5.0 catalog lived, read as a fallback until it regenerates. */
function legacyCatalogPathFor(cacheFolder, dbPath) {
  return normalizePath(cacheFolder + '/catalogs/' + stemOf(dbPath) + '.json');
}

export {
  parseDashboardSpec, tileDatabase, tileSql, specToJson, cachePathFor, dashCachePath, shortHash, dbKeyOf,
  bytesOfB64, catalogPathFor, legacyCatalogPathFor,
};
