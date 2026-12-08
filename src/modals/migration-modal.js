import { Modal } from 'obsidian';
import { executeMigration } from '../engines.js';
import { MOD_ENTER, primaryButton, onModEnter } from '../ui/primaries.js';

/* ------------------------------------------------- the migration modal -- */

class MigrationModal extends Modal {
  constructor(plugin, plan) {
    super(plugin.app);
    this.plugin = plugin;
    this.plan = plan;
  }

  onOpen() {
    this.titleEl.setText('Move databases into ' + this.plan.targetRoot);
    (this.modalEl || this.contentEl).setAttribute('data-ink-plugin', 'icor-for-life-sqlite-viewer');
    const { contentEl } = this;
    contentEl.empty();

    if (!this.plan.moves.length) {
      contentEl.createDiv({ text: 'Nothing to move. Every database is already inside ' + this.plan.targetRoot + ', or its name is already taken there.' });
      for (const skip of this.plan.skips) {
        contentEl.createDiv({ cls: 'icor-sqlv-note', text: skip.path + ': ' + skip.reason });
      }
      return;
    }

    contentEl.createDiv({ text: 'These files would move. Nothing is copied, deleted or changed; the files are only moved.' });
    const list = contentEl.createDiv({ cls: 'icor-sqlv-move-list' });
    for (const move of this.plan.moves) {
      const row = list.createDiv({ cls: 'icor-sqlv-move-row' });
      row.createDiv({ text: move.from + '  →  ' + move.to });
      for (const side of move.sidecars) {
        row.createDiv({ cls: 'icor-sqlv-note', text: side.from + '  →  ' + side.to + '  (moves with its database)' });
      }
    }
    for (const skip of this.plan.skips) {
      contentEl.createDiv({ cls: 'icor-sqlv-note', text: 'Stays put: ' + skip.path + ' (' + skip.reason + ')' });
    }
    const warn = contentEl.createDiv({ cls: 'icor-sqlv-warn' });
    warn.createDiv({ text: 'Moving changes where the databases live. Tools outside Obsidian that connect to them may need the new path. No data is lost or modified.' });
    warn.createDiv({ text: 'Close other apps that are using a database before moving it.' });

    const bar = contentEl.createDiv({ cls: 'icor-sqlv-console-bar' });
    const go = primaryButton(bar, 'Move ' + this.plan.moves.length + (this.plan.moves.length === 1 ? ' database' : ' databases'), MOD_ENTER());
    onModEnter(this.modalEl || contentEl, () => { if (!go.disabled) go.click(); });
    const cancel = bar.createEl('button', { text: 'Cancel' });
    cancel.addEventListener('click', () => this.close());
    go.addEventListener('click', async () => {
      go.disabled = true;
      const results = await executeMigration(this.plugin.app.vault.adapter, this.plan);
      contentEl.empty();
      this.titleEl.setText('Done');
      const moved = results.filter((r) => r.ok);
      const skipped = results.filter((r) => !r.ok);
      contentEl.createDiv({ text: moved.length + (moved.length === 1 ? ' database moved.' : ' databases moved.') });
      for (const r of moved) contentEl.createDiv({ cls: 'icor-sqlv-note', text: r.from + '  →  ' + r.to });
      for (const r of skipped) contentEl.createDiv({ cls: 'icor-sqlv-note', text: 'Skipped ' + r.from + ': ' + r.reason });
      const closeBtn = contentEl.createEl('button', { text: 'Close' });
      closeBtn.addEventListener('click', () => this.close());
    });
  }

  onClose() { this.contentEl.empty(); }
}

export { MigrationModal };
