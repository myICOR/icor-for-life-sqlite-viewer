import { Notice, Platform, setIcon, ItemView } from 'obsidian';
import { VIEW_DASHBOARDS } from '../constants.js';
import { GRID_UNIT_PX, GRID_GAP_PX } from '../grid-rules.js';
import { relativeTime } from '../lib/format.js';
import { tileDatabase, tileSql } from '../lib/specs.js';
import {
  PRESET_LABELS, DATE_RE, DEFAULT_GLOBAL_TIMEFRAME, sqlForWidget, prepareTileForRender,
} from '../lib/widgets.js';
import { colsForWidth, findSpot, packLayout, normalizeLayout, showAddTile, safeLogLine } from '../lib/grid.js';
import { canCompare } from '../lib/compare.js';
import { primaryButton } from '../ui/primaries.js';
import { resizeObserverFor, renderTile } from '../ui/charts.js';
import { ConfirmModal } from '../modals/builder.js';
import { WidgetFormModal } from '../modals/widget-form.js';

/* -------------------------------------------------- the dashboards view -- */

class SqliteDashboardsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.navigation = true;
    this.specs = [];
    this.errors = [];
    this.activeId = null;
    this.editMode = false;
    this.gridState = null;
    this.gridRO = null;
    /* Every chart tile's ResizeObserver, disconnected on redraw and close. */
    this.tileROs = [];
    this.dragging = false;
  }

  getViewType() { return VIEW_DASHBOARDS; }
  getIcon() { return 'bar-chart-3'; }
  getDisplayText() { return 'Dashboards'; }

  async onOpen() {
    try {
      await this.reload();
    } catch (e) {
      this.showFailure(e);
    }
  }

  async reload() {
    let { specs, errors } = await this.plugin.loadDashboardSpecs();
    /* An empty folder heals itself: seed the starters (a write happens
     * only for a file that is missing) and look again, so a view opened
     * before the first seeding does not stay empty. */
    if (!specs.length && !errors.length) {
      try {
        await this.plugin.ensureStarterFiles();
        ({ specs, errors } = await this.plugin.loadDashboardSpecs());
      } catch (e) {
        errors = [{ path: this.plugin.settings.dashboardFolder, reason: e.message }];
      }
    }
    this.specs = specs;
    this.errors = errors;
    if (!this.activeId || !this.specs.some((s) => s.id === this.activeId)) {
      this.activeId = this.specs.length ? this.specs[0].id : null;
    }
    this.render();
  }

  /* A dashboard is never allowed to fail into a blank pane. Whatever went
   * wrong is written into the view, in plain words plus the raw detail. */
  showFailure(e, host) {
    const el = (host || this.contentEl).createDiv({ cls: 'icor-sqlv-error' });
    el.createDiv({ text: 'The dashboards could not be drawn. This is a plugin problem, not a data problem.' });
    el.createDiv({ text: String((e && e.message) || e) });
    if (e && e.stack) el.createDiv({ cls: 'icor-sqlv-error-detail', text: String(e.stack).split('\n').slice(0, 4).join('\n') });
    console.error(safeLogLine('dashboards failed to render', e));
  }

  async saveAndRender(spec) {
    await this.plugin.saveDashboardSpec(spec);
    this.render();
  }

  render() {
    const root = this.contentEl;
    this.releaseTileObservers();
    root.empty();
    root.addClass('icor-sqlv-root');
    /* INKLINE's plugin-owned control boundary: inside a subtree carrying
     * data-ink-plugin the theme's element-level input and button skins
     * stand down, and this plugin owns its own controls. Other themes see
     * the explicit resets in styles.css. */
    root.setAttribute('data-ink-plugin', 'icor-for-life-sqlite-viewer');
    const bar = root.createDiv({ cls: 'icor-sqlv-dash-bar' });
    if (this.specs.length) {
      const select = bar.createEl('select', { cls: 'dropdown' });
      select.setAttribute('aria-label', 'Dashboard');
      for (const spec of this.specs) {
        const opt = select.createEl('option', { text: spec.title });
        opt.value = spec.id;
        if (spec.id === this.activeId) opt.selected = true;
      }
      select.addEventListener('change', () => { this.activeId = select.value; this.render(); });
    }
    const newBtn = bar.createEl('button', { text: 'New dashboard' });
    newBtn.addEventListener('click', async () => {
      const spec = await this.plugin.createDashboard();
      this.activeId = spec.id;
      await this.reload();
    });
    const refresh = bar.createEl('button', { text: 'Refresh' });
    refresh.addEventListener('click', () => this.reload());

    for (const err of this.errors) {
      root.createDiv({ cls: 'icor-sqlv-error', text: err.path + ': ' + err.reason });
    }
    if (!this.specs.length) {
      const empty = root.createDiv({ cls: 'icor-sqlv-blank' });
      empty.createDiv({ text: 'No dashboards yet.' });
      const start = primaryButton(empty, 'Create your first dashboard', null);
      start.addEventListener('click', async () => {
        const spec = await this.plugin.createDashboard();
        this.activeId = spec.id;
        await this.reload();
      });
      return;
    }
    const spec = this.specs.find((s) => s.id === this.activeId);
    if (spec) {
      /* Un-awaited on purpose so the frame paints first, but never allowed
       * to fail silently: a rejection lands in the view as text. */
      this.renderDashboard(root, spec).catch((e) => this.showFailure(e, root));
    }
  }

  async renderDashboard(root, spec) {
    const host = root.createDiv({ cls: 'icor-sqlv-dash' });
    this.renderHeader(host, spec);
    if (Platform.isDesktopApp) {
      const row = host.createEl('label', { cls: 'icor-sqlv-note' });
      const toggle = row.createEl('input', { attr: { type: 'checkbox' } });
      toggle.checked = this.plugin.cacheApproved(spec);
      row.createSpan({ text: ' Save results for other devices. Query results can sync with the vault. Turning this off keeps existing files.' });
      toggle.addEventListener('change', async () => {
        const previous = this.plugin.settings.cachedDashboards;
        const ids = new Set(Array.isArray(previous) ? previous : []);
        if (toggle.checked) ids.add(spec.id);
        else ids.delete(spec.id);
        this.plugin.settings.cachedDashboards = Array.from(ids);
        try { await this.plugin.saveSettings(); }
        catch {
          this.plugin.settings.cachedDashboards = previous;
          toggle.checked = this.plugin.cacheApproved(spec);
          new Notice('Could not save your dashboard preference.');
          return;
        }
        await this.reload();
      });
    }
    const status = host.createDiv({ cls: 'icor-sqlv-note icor-sqlv-dash-status' });
    const grid = host.createDiv({ cls: 'icor-sqlv-grid' });
    this.gridState = { spec, grid, cols: 0, cellH: 0, tileEls: [], layouts: [], addEl: null };
    this.setupGridGeometry();
    this.watchGridWidth();
    try {
      await this.renderDashboardInto(spec, status, grid);
    } catch (e) {
      this.showFailure(e, host);
    }
    this.placeAddTile();
  }

  /* Square-ish cells: the column count follows the pane width, the row
   * height follows the resulting cell width. */
  setupGridGeometry() {
    const gs = this.gridState;
    if (!gs) return;
    const width = gs.grid.clientWidth || 1080;
    gs.cols = colsForWidth(width);
    gs.cellH = Math.max(90, Math.floor((width - (gs.cols - 1) * GRID_GAP_PX) / gs.cols));
    gs.grid.style.gridTemplateColumns = 'repeat(' + gs.cols + ', minmax(0, 1fr))';
    gs.grid.style.gridAutoRows = gs.cellH + 'px';
  }

  watchGridWidth() {
    if (this.gridRO) { this.gridRO.disconnect(); this.gridRO = null; }
    if (!this.gridState) return;
    this.gridRO = resizeObserverFor(this.gridState.grid, () => {
      const gs = this.gridState;
      if (!gs || this.dragging) return;
      const cols = colsForWidth(gs.grid.clientWidth || 1080);
      if (cols === gs.cols) return;
      this.setupGridGeometry();
      gs.layouts = normalizeLayout(gs.spec.tiles, gs.cols);
      this.applyGridDisplay();
      this.placeAddTile();
    });
    if (this.gridRO) this.gridRO.observe(this.gridState.grid);
  }

  releaseTileObservers() {
    for (const observer of this.tileROs) observer.disconnect();
    this.tileROs = [];
  }

  async onClose() {
    if (this.gridRO) { this.gridRO.disconnect(); this.gridRO = null; }
    this.releaseTileObservers();
  }

  applyGridDisplay(preview) {
    const gs = this.gridState;
    if (!gs) return;
    const layouts = preview || gs.layouts;
    gs.tileEls.forEach((el, i) => {
      const l = layouts[i];
      if (!el || !l) return;
      el.style.gridColumn = (l.x + 1) + ' / span ' + l.w;
      el.style.gridRow = (l.y + 1) + ' / span ' + l.h;
    });
  }

  /* The + tile: only on an empty dashboard or in edit mode, in the first
   * free 2x1 slot. */
  placeAddTile() {
    const gs = this.gridState;
    if (!gs) return;
    if (gs.addEl) { if (gs.addEl.parentElement) gs.addEl.parentElement.removeChild(gs.addEl); gs.addEl = null; }
    if (!showAddTile(gs.spec.tiles.length, this.editMode)) return;
    const spot = findSpot(gs.layouts, { w: 2, h: 1 }, gs.cols);
    const add = gs.grid.createDiv({ cls: 'icor-sqlv-tile icor-sqlv-add-tile' });
    add.setAttribute('role', 'button');
    add.setAttribute('tabindex', '0');
    add.setAttribute('aria-label', 'Add a widget');
    add.style.gridColumn = (spot.x + 1) + ' / span ' + spot.w;
    add.style.gridRow = (spot.y + 1) + ' / span ' + spot.h;
    const plus = add.createDiv({ cls: 'icor-sqlv-add-plus' });
    setIcon(plus, 'plus');
    add.createDiv({ cls: 'icor-sqlv-add-text', text: 'Add widget' });
    const start = () => new WidgetFormModal(this.plugin, this, gs.spec, -1).open();
    add.addEventListener('click', start);
    add.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); start(); } });
    gs.addEl = add;
  }

  /* The dashboard header: the title, editable in place, and the global
   * range every widget set to "follow the dashboard" obeys. */
  renderHeader(host, spec) {
    const header = host.createDiv({ cls: 'icor-sqlv-dash-header' });
    const titleWrap = header.createDiv({ cls: 'icor-sqlv-dash-title' });
    const title = titleWrap.createEl('h2', { text: spec.title, cls: 'icor-sqlv-dash-title-text' });
    title.setAttribute('title', 'Click to rename');
    title.setAttribute('role', 'button');
    title.setAttribute('tabindex', '0');
    title.setAttribute('aria-label', 'Rename dashboard ' + spec.title);
    const startRename = () => {
      titleWrap.empty();
      const input = titleWrap.createEl('input', { type: 'text', cls: 'icor-sqlv-dash-title-input', value: spec.title });
      input.setAttribute('aria-label', 'Dashboard title');
      const commit = async () => {
        const next = input.value.trim();
        if (next && next !== spec.title) {
          spec.title = next;
          await this.saveAndRender(spec);
        } else {
          this.render();
        }
      };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
        if (ev.key === 'Escape') { ev.preventDefault(); this.render(); }
      });
      input.addEventListener('blur', commit);
      input.focus();
      if (typeof input.select === 'function') input.select();
    };
    title.addEventListener('click', startRename);
    title.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); startRename(); } });

    const range = header.createDiv({ cls: 'icor-sqlv-range' });
    range.createSpan({ cls: 'icor-sqlv-range-label', text: 'Range' });
    const select = range.createEl('select', { cls: 'dropdown' });
    select.setAttribute('aria-label', 'Time range for the whole dashboard');
    const current = spec.globalTimeframe || DEFAULT_GLOBAL_TIMEFRAME;
    for (const [key, label] of Object.entries(PRESET_LABELS)) {
      const opt = select.createEl('option', { text: label });
      opt.value = key;
      if (current.preset === key) opt.selected = true;
    }
    const customOpt = select.createEl('option', { text: 'Custom range' });
    customOpt.value = 'custom';
    if (current.from) customOpt.selected = true;
    const customWrap = range.createDiv({ cls: 'icor-sqlv-range-custom' });
    const buildCustom = () => {
      customWrap.empty();
      const from = customWrap.createEl('input', { type: 'date', value: current.from || '' });
      from.setAttribute('aria-label', 'From date');
      const to = customWrap.createEl('input', { type: 'date', value: current.to || '' });
      to.setAttribute('aria-label', 'To date');
      const apply = customWrap.createEl('button', { text: 'Apply' });
      apply.addEventListener('click', async () => {
        if (DATE_RE.test(from.value) && DATE_RE.test(to.value)) {
          spec.globalTimeframe = { from: from.value, to: to.value };
          await this.saveAndRender(spec);
        } else {
          new Notice('Pick both dates first.');
        }
      });
    };
    if (current.from) buildCustom();
    select.addEventListener('change', async () => {
      if (select.value === 'custom') { buildCustom(); return; }
      spec.globalTimeframe = { preset: select.value };
      await this.saveAndRender(spec);
    });

    const editBtn = header.createEl('button', { cls: 'icor-sqlv-edit-toggle' + (this.editMode ? ' is-on' : '') });
    setIcon(editBtn, this.editMode ? 'check' : 'pencil');
    editBtn.createSpan({ text: this.editMode ? 'Done' : 'Edit' });
    editBtn.setAttribute('aria-pressed', this.editMode ? 'true' : 'false');
    editBtn.setAttribute('aria-label', this.editMode ? 'Leave edit mode' : 'Edit this dashboard: move, resize, add and remove widgets');
    editBtn.addEventListener('click', () => {
      this.editMode = !this.editMode;
      this.render();
    });
  }

  /* Move by dragging the tile, resize by dragging the corner handle.
   * Pointer events, so mouse and touch behave the same; the CSS sets
   * touch-action: none on these surfaces so the pane does not scroll
   * while a widget is in hand. */
  attachEditHandles(tileEl, index) {
    const surface = tileEl.createDiv({ cls: 'icor-sqlv-drag-surface' });
    surface.setAttribute('aria-label', 'Drag to move this widget');
    surface.setAttribute('title', 'Drag to move');
    surface.addEventListener('pointerdown', (ev) => this.startDrag(ev, index, 'move', surface));
    const handle = tileEl.createDiv({ cls: 'icor-sqlv-resize-handle' });
    handle.setAttribute('aria-label', 'Drag to resize this widget');
    handle.setAttribute('title', 'Drag to resize');
    handle.addEventListener('pointerdown', (ev) => this.startDrag(ev, index, 'resize', handle));
  }

  startDrag(ev, index, mode, surface) {
    const gs = this.gridState;
    if (!this.editMode || !gs || this.dragging) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.dragging = true;
    if (typeof surface.setPointerCapture === 'function') {
      try { surface.setPointerCapture(ev.pointerId); } catch (e) { /* capture is best effort */ }
    }
    const startX = ev.clientX;
    const startY = ev.clientY;
    const base = gs.layouts.map((l) => Object.assign({}, l));
    const origin = Object.assign({}, base[index]);
    const width = gs.grid.clientWidth || gs.cols * GRID_UNIT_PX;
    const cellW = width / gs.cols;
    const cellH = gs.cellH + GRID_GAP_PX;
    const tileEl = gs.tileEls[index];
    tileEl.classList.add('is-dragging');
    let placeholder = null;
    let hole = null;
    if (mode === 'move') {
      /* Two dashed states while a widget is in hand: the hole it left
       * behind (hairline) and the cell it would land in (marker). */
      hole = gs.grid.createDiv({ cls: 'icor-sqlv-drag-hole' });
      hole.style.gridColumn = (origin.x + 1) + ' / span ' + origin.w;
      hole.style.gridRow = (origin.y + 1) + ' / span ' + origin.h;
      placeholder = gs.grid.createDiv({ cls: 'icor-sqlv-drop-cell' });
    }
    let preview = base;

    const onMove = (mv) => {
      const dx = mv.clientX - startX;
      const dy = mv.clientY - startY;
      const dCol = Math.round(dx / cellW);
      const dRow = Math.round(dy / cellH);
      const candidate = Object.assign({}, origin);
      if (mode === 'move') {
        candidate.x = origin.x + dCol;
        candidate.y = Math.max(0, origin.y + dRow);
      } else {
        candidate.w = Math.max(1, origin.w + dCol);
        candidate.h = Math.max(1, origin.h + dRow);
      }
      const next = base.map((l, j) => (j === index ? candidate : Object.assign({}, l)));
      preview = packLayout(next, gs.cols, index);
      this.applyGridDisplay(preview);
      if (mode === 'move') {
        /* The tile itself follows the pointer from its old cell; the
         * placeholder shows the exact cell it would land in. */
        const p = preview[index];
        placeholder.style.gridColumn = (p.x + 1) + ' / span ' + p.w;
        placeholder.style.gridRow = (p.y + 1) + ' / span ' + p.h;
        tileEl.style.gridColumn = (origin.x + 1) + ' / span ' + origin.w;
        tileEl.style.gridRow = (origin.y + 1) + ' / span ' + origin.h;
        /* The offset goes in as two CSS custom properties; styles.css turns them into the translate, so the
         * tile's own style never carries a transform (the directory's scanner rule, 1.6.4). */
        tileEl.classList.add('is-moving');
        tileEl.setCssProps({ '--sqlv-drag-x': dx + 'px', '--sqlv-drag-y': dy + 'px' });
      }
    };

    const cleanup = () => {
      surface.removeEventListener('pointermove', onMove);
      surface.removeEventListener('pointerup', commit);
      surface.removeEventListener('pointercancel', cancel);
      tileEl.classList.remove('is-dragging', 'is-moving');
      tileEl.setCssProps({ '--sqlv-drag-x': '', '--sqlv-drag-y': '' });
      if (placeholder && placeholder.parentElement) placeholder.parentElement.removeChild(placeholder);
      if (hole && hole.parentElement) hole.parentElement.removeChild(hole);
      this.dragging = false;
    };

    const commit = async () => {
      cleanup();
      gs.layouts = preview;
      this.applyGridDisplay();
      this.placeAddTile();
      gs.spec.tiles.forEach((t, j) => { t.layout = Object.assign({}, gs.layouts[j]); });
      try {
        await this.plugin.saveDashboardSpec(gs.spec);
      } catch (e) {
        new Notice('The layout could not be saved: ' + e.message);
      }
    };

    const cancel = () => {
      cleanup();
      this.applyGridDisplay();
    };

    surface.addEventListener('pointermove', onMove);
    surface.addEventListener('pointerup', commit);
    surface.addEventListener('pointercancel', cancel);
  }

  /* Edit and remove, in the corner of every widget. */
  addTileActions(tileEl, spec, index) {
    const tile = spec.tiles[index];
    const actions = tileEl.createDiv({ cls: 'icor-sqlv-tile-actions' });
    const edit = actions.createEl('button', { cls: 'icor-sqlv-tile-action' });
    setIcon(edit, 'pencil');
    edit.setAttribute('aria-label', 'Edit this widget');
    edit.setAttribute('title', 'Edit');
    edit.addEventListener('click', () => {
      new WidgetFormModal(this.plugin, this, spec, index).open();
    });
    const remove = actions.createEl('button', { cls: 'icor-sqlv-tile-action' });
    setIcon(remove, 'trash-2');
    remove.setAttribute('aria-label', 'Remove this widget');
    remove.setAttribute('title', 'Remove');
    remove.addEventListener('click', () => {
      new ConfirmModal(this.plugin.app, {
        title: 'Remove this widget?',
        body: 'The widget "' + (tile.title || 'Untitled') + '" is removed from the dashboard. The data it showed is not touched.',
        cta: 'Remove',
        onConfirm: async () => {
          spec.tiles.splice(index, 1);
          await this.saveAndRender(spec);
        },
      }).open();
    });
  }

  async renderDashboardInto(spec, status, grid) {
    const cache = await this.plugin.readDashboardCache(spec);
    const engines = new Map();
    const engineOf = async (db) => {
      if (!engines.has(db)) engines.set(db, await this.plugin.query.engineFor(db));
      return engines.get(db);
    };
    const cachedTiles = [];
    let failed = 0;
    let fromCache = 0;
    const t0 = Date.now();
    const gs = this.gridState;
    gs.layouts = normalizeLayout(spec.tiles, gs.cols);

    for (let i = 0; i < spec.tiles.length; i++) {
      const tile = spec.tiles[i];
      status.setText('Running query ' + (i + 1) + ' of ' + spec.tiles.length + (tile.title ? ': ' + tile.title : '') + ' …');
      const tileEl = grid.createDiv({ cls: 'icor-sqlv-tile' + (tile.viz === 'stat' ? ' is-stat' : '') + (this.editMode ? ' is-editing' : '') });
      gs.tileEls[i] = tileEl;
      const l = gs.layouts[i];
      tileEl.style.gridColumn = (l.x + 1) + ' / span ' + l.w;
      tileEl.style.gridRow = (l.y + 1) + ' / span ' + l.h;
      if (this.editMode) {
        this.addTileActions(tileEl, spec, i);
        this.attachEditHandles(tileEl, i);
      }
      const db = tileDatabase(tile, spec);
      if (!db) {
        failed++;
        tileEl.createDiv({ cls: 'icor-sqlv-error', text: 'This widget names no database. Edit it and pick one.' });
        continue;
      }
      const choice = await engineOf(db);
      if (choice.engine) {
        try {
          const sql = tileSql(tile, spec);
          const res = await this.plugin.query.query(db, sql, { cap: 5000 });
          /* The comparison period rides as a second, twin query. */
          let ghost = null;
          if (tile.source && tile.compare && tile.compare !== 'none' && canCompare(tile, spec.globalTimeframe)) {
            const shift = tile.compare === 'last_year' ? 'year' : 'previous';
            const ghostRes = await this.plugin.query.query(db, sqlForWidget(tile, spec.globalTimeframe, shift), { cap: 5000 });
            ghost = { columns: ghostRes.columns, rows: ghostRes.rows };
          }
          const prepared = prepareTileForRender(tile, res);
          renderTile(tileEl, prepared.spec, prepared.table, { ghost, compare: tile.compare, favorable: tile.favorable, observers: this.tileROs });
          cachedTiles.push(Object.assign({}, tile, { columns: res.columns, rows: res.rows, ghost }));
          this.plugin.maybeWriteCatalog(db);
        } catch (e) {
          failed++;
          if (tile.title) tileEl.createDiv({ cls: 'icor-sqlv-tile-title', text: tile.title });
          tileEl.createDiv({ cls: 'icor-sqlv-error', text: e.message });
        }
        continue;
      }
      /* No engine for this database on this device: the desktop cache. */
      const cachedTile = cache && cache.tiles[i];
      if (cachedTile) {
        try {
          const prepared = prepareTileForRender(cachedTile, { columns: cachedTile.columns, rows: cachedTile.rows });
          renderTile(tileEl, prepared.spec, prepared.table, { ghost: cachedTile.ghost || null, compare: cachedTile.compare, favorable: cachedTile.favorable, observers: this.tileROs });
          const cacheNote = 'Computed on desktop, ' + relativeTime(cache.computedAt) + '.';
          tileEl.createDiv({ cls: 'icor-sqlv-note icor-sqlv-cache-note', text: cacheNote }).setAttribute('title', cacheNote);
          fromCache++;
        } catch (e) {
          failed++;
          tileEl.createDiv({ cls: 'icor-sqlv-error', text: e.message });
        }
      } else {
        if (tile.title) tileEl.createDiv({ cls: 'icor-sqlv-tile-title', text: tile.title });
        tileEl.createDiv({ cls: 'icor-sqlv-note', text: (choice.reason || 'This database cannot be opened here.') + ' No matching saved result. On desktop, enable saving for this dashboard only if its data can sync.' });
      }
    }

    if (!spec.tiles.length) {
      status.setText('An empty dashboard. Add the first widget with the + tile.');
      return;
    }
    let line;
    if (failed) {
      line = failed + ' of ' + spec.tiles.length + ' widgets failed; the errors are shown in their tiles.';
    } else if (fromCache === spec.tiles.length) {
      line = 'Computed on desktop, ' + (cache ? relativeTime(cache.computedAt) : 'at an unknown time') + '.';
    } else if (fromCache > 0) {
      line = (spec.tiles.length - fromCache) + ' live, ' + fromCache + ' from the desktop cache.';
    } else {
      line = spec.tiles.length + (spec.tiles.length === 1 ? ' query' : ' queries') + ' in ' + (Date.now() - t0) + ' ms.';
    }
    /* The cache the phone renders from. Only a fully live, fully healthy
     * run is worth freezing; anything less would overwrite a good cache. */
    if (!failed && !fromCache && Platform.isDesktopApp && this.plugin.cacheApproved(spec)) {
      try {
        await this.plugin.writeDashboardCache(spec, cachedTiles);
      } catch (e) {
        line += ' The cache could not be written: ' + e.message;
      }
    }
    status.setText(line);
  }
}

export { SqliteDashboardsView };
