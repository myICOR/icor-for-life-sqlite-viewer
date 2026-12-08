import { Notice, FileView } from 'obsidian';
import { VIEW_DASHBOARDS, VIEW_JSON, JSON_RENDER_CAP, JSON_SLICE } from '../constants.js';
import { formatBytes } from '../lib/format.js';
import { parseDashboardSpec } from '../lib/specs.js';
import { safeLogLine } from '../lib/grid.js';
import { MOD_ENTER, primaryButton, onModEnter } from '../ui/primaries.js';

/* ------------------------------------------------------ the JSON view -- */

/* Obsidian does not open .json files natively, so this plugin claims the
 * extension. A file that parses as a dashboard spec opens as its dashboard
 * in the builder; every other JSON gets a clean reader: pretty-printed,
 * read-only, monospace, with a copy button and an explicit switch to a
 * plain text editor that saves on blur or Cmd+S. A big file is shown in
 * part instead of freezing the pane. */
class JsonFileView extends FileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.allowNoFile = false;
    this.navigation = true;
    this.text = null;
    this.tooBig = false;
    this.editing = false;
  }

  getViewType() { return VIEW_JSON; }
  getIcon() { return 'braces'; }
  getDisplayText() { return this.file ? this.file.name : 'JSON'; }
  canAcceptExtension(ext) { return String(ext).toLowerCase() === 'json'; }

  async onLoadFile(file) {
    this.editing = false;
    this.tooBig = file.stat.size > JSON_RENDER_CAP;
    this.text = await this.app.vault.read(file);

    /* A dashboard spec does not belong in a raw reader: hand the leaf to
     * the builder, after this load settles. */
    if (!this.tooBig) {
      const parsed = parseDashboardSpec(this.text);
      if (parsed.ok) {
        const leaf = this.leaf;
        const id = parsed.spec.id;
        /* window's timer (a popout's own window is not needed: the leaf is handed over at once), cleared if the
         * view unloads first. */
        const timer = window.setTimeout(async () => {
          try {
            await leaf.setViewState({ type: VIEW_DASHBOARDS, active: true });
            const view = leaf.view;
            if (view && typeof view.reload === 'function') {
              view.activeId = id;
              await view.reload();
            }
          } catch (e) {
            console.error(safeLogLine('could not open the dashboard view', e));
          }
        }, 0);
        this.register(() => window.clearTimeout(timer));
        return;
      }
    }
    this.render();
  }

  async onUnloadFile() {
    this.text = null;
    this.editing = false;
  }

  render() {
    const root = this.contentEl;
    root.empty();
    root.addClass('icor-sqlv-root');
    root.setAttribute('data-ink-plugin', 'icor-for-life-sqlite-viewer');
    if (this.text === null) return;
    const host = root.createDiv({ cls: 'icor-sqlv-json' });
    const bar = host.createDiv({ cls: 'icor-sqlv-console-bar' });

    let parsed = null;
    let parseError = '';
    if (!this.tooBig) {
      try { parsed = JSON.parse(this.text); } catch (e) { parseError = e.message; }
    }

    if (this.editing) {
      const area = host.createEl('textarea', { cls: 'icor-sqlv-console icor-sqlv-json-editor' });
      area.value = this.text;
      area.setAttribute('aria-label', 'JSON text');
      const save = async () => {
        if (area.value === this.text) return;
        this.text = area.value;
        await this.app.vault.modify(this.file, this.text);
        new Notice('Saved ' + this.file.name + '.');
      };
      area.addEventListener('blur', save);
      area.addEventListener('keydown', (ev) => {
        if ((ev.metaKey || ev.ctrlKey) && ev.key === 's') { ev.preventDefault(); save(); }
      });
      const done = primaryButton(bar, 'Done editing', MOD_ENTER());
      const finish = async () => { await save(); this.editing = false; this.render(); };
      done.addEventListener('click', finish);
      onModEnter(area, finish);
      if (typeof area.focus === 'function') area.focus();
      return;
    }

    const copy = bar.createEl('button', { text: 'Copy JSON' });
    copy.addEventListener('click', async () => {
      await navigator.clipboard.writeText(this.text);
      new Notice('Copied ' + this.file.name + '.');
    });
    if (!this.tooBig) {
      const edit = bar.createEl('button', { text: 'Edit as text' });
      edit.addEventListener('click', () => { this.editing = true; this.render(); });
    }
    const note = bar.createSpan({ cls: 'icor-sqlv-note' });
    if (this.tooBig) {
      note.setText('A big file (' + formatBytes(this.text.length) + '). Showing the first part, read-only.');
    } else if (parseError) {
      note.setText('Not valid JSON: ' + parseError);
    } else {
      note.setText(formatBytes(this.text.length) + ', read-only');
    }

    const pre = host.createEl('pre', { cls: 'icor-sqlv-json-pre' });
    if (this.tooBig) {
      pre.setText(this.text.slice(0, JSON_SLICE) + '\n…');
    } else if (parsed !== null) {
      pre.setText(JSON.stringify(parsed, null, 2));
    } else {
      pre.setText(this.text);
    }
  }
}

export { JsonFileView };
