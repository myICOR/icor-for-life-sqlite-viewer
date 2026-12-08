import { DB_EXTS, SIDECAR_RE, SKIP_FOLDERS } from '../constants.js';
import { extOf } from './format.js';

/* -------------------------------------------------- the database index -- */

function isSidecarPath(path) { return SIDECAR_RE.test(path); }

function isDbPath(path) {
  if (isSidecarPath(path)) return false;
  return DB_EXTS.has(extOf(path));
}

/* configDir is the vault's config folder (Vault#configDir), skipped wherever it is named. */
function isSkippedPath(path, configDir) {
  const p = String(path);
  if (configDir && (p === configDir || p.startsWith(configDir + '/'))) return true;
  return p.split('/').some((seg) => SKIP_FOLDERS.has(seg));
}

/* Every database in the vault, from a list of { path, size }. Sidecars and
 * the folders nobody means (the config folder, .git, .trash) stay out. */
function findDatabases(files, configDir) {
  return files
    .filter((f) => isDbPath(f.path) && !isSkippedPath(f.path, configDir))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/* The folder menu's "New database dashboard" belongs where dashboards
 * live: the data folder (11 Databases in a 3.0 vault) and its subfolders,
 * and the dashboards folder and its subfolders when the settings put it
 * somewhere else (the folder that holds the dashboards). Every other folder
 * (Journal, Contacts, the vault's top) leaves it out (run 3, R3-12). Pure. */
function showsNewDashboardIn(folderPath, settings) {
  const folder = String(folderPath || '').replace(/^\/+|\/+$/g, '');
  if (!folder) return false;
  const within = (base) => {
    const b = String(base || '').replace(/^\/+|\/+$/g, '');
    return !!b && (folder === b || folder.startsWith(b + '/'));
  };
  return within(settings && settings.dataFolder) || within(settings && settings.dashboardFolder);
}

/* The suite-wide names for the two dashboard actions: "database" says what
 * kind of dashboard, so a member who has never met the plugin knows what
 * the menu item makes, and no other ICOR plugin has a command by either
 * name (run 3, R3-12). */
const NEW_DASHBOARD_LABEL = 'New database dashboard';
const OPEN_DASHBOARDS_LABEL = 'Open database dashboards';

export {
  isSidecarPath, isDbPath, isSkippedPath, findDatabases, showsNewDashboardIn, NEW_DASHBOARD_LABEL,
  OPEN_DASHBOARDS_LABEL,
};
