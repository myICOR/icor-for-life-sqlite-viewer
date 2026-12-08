import { Modal, Notice, setIcon } from 'obsidian';
import { GRID_MAX_COLS } from '../grid-rules.js';
import { baseName, formatBytes } from '../lib/format.js';
import { gateStatement } from '../lib/gate.js';
import { tileDatabase, tileSql } from '../lib/specs.js';
import {
  AGG_LABELS, PRESET_LABELS, DEFAULT_GLOBAL_TIMEFRAME, FILTER_OPS, sqlForWidget, prepareTileForRender,
  checkWidgetSource, isNumericType, isTextType, guessTimeColumn, matchesNeedle,
} from '../lib/widgets.js';
import { findSpot, normalizeLayout } from '../lib/grid.js';
import { COMPARE_LABELS, canCompare, nextPreviewState, canSave, SIZE_PRESETS, sizePresetOf } from '../lib/compare.js';
import { MOD_ENTER, primaryButton, onModEnter } from '../ui/primaries.js';
import { renderTile } from '../ui/charts.js';
import { ConfirmModal } from './builder.js';

/* ------------------------------------------------- the widget form -- */

/* A cancelable delay with injected timers, so the preview debounce is a
 * pure mechanism the gates can drive with fake clocks. */
function makeDebounce(ms, schedule, cancel) {
  let handle = null;
  return {
    bump(fn) {
      if (handle !== null) cancel(handle);
      handle = schedule(() => { handle = null; fn(); }, ms);
    },
    stop() { if (handle !== null) { cancel(handle); handle = null; } },
  };
}

/* The shared searchable list (the 0.3.0 component, now standalone):
 * search on top for long lists, grouped rows, arrows and Enter. */
function searchList(body, { items, search = true, autofocus = true, placeholder = 'Type to narrow the list' }) {
  let input = null;
  if (search && items.length > 4) {
    input = body.createEl('input', { type: 'text', cls: 'icor-sqlv-wizard-search' });
    input.setAttribute('placeholder', placeholder);
    input.setAttribute('aria-label', placeholder);
  }
  const host = body.createDiv({ cls: 'icor-sqlv-wizard-listhost' });
  let active = -1;
  let visible = [];
  const draw = () => {
    host.empty();
    const needle = input ? input.value.trim() : '';
    visible = items.filter((item) => matchesNeedle(needle, item.label, item.detail));
    if (active >= visible.length) active = visible.length - 1;
    let lastGroup;
    let listEl = null;
    visible.forEach((item, i) => {
      if (item.group !== lastGroup || !listEl) {
        if (item.group && item.group !== lastGroup) host.createDiv({ cls: 'icor-sqlv-wizard-group', text: item.group });
        listEl = host.createDiv({ cls: 'icor-sqlv-wizard-list' });
        lastGroup = item.group;
      }
      const rowEl = listEl.createDiv({ cls: 'icor-sqlv-wizard-row' + (item.selected ? ' is-selected' : '') + (i === active ? ' is-keyboard' : '') });
      rowEl.setAttribute('role', 'button');
      rowEl.setAttribute('tabindex', '0');
      rowEl.createDiv({ cls: 'icor-sqlv-wizard-row-label', text: item.label });
      if (item.detail) rowEl.createDiv({ cls: 'icor-sqlv-wizard-row-detail', text: item.detail });
      const pick = () => item.onPick();
      rowEl.addEventListener('click', pick);
      rowEl.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
    });
    if (!visible.length) host.createDiv({ cls: 'icor-sqlv-empty', text: 'Nothing matches.' });
  };
  if (input) {
    input.addEventListener('input', () => { active = -1; draw(); });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); active = Math.min(visible.length - 1, active + 1); draw(); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); active = Math.max(0, active - 1); draw(); }
      else if (ev.key === 'Enter') {
        ev.preventDefault();
        const pick = visible[Math.max(0, active)] || visible[0];
        if (pick) pick.onPick();
      }
    });
  }
  draw();
  if (input && autofocus && typeof input.focus === 'function') input.focus();
  return { input };
}

/* THE WIDGET FORM. One settings page that reads top to bottom like a
 * sentence: which database, which table, which value, when, split by
 * what, narrowed how, added up how, compared with what, called what,
 * drawn how, how big, over which period. A live preview runs beside it
 * through the normal read-only engines, and only a green preview can
 * save. SQL is optional and folded away under Advanced; turning a
 * widget into plain SQL is a one-way door and says so. */
