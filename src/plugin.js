import { Plugin, Notice, Platform, TFile, TFolder, normalizePath } from 'obsidian';
import { VIEW_BROWSER, VIEW_DASHBOARDS, VIEW_JSON } from './constants.js';
import {
  LEGACY_DATA_FOLDERS, adoptLegacyFolders, schemaDataFolder, followSchemaFolder, DEFAULT_SETTINGS,
} from './grid-rules.js';
import { quoteIdent } from './lib/query.js';
import { findDatabases, showsNewDashboardIn, NEW_DASHBOARD_LABEL, OPEN_DASHBOARDS_LABEL } from './lib/db-index.js';
import {
  parseDashboardSpec, specToJson, cachePathFor, dashCachePath, catalogPathFor, legacyCatalogPathFor,
} from './lib/specs.js';
import { columnIndex } from './lib/chart-math.js';
import { DEFAULT_GLOBAL_TIMEFRAME, isTextType } from './lib/widgets.js';
import { safeLogLine } from './lib/grid.js';
import { QueryService, ensureFolder } from './engines.js';
import { SqliteBrowserView } from './views/browser-view.js';
import { SqliteDashboardsView } from './views/dashboards-view.js';
import { DatabaseIndexModal } from './modals/index-modal.js';
import { SqliteViewerSettingTab } from './settings.js';
import { JsonFileView } from './views/json-view.js';
import { DASHBOARD_README, STARTER_DASHBOARDS } from './starters.js';

/* ------------------------------------------------------- the plugin -- */

/** Breaking changes, oldest first (ICOR kit 1.12.0, the update guard): each says what changes in plain words, names the
 *  files its migration touches (only those are backed up) and migrates only after the person's Continue. Empty: no
 *  release has broken anything yet. */
const BREAKING_CHANGES = [];

