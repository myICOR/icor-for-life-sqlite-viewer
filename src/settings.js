import { PluginSettingTab, Notice, Platform, normalizePath } from 'obsidian';
import { DEFAULT_SETTINGS } from './grid-rules.js';
import { baseName, formatBytes } from './lib/format.js';
import { planMigration } from './lib/migration-plan.js';
import { checkSqlite3Path } from './lib/grid.js';
import { MigrationModal } from './modals/migration-modal.js';

/* ------------------------------------------------------- the settings -- */

/* The settings tab on the ICOR kit's settings page (kit 1.1.4, IcorKit above;
 * INKLINER settings review, SQLite Viewer). Page order: the header, with Fast
 * mode as a status chip and its "i"; Start here (the databases the plugin
 * found); Files (opening dashboard files here, gathering databases into
 * their folder); Phones (the
 * category values, with the privacy point in its subline); Advanced, folded
 * and last (rows per page, the size cap, the query timeout, the path to
 * sqlite3 with its warning visible, the two folders as pickers). Every word a
 * member reads is in SETTINGS_COPY, so the gate can hold it to the rules: a
 * subline of at most 70 characters, an "i" of at most 240, no jargon outside
 * Advanced or an "i". The keys and their stored values are what they were.
 * Drawn through the element (el.doc, el.win), never document or window.
 *
 * Obsidian 1.13+ draws a tab that declares getSettingDefinitions() from them,
 * not through display(), and indexes only them for its settings search. Since
 * 1.2.1 (ICOR kit 1.1.4, searchableSettings) the tab declares both: first one
 * definition that draws the kit's page (drawPage, which never empties the
 * tab), then every setting the page shows under the same name and subline. */
const SETTINGS_LINKS = [
  { label: 'How it works', href: 'https://myicor.com/obsidian' },
  { label: 'What\'s new', href: 'https://github.com/myICOR/icor-for-life-sqlite-viewer/releases' },
];
const SETTINGS_COPY = {
  head: { title: 'SQLite Viewer', lede: 'Browse your databases and dashboards.' },
  fast: { name: 'Fast mode' },
  fastOn: (version) => 'sqlite3 ' + version + ' was found on this computer, so big databases open at full speed.',
  fastOff: 'sqlite3 was not found, so databases up to the size cap open with the built-in engine. macOS ships sqlite3; set its path in Advanced if yours lives elsewhere.',
  start: { name: 'Start here', lede: 'Your databases: the ones the plugin found in your vault.' },
  files: { name: 'Files' },
  noDatabases: (folder) => ({ title: 'No databases yet', text: 'Put a .db or .sqlite file in ' + folder + '.' }),
  open: 'Open',
  openJsonFiles: {
    name: 'Open dashboard files',
    sub: 'Clicking a dashboard file opens it here as its dashboard.',
    info: 'Dashboards are saved as .json files; any other .json opens in a clean read-only reader. Turn this off if another plugin should open them. It takes effect after a reload.',
  },
  tidy: {
    name: 'Gather databases',
    sub: (folder) => 'Moves stray databases into ' + folder + ' with their helper files.',
    info: 'A database can have two helper files beside it (-wal and -shm); they move with it. You see the exact list first, and nothing moves until you confirm.',
    action: 'Review and move',
  },
  phones: { name: 'Phones', ledeMobile: 'Here databases open with the built-in engine, up to the size cap.' },
  catalogIncludeValues: {
    name: 'Category values on phones',
    sub: 'Can copy values such as health details into a synced file.',
    info: 'When on, the computer writes the values of small text columns (200 or fewer, like metric names) into a file in the cache folder, so phones offer a picker. Off, phones ask you to type them.',
  },
  advancedSub: 'Engine, sqlite3 and folders',
  engine: { name: 'Engine' },
  pageSize: { name: 'Rows per page', sub: 'How many rows the data browser shows at a time.' },
  mobileCapMb: {
    name: 'Size cap',
    sub: 'Bigger databases show their dashboards from the cache instead.',
    info: 'The built-in engine loads the whole database file into memory. A file over this cap is not loaded; its dashboards show what the desktop last computed.',
  },
  queryTimeoutSec: { name: 'Query timeout', sub: 'A query that runs longer than this is stopped.' },
  sqlite3Path: {
    name: 'Path to sqlite3',
    sub: 'Empty uses the system one. The plugin runs whatever this points to.',
    info: 'Set a full path only if your sqlite3 lives somewhere unusual, and only to a sqlite3 binary you trust.',
  },
  folders: { name: 'Folders' },
  dashboardFolder: { name: 'Dashboards folder', sub: 'Where dashboard files live, one file per dashboard.' },
  cacheFolder: { name: 'Dashboard cache folder', sub: 'Where computed results are kept for phones and tablets.' },
};