class WidgetFormModal extends Modal {
  constructor(plugin, view, spec, editIndex) {
    super(plugin.app);
    this.plugin = plugin;
    this.view = view;
    this.spec = spec;
    this.editIndex = editIndex;
    const existing = editIndex >= 0 ? spec.tiles[editIndex] : null;
    const src = existing && existing.source ? existing.source : null;
    this.state = {
      mode: existing && !existing.source ? 'sql' : 'form',
      database: (src && src.database) || spec.database || '',
      table: (src && src.table) || '',
      metric: (src && src.metric) || '',
      agg: (src && src.agg) || 'sum',
      series: (src && src.series) || '',
      timeColumn: (src && src.timeColumn) || '',
      timeframe: src ? (src.timeframe === undefined ? 'global' : src.timeframe) : 'global',
      filters: src && src.filters ? src.filters.map((f) => Object.assign({}, f)) : [],
      compare: (existing && existing.compare) || 'none',
      favorable: (existing && existing.favorable) || 'up',
      viz: existing ? existing.viz : 'line',
      stack: existing ? !!existing.stack : false,
      title: existing ? existing.title : '',
      unit: existing ? existing.unit : '',
      sizeKey: existing && existing.layout ? sizePresetOf(existing.layout) : (existing ? '' : 'medium'),
      sqlText: existing && existing.sql ? existing.sql : '',
      x: existing && existing.x ? existing.x : 'x',
      y: existing && existing.y && existing.y.length ? existing.y.join(', ') : 'value',
      advancedOpen: false,
    };
    this.schema = null;
    this.schemaFor = '';
    this.schemaError = '';
    this.openPicker = '';
    this.previewState = 'stale';
    this.previewError = '';
    this.previewSeq = 0;
    this.debounce = makeDebounce(400, (fn, ms) => window.setTimeout(fn, ms), (h) => window.clearTimeout(h));
  }

  onOpen() {
    this.modalEl.addClass('icor-sqlv-wizard-modal');
    this.modalEl.addClass('icor-sqlv-form-modal');
    this.modalEl.setAttribute('data-ink-plugin', 'icor-for-life-sqlite-viewer');
    this.titleEl.setText(this.editIndex >= 0 ? 'Edit widget' : 'New widget');
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('icor-sqlv-form');
    const panes = contentEl.createDiv({ cls: 'icor-sqlv-form-panes' });
    this.formEl = panes.createDiv({ cls: 'icor-sqlv-form-fields' });
    const side = panes.createDiv({ cls: 'icor-sqlv-form-side' });
    side.createDiv({ cls: 'icor-sqlv-wizard-group', text: 'Preview' });
    this.previewEl = side.createDiv({ cls: 'icor-sqlv-form-preview' });
    this.previewNote = side.createDiv({ cls: 'icor-sqlv-note' });
    const bar = contentEl.createDiv({ cls: 'icor-sqlv-console-bar icor-sqlv-modal-bar' });
    this.saveBtn = primaryButton(bar, this.editIndex >= 0 ? 'Save widget' : 'Add widget', MOD_ENTER());
    this.saveBtn.addEventListener('click', () => this.save());
    onModEnter(this.modalEl || contentEl, () => { if (!this.saveBtn.disabled) this.save(); });
    const cancel = bar.createEl('button', { text: 'Cancel' });
    cancel.addEventListener('click', () => this.close());
    this.renderForm();
    this.touch();
    this.loadSchemaForEdit();
  }

  /* Editing a built widget: its table is already chosen, so load that
   * table's columns now. The fields after Table (value, name, chart type,
   * unit ...) are drawn from them; before this, they only appeared once
   * the member reopened the Table picker. */
  async loadSchemaForEdit() {
    const s = this.state;
    if (s.mode !== 'form' || !s.database || !s.table || this.tableInfo()) return;
    try {
      await this.ensureSchema();
      this.schemaError = '';
    } catch (e) {
      this.schemaError = e.message;
    }
    if (this.formEl) this.renderForm();
  }

  onClose() {
    this.debounce.stop();
    this.contentEl.empty();
  }

  /* Any change makes the preview stale and re-arms the debounce. */
  touch() {
    this.previewState = nextPreviewState(this.previewState, 'change');
    this.syncGate();
    this.debounce.bump(() => this.runPreview());
  }

