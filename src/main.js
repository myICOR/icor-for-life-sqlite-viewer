/* ICOR SQLite Viewer
 *
 * Open, browse and chart the SQLite databases that live inside the vault,
 * read-only, on every device.
 *
 * The shape, in one paragraph. A vault can carry real databases next to its
 * notes: an Apple Health archive of fifteen million rows, an engagement log,
 * an analytics snapshot store. This plugin opens them where they are. Click
 * a `.db` file and a browser opens: tables with row counts, the schema, the
 * data page by page, and a console for your own read-only SQL. Dashboards
 * are small JSON files in the vault; the plugin runs their queries and draws
 * the charts itself, in the vault's own colors. Nothing is ever written to
 * a database, by design and by a tested gate.
 *
 * THE ONE RULE: read, never write. Enforced twice. Every database is opened
 * read-only (the `-readonly` flag plus a `mode=ro` file URI on the desktop,
 * an in-memory copy on mobile), and every statement passes a gate first:
 * exactly one statement, starting with SELECT, WITH, PRAGMA or EXPLAIN,
 * with ATTACH refused outright. The gate lives in the pure library and is
 * measured in test/gate.test.mjs.
 *
 * Two engines, chosen per database:
 *
 *   ENGINE A (desktop): the system `sqlite3` command line tool, one process
 *   per query, results as JSON. This is how a 6 GB database answers in
 *   milliseconds: the file is never loaded, the indexes do the work. The
 *   SQL travels as an argument to execFile, never through a shell.
 *
 *   ENGINE B (mobile, and desktop fallback): sql.js, a WebAssembly build of
 *   SQLite vendored into the plugin folder. It loads the whole file into
 *   memory, so a size cap (default 200 MB) guards it, with a plain
 *   explanation when a database is over the cap.
 *
 * Databases over the cap still reach the phone through the DASHBOARD CACHE:
 * when a dashboard renders on the desktop, its query results are written as
 * JSON into the vault, Obsidian Sync carries them, and the phone renders
 * the same dashboard from the cache with a visible "computed on desktop"
 * line. The big file itself never travels.
 *
 * Three layers, in src/ (1.6.1: modules, bundled into main.js by
 * esbuild.config.mjs):
 *
 *   1. A pure library (src/lib/, with src/constants.js and
 *      src/grid-rules.js): the statement gate, the row cap, query building
 *      for the browser, CSV export, dashboard spec parsing, migration
 *      planning, chart scales. No fs. Exposed as
 *      `IcorSqliteViewerPlugin.lib` for the gates.
 *   2. The engines (src/engines.js): the sqlite3 process runner and the
 *      sql.js loader. Every child_process and path handle arrives through a
 *      `deps` object built inside a function behind `Platform.isDesktopApp`,
 *      so the module loads clean on a phone and the gates can hand in a
 *      fake process runner and watch the arguments.
 *   3. The Obsidian surface: the charts (src/ui/), the database browser,
 *      the dashboards and the JSON views (src/views/), the builder, the
 *      database index and the migration modal (src/modals/), the settings
 *      tab (src/settings.js), the starters and the plugin (src/plugin.js).
 *
 * Plain JavaScript modules, no runtime npm dependencies: the build bundles
 * src/ and nothing else (npm run build; npm run gate checks main.js is what
 * src/ builds). The one vendored exception is sql.js (vendor/sql-wasm.js
 * + vendor/sql-wasm.wasm, pinned 1.13.0, MIT, see THIRD-PARTY-NOTICES.md), embedded
 * by the build. Plain words in every string the member reads.
 */