/* The number fields of Advanced: their range, and whether they show on a phone. */
const SETTINGS_NUMBERS = {
  pageSize: { min: 5, max: 1000 },
  mobileCapMb: { unit: 'MB', min: 1, max: 4000 },
  queryTimeoutSec: { unit: 's', min: 1, max: 600, desktopOnly: true },
};
const SETTINGS_FOLDERS = ['dashboardFolder', 'cacheFolder'];

/* Every setting the page shows, as Obsidian 1.13+'s settings search lists it (ICOR kit 1.1.4, searchableSettings): the
   same names and sublines, in the page's order, with Obsidian's control on the same key. Gather databases (a review
   first) and the path to sqlite3 (checked when the field is left, the plugin runs what it points to) stay on the page
   and are listed by name. Query timeout and the path only on a computer, as on the page. Pure, for the tests. */
function settingsSearchRows({ desktop = true, dataFolder = DEFAULT_SETTINGS.dataFolder } = {}) {
  const C = SETTINGS_COPY;
  const row = (c, control, more) => Object.assign({ name: c.name, sub: c.sub }, control ? { control } : {}, more || {});
  const number = (key) => {
    const n = SETTINGS_NUMBERS[key];
    return row(C[key], { type: 'number', key, min: n.min, max: n.max, step: 1, validate: (v) => (settingNumberOk(key, v) ? undefined : 'Between ' + n.min + ' and ' + n.max + (n.unit ? ' ' + n.unit : '')) },
      n.desktopOnly && !desktop ? { visible: false } : null);
  };
  return [
    row(C.openJsonFiles, { type: 'toggle', key: 'openJsonFiles' }),
    { name: C.tidy.name, sub: C.tidy.sub(dataFolder), aliases: ['move databases'] },
    row(C.catalogIncludeValues, { type: 'toggle', key: 'catalogIncludeValues' }),
    number('pageSize'), number('mobileCapMb'), number('queryTimeoutSec'),
    row(C.sqlite3Path, null, desktop ? null : { visible: false }),
    ...SETTINGS_FOLDERS.map((key) => row(C[key], { type: 'folder', key })),
  ];
}
function settingNumberOk(key, v) {
  const n = SETTINGS_NUMBERS[key];
  return typeof v === 'number' && Number.isFinite(v) && v >= n.min && v <= n.max;
}

class SqliteViewerSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  /* Obsidian 1.13 and newer: the page, and every setting beside it for the settings search (ICOR kit 1.1.4). */
  getSettingDefinitions() {
    const rows = settingsSearchRows({ desktop: !!Platform.isDesktopApp, dataFolder: this.plugin.settings.dataFolder });
    return IcorKit.searchableSettings(this, { name: SETTINGS_COPY.head.title, draw: (el) => this.drawPage(el), rows });
  }

  getControlValue(key) {
    return this.plugin.settings[key];
  }

  /* A change from a search result, through the same setters the page's controls use. */
  async setControlValue(key, value) {
    if (key === 'openJsonFiles') return this.setOpenJsonFiles(value === true);
    if (key === 'catalogIncludeValues') return this.setCatalogValues(value === true);
    if (key in SETTINGS_NUMBERS) return this.setNumber(key, Number(value));
    if (SETTINGS_FOLDERS.includes(key)) return this.setFolder(key, typeof value === 'string' ? value : '');
  }

  async save(key, value) {
    this.plugin.settings[key] = value;
    await this.plugin.saveSettings();
  }

  async setOpenJsonFiles(v) {
    await this.save('openJsonFiles', v);
    new Notice('Reload the plugin (or restart Obsidian) to apply this.');
  }

  async setCatalogValues(v) {
    const plugin = this.plugin;
    plugin.settings.catalogIncludeValues = v;
    if (plugin.catalogged) plugin.catalogged.clear();
    await plugin.saveSettings();
  }

  async setNumber(key, n) {
    const v = Math.round(n);
    if (settingNumberOk(key, v)) await this.save(key, v);
  }

  setFolder(key, v) {
    return this.save(key, normalizePath(v || DEFAULT_SETTINGS[key]));
  }

  /* Obsidian before 1.13: the page alone. */
  display() {
    this.containerEl.empty();
    this.drawPage(this.containerEl);
  }

  /* The page again, in place: on Obsidian 1.13+ its rows for the search stay in the tab. */
  redraw() {
    const el = this.containerEl;
    const old = Array.from(el.children).find((c) => c.classList.contains('ik-set'));
    if (old) old.remove();
    this.drawPage(el);
  }

  /* The page, into the tab (never emptying it: on Obsidian 1.13+ its own rows for the search are there too). */
  drawPage(containerEl) {
    const K = IcorKit, C = SETTINGS_COPY;
    const plugin = this.plugin, s = plugin.settings;
    const desktop = Platform.isDesktopApp;
    const save = (key, value) => this.save(key, value);
    const page = K.settingsPage(containerEl, 'icor-for-life-sqlite-viewer');

    /* the header, and Fast mode as its status (review Q3) */
    const cli = desktop ? plugin.query.cli : null;
    const head = K.header(page, {
      ...C.head, icon: 'database', place: 'var(--ik-place-control, var(--color-green))', version: plugin.manifest.version, links: SETTINGS_LINKS,
      deps: desktop ? [{ name: C.fast.name, on: !!(cli && cli.ok) }] : [],
    });
    const deps = head.querySelector('.ik-set-head__deps');
    if (deps) K.info(deps, { label: C.fast.name, text: cli && cli.ok ? C.fastOn(cli.version) : C.fastOff });

    /* Start here: what the plugin found, and the two choices that change what a member sees (Q2) */
    const folder = s.dataFolder;
    const start = K.group(page, C.start);
    const found = plugin.vaultDatabases();
    K.list(start.body, {
      items: found.map((db) => {
        const at = db.path.includes('/') ? db.path.slice(0, db.path.lastIndexOf('/')) : '';
        return {
          name: baseName(db.path), icon: 'database',
          sub: (at ? at + ' · ' : '') + formatBytes(db.size || 0),
          menu: [{ label: C.open, run: () => plugin.openBrowserFor(db.path) }],
        };
      }),
      empty: C.noDatabases(folder),
    });
    const files = K.group(page, C.files);
    K.toggleRow(files.body, { ...C.openJsonFiles, value: !!s.openJsonFiles, onChange: (v) => this.setOpenJsonFiles(v) });
    const tidy = K.setRow(files.body, { ...C.tidy, sub: C.tidy.sub(folder) });
    tidy.addButton((b) => { b.buttonEl.classList.add('ik-btn'); b.setButtonText(C.tidy.action).onClick(() => {
      const existing = new Set(this.app.vault.getFiles().map((f) => f.path));
      const plan = planMigration(plugin.vaultDatabases().map((d) => d.path), existing, s.dataFolder);
      new MigrationModal(plugin, plan).open();
    }); });

    /* Phones: the category values, the privacy point visible (Q4) */
    const phones = K.group(page, desktop ? C.phones : { ...C.phones, lede: C.phones.ledeMobile });
    K.toggleRow(phones.body, { ...C.catalogIncludeValues, value: !!s.catalogIncludeValues, onChange: (v) => this.setCatalogValues(v) });

    /* Advanced, folded and last: engine tuning, the program path, the folders (Q1, Q2) */
    const adv = K.advanced(page, { pluginId: 'icor-for-life-sqlite-viewer', sub: C.advancedSub });
    const engine = K.group(adv.body, C.engine);
    const number = (key) => {
      const { desktopOnly, ...o } = SETTINGS_NUMBERS[key];
      K.numberField(K.setRow(engine.body, C[key]), { value: s[key], label: C[key].name, ...o, onChange: (n) => this.setNumber(key, n) });
    };
    number('pageSize');
    number('mobileCapMb');
    if (desktop) {
      number('queryTimeoutSec');
      K.setRow(engine.body, C.sqlite3Path).addText((t) => {
        t.setPlaceholder('sqlite3');
        t.setValue(s.sqlite3Path);
        t.inputEl.title = s.sqlite3Path;
        t.inputEl.setAttribute('aria-label', C.sqlite3Path.name);
        /* checked once the member leaves the field, not at every key */
        t.inputEl.addEventListener('change', async () => {
          const v = t.inputEl.value;
          const check = checkSqlite3Path(v);
          if (!check.ok) { new Notice(check.reason); return; }
          if (!check.empty) {
            /* asked of the tool itself (sqlite3 --version), so the plugin never looks at the disk outside the vault */
            const probe = await plugin.query.probe(check.path);
            if (!probe.ok && !probe.version) {
              new Notice('No sqlite3 tool answers at that path. The setting was not saved.');
              return;
            }
          }
          t.inputEl.title = check.empty ? '' : check.path;
          await save('sqlite3Path', check.empty ? '' : check.path);
          await plugin.query.detect();
          this.redraw();
        });
      });
    }
    const folders = K.group(adv.body, C.folders);
    for (const key of SETTINGS_FOLDERS) {
      K.folderPicker(K.setRow(folders.body, C[key]), {
        app: this.app, value: s[key], defaultValue: DEFAULT_SETTINGS[key],
        onChange: (v) => this.setFolder(key, v),
      });
    }
  }
}

export { SETTINGS_COPY, settingsSearchRows, SqliteViewerSettingTab };