  syncGate() {
    if (!this.saveBtn) return;
    this.saveBtn.disabled = !canSave(this.previewState);
    if (this.previewNote) {
      if (this.previewState === 'ok') this.previewNote.setText('The preview ran. Save is open.');
      else if (this.previewState === 'running') this.previewNote.setText('Running the preview …');
      else if (this.previewState === 'error') this.previewNote.setText(this.previewError);
      else this.previewNote.setText('The preview runs after each change; a widget saves only after its preview worked.');
    }
  }

  async ensureSchema() {
    if (this.schema && this.schemaFor === this.state.database) return this.schema;
    this.schema = await this.plugin.schemaFor(this.state.database);
    this.schemaFor = this.state.database;
    return this.schema;
  }

  tableInfo() {
    return this.schema ? this.schema.tables.find((t) => t.name === this.state.table) : null;
  }

  /* The state as a tile, or a plain-words reason. */
  buildTile() {
    const s = this.state;
    if (s.mode === 'sql') {
      if (!s.sqlText.trim()) return { ok: false, reason: 'The SQL is empty.' };
      const gate = gateStatement(s.sqlText);
      if (!gate.ok) return { ok: false, reason: gate.reason };
      const y = s.y.split(',').map((v) => v.trim()).filter(Boolean);
      const tile = {
        title: s.title || 'SQL widget',
        sql: s.sqlText,
        viz: s.viz,
        x: s.x.trim(),
        y,
        unit: s.unit,
        stack: s.stack && y.length > 1,
      };
      if ((tile.viz === 'line' || tile.viz === 'bar') && (!tile.x || !y.length)) {
        return { ok: false, reason: 'A ' + tile.viz + ' chart needs the x column and at least one y column.' };
      }
      return { ok: true, tile };
    }
    if (!s.database) return { ok: false, reason: 'Pick a database first.' };
    if (!s.table) return { ok: false, reason: 'Pick a table.' };
    if (s.agg !== 'count' && !s.metric) return { ok: false, reason: 'Pick a value to measure.' };
    const filters = [];
    for (const row of s.filters) {
      if (!row.column) continue;
      if (!FILTER_OPS[row.op || 'eq'].noValue && (row.value === undefined || row.value === '')) {
        return { ok: false, reason: 'The filter on ' + row.column + ' still needs a value.' };
      }
      filters.push({ column: row.column, op: row.op || 'eq', value: row.value });
    }
    const source = {
      table: s.table,
      metric: s.agg === 'count' ? '' : s.metric,
      agg: s.agg,
      filters,
      series: s.series || undefined,
      timeColumn: s.timeColumn || undefined,
      timeframe: s.timeframe,
    };
    if (s.database && s.database !== this.spec.database) source.database = s.database;
    const viz = s.agg === 'latest' ? 'stat' : s.viz;
    const tile = {
      title: s.title || this.suggestedTitle(),
      viz,
      unit: s.unit,
      stack: s.stack && !!s.series && viz === 'bar',
      compare: s.series ? 'none' : s.compare,
      favorable: s.favorable,
      source,
    };
    if (viz !== 'stat' && !source.timeColumn && !source.groupBy) {
      return { ok: false, reason: 'A chart needs a date column. Pick one, or choose the stat widget.' };
    }
    const check = checkWidgetSource(source, viz, 'This widget');
    if (!check.ok) return check;
    source.filters = check.filters;
    return { ok: true, tile };
  }

  suggestedTitle() {
    const s = this.state;
    const eq = s.filters.find((f) => f.op === 'eq' && f.value);
    const what = eq ? eq.value : (s.agg === 'count' ? 'Rows' : s.metric);
    const how = s.agg === 'count' ? 'count' : (AGG_LABELS[s.agg] || '').toLowerCase();
    return what ? (what + (how && s.viz !== 'stat' ? ', ' + how : '')) : 'New widget';
  }