import './host.js';
import { READ_PRAGMAS, READ_PRAGMA_FUNCS, seriesPaletteFor } from './constants.js';
import {
  LEGACY_DATA_FOLDERS, LEGACY_DATA_FOLDER, adoptLegacyFolders, schemaDataFolder, followSchemaFolder,
  BUILTIN_DATA_FOLDER, DEFAULT_SETTINGS,
} from './grid-rules.js';
import { extOf, baseName, stemOf, formatBytes, formatNumber, relativeTime } from './lib/format.js';
import { stripSqlNoise, gateStatement, applyRowCap } from './lib/gate.js';
import { cliTable, wasmTable, toCsv } from './lib/results.js';
import { quoteIdent, quoteLiteral, filterClause, buildBrowseQuery, buildCountQuery } from './lib/query.js';
import {
  isSidecarPath, isDbPath, isSkippedPath, findDatabases, showsNewDashboardIn, NEW_DASHBOARD_LABEL,
  OPEN_DASHBOARDS_LABEL,
} from './lib/db-index.js';
import {
  parseDashboardSpec, tileDatabase, tileSql, specToJson, cachePathFor, dashCachePath, shortHash, dbKeyOf,
  bytesOfB64, catalogPathFor, legacyCatalogPathFor,
} from './lib/specs.js';
import { planMigration } from './lib/migration-plan.js';
import { niceScale, stackRows, statOf } from './lib/chart-math.js';
import {
  AGG_LABELS, PRESET_LABELS, DEFAULT_GLOBAL_TIMEFRAME, validTimeframe, resolveTimeframe, FILTER_OPS,
  filterConditionOf, filtersCondOf, timeframeConditions, sqlForWidget, pivotSeries, prepareTileForRender,
  checkWidgetSource, isNumericType, isTextType, guessTimeColumn, matchesNeedle,
} from './lib/widgets.js';
import {
  colsForWidth, defaultSpanFor, clampLayout, rectsCollide, findSpot, packLayout, normalizeLayout, showAddTile,
  safeLogLine, checkSqlite3Path,
} from './lib/grid.js';
import {
  COMPARE_LABELS, canCompare, deltaBadge, nextPreviewState, canSave, SIZE_PRESETS, sizePresetOf,
} from './lib/compare.js';
import { dbFileUri, detectCli, cliSupportsSafe, cliQuery, executeMigration, ensureFolder } from './engines.js';
import './ui/primaries.js';
import {
  TICK_CHAR_W, CHART_MIN_X_H, CHART_MIN_Y_W, chartLayout, xLabelPlan, barPath, renderTile,
} from './ui/charts.js';
import './views/browser-view.js';
import './views/dashboards-view.js';
import { ConfirmModal } from './modals/builder.js';
import { makeDebounce, WidgetFormModal } from './modals/widget-form.js';
import './modals/index-modal.js';
import './modals/migration-modal.js';
import { SETTINGS_COPY, settingsSearchRows, SqliteViewerSettingTab } from './settings.js';
import './views/json-view.js';
import { STARTER_DASHBOARDS } from './starters.js';
import { IcorSqliteViewerPlugin } from './plugin.js';


/* The pure library, exposed for the gates. */
IcorSqliteViewerPlugin.lib = {
  extOf, baseName, stemOf, formatBytes, formatNumber, relativeTime,
  stripSqlNoise, gateStatement, applyRowCap, cliSupportsSafe,
  cliTable, wasmTable, toCsv,
  quoteIdent, quoteLiteral, filterClause, buildBrowseQuery, buildCountQuery,
  isSidecarPath, isDbPath, isSkippedPath, findDatabases,
  parseDashboardSpec, cachePathFor, dashCachePath, catalogPathFor, planMigration,
  niceScale, stackRows, statOf,
  validTimeframe, resolveTimeframe, timeframeConditions, sqlForWidget,
  pivotSeries, prepareTileForRender, checkWidgetSource, specToJson,
  tileDatabase, tileSql, isNumericType, isTextType, guessTimeColumn,
  matchesNeedle, colsForWidth, defaultSpanFor, clampLayout, rectsCollide,
  findSpot, packLayout, normalizeLayout, showAddTile, seriesPaletteFor, barPath,
  FILTER_OPS, filterConditionOf, filtersCondOf, COMPARE_LABELS, canCompare,
  deltaBadge, nextPreviewState, canSave, SIZE_PRESETS, sizePresetOf, makeDebounce,
  chartLayout, xLabelPlan, CHART_MIN_X_H, CHART_MIN_Y_W, TICK_CHAR_W, renderTile,
  adoptLegacyFolders, LEGACY_DATA_FOLDER, LEGACY_DATA_FOLDERS,
  shortHash, dbKeyOf, legacyCatalogPathFor, safeLogLine, checkSqlite3Path, READ_PRAGMAS, READ_PRAGMA_FUNCS,
  dbFileUri, detectCli, cliQuery, executeMigration, ensureFolder,
  bytesOfB64, sqlJsModule, EMBEDDED_SQL_WASM_B64,
  showsNewDashboardIn, NEW_DASHBOARD_LABEL, OPEN_DASHBOARDS_LABEL,
  STARTER_DASHBOARDS, DEFAULT_SETTINGS, schemaDataFolder, followSchemaFolder, BUILTIN_DATA_FOLDER, IcorKit, PRESET_LABELS, AGG_LABELS, DEFAULT_GLOBAL_TIMEFRAME,
};

/* The form modal and the settings tab, exposed for the gates only. */
IcorSqliteViewerPlugin.modals = { WidgetFormModal, ConfirmModal };
IcorSqliteViewerPlugin.settings = { SqliteViewerSettingTab, SETTINGS_COPY, settingsSearchRows };

module.exports = IcorSqliteViewerPlugin;
