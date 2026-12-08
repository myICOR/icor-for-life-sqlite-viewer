/* ------------------------------------------------------ the grid rules -- */

/* The dashboard grid: square-ish cells, cell count derived from width. A
 * widget occupies w x h cells; its place is {x, y, w, h} in the spec. */
const GRID_MIN_COLS = 2;
const GRID_MAX_COLS = 6;
const GRID_UNIT_PX = 170;
const GRID_GAP_PX = 16;   // the grid's CSS gap, --sqlv-s4 (1.6.6: it was 12)
const SPAN_CAP = 12;

/* Vaults from before keep their home: "05 Databases" from early ICOR for
 * Life 3.0, "07 Databases" from 2.x, and "07 Data" from before 0.5.0. The
 * ICOR kit knows only the four folders the folder order of 2 Dec 2026
 * renamed, so these older names of the databases folder stay this plugin's.
 * When the configured data folder does not exist but a legacy one does, the
 * first legacy folder found is adopted for this session, silently. A saved
 * old default whose folder is gone follows to the current folder once the
 * vault has it, with the dashboard and cache folders that sat inside it. A
 * folder the member configured and actually has always wins, and nothing is
 * ever created just because it is the default. Pure: existence arrives as a
 * map. Matched by full name. */
const LEGACY_DATA_FOLDERS = ['05 Databases', '07 Databases', '07 Data'];
const LEGACY_DATA_FOLDER = '07 Data';

function adoptLegacyFolders(settings, existsMap, current) {
  if (existsMap[settings.dataFolder]) return null;
  if (LEGACY_DATA_FOLDERS.includes(settings.dataFolder)) {
    const from = settings.dataFolder;
    const to = current || DEFAULT_SETTINGS.dataFolder;
    if (!existsMap[to]) return null;
    const followed = { dataFolder: to };
    if (settings.dashboardFolder === from + '/Dashboards') followed.dashboardFolder = to + '/Dashboards';
    if (settings.cacheFolder === from + '/Dashboard Cache') followed.cacheFolder = to + '/Dashboard Cache';
    return followed;
  }
  const legacy = LEGACY_DATA_FOLDERS.find((f) => existsMap[f]);
  if (!legacy) return null;
  const adopted = { dataFolder: legacy };
  if (settings.dashboardFolder === DEFAULT_SETTINGS.dashboardFolder) {
    adopted.dashboardFolder = legacy + '/Dashboards';
  }
  if (settings.cacheFolder === DEFAULT_SETTINGS.cacheFolder) {
    adopted.cacheFolder = legacy + '/Dashboard Cache';
  }
  return adopted;
}

/* The data folder comes from the vault itself (the ICOR for Life 3.0 suite
 * contract, 2 Dec 2026: no plugin hard-codes a folder). The schema is the
 * ICOR kit's to read (IcorKit, above: the vault's _System folder, read again
 * when it changes, the kit's built-in schema when the vault has none); this
 * plugin only looks in it for the "<number> Databases" folder it names among
 * its `folders` and in a stage's folder list. The default is that folder in
 * the kit's built-in schema. A member who chose another folder keeps it;
 * only the default follows the vault's schema, for this session, with the
 * dashboard and cache folders that sit inside it. Pure. */
const DATA_FOLDER_NAME = /^\d{1,3} Databases$/;

function schemaDataFolder(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null;
  const names = [];
  if (schema.folders && typeof schema.folders === 'object' && !Array.isArray(schema.folders)) names.push(...Object.keys(schema.folders));
  if (schema.stages && typeof schema.stages === 'object') {
    for (const stage of Object.values(schema.stages)) {
      if (stage && Array.isArray(stage.folders)) names.push(...stage.folders.filter((f) => typeof f === 'string'));
    }
  }
  const found = names.map((n) => n.trim()).find((n) => DATA_FOLDER_NAME.test(n));
  return found || null;
}

function followSchemaFolder(settings, schemaFolder) {
  if (!schemaFolder || schemaFolder === settings.dataFolder) return null;
  if (settings.dataFolder !== DEFAULT_SETTINGS.dataFolder) return null;
  const followed = { dataFolder: schemaFolder };
  if (settings.dashboardFolder === DEFAULT_SETTINGS.dashboardFolder) followed.dashboardFolder = schemaFolder + '/Dashboards';
  if (settings.cacheFolder === DEFAULT_SETTINGS.cacheFolder) followed.cacheFolder = schemaFolder + '/Dashboard Cache';
  return followed;
}

/* The databases folder of the kit's built-in schema: the default home. */
const BUILTIN_DATA_FOLDER = schemaDataFolder(IcorKit.defaultSchema());

const DEFAULT_SETTINGS = {
  pageSize: 50,
  rowCap: 500,
  queryTimeoutSec: 30,
  mobileCapMb: 200,
  dashboardFolder: BUILTIN_DATA_FOLDER + '/Dashboards',
  cacheFolder: BUILTIN_DATA_FOLDER + '/Dashboard Cache',
  dataFolder: BUILTIN_DATA_FOLDER,
  sqlite3Path: '',
  /* The mobile catalog carries structure only unless this is on. */
  catalogIncludeValues: false,
  /* The plugin claims .json files for its reader and the dashboards. */
  openJsonFiles: true,
};

export {
  GRID_MIN_COLS, GRID_MAX_COLS, GRID_UNIT_PX, GRID_GAP_PX, SPAN_CAP, LEGACY_DATA_FOLDERS, LEGACY_DATA_FOLDER,
  adoptLegacyFolders, schemaDataFolder, followSchemaFolder, BUILTIN_DATA_FOLDER, DEFAULT_SETTINGS,
};