  async runPreview() {
    const seq = ++this.previewSeq;
    const built = this.buildTile();
    if (!built.ok) {
      this.previewState = 'error';
      this.previewError = built.reason;
      this.previewEl.empty();
      this.syncGate();
      return;
    }
    this.previewState = nextPreviewState(this.previewState, 'run');
    this.syncGate();
    try {
      const tile = built.tile;
      const db = tileDatabase(tile, this.spec);
      const sql = tileSql(tile, this.spec.globalTimeframe ? this.spec : { globalTimeframe: DEFAULT_GLOBAL_TIMEFRAME });
      const res = await this.plugin.query.query(db, sql, { cap: 500 });
      let ghost = null;
      if (tile.source && tile.compare && tile.compare !== 'none' && canCompare(tile, this.spec.globalTimeframe)) {
        const shift = tile.compare === 'last_year' ? 'year' : 'previous';
        const ghostRes = await this.plugin.query.query(db, sqlForWidget(tile, this.spec.globalTimeframe, shift), { cap: 500 });
        ghost = { columns: ghostRes.columns, rows: ghostRes.rows };
      }
      if (seq !== this.previewSeq) return;
      this.previewEl.empty();
      const tileEl = this.previewEl.createDiv({ cls: 'icor-sqlv-tile is-preview' + (tile.viz === 'stat' ? ' is-stat' : '') });
      const prepared = prepareTileForRender(tile, res);
      renderTile(tileEl, prepared.spec, prepared.table, { ghost, compare: tile.compare, favorable: tile.favorable });
      if (!res.rows.length) this.previewEl.createDiv({ cls: 'icor-sqlv-note', text: 'The query ran but returned no rows. Check the filters and the period.' });
      this.previewState = nextPreviewState(this.previewState, 'ok');
      this.syncGate();
    } catch (e) {
      if (seq !== this.previewSeq) return;
      this.previewState = nextPreviewState(this.previewState, 'error');
      this.previewError = e.message;
      this.previewEl.empty();
      this.previewEl.createDiv({ cls: 'icor-sqlv-error', text: e.message });
      this.syncGate();
    }
  }

  /* ---------------------------------------------------- form fields -- */

  field(parent, { label, required, optional }) {
    const row = parent.createDiv({ cls: 'icor-sqlv-field' });
    const lab = row.createDiv({ cls: 'icor-sqlv-field-label' });
    lab.createSpan({ text: label });
    if (required) lab.createSpan({ cls: 'icor-sqlv-field-required', text: ' (required)' });
    if (optional) lab.createSpan({ cls: 'icor-sqlv-field-optional', text: ' (optional)' });
    return row;
  }

  /* A searchable picker that expands inline under its field. */
  pickerField(parent, { key, label, required, optional, valueText, placeholder, getItems }) {
    const row = this.field(parent, { label, required, optional });
    const btn = row.createEl('button', { cls: 'icor-sqlv-picker' + (valueText ? '' : ' is-empty') });
    btn.createSpan({ text: valueText || placeholder });
    btn.createSpan({ cls: 'icor-sqlv-picker-chev', text: '▾' });
    btn.setAttribute('aria-label', label + (valueText ? ': ' + valueText : ''));
    btn.setAttribute('aria-expanded', this.openPicker === key ? 'true' : 'false');
    btn.addEventListener('click', () => {
      this.openPicker = this.openPicker === key ? '' : key;
      this.renderForm();
    });
    if (this.openPicker === key) {
      const panel = row.createDiv({ cls: 'icor-sqlv-picker-panel' });
      panel.createDiv({ cls: 'icor-sqlv-note', text: 'Loading …' });
      Promise.resolve(getItems()).then((items) => {
        if (this.openPicker !== key) return;
        panel.empty();
        searchList(panel, { items });
      }).catch((e) => {
        panel.empty();
        panel.createDiv({ cls: 'icor-sqlv-error', text: e.message });
      });
    }
    return row;
  }

  nativeSelect(parent, { label, optional, options, value, onChange, ariaLabel }) {
    const row = this.field(parent, { label, optional });
    const select = row.createEl('select', { cls: 'dropdown' });
    select.setAttribute('aria-label', ariaLabel || label);
    for (const [val, text] of options) {
      const opt = select.createEl('option', { text });
      opt.value = val;
      if (val === value) opt.selected = true;
    }
    select.addEventListener('change', () => onChange(select.value));
    return select;
  }

  textInput(parent, { label, optional, value, placeholder, onInput, ariaLabel }) {
    const row = this.field(parent, { label, optional });
    const input = row.createEl('input', { type: 'text', cls: 'icor-sqlv-wizard-input', value: value || '' });
    if (placeholder) input.setAttribute('placeholder', placeholder);
    input.setAttribute('aria-label', ariaLabel || label);
    input.addEventListener('input', () => onInput(input.value));
    return input;
  }

  pick(mutate) {
    mutate();
    this.openPicker = '';
    this.renderForm();
    this.touch();
  }

