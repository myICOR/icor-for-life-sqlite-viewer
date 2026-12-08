import { Notice, setIcon, FileView, TFile } from 'obsidian';
import { DB_EXTS, VIEW_BROWSER } from '../constants.js';
import { baseName, formatBytes, formatNumber } from '../lib/format.js';
import { toCsv } from '../lib/results.js';
import { quoteIdent, buildBrowseQuery, buildCountQuery } from '../lib/query.js';
import { columnIndex } from '../lib/chart-math.js';
import { MOD_ENTER, primaryButton } from '../ui/primaries.js';
import { columnKinds, keyColumn, renderResultTable } from '../ui/charts.js';
import { DatabaseIndexModal } from '../modals/index-modal.js';

/* ---------------------------------------------------- the browser view -- */

class SqliteBrowserView extends FileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.allowNoFile = true;
    this.navigation = true;
    this.dbPath = null;
    this.tables = [];
    this.counts = new Map();
    this.active = null;
    this.tab = 'data';
    this.page = 0;
    this.sortCol = null;
    this.sortDir = 'asc';
    this.filters = {};
    this.filtersVisible = false;
    this.focusFilters = false;
    this.funnelEl = null;
    this.consoleSql = '';
    this.consoleResult = null;
    this.engineInfo = null;
  }

  getViewType() { return VIEW_BROWSER; }
  getIcon() { return 'database'; }
  getDisplayText() { return this.file ? this.file.name : 'SQLite browser'; }
  canAcceptExtension(ext) { return DB_EXTS.has(String(ext).toLowerCase()); }

  async onLoadFile(file) {
    await this.setDatabase(file.path);
  }

  async onUnloadFile() {
    this.dbPath = null;
    this.tables = [];
    this.counts.clear();
    this.active = null;
  }

  async setDatabase(dbPath) {
    this.dbPath = dbPath;
    this.tables = [];
    this.counts.clear();
    this.active = null;
    this.page = 0;
    this.sortCol = null;
    this.filters = {};
    this.consoleResult = null;
    this.engineInfo = await this.plugin.query.engineFor(dbPath);
    if (this.engineInfo.engine) {
      try {
        const res = await this.plugin.query.query(dbPath,
          "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name");
        this.tables = res.rows.map(([name, type]) => ({ name, type }));
        if (this.tables.length) this.active = this.tables[0].name;
      } catch (e) {
        this.engineInfo = { engine: null, reason: e.message };
      }
    }
    this.render();
    this.fillCounts();
  }

  async fillCounts() {
    const dbPath = this.dbPath;
    for (const t of this.tables) {
      if (this.dbPath !== dbPath) return;
      if (this.counts.has(t.name)) continue;
      try {
        const res = await this.plugin.query.query(dbPath, buildCountQuery(t.name));
        this.counts.set(t.name, res.rows.length ? Number(res.rows[0][0]) : 0);
      } catch (e) {
        this.counts.set(t.name, null);
      }
      this.renderRailCounts();
    }
  }

  async onOpen() {
    this.render();
  }

  render() {
    const root = this.contentEl;
    root.empty();
    root.addClass('icor-sqlv-root');
    /* INKLINE's plugin-owned control boundary: inside a subtree carrying
     * data-ink-plugin the theme's element-level input and button skins
     * stand down, and this plugin owns its own controls. Other themes see
     * the explicit resets in styles.css. */
    root.setAttribute('data-ink-plugin', 'icor-for-life-sqlite-viewer');

    if (!this.dbPath) {
      const empty = root.createDiv({ cls: 'icor-sqlv-blank' });
      empty.createDiv({ text: 'Open a database to browse it.' });
      const btn = empty.createEl('button', { text: 'List the databases in this vault' });
      btn.addEventListener('click', () => new DatabaseIndexModal(this.plugin, (path) => this.openDb(path)).open());
      return;
    }

    const header = root.createDiv({ cls: 'icor-sqlv-header' });
    header.createSpan({ cls: 'icor-sqlv-header-name', text: baseName(this.dbPath) });
    const sub = [];
    if (this.engineInfo && this.engineInfo.size !== undefined) sub.push(formatBytes(this.engineInfo.size));
    if (this.engineInfo && this.engineInfo.engine === 'cli') sub.push('read-only, sqlite3');
    if (this.engineInfo && this.engineInfo.engine === 'wasm') sub.push('read-only, in memory');
    header.createSpan({ cls: 'icor-sqlv-header-sub', text: sub.join(' · ') });

    if (!this.engineInfo || !this.engineInfo.engine) {
      root.createDiv({ cls: 'icor-sqlv-error', text: (this.engineInfo && this.engineInfo.reason) || 'This database cannot be opened here.' });
      return;
    }

    const split = root.createDiv({ cls: 'icor-sqlv-split' });
    this.railEl = split.createDiv({ cls: 'icor-sqlv-rail' });
    this.mainEl = split.createDiv({ cls: 'icor-sqlv-main' });
    this.renderRail();
    this.renderMain();
  }

  renderRail() {
    const rail = this.railEl;
    rail.empty();
    rail.createDiv({ cls: 'icor-sqlv-rail-heading', text: 'Tables' });
    this.rowEls = new Map();
    for (const t of this.tables) {
      const row = rail.createDiv({ cls: 'icor-sqlv-rail-row' + (t.name === this.active ? ' is-active' : '') });
      row.createSpan({ cls: 'icor-sqlv-rail-name', text: t.name + (t.type === 'view' ? ' (view)' : '') });
      const count = row.createSpan({ cls: 'icor-sqlv-rail-count', text: this.countLabel(t.name) });
      this.rowEls.set(t.name, count);
      row.addEventListener('click', () => {
        this.active = t.name;
        this.page = 0;
        this.sortCol = null;
        this.filters = {};
        this.renderRail();
        this.renderMain();
      });
    }
    if (!this.tables.length) rail.createDiv({ cls: 'icor-sqlv-note', text: 'No tables.' });

    rail.createDiv({ cls: 'icor-sqlv-rail-heading', text: 'In this vault' });
    for (const db of this.plugin.vaultDatabases()) {
      const row = rail.createDiv({ cls: 'icor-sqlv-rail-row' + (db.path === this.dbPath ? ' is-active' : '') });
      /* INKLINERL (1.3.0): the file's name, its folder in the tooltip (the rail is too narrow for the path) */
      row.createSpan({ cls: 'icor-sqlv-rail-name', text: baseName(db.path) });
      row.setAttribute('title', db.path);
      row.createSpan({ cls: 'icor-sqlv-rail-count', text: formatBytes(db.size) });
      if (db.path !== this.dbPath) row.addEventListener('click', () => this.openDb(db.path));
    }
  }

  countLabel(name) {
    if (!this.counts.has(name)) return '…';
    const n = this.counts.get(name);
    return n === null ? '?' : formatNumber(n);
  }

  renderRailCounts() {
    if (!this.rowEls) return;
    for (const [name, el] of this.rowEls) el.setText(this.countLabel(name));
  }

  async openDb(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) await this.leaf.openFile(file);
    else await this.setDatabase(path);
  }

  hasActiveFilters() {
    return Object.values(this.filters || {}).some((v) => v !== '' && v !== null && v !== undefined);
  }

  /* Keep the funnel's dot honest after a filter changes without redrawing
   * the whole tab bar. */
  renderFunnelState() {
    if (!this.funnelEl) return;
    if (this.hasActiveFilters()) this.funnelEl.classList.add('has-filters');
    else this.funnelEl.classList.remove('has-filters');
  }

  renderMain() {
    const main = this.mainEl;
    main.empty();
    const tabs = main.createDiv({ cls: 'icor-sqlv-tabs' });
    /* INKLINERL (1.3.0): the three tabs are one segmented control */
    /* 1.4.0 (ICOR-70): the ICOR kit's one segmented control (kit 1.8.0): a tablist, one Tab stop, the arrows choose */
    IcorKit.segmentedControl(tabs, {
      id: 'icor-sqlv-tabs', label: 'Show', cls: 'icor-sqlv-seg', value: this.tab,
      options: [['data', 'Data'], ['schema', 'Schema'], ['sql', 'SQL console']].map(([value, label]) => ({ value, label, cls: 'icor-sqlv-tab' })),
      onChange: (id) => { this.tab = id; this.renderMain(); },
    });
    if (this.tab === 'data') {
      /* The funnel: filters live behind it, so the table at rest is just a
       * header and its rows. An accent dot says filters are active even
       * while the row is hidden, so a hidden filter never hides data
       * silently. */
      tabs.createDiv({ cls: 'icor-sqlv-tabs-spacer' });
      const funnel = tabs.createEl('button', { cls: 'icor-sqlv-funnel' + (this.hasActiveFilters() ? ' has-filters' : '') });
      this.funnelEl = funnel;
      setIcon(funnel, 'filter');
      funnel.setAttribute('aria-label', this.filtersVisible ? 'Hide the filter row' : 'Show the filter row');
      funnel.setAttribute('title', (this.filtersVisible ? 'Hide filters' : 'Filter columns') + (this.hasActiveFilters() ? ' (filters are active)' : ''));
      funnel.setAttribute('aria-pressed', this.filtersVisible ? 'true' : 'false');
      funnel.addEventListener('click', () => {
        this.filtersVisible = !this.filtersVisible;
        this.focusFilters = this.filtersVisible;
        this.renderMain();
      });
    }
    this.bodyEl = main.createDiv({ cls: 'icor-sqlv-body' });
    if (this.tab === 'data') this.renderData();
    else if (this.tab === 'schema') this.renderSchema();
    else this.renderConsole();
  }

  async renderData() {
    const body = this.bodyEl;
    body.empty();
    if (!this.active) { body.createDiv({ cls: 'icor-sqlv-note', text: 'No table selected.' }); return; }
    const pageSize = this.plugin.settings.pageSize;
    const sql = buildBrowseQuery(this.active, {
      filters: this.filters, sortCol: this.sortCol, sortDir: this.sortDir,
      limit: pageSize, offset: this.page * pageSize,
    });
    let res;
    try {
      res = await this.plugin.query.query(this.dbPath, sql);
    } catch (e) {
      body.createDiv({ cls: 'icor-sqlv-error', text: e.message });
      return;
    }
    if (this.tab !== 'data') return;
    body.empty();

    const scroller = body.createDiv({ cls: 'icor-sqlv-table-scroll icor-sqlv-grow' });
    const t = scroller.createEl('table', { cls: 'icor-sqlv-table icor-sqlv-table--dense' });
    const thead = t.createEl('thead');
    const headRow = thead.createEl('tr');
    const kinds = columnKinds(res.columns, res.rows);
    res.columns.forEach((col, ci) => {
      const th = headRow.createEl('th');
      if (kinds[ci] === 'num') th.addClass('icor-sqlv-num');
      const btn = th.createEl('button', { cls: 'icor-sqlv-sort' });
      btn.createSpan({ cls: 'icor-sqlv-sort-label', text: col });
      if (this.sortCol === col) {
        th.addClass('is-sorted');
        btn.createSpan({ cls: 'icor-sqlv-sort-mark', text: this.sortDir === 'asc' ? '▴' : '▾' });
      }
      btn.setAttribute('aria-label', 'Sort by ' + col);
      /* The full name survives a narrow column. */
      btn.setAttribute('title', col);
      btn.addEventListener('click', () => {
        if (this.sortCol === col) this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
        else { this.sortCol = col; this.sortDir = 'asc'; }
        this.page = 0;
        this.renderData();
      });
    });
    if (this.filtersVisible) {
      const filterRow = thead.createEl('tr', { cls: 'icor-sqlv-filter-row' });
      let firstInput = null;
      for (const col of res.columns) {
        const th = filterRow.createEl('th');
        const input = th.createEl('input', { type: 'text', cls: 'icor-sqlv-filter', value: this.filters[col] || '' });
        if (!firstInput) firstInput = input;
        input.setAttribute('placeholder', 'Filter');
        input.setAttribute('aria-label', 'Filter ' + col);
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            this.filters[col] = input.value.trim();
            this.page = 0;
            this.renderData();
            this.renderFunnelState();
          }
        });
      }
      if (this.focusFilters && firstInput && typeof firstInput.focus === 'function') {
        this.focusFilters = false;
        firstInput.focus();
      }
    }
    const tbody = t.createEl('tbody');
    for (const row of res.rows) {
      const tr = tbody.createEl('tr');
      row.forEach((v, ci) => {
        const td = tr.createEl('td', { text: v === null || v === undefined ? '' : String(v) });
        if (typeof v === 'number' || (kinds[ci] === 'num' && (v === null || v === undefined))) td.addClass('icor-sqlv-num');
        if (keyColumn(res.columns[ci])) td.addClass('icor-sqlv-idcell');
      });
    }
    if (!res.rows.length) body.createDiv({ cls: 'icor-sqlv-note', text: 'No rows match.' });

    const pager = body.createDiv({ cls: 'icor-sqlv-pager' });
    const prev = pager.createEl('button', { text: 'Previous' });
    prev.disabled = this.page === 0;
    prev.addEventListener('click', () => { this.page = Math.max(0, this.page - 1); this.renderData(); });
    const info = pager.createSpan({ cls: 'icor-sqlv-pager-info', text: 'Rows ' + (this.page * pageSize + 1) + ' to ' + (this.page * pageSize + res.rows.length) });
    const next = pager.createEl('button', { text: 'Next' });
    next.disabled = res.rows.length < pageSize;
    next.addEventListener('click', () => { this.page += 1; this.renderData(); });
    if (Object.values(this.filters).some((v) => v)) {
      const clear = pager.createEl('button', { text: 'Clear filters' });
      clear.addEventListener('click', () => { this.filters = {}; this.page = 0; this.renderData(); this.renderFunnelState(); });
    }
    /* Total, filled in when the count comes back. */
    this.plugin.query.query(this.dbPath, buildCountQuery(this.active, { filters: this.filters }))
      .then((c) => {
        if (this.tab !== 'data' || !c.rows.length) return;
        info.setText('Rows ' + (this.page * pageSize + (res.rows.length ? 1 : 0)) + ' to ' + (this.page * pageSize + res.rows.length) + ' of ' + formatNumber(Number(c.rows[0][0])));
      })
      .catch(() => { /* the page already shows without a total */ });
  }

  async renderSchema() {
    const body = this.bodyEl;
    body.empty();
    if (!this.active) { body.createDiv({ cls: 'icor-sqlv-note', text: 'No table selected.' }); return; }
    try {
      const cols = await this.plugin.query.query(this.dbPath, 'PRAGMA table_info(' + quoteIdent(this.active) + ')');
      body.createDiv({ cls: 'icor-sqlv-section-title', text: 'Columns of ' + this.active });
      renderResultTable(body, cols, { maxRows: 500 });
      const idx = await this.plugin.query.query(this.dbPath, 'PRAGMA index_list(' + quoteIdent(this.active) + ')');
      if (idx.rows.length) {
        body.createDiv({ cls: 'icor-sqlv-section-title', text: 'Indexes' });
        const nameIdx = columnIndex(idx.columns, 'name');
        const uniqueIdx = columnIndex(idx.columns, 'unique');
        const listing = { columns: ['index', 'columns', 'unique'], rows: [] };
        for (const row of idx.rows) {
          const indexName = row[nameIdx];
          const info = await this.plugin.query.query(this.dbPath, 'PRAGMA index_info(' + quoteIdent(indexName) + ')');
          const colNameIdx = columnIndex(info.columns, 'name');
          listing.rows.push([indexName, info.rows.map((r) => r[colNameIdx]).join(', '), row[uniqueIdx] ? 'yes' : 'no']);
        }
        renderResultTable(body, listing, { maxRows: 200 });
      }
    } catch (e) {
      body.createDiv({ cls: 'icor-sqlv-error', text: e.message });
    }
  }

  renderConsole() {
    const body = this.bodyEl;
    body.empty();
    const intro = body.createDiv({ cls: 'icor-sqlv-note' });
    intro.setText('Read-only SQL. One statement, starting with SELECT, WITH, PRAGMA or EXPLAIN. A SELECT with no LIMIT gets one of ' + this.plugin.settings.rowCap + ' rows.');
    /* One box, one outline (INKLINE's composer): the query and its Run sit inside the same frame, so the
     * console shows no second line between them (INKLINERL rule 16, 1.6.4). */
    const composer = body.createDiv({ cls: 'icor-sqlv-composer' });
    const area = composer.createEl('textarea', { cls: 'icor-sqlv-console' });
    area.value = this.consoleSql;
    area.setAttribute('rows', '5');
    area.setAttribute('placeholder', "SELECT * FROM " + (this.active ? quoteIdent(this.active) : 'my_table') + ' LIMIT 20');
    area.setAttribute('aria-label', 'SQL query');
    const bar = composer.createDiv({ cls: 'icor-sqlv-console-bar' });
    const run = primaryButton(bar, 'Run', MOD_ENTER());
    const out = body.createDiv({ cls: 'icor-sqlv-console-out icor-sqlv-grow' });

    const execute = async () => {
      this.consoleSql = area.value;
      out.empty();
      run.disabled = true;
      try {
        const res = await this.plugin.query.query(this.dbPath, area.value, { cap: this.plugin.settings.rowCap });
        this.consoleResult = res;
        const meta = out.createDiv({ cls: 'icor-sqlv-console-meta' });
        meta.createSpan({ text: formatNumber(res.rows.length) + (res.rows.length === 1 ? ' row' : ' rows') + ' in ' + res.ms + ' ms' + (res.capped ? ', capped at ' + this.plugin.settings.rowCap : '') });
        const copy = meta.createEl('button', { text: 'Copy as CSV' });
        copy.addEventListener('click', async () => {
          await navigator.clipboard.writeText(toCsv(res.columns, res.rows));
          new Notice('Copied ' + res.rows.length + ' rows as CSV.');
        });
        renderResultTable(out, res, { maxRows: this.plugin.settings.rowCap });
      } catch (e) {
        this.consoleResult = null;
        out.createDiv({ cls: 'icor-sqlv-error', text: e.message });
      }
      run.disabled = false;
    };
    run.addEventListener('click', execute);
    area.addEventListener('keydown', (ev) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') { ev.preventDefault(); execute(); }
    });
    if (this.consoleResult) {
      const res = this.consoleResult;
      const meta = out.createDiv({ cls: 'icor-sqlv-console-meta' });
      meta.createSpan({ text: formatNumber(res.rows.length) + (res.rows.length === 1 ? ' row' : ' rows') + ' in ' + res.ms + ' ms' });
      renderResultTable(out, res, { maxRows: this.plugin.settings.rowCap });
    }
  }
}

export { SqliteBrowserView };
