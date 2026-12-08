/* ------------------------------------------------------------ constants -- */

const MB = 1024 * 1024;
const DB_EXTS = new Set(['db', 'sqlite', 'sqlite3']);
const SIDECAR_RE = /\.(db|sqlite|sqlite3)-(wal|shm)$/i;
/* The vault's config folder is skipped too: its name comes from Vault#configDir (a member can rename it). */
const SKIP_FOLDERS = new Set(['.git', '.trash']);
const ALLOWED_KEYWORDS = new Set(['select', 'with', 'pragma', 'explain']);
/* Statement verbs that write. Refused anywhere they appear as words in a
 * stripped statement, because a WITH prefix can lead into any of them. */
const WRITE_VERBS_RE = /\b(insert|update|delete|replace|create|drop|alter|reindex|vacuum|analyze)\b/i;
/* The read-only PRAGMA allowlist (introspection only). Everything else,
 * and every assignment form, is refused. */
const READ_PRAGMAS = new Set([
  'table_info', 'table_xinfo', 'table_list', 'index_list', 'index_info', 'index_xinfo',
  'foreign_key_list', 'database_list', 'collation_list', 'function_list', 'pragma_list',
  'compile_options', 'freelist_count', 'page_count', 'page_size', 'max_page_count',
  'schema_version', 'user_version', 'data_version', 'application_id',
  'integrity_check', 'quick_check', 'encoding', 'journal_size_limit',
]);
/* The introspection PRAGMAs that genuinely take a parenthesized argument,
 * a table or index name or a row cap, never a value being set. For every
 * other allowlisted name SQLite reads "PRAGMA name(value)" as a set, the
 * same write as "PRAGMA name = value", so the paren form is refused. */
const READ_PRAGMA_FUNCS = new Set([
  'table_info', 'table_xinfo', 'table_list', 'index_list', 'index_info', 'index_xinfo',
  'foreign_key_list', 'integrity_check', 'quick_check',
]);
const VIZ_KINDS = new Set(['line', 'bar', 'stat', 'table']);
const VIEW_BROWSER = 'icor-sqlite-viewer-browser';
const VIEW_DASHBOARDS = 'icor-sqlite-viewer-dashboards';
const VIEW_JSON = 'icor-sqlite-viewer-json';
/* A JSON file bigger than this is shown in part, never fully rendered. */
const JSON_RENDER_CAP = 2 * MB;
const JSON_SLICE = 200 * 1024;
const CLI_MAX_BUFFER = 64 * MB;
/* Chart series colors per the INKLINE spec (Iris, 2026-09-01): a single
 * series is the ink writing (paper-dim); two or more take the four
 * category lenses; anything past the lenses renders faint. styles.css
 * maps each token to the theme with an Obsidian fallback. */
const SERIES_TOKEN_SINGLE = 'var(--sqlv-series-1)';
const SERIES_TOKEN_LENSES = [
  'var(--sqlv-series-2)', 'var(--sqlv-series-3)',
  'var(--sqlv-series-4)', 'var(--sqlv-series-5)',
];
const SERIES_TOKEN_FAINT = 'var(--sqlv-fg-faint)';
/* At most this many series render; past it the rest aggregate as Other. */
const SERIES_CEILING = 5;

/* The stroke and fill for series i of n. Pure, so the rule is testable:
 * one series writes in ink, lenses carry categories, the fifth entry and
 * the Other bucket stay faint, and no sixth hue is ever invented. */
function seriesPaletteFor(count) {
  if (count <= 0) return [];
  if (count === 1) return [SERIES_TOKEN_SINGLE];
  const out = [];
  for (let i = 0; i < count; i++) out.push(i < SERIES_TOKEN_LENSES.length ? SERIES_TOKEN_LENSES[i] : SERIES_TOKEN_FAINT);
  return out;
}

export {
  MB, DB_EXTS, SIDECAR_RE, SKIP_FOLDERS, ALLOWED_KEYWORDS, WRITE_VERBS_RE, READ_PRAGMAS, READ_PRAGMA_FUNCS,
  VIZ_KINDS, VIEW_BROWSER, VIEW_DASHBOARDS, VIEW_JSON, JSON_RENDER_CAP, JSON_SLICE, CLI_MAX_BUFFER, SERIES_CEILING,
  seriesPaletteFor,
};