  renderForm() {
    const s = this.state;
    const form = this.formEl;
    form.empty();

    if (s.mode === 'sql') { this.renderSqlForm(form); return; }

    this.pickerField(form, {
      key: 'database', label: 'Database', required: true,
      valueText: s.database ? baseName(s.database) : '',
      placeholder: 'Pick a database',
      getItems: () => this.plugin.vaultDatabases().map((db) => ({
        label: baseName(db.path), detail: db.path + '  ·  ' + formatBytes(db.size),
        selected: db.path === s.database,
        onPick: () => this.pick(() => {
          if (s.database !== db.path) { s.table = ''; s.metric = ''; s.series = ''; s.timeColumn = ''; s.filters = []; this.schema = null; }
          s.database = db.path;
          this.openPicker = 'table';
        }),
      })),
    });

    if (s.database) {
      this.pickerField(form, {
        key: 'table', label: 'Table', required: true,
        valueText: s.table, placeholder: 'Pick a table',
        getItems: async () => (await this.ensureSchema()).tables.map((t) => ({
          label: t.name, detail: t.columns.length + ' columns',
          selected: t.name === s.table,
          onPick: () => this.pick(() => {
            if (s.table !== t.name) {
              s.metric = ''; s.series = ''; s.filters = [];
              s.timeColumn = guessTimeColumn(t.columns);
            }
            s.table = t.name;
          }),
        })),
      });
    }

    const table = this.tableInfo();
    if (s.table && table) {
      const numbers = table.columns.filter((c) => isNumericType(c.type));
      const texts = table.columns.filter((c) => isTextType(c.type));

      this.pickerField(form, {
        key: 'metric', label: 'Value', required: true,
        valueText: s.agg === 'count' ? 'Count rows' : s.metric,
        placeholder: 'What to measure',
        getItems: () => {
          const items = [{
            label: 'Count rows', detail: 'how many rows match',
            selected: s.agg === 'count',
            onPick: () => this.pick(() => { s.metric = ''; s.agg = 'count'; }),
          }];
          for (const c of numbers) {
            items.push({
              group: 'Numbers', label: c.name, detail: c.type,
              selected: s.agg !== 'count' && s.metric === c.name,
              onPick: () => this.pick(() => { s.metric = c.name; if (s.agg === 'count') s.agg = 'sum'; }),
            });
          }
          return items;
        },
      });

      this.pickerField(form, {
        key: 'timeColumn', label: 'Date', optional: true,
        valueText: s.timeColumn, placeholder: 'Which column holds the time',
        getItems: () => [{
          label: 'None', detail: 'no time axis',
          selected: !s.timeColumn,
          onPick: () => this.pick(() => { s.timeColumn = ''; s.compare = 'none'; }),
        }].concat(table.columns.filter((c) => isTextType(c.type) || /INT/i.test(String(c.type))).map((c) => ({
          label: c.name,
          selected: s.timeColumn === c.name,
          onPick: () => this.pick(() => { s.timeColumn = c.name; }),
        }))),
      });

      this.pickerField(form, {
        key: 'series', label: 'Dimension', optional: true,
        valueText: s.series ? 'By ' + s.series : '',
        placeholder: 'Split into series',
        getItems: () => [{
          label: 'No split',
          selected: !s.series,
          onPick: () => this.pick(() => { s.series = ''; }),
        }].concat(texts.map((c) => ({
          label: 'By ' + c.name,
          selected: s.series === c.name,
          onPick: () => this.pick(() => { s.series = c.name; s.compare = 'none'; if (s.viz === 'stat') s.viz = 'bar'; }),
        }))),
      });

      this.renderFilters(form, table, texts);

      this.nativeSelect(form, {
        label: 'Add it up', options: Object.entries(AGG_LABELS).map(([k, v]) => [k, v]),
        value: s.agg,
        onChange: (v) => { s.agg = v; if (v === 'latest') s.viz = 'stat'; this.renderForm(); this.touch(); },
      });

      if (s.timeColumn && !s.series) {
        this.nativeSelect(form, {
          label: 'Compare with', optional: true,
          options: Object.entries(COMPARE_LABELS).map(([k, v]) => [k, v]),
          value: s.compare,
          onChange: (v) => { s.compare = v; this.renderForm(); this.touch(); },
        });
        if (s.compare !== 'none') {
          this.nativeSelect(form, {
            label: 'Good direction',
            options: [['up', 'Up is good'], ['down', 'Down is good (weight, resting heart rate)']],
            value: s.favorable,
            onChange: (v) => { s.favorable = v; this.touch(); },
            ariaLabel: 'Which direction counts as good for this metric',
          });
        }
      }

      this.textInput(form, {
        label: 'Widget name', value: s.title, placeholder: this.suggestedTitle(),
        onInput: (v) => { s.title = v; this.touch(); },
      });

      const vizOptions = s.agg === 'latest' ? [['stat', 'One big number']]
        : [['line', 'Line chart'], ['bar', 'Bar chart'], ['stat', 'One big number']];
      this.nativeSelect(form, {
        label: 'Chart type', options: vizOptions, value: s.viz,
        onChange: (v) => { s.viz = v; this.renderForm(); this.touch(); },
      });
      if (s.series && s.viz === 'bar') {
        const stackRow = form.createDiv({ cls: 'icor-sqlv-wizard-toggle' });
        const cb = stackRow.createEl('input', { type: 'checkbox' });
        cb.checked = s.stack;
        cb.setAttribute('id', 'icor-sqlv-stack');
        const lbl = stackRow.createEl('label', { text: 'Stack the series on top of each other' });
        lbl.setAttribute('for', 'icor-sqlv-stack');
        cb.addEventListener('change', () => { s.stack = cb.checked; this.touch(); });
      }

      this.nativeSelect(form, {
        label: 'Size', options: [['', 'Keep as is']].concat(Object.entries(SIZE_PRESETS).map(([k, p]) => [k, p.label])).slice(this.editIndex >= 0 ? 0 : 1),
        value: s.sizeKey,
        onChange: (v) => { s.sizeKey = v; },
        ariaLabel: 'Widget size on the grid',
      });

      this.nativeSelect(form, {
        label: 'Time frame',
        options: [['global', 'Follow the dashboard']].concat(Object.entries(PRESET_LABELS).map(([k, v]) => [k, v])),
        value: s.timeframe === 'global' ? 'global' : (s.timeframe && s.timeframe.preset) || 'global',
        onChange: (v) => { s.timeframe = v === 'global' ? 'global' : { preset: v }; this.touch(); },
        ariaLabel: 'Time frame for this widget',
      });

      this.textInput(form, {
        label: 'Unit', optional: true, value: s.unit, placeholder: 'kg, steps, kcal …',
        onInput: (v) => { s.unit = v; this.touch(); },
      });

      this.renderAdvanced(form);
    } else if (s.table) {
      /* The table's columns are loading, or cannot be read on this
       * device: the fields that need no columns stay editable, so a
       * widget can always be renamed. */
      form.createDiv({ cls: 'icor-sqlv-note', text: this.schemaError
        ? 'The columns of ' + s.table + ' cannot be read here: ' + this.schemaError + ' The name and unit can still be changed.'
        : 'Loading the columns of ' + s.table + ' …' });
      this.textInput(form, {
        label: 'Widget name', value: s.title, placeholder: this.suggestedTitle(),
        onInput: (v) => { s.title = v; this.touch(); },
      });
      this.textInput(form, {
        label: 'Unit', optional: true, value: s.unit, placeholder: 'kg, steps, kcal …',
        onInput: (v) => { s.unit = v; this.touch(); },
      });
    }
  }