class IcorSqliteViewerPlugin extends Plugin {
  async onload() {
    // 1.6.0: the update guard (ICOR kit 1.12.0), first: a breaking update tells what changes, backs up and waits for
    // an OK before it touches a note. While this.guard.waiting, keep the old behaviour.
    this.guard = IcorKit.updateGuard(this, { changes: BREAKING_CHANGES, views: [VIEW_BROWSER, VIEW_DASHBOARDS] });
    await this.guard.check();
    /* The vault's structure (its schema) comes through the ICOR kit only,
     * read again the moment _System's schema file changes. */
    this.kit = IcorKit.kitFor(this.app, this);
    await this.loadSettings();
    await this.adoptFoldersIfLegacy();
    this.query = new QueryService(this);
    this.query.detect();

    this.registerView(VIEW_BROWSER, (leaf) => new SqliteBrowserView(leaf, this));
    this.registerView(VIEW_DASHBOARDS, (leaf) => new SqliteDashboardsView(leaf, this));
    this.registerView(VIEW_JSON, (leaf) => new JsonFileView(leaf, this));
    try {
      this.registerExtensions(['db', 'sqlite', 'sqlite3'], VIEW_BROWSER);
    } catch (e) {
      new Notice('Another plugin already opens .db files. Use the "SQLite Viewer: List databases" command instead.');
    }
    if (this.settings.openJsonFiles) {
      try {
        this.registerExtensions(['json'], VIEW_JSON);
      } catch (e) {
        new Notice('Another plugin already opens .json files, so this plugin leaves them to it.');
      }
    }

    this.addRibbonIcon('bar-chart-3', OPEN_DASHBOARDS_LABEL, () => this.openDashboards());

    /* "New database dashboard" next to New note and New folder in the
     * folder menu, only on the data folder and the dashboards folder (and
     * their subfolders). Dashboards always land in the configured
     * dashboards folder; a click from a subfolder elsewhere says so. */
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFolder)) return;
      if (!showsNewDashboardIn(file.path, this.settings)) return;
      menu.addItem((item) => {
        item.setTitle(NEW_DASHBOARD_LABEL);
        item.setIcon('bar-chart-3');
        if (typeof item.setSection === 'function') item.setSection('action-primary');
        item.onClick(async () => {
          const spec = await this.createDashboard();
          const folder = this.settings.dashboardFolder;
          const near = file.path === folder || file.path === '/'
            || folder.startsWith(file.path + '/') || file.path.startsWith(folder + '/');
          if (!near) new Notice('New dashboard saved in ' + folder + '.');
          await this.openDashboards(spec.id);
        });
      });
    }));

    /* The ids stay, so hotkeys a member set carry on. */
    this.addCommand({ id: 'open-dashboards', name: OPEN_DASHBOARDS_LABEL, callback: () => this.openDashboards() });
    this.addCommand({
      id: 'new-dashboard',
      name: NEW_DASHBOARD_LABEL,
      callback: async () => {
        const spec = await this.createDashboard();
        await this.openDashboards(spec.id);
      },
    });
    this.addCommand({ id: 'list-databases', name: 'List databases', callback: () => new DatabaseIndexModal(this).open() });
    this.addCommand({ id: 'open-browser', name: 'Open database browser', callback: () => this.openBrowserFor(null) });

    this.addSettingTab(new SqliteViewerSettingTab(this.app, this));

    /* Starter dashboards and the folder README, written once, only when
     * missing. The one write besides the dashboard cache. */
    this.app.workspace.onLayoutReady(() => { this.ensureStarterFiles().catch(() => {}); });
    /* 1.3.1: the Dashboards tab asleep after a reload or an update says "Dashboards", not its view type. */
    this.app.workspace.onLayoutReady(() => { IcorKit.nameSleepingTabs(this.app, { [VIEW_DASHBOARDS]: { title: 'Dashboards', icon: 'bar-chart-3' } }); });
  }

  onunload() {
    if (this.query && this.query.wasm) this.query.wasm.closeAll();
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  /* The renames: "07 Data" (before 0.5.0), "07 Databases" (2.x), then
   * "05 Databases" (early 3.0), now the folder the vault's schema names. A
   * vault that still has an old folder and not the new one keeps working
   * against the old one, silently, for this session. Nothing is written and
   * nothing is created. */
  async adoptFoldersIfLegacy() {
    const adapter = this.app.vault.adapter;
    const schemaFolder = await this.schemaDataFolder();
    const followed = followSchemaFolder(this.settings, schemaFolder);
    if (followed) Object.assign(this.settings, followed);
    const current = schemaFolder || DEFAULT_SETTINGS.dataFolder;
    const existsMap = {
      [this.settings.dataFolder]: await adapter.exists(this.settings.dataFolder),
      [current]: await adapter.exists(current),
    };
    for (const f of LEGACY_DATA_FOLDERS) existsMap[f] = await adapter.exists(f);
    const adopted = adoptLegacyFolders(this.settings, existsMap, current);
    if (adopted) Object.assign(this.settings, adopted);
  }

  /* The vault's own name for the data folder, through the ICOR kit: the
   * folder its schema names (the kit's built-in schema when the vault has
   * none, or one that cannot be read), or null when the schema names none. */
  async schemaDataFolder() {
    try {
      return schemaDataFolder(await this.kit.load());
    } catch (e) {
      return null;
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  vaultDatabases() {
    return findDatabases(this.app.vault.getFiles().map((f) => ({ path: f.path, size: f.stat.size })), this.app.vault.configDir);
  }

  async openBrowserFor(dbPath) {
    const leaf = this.app.workspace.getLeaf(true);
    if (dbPath) {
      const file = this.app.vault.getAbstractFileByPath(dbPath);
      if (file instanceof TFile) { await leaf.openFile(file); return; }
    }
    await leaf.setViewState({ type: VIEW_BROWSER, active: true });
    this.app.workspace.revealLeaf(leaf);
  }

  async openDashboards(activeId) {
    const existing = this.app.workspace.getLeavesOfType(VIEW_DASHBOARDS);
    if (existing.length) {
      this.app.workspace.revealLeaf(existing[0]);
      /* A revealed view re-reads the folder. Without this, a view that
       * opened before the starter files existed stayed empty forever. */
      const view = existing[0].view;
      if (view && typeof view.reload === 'function') {
        if (activeId) view.activeId = activeId;
        await view.reload();
      }
      return;
    }
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: VIEW_DASHBOARDS, active: true });
    this.app.workspace.revealLeaf(leaf);
    const view = leaf.view;
    if (activeId && view && typeof view.reload === 'function') {
      view.activeId = activeId;
      await view.reload();
    }
  }

  async loadDashboardSpecs() {
    const adapter = this.app.vault.adapter;
    const folder = this.settings.dashboardFolder;
    const specs = [];
    const errors = [];
    if (!(await adapter.exists(folder))) return { specs, errors };
    const listing = await adapter.list(folder);
    for (const path of listing.files.sort()) {
      if (!path.toLowerCase().endsWith('.json')) continue;
      try {
        const parsed = parseDashboardSpec(await adapter.read(path));
        if (parsed.ok) { parsed.spec.path = path; specs.push(parsed.spec); }
        else errors.push({ path, reason: parsed.reason });
      } catch (e) {
        errors.push({ path, reason: e.message });
      }
    }
    return { specs, errors };
  }

  /* The builder writes a dashboard back to its own file; a new dashboard
   * gets a fresh file named after its id. */
  async saveDashboardSpec(spec) {
    const adapter = this.app.vault.adapter;
    await ensureFolder(adapter, this.settings.dashboardFolder);
    if (!spec.path) spec.path = normalizePath(this.settings.dashboardFolder + '/' + spec.id + '.json');
    await adapter.write(spec.path, specToJson(spec));
  }

  async createDashboard() {
    const { specs } = await this.loadDashboardSpecs();
    const taken = new Set(specs.map((s) => s.id));
    let n = 1;
    while (taken.has('dashboard-' + n)) n++;
    const spec = {
      id: 'dashboard-' + n,
      title: 'New dashboard',
      database: '',
      globalTimeframe: DEFAULT_GLOBAL_TIMEFRAME,
      tiles: [],
    };
    await this.saveDashboardSpec(spec);
    return spec;
  }

  cacheApproved(spec) {
    return Array.isArray(this.settings.cachedDashboards) && this.settings.cachedDashboards.includes(spec.id);
  }

  cacheIdentity(spec) {
    return JSON.stringify([spec.id, spec.database, spec.globalTimeframe, spec.tiles]);
  }

  async writeDashboardCache(spec, tiles) {
    if (!this.cacheApproved(spec)) return;
    const adapter = this.app.vault.adapter;
    const path = dashCachePath(this.settings.cacheFolder, spec.id);
    const folder = path.slice(0, path.lastIndexOf('/'));
    await ensureFolder(adapter, folder);
    const payload = {
      dashboardId: spec.id,
      identity: this.cacheIdentity(spec),
      title: spec.title,
      computedAt: new Date().toISOString(),
      tiles,
    };
    if (this.cacheApproved(spec)) await adapter.write(path, JSON.stringify(payload, null, 2));
  }

  async readDashboardCache(spec) {
    if (!this.cacheApproved(spec)) return null;
    const adapter = this.app.vault.adapter;
    const candidates = [dashCachePath(this.settings.cacheFolder, spec.id)];
    if (spec.database) candidates.push(cachePathFor(this.settings.cacheFolder, spec.database, spec.id));
    for (const path of candidates) {
      if (!(await adapter.exists(path))) continue;
      try {
        const cache = JSON.parse(await adapter.read(path));
        if (cache && cache.dashboardId === spec.id && cache.identity === this.cacheIdentity(spec) && Array.isArray(cache.tiles) && typeof cache.computedAt === 'string') return cache;
      } catch (e) { /* an unreadable cache reads as no cache */ }
    }
    return null;
  }

  /* Starters are seeded only for databases that exist in this vault: a
   * member without the health archive gets no broken health dashboard. */
  async ensureStarterFiles() {
    const adapter = this.app.vault.adapter;
    const folder = this.settings.dashboardFolder;
    await ensureFolder(adapter, folder);
    const readmePath = folder + '/README.md';
    if (!(await adapter.exists(readmePath))) {
      await adapter.write(readmePath, DASHBOARD_README.replace(/\{\{dataFolder\}\}/g, this.settings.dataFolder));
    }
    for (const starter of STARTER_DASHBOARDS) {
      const path = folder + '/' + starter.file;
      if (await adapter.exists(path)) continue;
      const spec = JSON.parse(JSON.stringify(starter.spec));
      /* A starter names its database by file name; it lives in the data folder. */
      spec.database = this.settings.dataFolder + '/' + spec.database;
      if (!(await adapter.exists(spec.database))) continue;
      await adapter.write(path, JSON.stringify(spec, null, 2) + '\n');
    }
  }

  /* ------------------------------------------- schema for the picker -- */

  /* Tables, columns and types for one database: live when an engine can
   * open it, from the desktop-written catalog when it cannot. */
  async schemaFor(dbPath) {
    const choice = await this.query.engineFor(dbPath);
    if (choice.engine) {
      const tables = [];
      const res = await this.query.query(dbPath, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
      for (const [name] of res.rows) {
        const info = await this.query.query(dbPath, 'PRAGMA table_info(' + quoteIdent(name) + ')');
        const nameIdx = columnIndex(info.columns, 'name');
        const typeIdx = columnIndex(info.columns, 'type');
        tables.push({ name, columns: info.rows.map((r) => ({ name: r[nameIdx], type: r[typeIdx] })) });
      }
      return { live: true, tables };
    }
    const catalog = await this.readCatalog(dbPath);
    if (catalog) return { live: false, tables: catalog.tables, computedAt: catalog.computedAt };
    throw new Error((choice.reason || 'This database cannot be opened here.') + ' No catalog yet. Open the database once on the desktop and sync.');
  }

  /* The distinct values of one text column, for the tall-table picker. */
  async distinctValues(dbPath, table, column) {
    const choice = await this.query.engineFor(dbPath);
    if (choice.engine) {
      const res = await this.query.query(dbPath,
        'SELECT DISTINCT ' + quoteIdent(column) + ' FROM ' + quoteIdent(table) +
        ' WHERE ' + quoteIdent(column) + ' IS NOT NULL ORDER BY 1 LIMIT 201');
      return { values: res.rows.map((r) => String(r[0])), truncated: res.rows.length > 200 };
    }
    const catalog = await this.readCatalog(dbPath);
    const key = table + '.' + column;
    if (catalog && catalog.values && catalog.values[key]) {
      return { values: catalog.values[key], truncated: false };
    }
    throw new Error('The values of ' + column + ' are not listed on this device. The catalog carries them only when "Include category values in the mobile catalog" is on and the desktop has synced since. Type the exact value instead.');
  }

  async readCatalog(dbPath) {
    const adapter = this.app.vault.adapter;
    const candidates = [
      catalogPathFor(this.settings.cacheFolder, dbPath),
      legacyCatalogPathFor(this.settings.cacheFolder, dbPath),
    ];
    for (const path of candidates) {
      if (!(await adapter.exists(path))) continue;
      try {
        const catalog = JSON.parse(await adapter.read(path));
        /* A legacy stem-keyed file may belong to a same-named database in
         * another folder; trust it only when it names this database. */
        if (catalog && Array.isArray(catalog.tables) && (!catalog.database || catalog.database === dbPath)) return catalog;
      } catch (e) { /* an unreadable catalog reads as none */ }
    }
    return null;
  }

  /* On the desktop, after a database was successfully touched, write the
   * catalog the mobile picker needs: tables, columns, types, and the
   * distinct values of low-cardinality text columns. Once per session per
   * database, in the background, never blocking a render. */
  maybeWriteCatalog(dbPath) {
    if (!Platform.isDesktopApp) return;
    if (!this.catalogged) this.catalogged = new Set();
    if (this.catalogged.has(dbPath)) return;
    this.catalogged.add(dbPath);
    this.writeCatalog(dbPath).catch((e) => {
      console.error(safeLogLine('the catalog write failed', e));
      this.catalogged.delete(dbPath);
    });
  }

  async writeCatalog(dbPath) {
    const schema = await this.schemaFor(dbPath);
    if (!schema.live) return;
    /* Structure only by default. Raw values move into the synced catalog
     * only when the member turned the setting on (M2, Vex 2026-09-01). */
    const values = {};
    if (this.settings.catalogIncludeValues) {
      for (const table of schema.tables) {
        for (const col of table.columns) {
          if (!isTextType(col.type)) continue;
          try {
            const res = await this.query.query(dbPath,
              'SELECT DISTINCT ' + quoteIdent(col.name) + ' FROM ' + quoteIdent(table.name) +
              ' WHERE ' + quoteIdent(col.name) + ' IS NOT NULL LIMIT 201');
            if (res.rows.length > 0 && res.rows.length <= 200) {
              values[table.name + '.' + col.name] = res.rows.map((r) => String(r[0])).sort();
            }
          } catch (e) { /* a column that will not enumerate is left out */ }
        }
      }
    }
    const adapter = this.app.vault.adapter;
    const path = catalogPathFor(this.settings.cacheFolder, dbPath);
    await ensureFolder(adapter, path.slice(0, path.lastIndexOf('/')));
    await adapter.write(path, JSON.stringify({
      database: dbPath,
      computedAt: new Date().toISOString(),
      tables: schema.tables,
      values,
    }, null, 2));
  }
}

export { IcorSqliteViewerPlugin };