  renderFilters(form, table, texts) {
    const s = this.state;
    const wrap = this.field(form, { label: 'Filter data', optional: true });
    const rows = wrap.createDiv({ cls: 'icor-sqlv-filter-rows' });
    s.filters.forEach((row, i) => {
      const rowEl = rows.createDiv({ cls: 'icor-sqlv-filter-row-edit' });
      const col = rowEl.createEl('select', { cls: 'dropdown' });
      col.setAttribute('aria-label', 'Filter column');
      for (const c of table.columns) {
        const opt = col.createEl('option', { text: c.name });
        opt.value = c.name;
        if (c.name === row.column) opt.selected = true;
      }
      col.addEventListener('change', () => { row.column = col.value; row.value = ''; this.renderForm(); this.touch(); });
      const op = rowEl.createEl('select', { cls: 'dropdown' });
      op.setAttribute('aria-label', 'Filter condition');
      for (const [key, def] of Object.entries(FILTER_OPS)) {
        const opt = op.createEl('option', { text: def.label });
        opt.value = key;
        if (key === (row.op || 'eq')) opt.selected = true;
      }
      op.addEventListener('change', () => { row.op = op.value; this.renderForm(); this.touch(); });
      if (!FILTER_OPS[row.op || 'eq'].noValue) {
        const isCategory = texts.some((c) => c.name === row.column) && (row.op || 'eq') === 'eq';
        if (isCategory) {
          const btn = rowEl.createEl('button', { cls: 'icor-sqlv-picker' + (row.value ? '' : ' is-empty') });
          btn.createSpan({ text: row.value || 'Pick a value' });
          btn.createSpan({ cls: 'icor-sqlv-picker-chev', text: '▾' });
          btn.setAttribute('aria-label', 'Filter value for ' + row.column);
          btn.addEventListener('click', () => {
            this.openPicker = this.openPicker === 'filter-' + i ? '' : 'filter-' + i;
            this.renderForm();
          });
        } else {
          const input = rowEl.createEl('input', { type: 'text', cls: 'icor-sqlv-wizard-input', value: row.value === undefined ? '' : String(row.value) });
          input.setAttribute('aria-label', 'Filter value for ' + row.column);
          input.addEventListener('input', () => { row.value = input.value; this.touch(); });
        }
      }
      const remove = rowEl.createEl('button', { cls: 'icor-sqlv-tile-action icor-sqlv-filter-remove' });
      setIcon(remove, 'x');
      remove.setAttribute('aria-label', 'Remove this filter');
      remove.addEventListener('click', () => { s.filters.splice(i, 1); this.renderForm(); this.touch(); });
      if (this.openPicker === 'filter-' + i) {
        const panel = rows.createDiv({ cls: 'icor-sqlv-picker-panel' });
        panel.createDiv({ cls: 'icor-sqlv-note', text: 'Loading values …' });
        this.plugin.distinctValues(s.database, s.table, row.column).then((values) => {
          if (this.openPicker !== 'filter-' + i) return;
          panel.empty();
          if (values.truncated) panel.createDiv({ cls: 'icor-sqlv-note', text: 'Showing the first 200 values.' });
          searchList(panel, {
            items: values.values.map((v) => ({
              label: v, selected: row.value === v,
              onPick: () => this.pick(() => { row.value = v; }),
            })),
          });
        }).catch((e) => {
          /* No value list on this device: degrade to typed entry, with the
           * column named, instead of a dead end. */
          if (this.openPicker !== 'filter-' + i) return;
          panel.empty();
          panel.createDiv({ cls: 'icor-sqlv-note', text: e.message });
          const input = panel.createEl('input', { type: 'text', cls: 'icor-sqlv-wizard-input', value: row.value || '' });
          input.setAttribute('placeholder', 'Exact value of ' + row.column);
          input.setAttribute('aria-label', 'Exact value of ' + row.column);
          const use = panel.createEl('button', { text: 'Use this value' });
          use.addEventListener('click', () => this.pick(() => { row.value = input.value; }));
          if (typeof input.focus === 'function') input.focus();
        });
      }
    });
    /* The plus is Obsidian's icon, not a typed '+', so the label reads as a sentence. */
    const add = wrap.createEl('button', { cls: 'icor-sqlv-add-filter' });
    setIcon(add.createSpan({ cls: 'icor-sqlv-add-filter-icon' }), 'plus');
    add.createSpan({ text: 'Add filter' });
    add.addEventListener('click', () => {
      s.filters.push({ column: (texts[0] && texts[0].name) || (table.columns[0] && table.columns[0].name) || '', op: 'eq', value: '' });
      this.renderForm();
    });
    if (s.filters.length > 1) wrap.createDiv({ cls: 'icor-sqlv-note', text: 'All filter rows must match (AND).' });
  }

  renderAdvanced(form) {
    const s = this.state;
    const adv = form.createDiv({ cls: 'icor-sqlv-advanced' });
    const toggle = adv.createEl('button', { cls: 'icor-sqlv-advanced-toggle', text: (s.advancedOpen ? '▾' : '▸') + ' Advanced' });
    toggle.setAttribute('aria-expanded', s.advancedOpen ? 'true' : 'false');
    toggle.addEventListener('click', () => { s.advancedOpen = !s.advancedOpen; this.renderForm(); });
    if (!s.advancedOpen) return;
    const built = this.buildTile();
    const pre = adv.createEl('pre', { cls: 'icor-sqlv-sql-pre' });
    pre.setText(built.ok ? tileSql(built.tile, this.spec) : 'The form is not complete yet: ' + built.reason);
    const note = adv.createDiv({ cls: 'icor-sqlv-note', text: 'This is the query the widget runs, read-only. Editing it as SQL is a one-way door: the form fields go away for this widget and only the SQL stays.' });
    const convert = adv.createEl('button', { text: 'Edit as SQL' });
    if (s.series) {
      convert.disabled = true;
      adv.createDiv({ cls: 'icor-sqlv-note', text: 'A widget split into series cannot convert: its chart needs the split the form provides. Remove the dimension first.' });
    }
    convert.addEventListener('click', () => {
      if (!built.ok) { new Notice('Finish the form first: ' + built.reason); return; }
      new ConfirmModal(this.plugin.app, {
        title: 'Edit as SQL?',
        body: 'This widget becomes a plain SQL query. The form (value, date, filters, aggregation) goes away for it and cannot be brought back; the SQL stays editable. Nothing happens to your data.',
        cta: 'Edit as SQL',
        onConfirm: () => {
          s.mode = 'sql';
          s.sqlText = tileSql(built.tile, this.spec);
          s.viz = built.tile.viz;
          s.x = built.tile.viz === 'stat' ? '' : 'x';
          s.y = 'value';
          s.title = s.title || built.tile.title;
          this.renderForm();
          this.touch();
        },
      }).open();
    });
    void note;
  }

  renderSqlForm(form) {
    const s = this.state;
    form.createDiv({ cls: 'icor-sqlv-note', text: 'This widget is written in SQL. It runs read-only: one statement, starting with SELECT, WITH, PRAGMA or EXPLAIN.' });
    this.textInput(form, {
      label: 'Widget name', value: s.title, placeholder: 'SQL widget',
      onInput: (v) => { s.title = v; this.touch(); },
    });
    const sqlField = this.field(form, { label: 'SQL', required: true });
    const area = sqlField.createEl('textarea', { cls: 'icor-sqlv-console' });
    area.value = s.sqlText;
    area.setAttribute('rows', '6');
    area.setAttribute('aria-label', 'SQL query');
    area.addEventListener('input', () => { s.sqlText = area.value; this.touch(); });
    this.nativeSelect(form, {
      label: 'Chart type',
      options: [['line', 'Line chart'], ['bar', 'Bar chart'], ['stat', 'One big number'], ['table', 'Table']],
      value: s.viz,
      onChange: (v) => { s.viz = v; this.renderForm(); this.touch(); },
    });
    if (s.viz === 'line' || s.viz === 'bar') {
      this.textInput(form, { label: 'X column', value: s.x, onInput: (v) => { s.x = v; this.touch(); } });
      this.textInput(form, { label: 'Y columns (comma-separated)', value: s.y, onInput: (v) => { s.y = v; this.touch(); } });
    }
    this.textInput(form, {
      label: 'Unit', optional: true, value: s.unit, placeholder: 'kg, steps, kcal …',
      onInput: (v) => { s.unit = v; this.touch(); },
    });
    this.nativeSelect(form, {
      label: 'Size', options: [['', 'Keep as is']].concat(Object.entries(SIZE_PRESETS).map(([k, p]) => [k, p.label])).slice(this.editIndex >= 0 ? 0 : 1),
      value: s.sizeKey,
      onChange: (v) => { s.sizeKey = v; },
      ariaLabel: 'Widget size on the grid',
    });
  }

  async save() {
    if (!canSave(this.previewState)) return;
    const built = this.buildTile();
    if (!built.ok) { new Notice(built.reason); return; }
    const tile = built.tile;
    const existing = this.editIndex >= 0 ? this.spec.tiles[this.editIndex] : null;
    if (this.state.sizeKey && SIZE_PRESETS[this.state.sizeKey]) {
      const p = SIZE_PRESETS[this.state.sizeKey];
      if (existing && existing.layout) {
        tile.layout = { x: existing.layout.x, y: existing.layout.y, w: p.w, h: p.h };
      } else {
        const layouts = normalizeLayout(this.spec.tiles, GRID_MAX_COLS);
        tile.layout = findSpot(layouts, { w: p.w, h: p.h }, GRID_MAX_COLS);
      }
    } else if (existing && existing.layout) {
      tile.layout = existing.layout;
    }
    if (this.editIndex >= 0) this.spec.tiles[this.editIndex] = tile;
    else this.spec.tiles.push(tile);
    this.close();
    await this.view.saveAndRender(this.spec);
  }
}

export { makeDebounce, WidgetFormModal };
